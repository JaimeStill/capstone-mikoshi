package config_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	libconfig "github.com/standards-lab/go-core/config"

	"github.com/JaimeStill/capstone-mikoshi/internal/config"
	"github.com/JaimeStill/capstone-mikoshi/internal/config/configtest"
)

func durations(ds ...time.Duration) []libconfig.Duration {
	out := make([]libconfig.Duration, len(ds))
	for i, d := range ds {
		out[i] = libconfig.Duration(d)
	}
	return out
}

func TestIngest_FinalizeDefaults(t *testing.T) {
	cfg := configtest.Minimal()
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	i := cfg.Ingest
	if i.Profile != "standard@v1" || *i.Followers != 8 || *i.MaxDeliver != 5 || i.AckWait.Duration() != 30*time.Second {
		t.Errorf("ingest = %q, %d, %d, %s, want standard@v1, 8, 5, 30s", i.Profile, *i.Followers, *i.MaxDeliver, i.AckWait)
	}
	if want := durations(30*time.Second, 2*time.Minute, 10*time.Minute); !slices.Equal(i.Backoff, want) {
		t.Errorf("Ingest.Backoff = %v, want %v", i.Backoff, want)
	}
	if i.Env != (config.IngestEnv{}) {
		t.Errorf("Ingest.Env = %+v, want empty under the empty prefix", i.Env)
	}
	q := i.NATSQueue
	if q.Stream != "MIKOSHI_WORK" || q.Subject != "mikoshi-work.ingest" || q.DeadLetter != "mikoshi-work.dead" ||
		q.Owner == nil || !*q.Owner || q.URL == "" || q.MaxAge != 0 {
		t.Errorf("Ingest.NATSQueue = %+v, want MIKOSHI_WORK's mikoshi-work.ingest and mikoshi-work.dead, owned, with a URL", q)
	}
}

func TestIngest_FinalizeQueueEnvOverrides(t *testing.T) {
	t.Setenv("MIKOSHI_INGEST_NATS_QUEUE_URL", "nats://queue.example:4222")
	t.Setenv("MIKOSHI_INGEST_NATS_QUEUE_STREAM", "FOLLOWS")
	t.Setenv("MIKOSHI_INGEST_NATS_QUEUE_OWNER", "false")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	q := cfg.Ingest.NATSQueue
	if q.URL != "nats://queue.example:4222" || q.Stream != "FOLLOWS" || q.Owner == nil || *q.Owner || q.Subject != "mikoshi-work.ingest" {
		t.Errorf("Ingest.NATSQueue = %+v, want the environment's over the defaults", q)
	}
}

func TestIngest_MergeOverlaysSetFields(t *testing.T) {
	base := &config.Config{}
	base.Ingest.Profile = "standard@v1"
	base.Ingest.Followers = new(4)
	base.Ingest.Backoff = durations(time.Second, time.Minute)

	overlay := &config.Config{}
	overlay.Ingest.Profile = "standard@v2"
	overlay.Ingest.MaxDeliver = new(3)
	overlay.Ingest.Backoff = durations(time.Hour)

	base.Merge(overlay)

	i := base.Ingest
	if i.Profile != "standard@v2" || *i.Followers != 4 || *i.MaxDeliver != 3 || i.AckWait != nil {
		t.Errorf("ingest = %q, %v, %v, %v, want standard@v2, 4, 3, unset", i.Profile, i.Followers, i.MaxDeliver, i.AckWait)
	}
	if want := durations(time.Hour); !slices.Equal(i.Backoff, want) {
		t.Errorf("Ingest.Backoff = %v, want the overlay's whole %v", i.Backoff, want)
	}
}

