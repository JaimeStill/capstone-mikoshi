package config_test

import (
	"strings"
	"testing"
	"time"

	libconfig "github.com/standards-lab/go-core/config"
	"github.com/standards-lab/go-core/logging"
	"github.com/standards-lab/go-messaging"
	"github.com/standards-lab/go-messaging/nats"
	"github.com/standards-lab/go-web-sdk"

	"github.com/JaimeStill/capstone-mikoshi/internal/config"
	"github.com/JaimeStill/capstone-mikoshi/internal/config/configtest"
)

func TestConfig_MergeOverlaysSetFields(t *testing.T) {
	base := &config.Config{ShutdownTimeout: libconfig.Duration(10 * time.Second)}
	base.Log.Level = logging.LevelInfo
	base.Server.Host = "0.0.0.0"

	overlay := &config.Config{}
	overlay.Log.Level = logging.LevelDebug
	overlay.Server.Host = "127.0.0.1"

	base.Merge(overlay)

	if base.Log.Level != logging.LevelDebug {
		t.Errorf("Log.Level = %s, want debug", base.Log.Level)
	}
	if base.Server.Host != "127.0.0.1" {
		t.Errorf("Server.Host = %s, want 127.0.0.1", base.Server.Host)
	}
	if got := base.ShutdownTimeout.Duration(); got != 10*time.Second {
		t.Errorf("ShutdownTimeout = %s, want 10s", got)
	}
}

func TestConfig_FinalizeDefaults(t *testing.T) {
	cfg := configtest.Minimal()
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	if got := cfg.ShutdownTimeout.Duration(); got != 10*time.Second {
		t.Errorf("ShutdownTimeout = %s, want 10s", got)
	}
	if cfg.Log.Level != logging.LevelInfo {
		t.Errorf("Log.Level = %s, want info", cfg.Log.Level)
	}
	if got := cfg.Server.Addr(); got != "0.0.0.0:8080" {
		t.Errorf("Server.Addr() = %s, want 0.0.0.0:8080", got)
	}
}

