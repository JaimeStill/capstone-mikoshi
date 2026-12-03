//go:build integration

package integration_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"uuid"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-web-sdk/webtest"

	"github.com/JaimeStill/capstone-mikoshi/domain/ingest"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

type retryFixture struct {
	ingestFixture
	retried *integration.Stream
	item    items.Item
	profile string
}

func startRetrying(t *testing.T, env ...string) retryFixture {
	t.Helper()
	f := retryFixture{ingestFixture: startIngesting(t, integration.Options{Env: env}), profile: integration.BunreiProfile}
	for _, e := range env {
		if p, ok := strings.CutPrefix(e, "MIKOSHI_INGEST_PROFILE="); ok {
			f.profile = p
		}
	}
	f.retried = integration.Subscribe(t, ingest.Retried.Type())
	f.item = f.postRecord(t, "retried.json", `{"retried":"`+t.Name()+`"}`)
	f.handled(t, f.item)
	f.submissions(t, 1)
	return f
}

func retryPath(id string) string {
	return "/api/items/" + id + "/ingest/retry"
}

func (f retryFixture) retry(t *testing.T) *webtest.Response {
	t.Helper()
	return f.s.Client().Post(t, retryPath(f.item.ID), nil)
}

func (f retryFixture) setState(t *testing.T, state string) {
	t.Helper()
	var reason any
	if state != "pending" && state != "running" && state != "completed" {
		reason = "the ingest ended " + state
	}
	if _, err := f.db.Pool.ExecContext(t.Context(), "UPDATE ingest SET state = $2, error = $3 WHERE sha256 = $1", f.item.SHA256, state, reason); err != nil {
		t.Fatalf("set the ingest %s: %v", state, err)
	}
}

func (f retryFixture) retries(t *testing.T, state string, retries int) int {
	t.Helper()
	return countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND profile = $2 AND state = $3 AND retries = $4 AND error IS NULL",
		f.item.SHA256, f.profile, state, retries)
}

func (f retryFixture) events(t *testing.T, n int) []event.Event {
	t.Helper()
	var got []event.Event
	processtest.WaitFor(t, fmt.Sprintf("%d %s about %s", n, ingest.Retried.Type(), f.item.SHA256), func() bool {
		got = got[:0]
		for _, e := range f.retried.Received() {
			if e.Type == ingest.Retried.Type() && e.Subject == f.item.SHA256 {
				got = append(got, e)
			}
		}
		return len(got) >= n
	})
	if len(got) != n {
		t.Fatalf("received %d %s, want %d: %+v", len(got), ingest.Retried.Type(), n, got)
	}
	return got
}

func TestRetry_AFailedCancelledOrIncompleteIngestGoesBackToPending(t *testing.T) {
	f := startRetrying(t)
	states := []string{"failed", "cancelled", "incomplete"}
	for i, state := range states {
		f.setState(t, state)
		got := webtest.Decode[ingest.RetriedData](t, f.retry(t), http.StatusAccepted)
		want := ingest.RetriedData{SHA256: f.item.SHA256, Profile: f.profile, State: ingest.StatePending, Retries: i + 1}
		if got != want {
			t.Errorf("retry of a %s ingest = %+v, want %+v", state, got, want)
		}
		n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND profile = $2 AND state IN ('pending', 'running') AND retries = $3 AND error IS NULL",
			f.item.SHA256, f.profile, i+1)
		if n != 1 {
			t.Errorf("after retrying a %s ingest, pending or followed-again records with %d retries and no reason = %d, want 1", state, i+1, n)
		}
	}

	for i, e := range f.events(t, len(states)) {
		var data ingest.RetriedData
		if err := json.Unmarshal(e.Data, &data); err != nil {
			t.Fatalf("decode %s's data: %v", e.ID, err)
		}
		want := ingest.RetriedData{SHA256: f.item.SHA256, Profile: f.profile, State: ingest.StatePending, Retries: i + 1}
		if data != want {
			t.Errorf("retried %d's data = %+v, want %+v", i, data, want)
		}
	}
}

func TestRetry_ARefusedSubmissionGoesBackToPendingWithNoJob(t *testing.T) {
	f := startRetrying(t, "MIKOSHI_INGEST_PROFILE=unserved@v1")
	got := webtest.Decode[ingest.RetriedData](t, f.retry(t), http.StatusAccepted)
	if got.State != ingest.StatePending || got.Retries != 1 {
		t.Errorf("retry of a refused submission = %+v, want pending with 1 retry", got)
	}
	n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND profile = 'unserved@v1' AND state IN ('pending', 'failed') AND job_id IS NULL AND retries = 1",
		f.item.SHA256)
	if n != 1 {
		t.Errorf("records with no job and 1 retry, pending or refused again = %d, want 1", n)
	}
	f.events(t, 1)
}

func TestRetry_AnIngestInFlightOrCompletedIsRefused(t *testing.T) {
	f := startRetrying(t)
	for _, state := range []string{"pending", "running", "completed"} {
		f.setState(t, state)
		if p := f.retry(t).Problem(t, http.StatusConflict); p.Detail != ingest.ErrNotRetryable.Error() || p.Extras["state"] != state {
			t.Errorf("a %s ingest's retry = %q, extras %v, want %q with the state", state, p.Detail, p.Extras, ingest.ErrNotRetryable.Error())
		}
		if n := f.retries(t, state, 0); n != 1 {
			t.Errorf("after refusing a %s ingest's retry, %s records with no retry = %d, want 1", state, state, n)
		}
	}

	f.setState(t, "failed")
	webtest.Decode[ingest.RetriedData](t, f.retry(t), http.StatusAccepted)
	f.events(t, 1)
}

func TestRetry_AnUnknownItemOrOneWithNoIngestRecordIsNotFound(t *testing.T) {
	f := startRetrying(t)
	c := f.s.Client()
	if p := c.Post(t, retryPath(uuid.NewV7().String()), nil).Problem(t, http.StatusNotFound); p.Detail != items.ErrItemNotFound.Error() {
		t.Errorf("unknown item's detail = %q, want %q", p.Detail, items.ErrItemNotFound.Error())
	}
	if p := c.Post(t, retryPath("not-a-uuid"), nil).Problem(t, http.StatusBadRequest); !strings.Contains(p.Detail, "id") {
		t.Errorf("malformed id's detail = %q, want it to name the id", p.Detail)
	}

	if _, err := f.db.Pool.ExecContext(t.Context(), "DELETE FROM ingest WHERE sha256 = $1", f.item.SHA256); err != nil {
		t.Fatalf("delete the ingest record: %v", err)
	}
	if p := f.retry(t).Problem(t, http.StatusNotFound); p.Detail != ingest.ErrNoRecord.Error() {
		t.Errorf("no ingest record's detail = %q, want %q", p.Detail, ingest.ErrNoRecord.Error())
	}
}
