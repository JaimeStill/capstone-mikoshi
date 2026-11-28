package config

import (
	"fmt"
	"os"
	"slices"
	"strconv"

	libconfig "github.com/standards-lab/go-core/config"
)

const (
	defaultSearchRRFK          = 60
	defaultSearchCandidates    = 100
	defaultSearchEFSearch      = 100
	defaultSearchIterativeScan = "relaxed_order"
	defaultSearchDefaultSize   = 20
	defaultSearchMaxSize       = 100
	maxSearchEFSearch          = 1000
)

var searchIterativeScans = []string{"off", "strict_order", "relaxed_order"}

// SearchConfig is the service-owned hybrid search policy: the reciprocal
// rank fusion constant, the candidates each ranking contributes to the
// fusion, pgvector's hnsw.ef_search and hnsw.iterative_scan for the
// nearest-neighbour ranking, and the number of hits a search returns when
// it asks for none and the most it may ask for. It is fixed at startup.
// Pointer fields distinguish unset from zero.
type SearchConfig struct {
	RRFK          *int   `json:"rrf_k"`
	Candidates    *int   `json:"candidates"`
	EFSearch      *int   `json:"ef_search"`
	IterativeScan string `json:"iterative_scan"`
	DefaultSize   *int   `json:"default_size"`
	MaxSize       *int   `json:"max_size"`
	// Env records the environment-variable names Finalize composed and read.
	Env SearchEnv `json:"-"`
}

// SearchEnv holds the environment-variable names of the search block.
type SearchEnv struct {
	RRFK          string
	Candidates    string
	EFSearch      string
	IterativeScan string
	DefaultSize   string
	MaxSize       string
}

// Merge overlays src's set fields onto the receiver.
func (c *SearchConfig) Merge(src *SearchConfig) {
	if src == nil {
		return
	}
	mergePtr(&c.RRFK, src.RRFK)
	mergePtr(&c.Candidates, src.Candidates)
	mergePtr(&c.EFSearch, src.EFSearch)
	if src.IterativeScan != "" {
		c.IterativeScan = src.IterativeScan
	}
	mergePtr(&c.DefaultSize, src.DefaultSize)
	mergePtr(&c.MaxSize, src.MaxSize)
}

// Finalize applies the defaults, an RRF constant of 60, 100 candidates per
// ranking, an ef_search of 100, the relaxed_order iterative scan, and 20
// hits by default and 100 at most, reads the block's environment
// overrides, and validates: every number positive, the default size at
// most the maximum, the maximum at most the candidates, ef_search at least
// the candidates and at most pgvector's 1000, and the iterative scan one
// of off, strict_order, or relaxed_order. An empty prefix composes empty
// names, which disable the overrides.
func (c *SearchConfig) Finalize(envPrefix string) error {
	c.applyDefaults()
	c.Env = SearchEnv{
		RRFK:          libconfig.EnvName(envPrefix, "search_rrf_k"),
		Candidates:    libconfig.EnvName(envPrefix, "search_candidates"),
		EFSearch:      libconfig.EnvName(envPrefix, "search_ef_search"),
		IterativeScan: libconfig.EnvName(envPrefix, "search_iterative_scan"),
		DefaultSize:   libconfig.EnvName(envPrefix, "search_default_size"),
		MaxSize:       libconfig.EnvName(envPrefix, "search_max_size"),
	}
	if err := c.applyEnv(); err != nil {
		return err
	}
	return c.validate()
}

func (c *SearchConfig) applyDefaults() {
	if c.RRFK == nil {
		c.RRFK = new(defaultSearchRRFK)
	}
	if c.Candidates == nil {
		c.Candidates = new(defaultSearchCandidates)
	}
	if c.EFSearch == nil {
		c.EFSearch = new(defaultSearchEFSearch)
	}
	if c.IterativeScan == "" {
		c.IterativeScan = defaultSearchIterativeScan
	}
	if c.DefaultSize == nil {
		c.DefaultSize = new(defaultSearchDefaultSize)
	}
	if c.MaxSize == nil {
		c.MaxSize = new(defaultSearchMaxSize)
	}
}

func (c *SearchConfig) applyEnv() error {
	for _, f := range []struct {
		dest **int
		name string
	}{
		{&c.RRFK, c.Env.RRFK},
		{&c.Candidates, c.Env.Candidates},
		{&c.EFSearch, c.Env.EFSearch},
		{&c.DefaultSize, c.Env.DefaultSize},
		{&c.MaxSize, c.Env.MaxSize},
	} {
		if err := libconfig.SetFromEnv(f.dest, f.name, strconv.Atoi); err != nil {
			return err
		}
	}
	if v := os.Getenv(c.Env.IterativeScan); v != "" {
		c.IterativeScan = v
	}
	return nil
}

func (c *SearchConfig) validate() error {
	for _, f := range []struct {
		name  string
		value int
	}{
		{"rrf_k", *c.RRFK},
		{"candidates", *c.Candidates},
		{"ef_search", *c.EFSearch},
		{"default_size", *c.DefaultSize},
		{"max_size", *c.MaxSize},
	} {
		if f.value < 1 {
			return fmt.Errorf("%s must be positive, got %d", f.name, f.value)
		}
	}
	if *c.DefaultSize > *c.MaxSize {
		return fmt.Errorf("default_size must be at most max_size (%d), got %d", *c.MaxSize, *c.DefaultSize)
	}
	if *c.MaxSize > *c.Candidates {
		return fmt.Errorf("max_size must be at most candidates (%d), got %d", *c.Candidates, *c.MaxSize)
	}
	if *c.EFSearch < *c.Candidates {
		return fmt.Errorf("ef_search must be at least candidates (%d), got %d", *c.Candidates, *c.EFSearch)
	}
	if *c.EFSearch > maxSearchEFSearch {
		return fmt.Errorf("ef_search must be at most %d, got %d", maxSearchEFSearch, *c.EFSearch)
	}
	if !slices.Contains(searchIterativeScans, c.IterativeScan) {
		return fmt.Errorf("iterative_scan must be one of off, strict_order, or relaxed_order, got %q", c.IterativeScan)
	}
	return nil
}

func mergePtr[T any](dest **T, src *T) {
	if src != nil {
		v := *src
		*dest = &v
	}
}