func TestConfig_FinalizeReadsEnvUnderPrefix(t *testing.T) {
	t.Setenv("SVC_LOG_LEVEL", "debug")
	t.Setenv("SVC_SERVER_PORT", "9090")
	t.Setenv("MIKOSHI_LOG_LEVEL", "error")
	t.Setenv("MIKOSHI_SERVER_PORT", "7070")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("svc"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	if cfg.Log.Level != logging.LevelDebug {
		t.Errorf("Log.Level = %s, want debug from SVC_LOG_LEVEL", cfg.Log.Level)
	}
	if cfg.Server.Port == nil || *cfg.Server.Port != 9090 {
		t.Errorf("Server.Port = %v, want 9090 from SVC_SERVER_PORT", cfg.Server.Port)
	}
}

func TestConfig_FinalizeEnvOverrides(t *testing.T) {
	t.Setenv("MIKOSHI_SHUTDOWN_TIMEOUT", "30s")
	t.Setenv("MIKOSHI_LOG_LEVEL", "debug")
	t.Setenv("MIKOSHI_SERVER_PORT", "9090")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	if got := cfg.ShutdownTimeout.Duration(); got != 30*time.Second {
		t.Errorf("ShutdownTimeout = %s, want 30s", got)
	}
	if cfg.Log.Level != logging.LevelDebug {
		t.Errorf("Log.Level = %s, want debug", cfg.Log.Level)
	}
	if cfg.Server.Port == nil || *cfg.Server.Port != 9090 {
		t.Errorf("Server.Port = %v, want 9090", cfg.Server.Port)
	}
}

func TestConfig_FinalizeRejectsNonPositiveShutdownTimeout(t *testing.T) {
	for _, v := range []string{"-5s", "0s"} {
		t.Run(v, func(t *testing.T) {
			t.Setenv("MIKOSHI_SHUTDOWN_TIMEOUT", v)

			cfg := configtest.Minimal()
			err := cfg.Finalize("mikoshi")
			if err == nil {
				t.Fatalf("Finalize accepted shutdown_timeout %s", v)
			}
			if !strings.Contains(err.Error(), "shutdown_timeout must be positive") {
				t.Errorf("error = %v, want \"shutdown_timeout must be positive\"", err)
			}
		})
	}
}

func TestConfig_FinalizeRejectsNonPositiveFileShutdownTimeout(t *testing.T) {
	cfg := configtest.Minimal()
	cfg.ShutdownTimeout = libconfig.Duration(-time.Second)
	err := cfg.Finalize("")
	if err == nil || !strings.Contains(err.Error(), "shutdown_timeout must be positive") {
		t.Errorf("Finalize = %v, want \"shutdown_timeout must be positive\"", err)
	}
}

func TestConfig_FinalizeRejectsUnparsableShutdownTimeout(t *testing.T) {
	t.Setenv("MIKOSHI_SHUTDOWN_TIMEOUT", "soon")

	cfg := configtest.Minimal()
	err := cfg.Finalize("mikoshi")
	if err == nil {
		t.Fatal("Finalize accepted an unparsable MIKOSHI_SHUTDOWN_TIMEOUT")
	}
	if !strings.Contains(err.Error(), "MIKOSHI_SHUTDOWN_TIMEOUT") {
		t.Errorf("error = %v, want it to name MIKOSHI_SHUTDOWN_TIMEOUT", err)
	}
}

func TestConfig_FinalizeEmptyPrefixReadsNoShutdownOverride(t *testing.T) {
	t.Setenv("MIKOSHI_SHUTDOWN_TIMEOUT", "30s")
	t.Setenv("SHUTDOWN_TIMEOUT", "30s")

	cfg := configtest.Minimal()
	cfg.ShutdownTimeout = libconfig.Duration(3 * time.Second)
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	if got := cfg.ShutdownTimeout.Duration(); got != 3*time.Second {
		t.Errorf("ShutdownTimeout = %s, want the configured 3s", got)
	}
}

func TestConfig_MergeOverlayShutdownTimeoutReplacesBase(t *testing.T) {
	base := &config.Config{ShutdownTimeout: libconfig.Duration(10 * time.Second)}
	base.Merge(&config.Config{ShutdownTimeout: libconfig.Duration(3 * time.Second)})

	if got := base.ShutdownTimeout.Duration(); got != 3*time.Second {
		t.Errorf("ShutdownTimeout = %s, want the overlay's 3s", got)
	}
}

func TestConfig_FinalizeWrapsChildErrors(t *testing.T) {
	t.Setenv("MIKOSHI_LOG_LEVEL", "verbose")

	cfg := configtest.Minimal()
	err := cfg.Finalize("mikoshi")
	if err == nil {
		t.Fatal("Finalize accepted an invalid log level")
	}
	if !strings.Contains(err.Error(), "log:") {
		t.Errorf("error = %v, want the log block wrap", err)
	}
}

func TestReads_FinalizeDefaults(t *testing.T) {
	cfg := configtest.Minimal()
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	if got := cfg.Reads.Limits(); got != (web.Limits{DefaultSize: 20, MaxSize: 100}) {
		t.Errorf("Reads.Limits() = %+v, want {20 100}", got)
	}
	if cfg.Reads.Env != (config.ReadsEnv{}) {
		t.Errorf("Reads.Env = %+v, want empty under the empty prefix", cfg.Reads.Env)
	}
}

func TestReads_MergeOverlaysSetFields(t *testing.T) {
	base := &config.Config{}
	base.Reads.DefaultSize = new(10)
	base.Reads.MaxSize = new(50)

	overlay := &config.Config{}
	overlay.Reads.MaxSize = new(200)

	base.Merge(overlay)

	if got := *base.Reads.MaxSize; got != 200 {
		t.Errorf("Reads.MaxSize = %d, want 200", got)
	}
	if got := *base.Reads.DefaultSize; got != 10 {
		t.Errorf("Reads.DefaultSize = %d, want 10", got)
	}
}

func TestReads_FinalizeEnvOverrides(t *testing.T) {
	t.Setenv("MIKOSHI_READS_DEFAULT_SIZE", "25")
	t.Setenv("MIKOSHI_READS_MAX_SIZE", "250")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	if got := cfg.Reads.Limits(); got != (web.Limits{DefaultSize: 25, MaxSize: 250}) {
		t.Errorf("Reads.Limits() = %+v, want {25 250}", got)
	}
	want := config.ReadsEnv{DefaultSize: "MIKOSHI_READS_DEFAULT_SIZE", MaxSize: "MIKOSHI_READS_MAX_SIZE"}
	if cfg.Reads.Env != want {
		t.Errorf("Reads.Env = %+v, want %+v", cfg.Reads.Env, want)
	}
}

func TestReads_FinalizeRejectsInvalidPolicy(t *testing.T) {
	cases := map[string]struct {
		defaultSize, maxSize string
		want                 string
	}{
		"default below one":    {"0", "100", "default_size"},
		"max below default":    {"20", "10", "max_size"},
		"default not a number": {"twenty", "100", "MIKOSHI_READS_DEFAULT_SIZE"},
		"max not a number":     {"20", "many", "MIKOSHI_READS_MAX_SIZE"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Setenv("MIKOSHI_READS_DEFAULT_SIZE", tc.defaultSize)
			t.Setenv("MIKOSHI_READS_MAX_SIZE", tc.maxSize)

			cfg := configtest.Minimal()
			err := cfg.Finalize("mikoshi")
			if err == nil {
				t.Fatal("Finalize accepted an invalid reads policy")
			}
			if !strings.Contains(err.Error(), "reads:") || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("error = %v, want the reads block wrap naming %s", err, tc.want)
			}
		})
	}
}

