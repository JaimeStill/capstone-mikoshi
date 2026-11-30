package app_test

import (
	"bytes"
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
	if m := sys.Get(n.IngestSubmitter); len(m) != 1 {
		t.Errorf("ingest submitter = %d members, want the one consumer", len(m))
	}
	if strings.Contains(log.String(), "ingest is off") {
		t.Errorf("log = %q, want no word that ingest is off", log.String())
	}
}
