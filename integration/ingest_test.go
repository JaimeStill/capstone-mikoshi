//go:build integration

package integration_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-core/process/processtest"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/go-web-sdk/webtest"
	"github.com/standards-lab/sqlate/postgres/pgtest"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/ingest"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
	"github.com/JaimeStill/capstone-mikoshi/integration"
)

type ingestFixture struct {
	s       *integration.Service
	bunrei  *integration.Bunrei
	db      *pgtest.Database
	created *integration.Stream
}

func startIngesting(t *testing.T, opts integration.Options) ingestFixture {
	t.Helper()
	if opts.Database == nil {
		opts.Database = integration.Database(t)
	}
	f := ingestFixture{bunrei: integration.FakeBunrei(t), db: opts.Database}
	opts.Env = append(opts.Env, f.bunrei.Env())
	f.s = integration.Start(t, opts)
	f.created = integration.Subscribe(t, items.ItemCreated.Type())
	return f
}

func (f ingestFixture) postRecord(t *testing.T, name, body string) items.Item {
	t.Helper()
	return webtest.Decode[items.Item](t, f.s.Client().Post(t, "/api/items", body, recordName(name)), http.StatusCreated)
}

func (f ingestFixture) handled(t *testing.T, item items.Item) event.Event {
	t.Helper()
	e := f.created.AwaitType(t, items.ItemCreated.Type(), item.ID)
	processtest.WaitFor(t, "the ingest consumer's claim of "+e.ID, func() bool {
		return countRows(t, f.db, "SELECT COUNT(*) FROM messaging_inbox WHERE consumer = 'ingest' AND id = $1", e.ID) == 1
	})
	return e
}

func (f ingestFixture) submissions(t *testing.T, n int) []integration.Submission {
	t.Helper()
	var got []integration.Submission
	processtest.WaitFor(t, fmt.Sprintf("%d submissions", n), func() bool {
		got = f.bunrei.Submissions()
		return len(got) >= n
	})
	if len(got) != n {
		t.Fatalf("submissions = %+v, want %d", got, n)
	}
	return got
}

func (f ingestFixture) read(t *testing.T, id string) items.Item {
	t.Helper()
	return webtest.Decode[items.Item](t, f.s.Client().Get(t, "/api/items/"+id), http.StatusOK)
}

func (f ingestFixture) records(t *testing.T, digest, state, job string) int {
	t.Helper()
	return countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND profile = $2 AND state = $3 AND job_id = $4 AND error IS NULL",
		digest, integration.BunreiProfile, state, job)
}

func submissionOf(t *testing.T, subs []integration.Submission, item items.Item) integration.Submission {
	t.Helper()
	for _, s := range subs {
		if s.SHA256 == item.SHA256 {
			return s
		}
	}
	t.Fatalf("submissions = %+v, want one of %s's content %s", subs, item.Name, item.SHA256)
	return integration.Submission{}
}

func TestIngest_EachItemTypeSubmitsItsContentOnce(t *testing.T) {
	answer := "The ledger closes on " + t.Name() + "."
	endpoint := agentEndpoint(t, textReply(t, answer))
	f := startIngesting(t, agentOptions(integration.Database(t), endpoint))
	c := f.s.Client()

	file := uploadFile(t, f.s, nil, 0, "ledger.pdf", "application/pdf", pdfOf(4096, t.Name()))
	record := f.postRecord(t, "ledger.json", `{"ledger":"`+t.Name()+`"}`)
	shelf := createContext(t, c, explicit(contexts.Root, "ingest-shelf"))
	session := createSession(t, c, shelf.ID)
	if _, err := openStream(t, t.Context(), f.s, messagesOf(shelf.ID, session.ID), "when does the ledger close?").rest(); err != nil {
		t.Fatalf("the answer's stream: %v", err)
	}
	analysis := webtest.Decode[items.Item](t, c.Post(t, analysesOf(shelf.ID, session.ID), chat.SaveAnswer{Seq: 1}), http.StatusCreated)

	for _, item := range []items.Item{file, record, analysis} {
		f.handled(t, item)
	}
	subs := f.submissions(t, 3)
	for _, item := range []items.Item{file, record, analysis} {
		s := submissionOf(t, subs, item)
		if s.Via != "submit" || s.ID != ingest.SubmissionID(item.SHA256, integration.BunreiProfile, 0) || s.Profile != integration.BunreiProfile ||
			s.Name != item.Name || s.MediaType != item.MediaType || s.Size != item.Size || s.Extract {
			t.Errorf("%s's submission = %+v, want one Submit of its content under %s and its content's ID, with no extraction",
				item.Type, s, integration.BunreiProfile)
		}
		if n := f.records(t, item.SHA256, "pending", s.Job); n != 1 {
			t.Errorf("%s's ingest records pending on job %s = %d, want 1", item.Type, s.Job, n)
		}
		if got := f.read(t, item.ID); got.Ingest != "pending" {
			t.Errorf("%s reads ingest %q, want pending", item.Type, got.Ingest)
		}
	}
}

