package app_test

import (
	"bytes"
	"io"
	"strings"
	"testing"

	"github.com/JaimeStill/capstone-mikoshi/internal/app"
	"github.com/JaimeStill/capstone-mikoshi/internal/config/configtest"
)

func TestGraph_IngestOffWithoutABunreiBaseURL(t *testing.T) {
	var log bytes.Buffer
	a := app.New(configtest.Config(t), &log)
	n := a.Nodes()
	sys, err := a.Graph().Build(n.IngestSubmitter)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	if c := sys.Get(n.Bunrei); c != nil {
		t.Errorf("bunrei = %v, want no client", c)
	}
	if svc := sys.Get(n.Ingest); svc != nil {
		t.Errorf("ingest = %v, want no service", svc)
	}
	if m := sys.Get(n.IngestSubmitter); len(m) != 0 {
		t.Errorf("ingest submitter = %d members, want none", len(m))
	}
	fsys, err := a.Graph().Build(n.IngestFollowers)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	if m := fsys.Get(n.IngestFollowers); len(m) != 0 {
		t.Errorf("ingest followers = %d members, want none", len(m))
	}
	esys, err := a.Graph().Build(n.IngestExhauster)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	if m := esys.Get(n.IngestExhauster); len(m) != 0 {
		t.Errorf("ingest exhauster = %d members, want none", len(m))
	}
	if !strings.Contains(log.String(), "ingest is off") {
		t.Errorf("log = %q, want it to say ingest is off", log.String())
	}
}

func TestGraph_IngestSubmitterConsumesWithABunreiBaseURL(t *testing.T) {
	cfg := configtest.Config(t)
	cfg.Bunrei.BaseURL = "http://127.0.0.1:1/api"
	var log bytes.Buffer
	a := app.New(cfg, &log)
	n := a.Nodes()
	sys, err := a.Graph().Build(n.IngestSubmitter)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	if sys.Get(n.Bunrei) == nil || sys.Get(n.Ingest) == nil {
		t.Fatalf("bunrei = %v, ingest = %v, want both built", sys.Get(n.Bunrei), sys.Get(n.Ingest))
	}
	if m := sys.Get(n.IngestSubmitter); len(m) != 2 {
		t.Errorf("ingest submitter = %d members, want the item.created and the retried consumers", len(m))
	}
	if strings.Contains(log.String(), "ingest is off") {
		t.Errorf("log = %q, want no word that ingest is off", log.String())
	}
}

func TestGraph_IngestFollowersRunTheConfiguredCountWithABunreiBaseURL(t *testing.T) {
	cfg := configtest.Config(t)
	cfg.Bunrei.BaseURL = "http://127.0.0.1:1/api"
	cfg.Ingest.Followers = new(3)
	a := app.New(cfg, io.Discard)
	n := a.Nodes()
	sys, err := a.Graph().Build(n.IngestFollowers)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	if sys.Get(n.BunreiJobs) == nil || sys.Get(n.IngestQueue) == nil {
		t.Fatalf("bunrei jobs = %v, ingest queue = %v, want both built", sys.Get(n.BunreiJobs), sys.Get(n.IngestQueue))
	}
	if m := sys.Get(n.IngestFollowers); len(m) != 3 {
		t.Errorf("ingest followers = %d members, want the configured 3", len(m))
	}
}

func TestGraph_IngestExhausterRunsOneDeadLetterWorkerWithABunreiBaseURL(t *testing.T) {
	cfg := configtest.Config(t)
	cfg.Bunrei.BaseURL = "http://127.0.0.1:1/api"
	a := app.New(cfg, io.Discard)
	n := a.Nodes()
	sys, err := a.Graph().Build(n.IngestExhauster)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	if m := sys.Get(n.IngestExhauster); len(m) != 1 {
		t.Errorf("ingest exhauster = %d members, want one dead-letter worker", len(m))
	}
}
