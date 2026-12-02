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
	"strconv"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/JaimeStill/capstone-bunrei/client"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-core/sse"
	"github.com/standards-lab/go-messaging"

	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/events"
	"github.com/JaimeStill/capstone-mikoshi/domain/ingest"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

type relayRead struct {
	ctx  context.Context
	res  *http.Response
	dec  *sse.Decoder
	stop context.CancelFunc
}

func relayQueryWithin(t *testing.T, svc *integration.Service, within time.Duration, q url.Values, last string) (*http.Response, context.Context, context.CancelFunc) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), within)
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
	return openRelayWithin(t, svc, processtest.Failsafe, last, types...)
}

func openRelayWithin(t *testing.T, svc *integration.Service, within time.Duration, last string, types ...string) *relayRead {
	t.Helper()
	return openRelayQuery(t, svc, within, url.Values{"type": types}, last)
}

func openRelayQuery(t *testing.T, svc *integration.Service, within time.Duration, q url.Values, last string) *relayRead {
	t.Helper()
	res, ctx, cancel := relayQueryWithin(t, svc, within, q, last)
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
	resumed.ends(t)
	unknownCursor(t, svc, "reconnect after the recreate", atB, created)
}

func (r *relayRead) ends(t *testing.T) {
	t.Helper()
	if got, err := r.dec.Next(); !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatalf("after the recreate: %+v, %v, want the stream ended", got, err)
	}
	if r.ctx.Err() != nil {
		t.Fatal("the read ended by its failsafe, not by the recreate")
	}
}

func (r *relayRead) endsAcrossAReconnect(t *testing.T, forwarder *processtest.Forwarder, recreate func(testing.TB)) {
	t.Helper()
	forwarder.Sever()
	recreate(t)
	forwarder.Restore(t)
	restored := time.Now()
	r.ends(t)
	if took := time.Since(restored); took > processtest.Failsafe {
		t.Fatalf("the read ended %s after the broker came back, want within %s", took, processtest.Failsafe)
	}
}

func TestRelay_AnIdleReadEndsOnAStreamRecreatedAcrossAReconnect(t *testing.T) {
	forwarder, env := integration.ForwardNATS(t)
	svc := integration.Start(t, integration.Options{Env: []string{env}})
	created := contexts.ContextCreated.Type()

	read := openRelayWithin(t, svc, 2*processtest.Failsafe, "", created)
	ctx := createContext(t, svc.Client(), explicit(contexts.Root, "before the reconnect"))
	at := read.await(t, ctx.ID)

	read.endsAcrossAReconnect(t, forwarder, integration.RecreateEventStream)
	unknownCursor(t, svc, "reconnect after the recreate", at, created)
}