func TestIngest_ItemsOverOneContentSubmitItOnce(t *testing.T) {
	f := startIngesting(t, integration.Options{})
	body := `{"shared":"` + t.Name() + `"}`

	first := f.postRecord(t, "first.json", body)
	second := f.postRecord(t, "second.json", body)
	f.handled(t, first)
	f.handled(t, second)
	third := uploadFile(t, f.s, nil, 0, "third.json", "application/json", []byte(body))
	f.handled(t, third)

	if first.SHA256 != second.SHA256 || first.SHA256 != third.SHA256 {
		t.Fatalf("digests = %s, %s, %s, want one content", first.SHA256, second.SHA256, third.SHA256)
	}
	s := f.submissions(t, 1)[0]
	if s.SHA256 != first.SHA256 || s.Name != "first.json" {
		t.Errorf("submission = %+v, want the first item's", s)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1", first.SHA256); n != 1 {
		t.Errorf("ingest records = %d, want one for the content", n)
	}
}

func TestIngest_LargeContentGoesThroughTheUpload(t *testing.T) {
	f := startIngesting(t, integration.Options{})
	content := pdfOf(ingest.SubmitLimit+4096, t.Name())

	file := uploadFile(t, f.s, nil, 0, "large.pdf", "application/pdf", content)
	f.handled(t, file)

	s := f.submissions(t, 1)[0]
	if s.Via != "upload" || s.SHA256 != hexDigest(content) || s.Size != int64(len(content)) || s.Name != "large.pdf" ||
		s.MediaType != "application/pdf" || s.Profile != integration.BunreiProfile || s.Extract {
		t.Errorf("submission = %+v, want the whole content uploaded and completed under %s with no extraction", s, integration.BunreiProfile)
	}
	if n := f.records(t, file.SHA256, "pending", s.Job); n != 1 {
		t.Errorf("ingest records pending on job %s = %d, want 1", s.Job, n)
	}
}

