package config_test

import (
	"strings"
	"testing"

	"github.com/JaimeStill/capstone-mikoshi/internal/config"
	"github.com/JaimeStill/capstone-mikoshi/internal/config/configtest"
)

func TestSearch_FinalizeDefaults(t *testing.T) {
	cfg := configtest.Minimal()
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	s := cfg.Search
	got := [5]int{*s.RRFK, *s.Candidates, *s.EFSearch, *s.DefaultSize, *s.MaxSize}
	if want := [5]int{60, 100, 100, 20, 100}; got != want {
		t.Errorf("rrf_k, candidates, ef_search, default_size, max_size = %v, want %v", got, want)
	}
	if s.IterativeScan != "relaxed_order" {
		t.Errorf("IterativeScan = %q, want relaxed_order", s.IterativeScan)
	}
	if s.Env != (config.SearchEnv{}) {
		t.Errorf("Search.Env = %+v, want empty under the empty prefix", s.Env)
	}
}

func TestSearch_MergeOverlaysSetFields(t *testing.T) {
	base := &config.Config{}
	base.Search.RRFK = new(30)
	base.Search.Candidates = new(200)
	base.Search.IterativeScan = "off"

	overlay := &config.Config{}
	overlay.Search.Candidates = new(300)
	overlay.Search.IterativeScan = "strict_order"

	base.Merge(overlay)

	if got := *base.Search.Candidates; got != 300 {
		t.Errorf("Search.Candidates = %d, want 300", got)
	}
	if got := *base.Search.RRFK; got != 30 {
		t.Errorf("Search.RRFK = %d, want 30", got)
	}
	if got := base.Search.IterativeScan; got != "strict_order" {
		t.Errorf("Search.IterativeScan = %q, want strict_order", got)
	}
}

func TestSearch_FinalizeEnvOverrides(t *testing.T) {
	t.Setenv("MIKOSHI_SEARCH_RRF_K", "10")
	t.Setenv("MIKOSHI_SEARCH_CANDIDATES", "200")
	t.Setenv("MIKOSHI_SEARCH_EF_SEARCH", "400")
	t.Setenv("MIKOSHI_SEARCH_ITERATIVE_SCAN", "strict_order")
	t.Setenv("MIKOSHI_SEARCH_DEFAULT_SIZE", "50")
	t.Setenv("MIKOSHI_SEARCH_MAX_SIZE", "150")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	s := cfg.Search
	got := [5]int{*s.RRFK, *s.Candidates, *s.EFSearch, *s.DefaultSize, *s.MaxSize}
	if want := [5]int{10, 200, 400, 50, 150}; got != want {
		t.Errorf("rrf_k, candidates, ef_search, default_size, max_size = %v, want %v", got, want)
	}
	if s.IterativeScan != "strict_order" {
		t.Errorf("IterativeScan = %q, want strict_order", s.IterativeScan)
	}
	want := config.SearchEnv{
		RRFK:          "MIKOSHI_SEARCH_RRF_K",
		Candidates:    "MIKOSHI_SEARCH_CANDIDATES",
		EFSearch:      "MIKOSHI_SEARCH_EF_SEARCH",
		IterativeScan: "MIKOSHI_SEARCH_ITERATIVE_SCAN",
		DefaultSize:   "MIKOSHI_SEARCH_DEFAULT_SIZE",
		MaxSize:       "MIKOSHI_SEARCH_MAX_SIZE",
	}
	if s.Env != want {
		t.Errorf("Search.Env = %+v, want %+v", s.Env, want)
	}
}

func TestSearch_FinalizeAcceptsEachIterativeScan(t *testing.T) {
	for _, scan := range []string{"off", "strict_order", "relaxed_order"} {
		t.Run(scan, func(t *testing.T) {
			t.Setenv("MIKOSHI_SEARCH_ITERATIVE_SCAN", scan)

			cfg := configtest.Minimal()
			if err := cfg.Finalize("mikoshi"); err != nil {
				t.Fatalf("Finalize: %v", err)
			}
			if cfg.Search.IterativeScan != scan {
				t.Errorf("IterativeScan = %q, want %q", cfg.Search.IterativeScan, scan)
			}
		})
	}
}

func TestSearch_FinalizeRejectsInvalidPolicy(t *testing.T) {
	cases := map[string]struct {
		env  map[string]string
		want string
	}{
		"rrf_k zero":                 {map[string]string{"RRF_K": "0"}, "rrf_k must be positive"},
		"rrf_k not a number":         {map[string]string{"RRF_K": "sixty"}, "MIKOSHI_SEARCH_RRF_K"},
		"candidates negative":        {map[string]string{"CANDIDATES": "-1"}, "candidates must be positive"},
		"ef_search zero":             {map[string]string{"EF_SEARCH": "0"}, "ef_search must be positive"},
		"default_size zero":          {map[string]string{"DEFAULT_SIZE": "0"}, "default_size must be positive"},
		"max_size negative":          {map[string]string{"MAX_SIZE": "-5"}, "max_size must be positive"},
		"default above max":          {map[string]string{"DEFAULT_SIZE": "30", "MAX_SIZE": "25"}, "default_size must be at most max_size"},
		"max above candidates":       {map[string]string{"MAX_SIZE": "150"}, "max_size must be at most candidates"},
		"ef_search below candidates": {map[string]string{"EF_SEARCH": "99"}, "ef_search must be at least candidates"},
		"ef_search above pgvector":   {map[string]string{"CANDIDATES": "1000", "EF_SEARCH": "1001"}, "ef_search must be at most 1000"},
		"iterative_scan unknown":     {map[string]string{"ITERATIVE_SCAN": "loose"}, "iterative_scan must be one of"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			for k, v := range tc.env {
				t.Setenv("MIKOSHI_SEARCH_"+k, v)
			}

			cfg := configtest.Minimal()
			err := cfg.Finalize("mikoshi")
			if err == nil {
				t.Fatal("Finalize accepted an invalid search policy")
			}
			if !strings.Contains(err.Error(), "search:") || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("error = %v, want the search block wrap naming %s", err, tc.want)
			}
		})
	}
}