func TestUploads_FinalizeDefaults(t *testing.T) {
	cfg := configtest.Minimal()
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	if got := cfg.Uploads.Lifetime.Duration(); got != 24*time.Hour {
		t.Errorf("Uploads.Lifetime = %s, want 24h", got)
	}
	if got := *cfg.Uploads.MaxAppendSize; got != 4<<20 {
		t.Errorf("Uploads.MaxAppendSize = %d, want 4 MiB", got)
	}
	if cfg.Uploads.Env != (config.UploadsEnv{}) {
		t.Errorf("Uploads.Env = %+v, want empty under the empty prefix", cfg.Uploads.Env)
	}
}

func TestUploads_MergeOverlaysSetFields(t *testing.T) {
	base := &config.Config{}
	base.Uploads.Lifetime = new(libconfig.Duration(time.Hour))
	base.Uploads.MaxAppendSize = new(int64(1024))

	overlay := &config.Config{}
	overlay.Uploads.MaxAppendSize = new(int64(2048))

	base.Merge(overlay)

	if got := *base.Uploads.MaxAppendSize; got != 2048 {
		t.Errorf("Uploads.MaxAppendSize = %d, want 2048", got)
	}
	if got := base.Uploads.Lifetime.Duration(); got != time.Hour {
		t.Errorf("Uploads.Lifetime = %s, want 1h", got)
	}
}

func TestUploads_FinalizeEnvOverrides(t *testing.T) {
	t.Setenv("MIKOSHI_UPLOADS_LIFETIME", "90m")
	t.Setenv("MIKOSHI_UPLOADS_MAX_APPEND_SIZE", "65536")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	if got := cfg.Uploads.Lifetime.Duration(); got != 90*time.Minute {
		t.Errorf("Uploads.Lifetime = %s, want 1h30m", got)
	}
	if got := *cfg.Uploads.MaxAppendSize; got != 65536 {
		t.Errorf("Uploads.MaxAppendSize = %d, want 65536", got)
	}
	want := config.UploadsEnv{Lifetime: "MIKOSHI_UPLOADS_LIFETIME", MaxAppendSize: "MIKOSHI_UPLOADS_MAX_APPEND_SIZE"}
	if cfg.Uploads.Env != want {
		t.Errorf("Uploads.Env = %+v, want %+v", cfg.Uploads.Env, want)
	}
}

func TestUploads_FinalizeRejectsInvalidPolicy(t *testing.T) {
	cases := map[string]struct {
		lifetime, maxAppendSize string
		want                    string
	}{
		"lifetime zero":                {"0s", "1024", "lifetime"},
		"lifetime negative":            {"-1h", "1024", "lifetime"},
		"lifetime not a duration":      {"soon", "1024", "MIKOSHI_UPLOADS_LIFETIME"},
		"max-append-size zero":         {"1h", "0", "max_append_size"},
		"max-append-size past Integer": {"1h", "1000000000000000", "max_append_size"},
		"max-append-size not a number": {"1h", "lots", "MIKOSHI_UPLOADS_MAX_APPEND_SIZE"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Setenv("MIKOSHI_UPLOADS_LIFETIME", tc.lifetime)
			t.Setenv("MIKOSHI_UPLOADS_MAX_APPEND_SIZE", tc.maxAppendSize)

			cfg := configtest.Minimal()
			err := cfg.Finalize("mikoshi")
			if err == nil {
				t.Fatal("Finalize accepted an invalid uploads policy")
			}
			if !strings.Contains(err.Error(), "uploads:") || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("error = %v, want the uploads block wrap naming %s", err, tc.want)
			}
		})
	}
}

func TestDatabase_FinalizeDefaults(t *testing.T) {
	cfg := configtest.Minimal()
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	if !cfg.Database.Finalized() {
		t.Error("Database.Finalized() = false after Finalize")
	}
	if cfg.Database.Host != "localhost" {
		t.Errorf("Database.Host = %q, want the localhost default", cfg.Database.Host)
	}
	if cfg.Database.Password != "" {
		t.Errorf("Database.Password = %q, want none without a secrets layer", cfg.Database.Password)
	}
}

func TestDatabase_MergeOverlaysSetFields(t *testing.T) {
	base := configtest.Minimal()
	base.Database.User = "app"
	base.Database.Options = map[string]string{"sslmode": "disable"}

	overlay := &config.Config{}
	overlay.Database.Host = "127.0.0.1"
	overlay.Database.Port = new(5440)
	overlay.Database.Password = "secret"

	base.Merge(overlay)

	if base.Database.Host != "127.0.0.1" || base.Database.Port == nil || *base.Database.Port != 5440 {
		t.Errorf("Database host:port = %s:%v, want 127.0.0.1:5440", base.Database.Host, base.Database.Port)
	}
	if base.Database.Password != "secret" {
		t.Errorf("Database.Password = %q, want the overlay's", base.Database.Password)
	}
	if base.Database.Name != "app" || base.Database.User != "app" || base.Database.Options["sslmode"] != "disable" {
		t.Errorf("Database = %+v, want the base's name, user, and options kept", base.Database)
	}
}