func (f ingestFixture) exec(t *testing.T, statements ...string) {
	t.Helper()
	for _, q := range statements {
		if _, err := f.db.Pool.ExecContext(t.Context(), q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
}

func (f ingestFixture) outcome(t *testing.T, e event.Event, outcome string) {
	t.Helper()
	f.s.Await(t, "the "+outcome+" outcome of "+e.ID, func() bool {
		for line := range strings.Lines(f.s.Output()) {
			if strings.Contains(line, "event="+e.ID) && strings.Contains(line, "outcome="+outcome) {
				return true
			}
		}
		return false
	})
}

func TestIngest_ALargeSubmissionRolledBackAfterCompleteUploadCompletesTheSameUploadAgain(t *testing.T) {
	f := startIngesting(t, integration.Options{})
	f.exec(t,
		`CREATE FUNCTION refuse_ingest() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'the record is refused'; END $$`,
		`CREATE TRIGGER refuse_ingest BEFORE INSERT ON ingest FOR EACH ROW EXECUTE FUNCTION refuse_ingest()`)
	content := pdfOf(ingest.SubmitLimit+4096, t.Name())

	file := uploadFile(t, f.s, nil, 0, "large.pdf", "application/pdf", content)
	e := f.created.AwaitType(t, items.ItemCreated.Type(), file.ID)
	f.outcome(t, e, "retried")
	first := f.submissions(t, 1)[0]
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1", file.SHA256); n != 0 {
		t.Fatalf("ingest records after the rollback = %d, want none", n)
	}

	f.exec(t, `DROP TRIGGER refuse_ingest ON ingest`)
	integration.Redeliver(t, e)
	f.handled(t, file)

	subs := f.submissions(t, 2)
	uploads := f.bunrei.Uploads()
	if len(uploads) != 1 {
		t.Fatalf("completed uploads = %v, want the content uploaded once", uploads)
	}
	for _, s := range subs {
		if s.Via != "upload" || s.Upload != uploads[0] || s.Job != first.Job || s.SHA256 != file.SHA256 {
			t.Errorf("submission = %+v, want CompleteUpload of upload %s answering job %s", s, uploads[0], first.Job)
		}
	}
	if n := f.records(t, file.SHA256, "pending", first.Job); n != 1 {
		t.Errorf("ingest records pending on job %s = %d, want 1", first.Job, n)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest_upload WHERE sha256 = $1", file.SHA256); n != 0 {
		t.Errorf("kept uploads after the record = %d, want none", n)
	}
}

func TestIngest_ARedeliveredItemCreatedSubmitsNothingNew(t *testing.T) {
	f := startIngesting(t, integration.Options{})
	record := f.postRecord(t, "once.json", `{"once":"`+t.Name()+`"}`)
	e := f.handled(t, record)
	f.submissions(t, 1)

	integration.Redeliver(t, e)
	f.outcome(t, e, "repeat")

	if got := f.bunrei.Submissions(); len(got) != 1 {
		t.Errorf("submissions = %+v, want the first alone", got)
	}
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM messaging_inbox WHERE consumer = 'ingest' AND id = $1", e.ID); n != 1 {
		t.Errorf("inbox rows for %s = %d, want the one claim", e.ID, n)
	}
}

func TestIngest_ItemReadsCarryTheContentsIngestState(t *testing.T) {
	f := startIngesting(t, integration.Options{})
	c := f.s.Client()
	record := f.postRecord(t, "state.json", `{"state":"`+t.Name()+`"}`)
	f.handled(t, record)
	f.submissions(t, 1)
	shelf := createContext(t, c, explicit(contexts.Root, "ingest-states"))
	c.Put(t, referencePath(shelf.ID, record.ID), nil).Expect(t, http.StatusNoContent)

	if got := f.read(t, record.ID); got.Ingest != "pending" {
		t.Errorf("read ingest = %q, want pending while the job waits", got.Ingest)
	}
	if _, err := f.db.Pool.ExecContext(t.Context(), "UPDATE ingest SET state = 'running' WHERE sha256 = $1", record.SHA256); err != nil {
		t.Fatal(err)
	}

	if got := f.read(t, record.ID); got.Ingest != "running" {
		t.Errorf("read ingest = %q, want the record's running", got.Ingest)
	}
	for _, path := range []string{"/api/items", "/api/contexts/" + shelf.ID + "/items"} {
		page := webtest.Decode[web.Page[items.Item]](t, c.Get(t, path), http.StatusOK)
		found := false
		for _, item := range page.Items {
			if item.ID == record.ID {
				found = item.Ingest == "running"
			}
			if item.Ingest == "" {
				t.Errorf("%s: item %s carries no ingest", path, item.ID)
			}
		}
		if !found {
			t.Errorf("%s = %+v, want the record reading running", path, page.Items)
		}
	}
	if body := string(c.Get(t, "/api/items/"+record.ID).Expect(t, http.StatusOK).Body); !strings.Contains(body, `"ingest":"running"`) {
		t.Errorf("read body = %s, want its ingest on the wire", body)
	}
}

