//go:build integration

package integration_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"
	"uuid"

	"github.com/JaimeStill/capstone-bunrei/client"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-core/sse"

	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/events"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

type relayRead struct {
	ctx  context.Context
	res  *http.Response
	dec  *sse.Decoder
	stop context.CancelFunc
}

func relayRequest(t *testing.T, svc *integration.Service, last string, types ...string) (*http.Response, context.Context, context.CancelFunc) {
	t.Helper()
	q := url.Values{"type": types}
	ctx, cancel := context.WithTimeout(context.Background(), processtest.Failsafe)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, svc.URL()+"/api/events?"+q.Encode(), nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Accept", "text/event-stream")
	if last != "" {
		req.Header.Set("Last-Event-ID", last)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		cancel()
		t.Fatalf("GET /api/events: %v", err)
	}
	return res, ctx, cancel
}

func openRelay(t *testing.T, svc *integration.Service, last string, types ...string) *relayRead {
	t.Helper()
	res, ctx, cancel := relayRequest(t, svc, last, types...)
	r := &relayRead{ctx: ctx, res: res, dec: sse.NewDecoder(res.Body), stop: cancel}
	t.Cleanup(r.close)
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "text/event-stream" {
		body, _ := io.ReadAll(res.Body)
		t.Fatalf("GET /api/events = %d %q (body %s), want a 200 event stream", res.StatusCode, res.Header.Get("Content-Type"), body)
	}
	return r
}

func (r *relayRead) close() {
	r.stop()
	_ = r.res.Body.Close()
}

func (r *relayRead) next(t *testing.T) (string, event.Event) {
	t.Helper()
	got, err := r.dec.Next()
	if err != nil {
		t.Fatalf("the relay's next event: %v", err)
	}
	e, err := event.DecodeJSON(got.Data)
	if err != nil {
		t.Fatalf("the relay's data %s: %v", got.Data, err)
	}
	return got.ID, e
}

func (r *relayRead) await(t *testing.T, subject string) string {
	t.Helper()
	for {
		id, e := r.next(t)
		if e.Subject == subject {
			return id
		}
	}
}

func TestRelay_ReadsResumesAndEndsOnARecreatedStream(t *testing.T) {
	svc := integration.Start(t, integration.Options{})
	c := svc.Client()
	created := contexts.ContextCreated.Type()

	read := openRelay(t, svc, "", created)
	a := createContext(t, c, explicit(contexts.Root, "relayed a"))
	atA := read.await(t, a.ID)
	if !strings.HasSuffix(atA, ":0:0") || strings.Count(atA, ":") != 3 {
		t.Errorf("cursor = %q, want <created>:<seq>:0:0", atA)
	}
	b := createContext(t, c, explicit(contexts.Root, "relayed b"))
	atB := read.await(t, b.ID)
	read.close()

	resumed := openRelay(t, svc, atA, created)
	if id, e := resumed.next(t); id != atB || e.Subject != b.ID || e.Type != created {
		t.Errorf("resumed after %s: %s %s about %s, want %s about %s", atA, id, e.Type, e.Subject, atB, b.ID)
	}
	d := createContext(t, c, explicit(contexts.Root, "relayed d"))
	if _, e := resumed.next(t); e.Subject != d.ID {
		t.Errorf("the live event is about %s, want %s", e.Subject, d.ID)
	}

	integration.RecreateEventStream(t)
	if got, err := resumed.dec.Next(); !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatalf("after the recreate: %+v, %v, want the stream ended", got, err)
	}
	if resumed.ctx.Err() != nil {
		t.Fatal("the read ended by its failsafe, not by the recreate")
	}

	res, _, cancel := relayRequest(t, svc, atB, created)
	defer cancel()
	defer func() { _ = res.Body.Close() }()
	var p struct {
		Type string `json:"type"`
	}
	if err := json.NewDecoder(res.Body).Decode(&p); err != nil || res.StatusCode != http.StatusBadRequest || p.Type != events.ProblemUnknownCursor {
		t.Errorf("reconnect after the recreate = %d, type %q (%v), want 400 %s", res.StatusCode, p.Type, err, events.ProblemUnknownCursor)
	}
}