func TestDatabase_FinalizeEnvOverrides(t *testing.T) {
	t.Setenv("MIKOSHI_DATABASE_HOST", "db.internal")
	t.Setenv("MIKOSHI_DATABASE_PORT", "5441")
	t.Setenv("MIKOSHI_DATABASE_NAME", "mikoshi_test")
	t.Setenv("MIKOSHI_DATABASE_USER", "tester")
	t.Setenv("MIKOSHI_DATABASE_PASSWORD", "from-env")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	db := cfg.Database
	if db.Host != "db.internal" || db.Port == nil || *db.Port != 5441 {
		t.Errorf("Database host:port = %s:%v, want db.internal:5441", db.Host, db.Port)
	}
	if db.Name != "mikoshi_test" || db.User != "tester" || db.Password != "from-env" {
		t.Errorf("Database name, user, password = %q, %q, %q, want the MIKOSHI_DATABASE_* values", db.Name, db.User, db.Password)
	}
	if db.Env.Password != "MIKOSHI_DATABASE_PASSWORD" {
		t.Errorf("Database.Env.Password = %q, want MIKOSHI_DATABASE_PASSWORD", db.Env.Password)
	}
}

func TestDatabase_FinalizeRequiresName(t *testing.T) {
	cfg := &config.Config{}
	err := cfg.Finalize("")
	if err == nil {
		t.Fatal("Finalize accepted a config with no database name")
	}
	if !strings.Contains(err.Error(), "database:") {
		t.Errorf("error = %v, want the database block wrap", err)
	}
}

func TestDatabase_FinalizeWrapsInvalidPort(t *testing.T) {
	t.Setenv("MIKOSHI_DATABASE_PORT", "five")

	cfg := configtest.Minimal()
	err := cfg.Finalize("mikoshi")
	if err == nil {
		t.Fatal("Finalize accepted an unparsable MIKOSHI_DATABASE_PORT")
	}
	if !strings.Contains(err.Error(), "database:") || !strings.Contains(err.Error(), "MIKOSHI_DATABASE_PORT") {
		t.Errorf("error = %v, want the database block wrap naming MIKOSHI_DATABASE_PORT", err)
	}
}

func TestStorage_FinalizeDefaults(t *testing.T) {
	cfg := configtest.Minimal()
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	if !cfg.Storage.Finalized() {
		t.Error("Storage.Finalized() = false after Finalize")
	}
	if got := cfg.Storage.RequestTimeout.Duration(); got != 10*time.Second {
		t.Errorf("Storage.RequestTimeout = %s, want the 10s default", got)
	}
	if cfg.Storage.Key != "" {
		t.Errorf("Storage.Key = %q, want none without a secrets layer", cfg.Storage.Key)
	}
}

func TestStorage_FinalizeEnvOverrides(t *testing.T) {
	t.Setenv("MIKOSHI_STORAGE_ENDPOINT", "http://127.0.0.1:8337")
	t.Setenv("MIKOSHI_STORAGE_CONTAINER", "mikoshi-test")
	t.Setenv("MIKOSHI_STORAGE_ACCOUNT", "tester")
	t.Setenv("MIKOSHI_STORAGE_KEY", "from-env")
	t.Setenv("MIKOSHI_STORAGE_OPTIONS_REGION", "eu-west-1")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	st := cfg.Storage
	if st.Endpoint != "http://127.0.0.1:8337" || st.Container != "mikoshi-test" {
		t.Errorf("Storage endpoint, container = %q, %q, want the MIKOSHI_STORAGE_* values", st.Endpoint, st.Container)
	}
	if st.Account != "tester" || st.Key != "from-env" {
		t.Errorf("Storage account, key = %q, %q, want the MIKOSHI_STORAGE_* values", st.Account, st.Key)
	}
	if st.Options["region"] != "eu-west-1" {
		t.Errorf("Storage.Options[region] = %q, want MIKOSHI_STORAGE_OPTIONS_REGION's", st.Options["region"])
	}
}

func TestStorage_FinalizeRequiresContainer(t *testing.T) {
	cfg := configtest.Minimal()
	cfg.Storage.Container = ""
	err := cfg.Finalize("")
	if err == nil {
		t.Fatal("Finalize accepted a config with no storage container")
	}
	if !strings.Contains(err.Error(), "storage:") || !strings.Contains(err.Error(), "container") {
		t.Errorf("error = %v, want the storage block wrap naming the container", err)
	}
}