func TestIngest_ARefusedSubmissionFailsAndIsNeverResubmitted(t *testing.T) {
	f := startIngesting(t, integration.Options{Env: []string{"MIKOSHI_INGEST_PROFILE=unserved@v1"}})
	body := `{"refused":"` + t.Name() + `"}`
	first := f.postRecord(t, "refused.json", body)
	f.handled(t, first)
	f.submissions(t, 1)

	second := f.postRecord(t, "again.json", body)
	f.handled(t, second)

	if got := f.bunrei.Submissions(); len(got) != 1 || got[0].Job != "" || got[0].Profile != "unserved@v1" {
		t.Errorf("submissions = %+v, want the one refused", got)
	}
	if got := f.read(t, second.ID); got.Ingest != "failed" {
		t.Errorf("read ingest = %q, want failed", got.Ingest)
	}
	n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest WHERE sha256 = $1 AND profile = 'unserved@v1' AND state = 'failed' AND job_id IS NULL AND error LIKE '%unknown-profile%'",
		first.SHA256)
	if n != 1 {
		t.Errorf("failed records with the refusal = %d, want 1", n)
	}
}

func TestIngest_OffSubmitsNothingAndReadsPending(t *testing.T) {
	db := integration.Database(t)
	s := integration.Start(t, integration.Options{Database: db})
	created := integration.Subscribe(t, items.ItemCreated.Type())
	record := webtest.Decode[items.Item](t, s.Client().Post(t, "/api/items", `{"off":"`+t.Name()+`"}`, recordName("off.json")), http.StatusCreated)
	created.AwaitType(t, items.ItemCreated.Type(), record.ID)

	if !strings.Contains(s.Output(), "ingest is off") {
		t.Errorf("output = %s, want word that ingest is off", s.Output())
	}
	if got := webtest.Decode[items.Item](t, s.Client().Get(t, "/api/items/"+record.ID), http.StatusOK); got.Ingest != "pending" {
		t.Errorf("read ingest = %q, want pending", got.Ingest)
	}
	if n := countRows(t, db, "SELECT COUNT(*) FROM ingest"); n != 0 {
		t.Errorf("ingest records = %d, want none", n)
	}
	if n := countRows(t, db, "SELECT COUNT(*) FROM messaging_inbox WHERE consumer = 'ingest'"); n != 0 {
		t.Errorf("ingest claims = %d, want none", n)
	}
}

func TestIngest_AResetClearsTheIngestState(t *testing.T) {
	f := startIngesting(t, integration.Options{})
	c := f.s.Client()
	body := `{"reset":"` + t.Name() + `"}`
	before := f.postRecord(t, "reset.json", body)
	f.handled(t, before)
	f.submissions(t, 1)

	c.Post(t, "/admin/database/state", `{"state":"empty","confirm":true}`).Expect(t, http.StatusOK)
	if n := countRows(t, f.db, "SELECT COUNT(*) FROM ingest"); n != 0 {
		t.Errorf("ingest records after the reset = %d, want none", n)
	}

	after := f.postRecord(t, "reset.json", body)
	f.handled(t, after)
	subs := f.submissions(t, 2)
	if subs[1].ID != subs[0].ID || subs[1].Job != subs[0].Job {
		t.Errorf("submissions = %+v, want the content submitted again under the same ID, Bunrei answering its first job", subs)
	}
	if n := f.records(t, after.SHA256, "pending", subs[1].Job); n != 1 {
		t.Errorf("ingest records after the resubmission = %d, want 1", n)
	}
}

func TestIngest_InvalidConfigurationRefusesStartup(t *testing.T) {
	cases := map[string]struct {
		env  string
		want string
	}{
		"an unversioned profile": {"MIKOSHI_INGEST_PROFILE=standard", "ingest: profile"},
		"no followers":           {"MIKOSHI_INGEST_FOLLOWERS=0", "ingest: followers"},
		"a negative backoff":     {"MIKOSHI_INGEST_BACKOFF=1s,-1s", "ingest: backoff"},
		"a relative base URL":    {"MIKOSHI_BUNREI_BASE_URL=bunrei/api", "bunrei: base_url"},
		"owning Bunrei's stream": {"MIKOSHI_BUNREI_NATS_OWNER=true", "bunrei: nats: owner"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			r := integration.Run(t, integration.Options{Env: []string{tc.env}})
			if r.Code == 0 {
				t.Errorf("exit = 0, want nonzero")
			}
			if !strings.HasPrefix(r.Stderr, "config load failed: ") || !strings.Contains(r.Stderr, tc.want) {
				t.Errorf("stderr = %q, want a config load failure naming %s", r.Stderr, tc.want)
			}
		})
	}
}