func TestIngest_FinalizeEnvOverrides(t *testing.T) {
	t.Setenv("MIKOSHI_INGEST_PROFILE", "fast@v3")
	t.Setenv("MIKOSHI_INGEST_FOLLOWERS", "2")
	t.Setenv("MIKOSHI_INGEST_MAX_DELIVER", "9")
	t.Setenv("MIKOSHI_INGEST_ACK_WAIT", "1m")
	t.Setenv("MIKOSHI_INGEST_BACKOFF", "1s, 5s")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	i := cfg.Ingest
	if i.Profile != "fast@v3" || *i.Followers != 2 || *i.MaxDeliver != 9 || i.AckWait.Duration() != time.Minute {
		t.Errorf("ingest = %q, %d, %d, %s, want the environment's", i.Profile, *i.Followers, *i.MaxDeliver, i.AckWait)
	}
	if want := durations(time.Second, 5*time.Second); !slices.Equal(i.Backoff, want) {
		t.Errorf("Ingest.Backoff = %v, want %v", i.Backoff, want)
	}
	want := config.IngestEnv{
		Profile:    "MIKOSHI_INGEST_PROFILE",
		Followers:  "MIKOSHI_INGEST_FOLLOWERS",
		MaxDeliver: "MIKOSHI_INGEST_MAX_DELIVER",
		AckWait:    "MIKOSHI_INGEST_ACK_WAIT",
		Backoff:    "MIKOSHI_INGEST_BACKOFF",
	}
	if i.Env != want {
		t.Errorf("Ingest.Env = %+v, want %+v", i.Env, want)
	}
}

func TestIngest_FinalizeRejectsInvalidPolicy(t *testing.T) {
	cases := map[string]struct {
		env  map[string]string
		want string
	}{
		"profile unversioned":    {map[string]string{"PROFILE": "standard"}, "profile must be <name>@v<version>"},
		"profile version zero":   {map[string]string{"PROFILE": "standard@v0"}, "profile must be <name>@v<version>"},
		"followers zero":         {map[string]string{"FOLLOWERS": "0"}, "followers must be at least 1"},
		"followers not a number": {map[string]string{"FOLLOWERS": "many"}, "MIKOSHI_INGEST_FOLLOWERS"},
		"max_deliver zero":       {map[string]string{"MAX_DELIVER": "0"}, "max_deliver must be at least 1"},
		"ack_wait zero":          {map[string]string{"ACK_WAIT": "0s"}, "ack_wait must be positive"},
		"ack_wait not a time":    {map[string]string{"ACK_WAIT": "soon"}, "MIKOSHI_INGEST_ACK_WAIT"},
		"backoff negative":       {map[string]string{"BACKOFF": "1s,-1s"}, "backoff[1] must not be negative"},
		"backoff not a time":     {map[string]string{"BACKOFF": "1s,later"}, "MIKOSHI_INGEST_BACKOFF"},
		"queue under its dead":   {map[string]string{"NATS_QUEUE_SUBJECT": "mikoshi-work.dead.ingest"}, "must not be the dead-letter subject"},
		"queue stream no name":   {map[string]string{"NATS_QUEUE_STREAM": "MIKOSHI.WORK"}, "stream"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			for k, v := range tc.env {
				t.Setenv("MIKOSHI_INGEST_"+k, v)
			}
			err := configtest.Minimal().Finalize("mikoshi")
			if err == nil {
				t.Fatal("Finalize accepted an invalid ingest block")
			}
			if !strings.Contains(err.Error(), "ingest:") || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("error = %v, want the ingest block wrap naming %s", err, tc.want)
			}
		})
	}
}

func TestBunrei_FinalizeDefaults(t *testing.T) {
	cfg := configtest.Minimal()
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	b := cfg.Bunrei
	if b.BaseURL != "" {
		t.Errorf("Bunrei.BaseURL = %q, want empty, ingest off", b.BaseURL)
	}
	if b.NATS.Stream != "BUNREI_JOBS" || b.NATS.Prefix != "bunrei.job" || b.NATS.Owner != nil || b.NATS.URL == "" {
		t.Errorf("Bunrei.NATS = %+v, want BUNREI_JOBS under bunrei.job, not its owner, with a URL", b.NATS)
	}
	if b.Env != (config.BunreiEnv{}) {
		t.Errorf("Bunrei.Env = %+v, want empty under the empty prefix", b.Env)
	}
}