func TestSweep_FinalizeDefaults(t *testing.T) {
	cfg := configtest.Minimal()
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	s := cfg.Sweep
	if got := s.ExpiredUploads.Interval.Duration(); got != time.Minute || *s.ExpiredUploads.Budget != 100 {
		t.Errorf("ExpiredUploads = {%s %d}, want {1m 100}", got, *s.ExpiredUploads.Budget)
	}
	if got := s.PendingBlobs.Interval.Duration(); got != 5*time.Minute || *s.PendingBlobs.Budget != 100 {
		t.Errorf("PendingBlobs = {%s %d}, want {5m 100}", got, *s.PendingBlobs.Budget)
	}
	if got := s.PendingBlobs.StaleAge.Duration(); got != time.Hour {
		t.Errorf("PendingBlobs.StaleAge = %s, want 1h", got)
	}
	if got := s.OrphanBlobs.Interval.Duration(); got != 15*time.Minute || *s.OrphanBlobs.Budget != 100 {
		t.Errorf("OrphanBlobs = {%s %d}, want {15m 100}", got, *s.OrphanBlobs.Budget)
	}
	if got := s.OrphanBlobs.StaleAge.Duration(); got != 24*time.Hour {
		t.Errorf("OrphanBlobs.StaleAge = %s, want 24h", got)
	}
	for name, p := range map[string]config.RetentionPolicy{"OutboxMessages": s.OutboxMessages, "InboxMessages": s.InboxMessages} {
		if p.Interval.Duration() != 5*time.Minute || *p.Budget != 500 || p.Age.Duration() != 168*time.Hour {
			t.Errorf("%s = {%s %d %s}, want {5m 500 168h}", name, p.Interval, *p.Budget, p.Age)
		}
	}
	if p := s.Sessions; p.Interval.Duration() != 15*time.Minute || *p.Budget != 100 || p.Age.Duration() != 720*time.Hour {
		t.Errorf("Sessions = {%s %d %s}, want {15m 100 720h}", p.Interval, *p.Budget, p.Age)
	}
	if s.Env != (config.SweepEnv{}) {
		t.Errorf("Sweep.Env = %+v, want empty under the empty prefix", s.Env)
	}
}

func TestSweep_MergeOverlaysSetFields(t *testing.T) {
	base := &config.Config{}
	base.Sweep.ExpiredUploads.Interval = new(libconfig.Duration(time.Hour))
	base.Sweep.ExpiredUploads.Budget = new(10)
	base.Sweep.PendingBlobs.StaleAge = new(libconfig.Duration(time.Hour))

	overlay := &config.Config{}
	overlay.Sweep.ExpiredUploads.Budget = new(20)
	overlay.Sweep.PendingBlobs.Interval = new(libconfig.Duration(time.Minute))
	overlay.Sweep.PendingBlobs.StaleAge = new(libconfig.Duration(2 * time.Hour))
	overlay.Sweep.OrphanBlobs.Budget = new(30)
	overlay.Sweep.OrphanBlobs.StaleAge = new(libconfig.Duration(48 * time.Hour))
	overlay.Sweep.OutboxMessages.Budget = new(40)
	overlay.Sweep.InboxMessages.Age = new(libconfig.Duration(72 * time.Hour))
	overlay.Sweep.Sessions.Age = new(libconfig.Duration(48 * time.Hour))

	base.Merge(overlay)

	s := base.Sweep
	if got := s.ExpiredUploads.Interval.Duration(); got != time.Hour || *s.ExpiredUploads.Budget != 20 {
		t.Errorf("ExpiredUploads = {%s %d}, want {1h 20}", got, *s.ExpiredUploads.Budget)
	}
	if got := s.PendingBlobs.Interval.Duration(); got != time.Minute || s.PendingBlobs.Budget != nil {
		t.Errorf("PendingBlobs = {%s %v}, want {1m unset}", got, s.PendingBlobs.Budget)
	}
	if got := s.PendingBlobs.StaleAge.Duration(); got != 2*time.Hour {
		t.Errorf("PendingBlobs.StaleAge = %s, want 2h", got)
	}
	if s.OrphanBlobs.Interval != nil || *s.OrphanBlobs.Budget != 30 || s.OrphanBlobs.StaleAge.Duration() != 48*time.Hour {
		t.Errorf("OrphanBlobs = {%v %d %s}, want {unset 30 48h}", s.OrphanBlobs.Interval, *s.OrphanBlobs.Budget, s.OrphanBlobs.StaleAge)
	}
	if o := s.OutboxMessages; o.Interval != nil || *o.Budget != 40 || o.Age != nil {
		t.Errorf("OutboxMessages = {%v %d %v}, want {unset 40 unset}", o.Interval, *o.Budget, o.Age)
	}
	if i := s.InboxMessages; i.Interval != nil || i.Budget != nil || i.Age.Duration() != 72*time.Hour {
		t.Errorf("InboxMessages = {%v %v %s}, want {unset unset 72h}", i.Interval, i.Budget, i.Age)
	}
	if p := s.Sessions; p.Interval != nil || p.Budget != nil || p.Age.Duration() != 48*time.Hour {
		t.Errorf("Sessions = {%v %v %s}, want {unset unset 48h}", p.Interval, p.Budget, p.Age)
	}
}

