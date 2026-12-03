package config_test

import (
	"strings"
	"testing"

	"github.com/JaimeStill/capstone-mikoshi/internal/config"
	"github.com/JaimeStill/capstone-mikoshi/internal/config/configtest"
)

func TestEvents_FinalizeDefaults(t *testing.T) {
	cfg := configtest.Minimal()
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	if got := *cfg.Events.MaxReads; got != 128 {
		t.Errorf("Events.MaxReads = %d, want 128", got)
	}
	if cfg.Events.Env != (config.EventsEnv{}) {
		t.Errorf("Events.Env = %+v, want empty under the empty prefix", cfg.Events.Env)
	}
}

func TestEvents_MergeOverlaysSetFields(t *testing.T) {
	base := &config.Config{}
	base.Events.MaxReads = new(8)
	base.Merge(&config.Config{})
	if got := *base.Events.MaxReads; got != 8 {
		t.Errorf("Events.MaxReads = %d, want 8 under an overlay that sets none", got)
	}
	overlay := &config.Config{}
	overlay.Events.MaxReads = new(16)
	base.Merge(overlay)
	if got := *base.Events.MaxReads; got != 16 {
		t.Errorf("Events.MaxReads = %d, want 16", got)
	}
}

func TestEvents_FinalizeEnvOverride(t *testing.T) {
	t.Setenv("MIKOSHI_EVENTS_MAX_READS", "256")
	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	if got := *cfg.Events.MaxReads; got != 256 {
		t.Errorf("Events.MaxReads = %d, want 256", got)
	}
	if want := (config.EventsEnv{MaxReads: "MIKOSHI_EVENTS_MAX_READS"}); cfg.Events.Env != want {
		t.Errorf("Events.Env = %+v, want %+v", cfg.Events.Env, want)
	}
}

func TestEvents_FinalizeRejectsInvalidPolicy(t *testing.T) {
	for value, want := range map[string]string{
		"0":    "events: max_reads must be positive",
		"-1":   "events: max_reads must be positive",
		"many": "MIKOSHI_EVENTS_MAX_READS",
	} {
		t.Run(value, func(t *testing.T) {
			t.Setenv("MIKOSHI_EVENTS_MAX_READS", value)
			err := configtest.Minimal().Finalize("mikoshi")
			if err == nil || !strings.Contains(err.Error(), want) {
				t.Errorf("Finalize = %v, want an error naming %q", err, want)
			}
		})
	}
}