func TestBunrei_MergeOverlaysSetFields(t *testing.T) {
	base := &config.Config{}
	base.Bunrei.BaseURL = "http://a/api"
	base.Bunrei.NATS.Stream = "BUNREI_JOBS"

	overlay := &config.Config{}
	overlay.Bunrei.NATS.URL = "nats://127.0.0.1:4226"

	base.Merge(overlay)

	b := base.Bunrei
	if b.BaseURL != "http://a/api" || b.NATS.Stream != "BUNREI_JOBS" || b.NATS.URL != "nats://127.0.0.1:4226" {
		t.Errorf("bunrei = %q, %+v, want the base's URL and stream with the overlay's NATS URL", b.BaseURL, b.NATS)
	}
}

func TestBunrei_FinalizeEnvOverrides(t *testing.T) {
	t.Setenv("MIKOSHI_BUNREI_BASE_URL", "https://bunrei.example/api")
	t.Setenv("MIKOSHI_BUNREI_NATS_URL", "nats://bunrei.example:4222")
	t.Setenv("MIKOSHI_BUNREI_NATS_STREAM", "JOBS")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	b := cfg.Bunrei
	if b.BaseURL != "https://bunrei.example/api" || b.NATS.URL != "nats://bunrei.example:4222" || b.NATS.Stream != "JOBS" {
		t.Errorf("bunrei = %q, %+v, want the environment's", b.BaseURL, b.NATS)
	}
	if want := (config.BunreiEnv{BaseURL: "MIKOSHI_BUNREI_BASE_URL"}); b.Env != want {
		t.Errorf("Bunrei.Env = %+v, want %+v", b.Env, want)
	}
}

func TestBunrei_FinalizeRejectsInvalidValues(t *testing.T) {
	cases := map[string]struct {
		env  map[string]string
		want string
	}{
		"base_url relative":        {map[string]string{"BASE_URL": "bunrei/api"}, "base_url must be an absolute"},
		"base_url another scheme":  {map[string]string{"BASE_URL": "ftp://host/api"}, "base_url must be an absolute"},
		"base_url without host":    {map[string]string{"BASE_URL": "http:///api"}, "base_url must be an absolute"},
		"the stream's owner":       {map[string]string{"NATS_OWNER": "true"}, "owner must not be set"},
		"a stream that is no name": {map[string]string{"NATS_STREAM": "BUNREI.JOBS"}, "stream"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			for k, v := range tc.env {
				t.Setenv("MIKOSHI_BUNREI_"+k, v)
			}
			err := configtest.Minimal().Finalize("mikoshi")
			if err == nil {
				t.Fatal("Finalize accepted an invalid bunrei block")
			}
			if !strings.Contains(err.Error(), "bunrei:") || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("error = %v, want the bunrei block wrap naming %s", err, tc.want)
			}
		})
	}
}

func TestLoad_RepositoryConfigSetsIngestAndBunrei(t *testing.T) {
	body, err := os.ReadFile(filepath.Join("..", "..", "..", "config.json"))
	if err != nil {
		t.Fatalf("read the repository's config.json: %v", err)
	}
	inDir(t, map[string]string{"config.json": string(body)})
	for _, name := range []string{"INGEST_PROFILE", "INGEST_FOLLOWERS", "INGEST_MAX_DELIVER", "INGEST_ACK_WAIT", "INGEST_BACKOFF",
		"BUNREI_BASE_URL", "BUNREI_NATS_URL", "BUNREI_NATS_STREAM", "BUNREI_NATS_PREFIX", "BUNREI_NATS_OWNER"} {
		t.Setenv("MIKOSHI_"+name, "")
	}

	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	i := cfg.Ingest
	if i.Profile != "standard@v1" || *i.Followers != 8 || *i.MaxDeliver != 5 || i.AckWait.Duration() != 30*time.Second ||
		!slices.Equal(i.Backoff, durations(30*time.Second, 2*time.Minute, 10*time.Minute)) {
		t.Errorf("ingest = %+v, want standard@v1, 8 followers, and Bunrei's work_worker policy", i)
	}
	b := cfg.Bunrei
	if b.BaseURL != "" || b.NATS.Stream != "BUNREI_JOBS" || b.NATS.Prefix != "bunrei.job" || b.NATS.Owner != nil {
		t.Errorf("bunrei = %q, %+v, want ingest off and BUNREI_JOBS bound as a consumer", b.BaseURL, b.NATS)
	}
}