func TestSweep_FinalizeEnvOverrides(t *testing.T) {
	t.Setenv("MIKOSHI_SWEEP_EXPIRED_UPLOADS_INTERVAL", "30s")
	t.Setenv("MIKOSHI_SWEEP_EXPIRED_UPLOADS_BUDGET", "50")
	t.Setenv("MIKOSHI_SWEEP_PENDING_BLOBS_INTERVAL", "10m")
	t.Setenv("MIKOSHI_SWEEP_PENDING_BLOBS_BUDGET", "7")
	t.Setenv("MIKOSHI_SWEEP_PENDING_BLOBS_STALE_AGE", "90m")
	t.Setenv("MIKOSHI_SWEEP_ORPHAN_BLOBS_INTERVAL", "2h")
	t.Setenv("MIKOSHI_SWEEP_ORPHAN_BLOBS_BUDGET", "9")
	t.Setenv("MIKOSHI_SWEEP_ORPHAN_BLOBS_STALE_AGE", "72h")
	t.Setenv("MIKOSHI_SWEEP_OUTBOX_MESSAGES_INTERVAL", "1m")
	t.Setenv("MIKOSHI_SWEEP_OUTBOX_MESSAGES_BUDGET", "11")
	t.Setenv("MIKOSHI_SWEEP_OUTBOX_MESSAGES_AGE", "24h")
	t.Setenv("MIKOSHI_SWEEP_INBOX_MESSAGES_INTERVAL", "3m")
	t.Setenv("MIKOSHI_SWEEP_INBOX_MESSAGES_BUDGET", "13")
	t.Setenv("MIKOSHI_SWEEP_INBOX_MESSAGES_AGE", "336h")
	t.Setenv("MIKOSHI_SWEEP_SESSIONS_INTERVAL", "1h")
	t.Setenv("MIKOSHI_SWEEP_SESSIONS_BUDGET", "17")
	t.Setenv("MIKOSHI_SWEEP_SESSIONS_AGE", "240h")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	s := cfg.Sweep
	if got := s.ExpiredUploads.Interval.Duration(); got != 30*time.Second || *s.ExpiredUploads.Budget != 50 {
		t.Errorf("ExpiredUploads = {%s %d}, want {30s 50}", got, *s.ExpiredUploads.Budget)
	}
	if got := s.PendingBlobs.Interval.Duration(); got != 10*time.Minute || *s.PendingBlobs.Budget != 7 {
		t.Errorf("PendingBlobs = {%s %d}, want {10m 7}", got, *s.PendingBlobs.Budget)
	}
	if got := s.PendingBlobs.StaleAge.Duration(); got != 90*time.Minute {
		t.Errorf("PendingBlobs.StaleAge = %s, want 1h30m", got)
	}
	if got := s.OrphanBlobs.Interval.Duration(); got != 2*time.Hour || *s.OrphanBlobs.Budget != 9 {
		t.Errorf("OrphanBlobs = {%s %d}, want {2h 9}", got, *s.OrphanBlobs.Budget)
	}
	if got := s.OrphanBlobs.StaleAge.Duration(); got != 72*time.Hour {
		t.Errorf("OrphanBlobs.StaleAge = %s, want 72h", got)
	}
	if got := s.OutboxMessages; got.Interval.Duration() != time.Minute || *got.Budget != 11 || got.Age.Duration() != 24*time.Hour {
		t.Errorf("OutboxMessages = {%s %d %s}, want {1m 11 24h}", got.Interval, *got.Budget, got.Age)
	}
	if got := s.InboxMessages; got.Interval.Duration() != 3*time.Minute || *got.Budget != 13 || got.Age.Duration() != 336*time.Hour {
		t.Errorf("InboxMessages = {%s %d %s}, want {3m 13 336h}", got.Interval, *got.Budget, got.Age)
	}
	if got := s.Sessions; got.Interval.Duration() != time.Hour || *got.Budget != 17 || got.Age.Duration() != 240*time.Hour {
		t.Errorf("Sessions = {%s %d %s}, want {1h 17 240h}", got.Interval, *got.Budget, got.Age)
	}
	want := config.SweepEnv{
		ExpiredUploadsInterval: "MIKOSHI_SWEEP_EXPIRED_UPLOADS_INTERVAL",
		ExpiredUploadsBudget:   "MIKOSHI_SWEEP_EXPIRED_UPLOADS_BUDGET",
		PendingBlobsInterval:   "MIKOSHI_SWEEP_PENDING_BLOBS_INTERVAL",
		PendingBlobsBudget:     "MIKOSHI_SWEEP_PENDING_BLOBS_BUDGET",
		PendingBlobsStaleAge:   "MIKOSHI_SWEEP_PENDING_BLOBS_STALE_AGE",
		OrphanBlobsInterval:    "MIKOSHI_SWEEP_ORPHAN_BLOBS_INTERVAL",
		OrphanBlobsBudget:      "MIKOSHI_SWEEP_ORPHAN_BLOBS_BUDGET",
		OrphanBlobsStaleAge:    "MIKOSHI_SWEEP_ORPHAN_BLOBS_STALE_AGE",
		OutboxMessagesInterval: "MIKOSHI_SWEEP_OUTBOX_MESSAGES_INTERVAL",
		OutboxMessagesBudget:   "MIKOSHI_SWEEP_OUTBOX_MESSAGES_BUDGET",
		OutboxMessagesAge:      "MIKOSHI_SWEEP_OUTBOX_MESSAGES_AGE",
		InboxMessagesInterval:  "MIKOSHI_SWEEP_INBOX_MESSAGES_INTERVAL",
		InboxMessagesBudget:    "MIKOSHI_SWEEP_INBOX_MESSAGES_BUDGET",
		InboxMessagesAge:       "MIKOSHI_SWEEP_INBOX_MESSAGES_AGE",
		SessionsInterval:       "MIKOSHI_SWEEP_SESSIONS_INTERVAL",
		SessionsBudget:         "MIKOSHI_SWEEP_SESSIONS_BUDGET",
		SessionsAge:            "MIKOSHI_SWEEP_SESSIONS_AGE",
	}
	if s.Env != want {
		t.Errorf("Sweep.Env = %+v, want %+v", s.Env, want)
	}
}