func TestRelay_AnIdleReadEndsOnAJobStreamRecreatedAcrossAReconnect(t *testing.T) {
	forwarder, env := integration.ForwardJobNATS(t)
	f := startIngesting(t, integration.Options{Env: []string{env}})
	types := []string{contexts.ContextCreated.Type(), client.TypeQueued}

	read := openRelayWithin(t, f.s, 2*processtest.Failsafe, "", types...)
	item := f.postRecord(t, "idle.json", `{"idle":"`+t.Name()+`"}`)
	f.handled(t, item)
	job := f.submissions(t, 1)[0].Job
	f.bunrei.Append(t, job, client.TypeQueued, client.Queued{Profile: integration.BunreiProfile, Name: "idle.json", MediaType: "application/json", Size: item.Size, SHA256: item.SHA256}, nil)
	got := read.until(t, jobEvent(job, client.TypeQueued))
	at := got[len(got)-1].id

	read.endsAcrossAReconnect(t, forwarder, integration.RecreateJobStream)
	unknownCursor(t, f.s, "reconnect after the recreate", at, types...)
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

type relayed struct {
	id string
	e  event.Event
}

func (r *relayRead) until(t *testing.T, done func(event.Event) bool) []relayed {
	t.Helper()
	var got []relayed
	for {
		id, e := r.next(t)
		got = append(got, relayed{id: id, e: e})
		if done(e) {
			return got
		}
	}
}

func about(subject string) func(event.Event) bool {
	return func(e event.Event) bool { return e.Subject == subject }
}

func jobEvent(job, typ string) func(event.Event) bool {
	return func(e event.Event) bool { return e.Extensions[client.ExtCorrelation] == job && e.Type == typ }
}

func sequenceOf(got []relayed, subjects ...string) []string {
	var seq []string
	for _, r := range got {
		if slices.Contains(subjects, r.e.Subject) {
			seq = append(seq, step(r.e.Type, r.e.Subject))
		}
	}
	return seq
}

func step(typ, subject string) string { return typ + " " + subject }

func mikoshiHalf(id string) string {
	parts := strings.Split(id, ":")
	if len(parts) != 4 {
		return ""
	}
	return parts[0] + ":" + parts[1]
}

type relayProblem struct {
	Type   string `json:"type"`
	Detail string `json:"detail"`
}

func relayStatus(t *testing.T, svc *integration.Service, last string, types ...string) (int, relayProblem) {
	t.Helper()
	return relayQueryStatus(t, svc, url.Values{"type": types}, last)
}

func relayQueryStatus(t *testing.T, svc *integration.Service, q url.Values, last string) (int, relayProblem) {
	t.Helper()
	res, _, cancel := relayQueryWithin(t, svc, processtest.Failsafe, q, last)
	defer cancel()
	defer func() { _ = res.Body.Close() }()
	var p relayProblem
	if res.StatusCode != http.StatusOK {
		if err := json.NewDecoder(res.Body).Decode(&p); err != nil {
			t.Fatalf("GET /api/events = %d with no problem body: %v", res.StatusCode, err)
		}
	}
	return res.StatusCode, p
}

func unknownCursor(t *testing.T, svc *integration.Service, what, last string, types ...string) {
	t.Helper()
	if code, p := relayStatus(t, svc, last, types...); code != http.StatusBadRequest || p.Type != events.ProblemUnknownCursor {
		t.Errorf("%s: GET /api/events = %d %+v, want 400 %s", what, code, p, events.ProblemUnknownCursor)
	}
}

func TestRelay_MergesMikoshisJobsResumesAndEndsOnARecreatedJobStream(t *testing.T) {
	f := startIngesting(t, integration.Options{})
	created := contexts.ContextCreated.Type()
	added := items.ContextItemAdded.Type()
	types := []string{created, added, client.TypeQueued, client.TypeStarted, client.TypeWarning}
	published := integration.Subscribe(t, created)

	read := openRelay(t, f.s, "", types...)
	ctx := createContext(t, f.s.Client(), explicit(contexts.Root, "relayed with its jobs"))
	first := read.until(t, about(ctx.ID))
	item := f.postRecord(t, "relayed.json", `{"relayed":"`+t.Name()+`"}`)
	f.s.Client().Put(t, referencePath(ctx.ID, item.ID), nil).Expect(t, http.StatusNoContent)
	placed := read.until(t, func(e event.Event) bool { return e.Type == added && e.Subject == ctx.ID })
	var ref items.ReferenceData
	if err := json.Unmarshal(placed[len(placed)-1].e.Data, &ref); err != nil || ref.ItemID != item.ID || ref.ContextID != ctx.ID {
		t.Errorf("the placing's data = %+v (%v), want item %s in context %s", ref, err, item.ID, ctx.ID)
	}
	first = append(first, placed...)
	atPlaced := first[len(first)-1].id
	f.handled(t, item)
	job := f.submissions(t, 1)[0].Job

	foreign := uuid.NewV7().String()
	f.bunrei.Append(t, foreign, client.TypeQueued, client.Queued{Profile: integration.BunreiProfile, Name: "other.json", SHA256: hexDigest([]byte("not Mikoshi's"))}, nil)
	f.bunrei.Append(t, foreign, client.TypeStarted, client.Started{Attempt: 1}, nil)
	f.bunrei.Append(t, job, client.TypeQueued, client.Queued{Profile: integration.BunreiProfile, Name: "relayed.json", MediaType: "application/json", Size: item.Size, SHA256: item.SHA256}, nil)
	f.bunrei.Append(t, foreign, client.TypeWarning, nil, nil)
	f.bunrei.Started(t, job, 1, integration.StandardProfile())

	first = append(first, read.until(t, jobEvent(job, client.TypeStarted))...)
	var atQueued string
	for _, r := range first {
		if jobEvent(job, client.TypeQueued)(r.e) {
			atQueued = r.id
		}
	}
	if mikoshi := mikoshiHalf(atPlaced); !strings.HasPrefix(atQueued, mikoshi+":") || strings.HasSuffix(atQueued, ":0:0") {
		t.Errorf("queued's cursor = %q, want the MIKOSHI half %s and a BUNREI_JOBS position", atQueued, mikoshi)
	}
	atStarted := first[len(first)-1].id
	read.close()

	ctx2 := createContext(t, f.s.Client(), explicit(contexts.Root, "relayed after the first read"))
	published.AwaitType(t, created, ctx2.ID)

	f.bunrei.Append(t, foreign, client.TypeWarning, nil, nil)
	f.bunrei.Append(t, job, client.TypeWarning, nil, nil)

	resumed := openRelay(t, f.s, atStarted, types...)
	second := resumed.until(t, jobEvent(job, client.TypeWarning))
	atWarning := second[len(second)-1].id

	all := append(slices.Clone(first), second...)
	seen := map[string]bool{}
	for _, r := range all {
		if r.e.Subject == foreign {
			t.Errorf("the relay sent %s of the foreign job %s", r.e.Type, foreign)
		}
		if seen[r.e.ID] {
			t.Errorf("the relay sent %s %s (%s) twice across the two reads", r.e.Type, r.e.Subject, r.e.ID)
		}
		seen[r.e.ID] = true
	}
	want := []string{
		step(created, ctx.ID),
		step(added, ctx.ID),
		step(client.TypeQueued, job),
		step(client.TypeStarted, job),
		step(created, ctx2.ID),
		step(client.TypeWarning, job),
	}
	if got := sequenceOf(all, ctx.ID, ctx2.ID, job); !slices.Equal(got, want) {
		t.Errorf("the two reads, the second resumed from %s, sent %v, want %v", atStarted, got, want)
	}

	integration.RecreateJobStream(t)
	resumed.ends(t)
	unknownCursor(t, f.s, "reconnect after the recreate", atWarning, types...)
}

func queuedOn(profile, name, digest string) client.Queued {
	return client.Queued{Profile: profile, Name: name, MediaType: "application/json", SHA256: digest}
}

func TestRelay_SendsAJobQueuedOnHeldContentUnderTheProfile(t *testing.T) {
	f := startIngesting(t, integration.Options{})
	item := f.postRecord(t, "held.json", `{"held":"`+t.Name()+`"}`)
	unheld := hexDigest([]byte("content Mikoshi does not hold, " + t.Name()))
	theirs, otherProfile, notHeld := uuid.NewV7().String(), uuid.NewV7().String(), uuid.NewV7().String()

	read := openRelay(t, f.s, "", client.TypeQueued, client.TypeStarted, client.TypeWarning)
	f.bunrei.Append(t, otherProfile, client.TypeQueued, queuedOn("other@v1", "held.json", item.SHA256), nil)
	f.bunrei.Append(t, notHeld, client.TypeQueued, queuedOn(integration.BunreiProfile, "unheld.json", unheld), nil)
	f.bunrei.Append(t, theirs, client.TypeQueued, queuedOn(integration.BunreiProfile, "held.json", item.SHA256), nil)
	for _, job := range []string{otherProfile, notHeld, theirs} {
		f.bunrei.Started(t, job, 1, integration.StandardProfile())
	}
	for _, job := range []string{otherProfile, notHeld, theirs} {
		f.bunrei.Append(t, job, client.TypeWarning, nil, nil)
	}

	got := sequenceOf(read.until(t, jobEvent(theirs, client.TypeWarning)), theirs, otherProfile, notHeld)
	want := []string{
		step(client.TypeQueued, theirs),
		step(client.TypeStarted, theirs),
		step(client.TypeWarning, theirs),
	}
	if !slices.Equal(got, want) {
		t.Errorf("the read sent %v, want %v: only the job queued on held content under %s", got, want, integration.BunreiProfile)
	}
}

func TestRelay_ATypeFilterExcludesTheBunreiTypesItDoesNotName(t *testing.T) {
	f := startIngesting(t, integration.Options{})
	item := f.postRecord(t, "filtered.json", `{"filtered":"`+t.Name()+`"}`)
	f.handled(t, item)
	mine := f.submissions(t, 1)[0].Job
	theirs := uuid.NewV7().String()

	read := openRelay(t, f.s, "", client.TypeCompleted)
	for _, job := range []string{mine, theirs} {
		f.bunrei.Append(t, job, client.TypeQueued, queuedOn(integration.BunreiProfile, "filtered.json", item.SHA256), nil)
		f.bunrei.Started(t, job, 1, integration.StandardProfile())
	}
	f.bunrei.Completed(t, mine, integration.ManifestOf(t))
	f.bunrei.Completed(t, theirs, integration.ManifestOf(t))

	got := sequenceOf(read.until(t, jobEvent(theirs, client.TypeCompleted)), mine, theirs)
	want := []string{step(client.TypeCompleted, mine), step(client.TypeCompleted, theirs)}
	if !slices.Equal(got, want) {
		t.Errorf("a read of %s sent %v, want %v", client.TypeCompleted, got, want)
	}
}

func TestRelay_OrdersBothStreamsByTimeMikoshiFirstOnATie(t *testing.T) {
	f := startIngesting(t, integration.Options{})
	created := contexts.ContextCreated.Type()
	published := integration.Subscribe(t, created)
	item := f.postRecord(t, "ordered.json", `{"ordered":"`+t.Name()+`"}`)
	f.handled(t, item)
	job := f.submissions(t, 1)[0].Job
	c := f.s.Client()
	create := func(name string) (contexts.Context, event.Event) {
		made := createContext(t, c, explicit(contexts.Root, name))
		return made, published.AwaitType(t, created, made.ID)
	}

	a, _ := create("ordered a")
	b, _ := create("ordered b")
	f.bunrei.Append(t, job, client.TypeQueued, client.Queued{Profile: integration.BunreiProfile, Name: "ordered.json", MediaType: "application/json", Size: item.Size, SHA256: item.SHA256}, nil)
	f.bunrei.Started(t, job, 1, integration.StandardProfile())
	cc, atC := create("ordered c")
	f.bunrei.AppendAt(t, job, client.TypeWarning, atC.Time, nil, nil)
	d, _ := create("ordered d")

	read := openRelay(t, f.s, "", created, client.TypeQueued, client.TypeStarted, client.TypeWarning)
	got := sequenceOf(read.until(t, about(d.ID)), a.ID, b.ID, cc.ID, d.ID, job)
	want := []string{
		step(created, a.ID),
		step(created, b.ID),
		step(client.TypeQueued, job),
		step(client.TypeStarted, job),
		step(created, cc.ID),
		step(client.TypeWarning, job),
		step(created, d.ID),
	}
	if !slices.Equal(got, want) {
		t.Errorf("the read sent %v, want %v", got, want)
	}
}

func TestRelay_RefusesAnUnknownCursorOnEitherHalf(t *testing.T) {
	f := startIngesting(t, integration.Options{})
	created := contexts.ContextCreated.Type()
	ctx := createContext(t, f.s.Client(), explicit(contexts.Root, "cursored"))
	own := openRelay(t, f.s, "", created)
	at := own.await(t, ctx.ID)
	own.close()
	parts := strings.Split(at, ":")
	if len(parts) != 4 || parts[2] == "0" || parts[3] != "0" {
		t.Fatalf("a MIKOSHI-only read's cursor = %q, want <created>:<seq>:<BUNREI_JOBS created>:0", at)
	}
	info, err := integration.Broker(t).Info(t.Context())
	if err != nil {
		t.Fatalf("describe %s: %v", integration.EventStream, err)
	}
	jobsLast := f.bunrei.Append(t, uuid.NewV7().String(), client.TypeWarning, nil, nil).Sequence
	carried := mikoshiHalf(at) + ":" + parts[2] + ":" + strconv.FormatUint(jobsLast, 10)

	cases := map[string]string{
		"a malformed cursor":                 "not-a-cursor",
		"the MIKOSHI half alone":             mikoshiHalf(at),
		"a malformed BUNREI_JOBS half":       mikoshiHalf(at) + ":0:5",
		"MIKOSHI past its last sequence":     parts[0] + ":" + strconv.FormatUint(info.LastSequence+1_000_000, 10) + ":0:0",
		"BUNREI_JOBS past its last sequence": mikoshiHalf(at) + ":" + parts[2] + ":" + strconv.FormatUint(jobsLast+1, 10),
	}
	for name, last := range cases {
		unknownCursor(t, f.s, name, last)
		unknownCursor(t, f.s, name+" on a MIKOSHI-only read", last, created)
	}

	if code, p := relayStatus(t, f.s, carried, created); code != http.StatusOK {
		t.Fatalf("a MIKOSHI-only read after %s = %d %+v, want 200", carried, code, p)
	}
	integration.RecreateJobStream(t)
	unknownCursor(t, f.s, "a stale BUNREI_JOBS half on a MIKOSHI-only read", carried, created)
}

func TestRelay_WithIngestOffWritesTheBunreiHalfAsUnread(t *testing.T) {
	svc := integration.Start(t, integration.Options{})
	c := svc.Client()
	created := contexts.ContextCreated.Type()

	read := openRelay(t, svc, "", created)
	a := createContext(t, c, explicit(contexts.Root, "unread a"))
	atA := read.await(t, a.ID)
	read.close()
	b := createContext(t, c, explicit(contexts.Root, "unread b"))

	resumed := openRelay(t, svc, mikoshiHalf(atA)+":1700000000000000000:7", created)
	if id, e := resumed.next(t); e.Subject != b.ID || !strings.HasSuffix(id, ":0:0") || mikoshiHalf(id) == mikoshiHalf(atA) {
		t.Errorf("resumed: %s about %s, want an id after %s ending :0:0 about %s", id, e.Subject, atA, b.ID)
	}
}

func TestRelay_AnUnreadBunreiHalfReadsMikoshisJobsFromTheOldest(t *testing.T) {
	f := startIngesting(t, integration.Options{})
	created := contexts.ContextCreated.Type()
	ctx := createContext(t, f.s.Client(), explicit(contexts.Root, "before the jobs"))
	own := openRelay(t, f.s, "", created)
	at := own.await(t, ctx.ID)
	own.close()

	item := f.postRecord(t, "oldest.json", `{"oldest":"`+t.Name()+`"}`)
	f.handled(t, item)
	job := f.submissions(t, 1)[0].Job
	queued := f.bunrei.Append(t, job, client.TypeQueued, client.Queued{Profile: integration.BunreiProfile, Name: "oldest.json", MediaType: "application/json", Size: item.Size, SHA256: item.SHA256}, nil)
	started := f.bunrei.Started(t, job, 1, integration.StandardProfile())

	read := openRelay(t, f.s, mikoshiHalf(at)+":0:0", created, client.TypeQueued, client.TypeStarted)
	for _, want := range []messaging.Entry{queued, started} {
		id, e := read.next(t)
		if e.ID != want.Event.ID || mikoshiHalf(id) != mikoshiHalf(at) || !strings.HasSuffix(id, ":"+strconv.FormatUint(want.Sequence, 10)) {
			t.Errorf("read from %s:0:0: %s %s at %s, want %s (%s) at BUNREI_JOBS sequence %d", mikoshiHalf(at), e.Type, e.ID, id, want.Event.Type, want.Event.ID, want.Sequence)
		}
	}
}

func TestRelay_AReadPastMaxReadsIs503(t *testing.T) {
	svc := integration.Start(t, integration.Options{Env: []string{"MIKOSHI_EVENTS_MAX_READS=1"}})

	held := openRelay(t, svc, "")
	if code, p := relayStatus(t, svc, ""); code != http.StatusServiceUnavailable || p.Detail != events.ErrBusy.Error() {
		t.Errorf("a second read = %d %+v, want 503 %q", code, p, events.ErrBusy.Error())
	}
	held.close()
	processtest.WaitFor(t, "a read once the held one closed", func() bool {
		code, _ := relayStatus(t, svc, "")
		return code == http.StatusOK
	})
}

func TestRelay_AReadWhileTheBrokerIsUnreachableIs503(t *testing.T) {
	forwarder, env := integration.ForwardNATS(t)
	svc := integration.Start(t, integration.Options{Env: []string{env}})
	if code, p := relayStatus(t, svc, ""); code != http.StatusOK {
		t.Fatalf("a read through the forwarder = %d %+v, want 200", code, p)
	}

	forwarder.Sever()
	if code, p := relayStatus(t, svc, ""); code != http.StatusServiceUnavailable || p.Detail != events.ErrNotReady.Error() {
		t.Errorf("a read while the broker is unreachable = %d %+v, want 503 %q", code, p, events.ErrNotReady.Error())
	}

	forwarder.Restore(t)
	processtest.WaitFor(t, "a read once the broker is back", func() bool {
		code, _ := relayStatus(t, svc, "")
		return code == http.StatusOK
	})
}

func TestRelay_AnItemReadCarriesTheItemsItsContentsAndItsJobsEvents(t *testing.T) {
	f := startIngesting(t, integration.Options{})
	ended := integration.Subscribe(t, ingest.IngestEnded.Type())
	mine := f.postRecord(t, "mine.json", `{"mine":"`+t.Name()+`"}`)
	other := f.postRecord(t, "other.json", `{"other":"`+t.Name()+`"}`)
	f.handled(t, mine)
	f.handled(t, other)
	subs := f.submissions(t, 2)
	mineJob, otherJob := submissionOf(t, subs, mine).Job, submissionOf(t, subs, other).Job
	for _, it := range []struct {
		item items.Item
		job  string
	}{{other, otherJob}, {mine, mineJob}} {
		f.bunrei.Append(t, it.job, client.TypeQueued, queuedOn(integration.BunreiProfile, it.item.Name, it.item.SHA256), nil)
		f.bunrei.Started(t, it.job, 1, integration.StandardProfile())
		f.bunrei.Cancelled(t, it.job)
		ended.AwaitType(t, ingest.IngestEnded.Type(), it.item.SHA256)
	}

	read := openRelayQuery(t, f.s, processtest.Failsafe, url.Values{"item": {mine.ID}}, "")
	got := read.until(t, func(e event.Event) bool { return e.Type == ingest.IngestEnded.Type() && e.Subject == mine.SHA256 })
	want := []string{
		step(items.ItemCreated.Type(), mine.ID),
		step(client.TypeQueued, mineJob),
		step(client.TypeStarted, mineJob),
		step(client.TypeCancelled, mineJob),
		step(ingest.IngestEnded.Type(), mine.SHA256),
	}
	if seq := sequenceOf(got, mine.ID, mine.SHA256, mineJob); !slices.Equal(seq, want) {
		t.Errorf("a read of item %s sent %v, want %v", mine.ID, seq, want)
	}
	for _, r := range got {
		if subject := r.e.Subject; subject == other.ID || subject == other.SHA256 || subject == otherJob {
			t.Errorf("a read of item %s sent %s about %s, of the other item", mine.ID, r.e.Type, subject)
		}
	}
	if len(got) != len(want) {
		t.Errorf("a read of item %s sent %d events, want %d", mine.ID, len(got), len(want))
	}
	read.close()

	narrowed := openRelayQuery(t, f.s, processtest.Failsafe, url.Values{"item": {mine.ID}, "type": {items.ItemCreated.Type(), client.TypeCancelled}}, "")
	got = narrowed.until(t, jobEvent(mineJob, client.TypeCancelled))
	want = []string{step(items.ItemCreated.Type(), mine.ID), step(client.TypeCancelled, mineJob)}
	if seq := sequenceOf(got, mine.ID, mineJob); !slices.Equal(seq, want) || len(got) != len(want) {
		t.Errorf("a read of item %s narrowed by type sent %v, want %v", mine.ID, seq, want)
	}
}

func TestRelay_RefusesAnUnknownOrMalformedItem(t *testing.T) {
	svc := integration.Start(t, integration.Options{})
	if code, p := relayQueryStatus(t, svc, url.Values{"item": {"not-a-uuid"}}, ""); code != http.StatusBadRequest || p.Type == events.ProblemUnknownCursor {
		t.Errorf("a malformed item: GET /api/events = %d %+v, want the plain 400", code, p)
	}
	if code, p := relayQueryStatus(t, svc, url.Values{"item": {uuid.NewV7().String()}}, ""); code != http.StatusNotFound || p.Detail != events.ErrItemNotFound.Error() {
		t.Errorf("an unknown item: GET /api/events = %d %+v, want 404 %q", code, p, events.ErrItemNotFound.Error())
	}
}

func TestRelay_StartAtTheEndReadsOnlyWhatIsStoredAfterTheReadOpens(t *testing.T) {
	svc := integration.Start(t, integration.Options{})
	c := svc.Client()
	created := contexts.ContextCreated.Type()
	atEnd := url.Values{"type": {created}, "start": {events.StartEnd}}

	read := openRelay(t, svc, "", created)
	a := createContext(t, c, explicit(contexts.Root, "before the end a"))
	atA := read.await(t, a.ID)
	b := createContext(t, c, explicit(contexts.Root, "before the end b"))
	read.await(t, b.ID)
	read.close()

	live := openRelayQuery(t, svc, processtest.Failsafe, atEnd, "")
	d := createContext(t, c, explicit(contexts.Root, "after the end"))
	if _, e := live.next(t); e.Subject != d.ID {
		t.Errorf("a read from the end sent %s about %s first, want the one about %s, created after it opened", e.Type, e.Subject, d.ID)
	}

	resumed := openRelayQuery(t, svc, processtest.Failsafe, atEnd, atA)
	if _, e := resumed.next(t); e.Subject != b.ID {
		t.Errorf("a read from the end resumed after %s sent %s about %s first, want the one about %s", atA, e.Type, e.Subject, b.ID)
	}

	for _, start := range []string{"begin", ""} {
		if code, p := relayQueryStatus(t, svc, url.Values{"start": {start}}, ""); code != http.StatusBadRequest || p.Type == events.ProblemUnknownCursor {
			t.Errorf("start %q: GET /api/events = %d %+v, want the plain 400", start, code, p)
		}
	}
}