func TestRelay_ADrainEndsALiveRead(t *testing.T) {
	svc := integration.Start(t, integration.Options{})
	read := openRelay(t, svc, "", contexts.ContextCreated.Type())
	createContext(t, svc.Client(), explicit(contexts.Root, "drained"))
	read.next(t)

	if code := svc.Stop(t); code != 0 {
		t.Fatalf("exit code = %d, want 0 with a live read\n%s", code, svc.Output())
	}
	for {
		if _, err := read.dec.Next(); err != nil {
			break
		}
	}
	if read.ctx.Err() != nil {
		t.Fatal("the read ended by its failsafe, not by the drain")
	}
}

func (r *relayRead) awaitJob(t *testing.T, job, typ string, foreign ...string) string {
	t.Helper()
	for {
		id, e := r.next(t)
		if slices.Contains(foreign, e.Extensions[client.ExtCorrelation]) {
			t.Fatalf("the relay sent %s of the foreign job %s", e.Type, e.Extensions[client.ExtCorrelation])
		}
		if e.Extensions[client.ExtCorrelation] == job {
			if e.Type != typ {
				t.Fatalf("job %s's next event is %s, want %s", job, e.Type, typ)
			}
			return id
		}
	}
}

func TestRelay_MergesMikoshisJobsResumesAndEndsOnARecreatedJobStream(t *testing.T) {
	f := startIngesting(t, integration.Options{})
	created := contexts.ContextCreated.Type()
	types := []string{created, client.TypeQueued, client.TypeStarted, client.TypeWarning}

	read := openRelay(t, f.s, "", types...)
	ctx := createContext(t, f.s.Client(), explicit(contexts.Root, "relayed with its jobs"))
	atCtx := read.await(t, ctx.ID)
	item := f.postRecord(t, "relayed.json", `{"relayed":"`+t.Name()+`"}`)
	f.handled(t, item)
	job := f.submissions(t, 1)[0].Job

	foreign := uuid.NewV7().String()
	f.bunrei.Append(t, foreign, client.TypeQueued, client.Queued{Profile: integration.BunreiProfile, Name: "other.json", SHA256: hexDigest([]byte("not Mikoshi's"))}, nil)
	f.bunrei.Append(t, foreign, client.TypeStarted, client.Started{Attempt: 1}, nil)
	f.bunrei.Append(t, job, client.TypeQueued, client.Queued{Profile: integration.BunreiProfile, Name: "relayed.json", MediaType: "application/json", Size: item.Size, SHA256: item.SHA256}, nil)
	f.bunrei.Append(t, foreign, client.TypeWarning, nil, nil)
	f.bunrei.Started(t, job, 1, integration.StandardProfile())

	atQueued := read.awaitJob(t, job, client.TypeQueued, foreign)
	atStarted := read.awaitJob(t, job, client.TypeStarted, foreign)
	if mikoshi := atCtx[:strings.LastIndex(atCtx[:strings.LastIndex(atCtx, ":")], ":")]; !strings.HasPrefix(atQueued, mikoshi+":") || strings.HasSuffix(atQueued, ":0:0") {
		t.Errorf("queued's cursor = %q, want the MIKOSHI half %s and a BUNREI_JOBS position", atQueued, mikoshi)
	}
	read.close()

	resumed := openRelay(t, f.s, atQueued, types...)
	if id := resumed.awaitJob(t, job, client.TypeStarted, foreign); id != atStarted {
		t.Errorf("resumed after %s: started at %s, want %s", atQueued, id, atStarted)
	}
	f.bunrei.Append(t, foreign, client.TypeWarning, nil, nil)
	f.bunrei.Append(t, job, client.TypeWarning, nil, nil)
	atWarning := resumed.awaitJob(t, job, client.TypeWarning, foreign)

	integration.RecreateJobStream(t)
	if got, err := resumed.dec.Next(); !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatalf("after the recreate: %+v, %v, want the stream ended", got, err)
	}
	if resumed.ctx.Err() != nil {
		t.Fatal("the read ended by its failsafe, not by the recreate")
	}

	res, _, cancel := relayRequest(t, f.s, atWarning, types...)
	defer cancel()
	defer func() { _ = res.Body.Close() }()
	var p struct {
		Type string `json:"type"`
	}
	if err := json.NewDecoder(res.Body).Decode(&p); err != nil || res.StatusCode != http.StatusBadRequest || p.Type != events.ProblemUnknownCursor {
		t.Errorf("reconnect after the recreate = %d, type %q (%v), want 400 %s", res.StatusCode, p.Type, err, events.ProblemUnknownCursor)
	}
}