func TestSweep_FinalizeRejectsInvalidPolicy(t *testing.T) {
	cases := map[string]struct {
		variable, value string
		want            string
	}{
		"expired uploads interval zero":          {"MIKOSHI_SWEEP_EXPIRED_UPLOADS_INTERVAL", "0s", "expired_uploads.interval"},
		"expired uploads budget zero":            {"MIKOSHI_SWEEP_EXPIRED_UPLOADS_BUDGET", "0", "expired_uploads.budget"},
		"expired uploads budget not a number":    {"MIKOSHI_SWEEP_EXPIRED_UPLOADS_BUDGET", "lots", "MIKOSHI_SWEEP_EXPIRED_UPLOADS_BUDGET"},
		"pending blobs interval negative":        {"MIKOSHI_SWEEP_PENDING_BLOBS_INTERVAL", "-1m", "pending_blobs.interval"},
		"pending blobs budget negative":          {"MIKOSHI_SWEEP_PENDING_BLOBS_BUDGET", "-3", "pending_blobs.budget"},
		"pending blobs stale age zero":           {"MIKOSHI_SWEEP_PENDING_BLOBS_STALE_AGE", "0s", "pending_blobs.stale_age"},
		"pending blobs stale age not a duration": {"MIKOSHI_SWEEP_PENDING_BLOBS_STALE_AGE", "soon", "MIKOSHI_SWEEP_PENDING_BLOBS_STALE_AGE"},
		"orphan blobs interval zero":             {"MIKOSHI_SWEEP_ORPHAN_BLOBS_INTERVAL", "0s", "orphan_blobs.interval"},
		"orphan blobs budget zero":               {"MIKOSHI_SWEEP_ORPHAN_BLOBS_BUDGET", "0", "orphan_blobs.budget"},
		"orphan blobs stale age negative":        {"MIKOSHI_SWEEP_ORPHAN_BLOBS_STALE_AGE", "-1h", "orphan_blobs.stale_age"},
		"outbox messages interval zero":          {"MIKOSHI_SWEEP_OUTBOX_MESSAGES_INTERVAL", "0s", "outbox_messages.interval"},
		"outbox messages budget zero":            {"MIKOSHI_SWEEP_OUTBOX_MESSAGES_BUDGET", "0", "outbox_messages.budget"},
		"outbox messages age zero":               {"MIKOSHI_SWEEP_OUTBOX_MESSAGES_AGE", "0s", "outbox_messages.age"},
		"inbox messages age negative":            {"MIKOSHI_SWEEP_INBOX_MESSAGES_AGE", "-1h", "inbox_messages.age"},
		"inbox messages age not a duration":      {"MIKOSHI_SWEEP_INBOX_MESSAGES_AGE", "later", "MIKOSHI_SWEEP_INBOX_MESSAGES_AGE"},
		"sessions interval zero":                 {"MIKOSHI_SWEEP_SESSIONS_INTERVAL", "0s", "sessions.interval"},
		"sessions budget zero":                   {"MIKOSHI_SWEEP_SESSIONS_BUDGET", "0", "sessions.budget"},
		"sessions age negative":                  {"MIKOSHI_SWEEP_SESSIONS_AGE", "-1h", "sessions.age"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Setenv(tc.variable, tc.value)

			cfg := configtest.Minimal()
			err := cfg.Finalize("mikoshi")
			if err == nil {
				t.Fatal("Finalize accepted an invalid sweep policy")
			}
			if !strings.Contains(err.Error(), "sweep:") || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("error = %v, want the sweep block wrap naming %s", err, tc.want)
			}
		})
	}
}

func TestMessaging_FinalizeDefaults(t *testing.T) {
	cfg := configtest.Minimal()
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	m := cfg.Messaging
	if m.Source != "mikoshi" {
		t.Errorf("Messaging.Source = %q, want mikoshi", m.Source)
	}
	if got := m.RelayPoll.Duration(); got != messaging.DefaultRelayPoll {
		t.Errorf("Messaging.RelayPoll = %s, want the %s default", got, messaging.DefaultRelayPoll)
	}
	if got := m.RelayTimeout.Duration(); got != messaging.DefaultRelayTimeout {
		t.Errorf("Messaging.RelayTimeout = %s, want the %s default", got, messaging.DefaultRelayTimeout)
	}
}

func TestMessaging_FinalizeEnvOverrides(t *testing.T) {
	t.Setenv("MIKOSHI_MESSAGING_SOURCE", "mikoshi-test")
	t.Setenv("MIKOSHI_MESSAGING_RELAY_POLL", "1s")
	t.Setenv("MIKOSHI_MESSAGING_RELAY_TIMEOUT", "20s")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	m := cfg.Messaging
	if m.Source != "mikoshi-test" || m.RelayPoll.Duration() != time.Second || m.RelayTimeout.Duration() != 20*time.Second {
		t.Errorf("Messaging = {%q %s %s}, want the MIKOSHI_MESSAGING_* values", m.Source, m.RelayPoll, m.RelayTimeout)
	}
}

func TestMessaging_FinalizeRequiresSource(t *testing.T) {
	cfg := configtest.Minimal()
	cfg.Messaging.Source = ""
	err := cfg.Finalize("")
	if err == nil {
		t.Fatal("Finalize accepted a config with no messaging source")
	}
	if !strings.Contains(err.Error(), "messaging:") || !strings.Contains(err.Error(), "source") {
		t.Errorf("error = %v, want the messaging block wrap naming the source", err)
	}
}

func TestNATS_FinalizeDefaults(t *testing.T) {
	cfg := configtest.Minimal()
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	if cfg.NATS.URL != nats.DefaultURL {
		t.Errorf("NATS.URL = %q, want the %s default", cfg.NATS.URL, nats.DefaultURL)
	}
	if cfg.NATS.Owner != nil {
		t.Errorf("NATS.Owner = %v, want unset", *cfg.NATS.Owner)
	}
}

func TestNATS_FinalizeEnvOverrides(t *testing.T) {
	t.Setenv("MIKOSHI_NATS_URL", "nats://127.0.0.1:4226")
	t.Setenv("MIKOSHI_NATS_NAME", "mikoshi-test")
	t.Setenv("MIKOSHI_NATS_STREAM", "MIKOSHI_TEST")
	t.Setenv("MIKOSHI_NATS_PREFIX", "mikoshi.test")
	t.Setenv("MIKOSHI_NATS_OWNER", "true")
	t.Setenv("MIKOSHI_NATS_MAX_AGE", "24h")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	n := cfg.NATS
	if n.URL != "nats://127.0.0.1:4226" || n.Name != "mikoshi-test" || n.Stream != "MIKOSHI_TEST" || n.Prefix != "mikoshi.test" {
		t.Errorf("NATS url, name, stream, prefix = %q, %q, %q, %q, want the MIKOSHI_NATS_* values", n.URL, n.Name, n.Stream, n.Prefix)
	}
	if n.Owner == nil || !*n.Owner || n.MaxAge.Duration() != 24*time.Hour {
		t.Errorf("NATS owner, max_age = %v, %s, want true and 24h from MIKOSHI_NATS_*", n.Owner, n.MaxAge)
	}
}

func TestNATS_FinalizeErrorIsUnlabelled(t *testing.T) {
	t.Setenv("MIKOSHI_NATS_OWNER", "maybe")

	cfg := configtest.Minimal()
	err := cfg.Finalize("mikoshi")
	if err == nil {
		t.Fatal("Finalize accepted an unparsable MIKOSHI_NATS_OWNER")
	}
	if !strings.HasPrefix(err.Error(), "nats: config: ") {
		t.Errorf("error = %v, want the provider's own nats: config: label alone", err)
	}
}
