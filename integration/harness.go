package integration

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"slices"
	"strconv"
	"syscall"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	awss3 "github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
	"github.com/standards-lab/go-core/process/processtest"
	msgpg "github.com/standards-lab/go-messaging/postgres"
	"github.com/standards-lab/go-storage"
	"github.com/standards-lab/go-storage/s3"
	"github.com/standards-lab/go-web-sdk/webtest"
	"github.com/standards-lab/sqlate/migrate"
	"github.com/standards-lab/sqlate/postgres/pgtest"
	"github.com/standards-lab/sqlate/postgres/pgvector"

	"github.com/JaimeStill/capstone-mikoshi/data"
)

// DSNEnv names the environment variable that holds the admin DSN of the
// PostgreSQL server the suite makes its throwaway databases on; the
// integration task sets it to the integration stack on POSTGRES_PORT.
const DSNEnv = "MIKOSHI_INTEGRATION_DSN"

const databasePrefix = "mikoshi"

// StorageEnv names the environment variable that holds the endpoint of the
// SeaweedFS S3 gateway every service process stores its objects in; the
// integration task sets it to the integration stack on SEAWEEDFS_PORT.
const StorageEnv = "MIKOSHI_INTEGRATION_STORAGE"

// NATSEnv names the environment variable that holds the URL of the NATS
// server every service process connects its broker to; the integration
// task sets it to the integration stack on NATS_PORT.
const NATSEnv = "MIKOSHI_INTEGRATION_NATS"

// EmbeddingEnv names the environment variable that holds the base URL of
// a live OpenAI-compatible embedding endpoint, such as the model
// gateway's embedding alias; the live embedding test runs a service
// process against it, with
// MIKOSHI_EMBEDDING_TOKEN as its bearer token, and skips when it is unset.
// The integration task leaves it unset.
const EmbeddingEnv = "MIKOSHI_INTEGRATION_EMBEDDING"

// AgentEnv names the environment variable that holds the base URL of a
// live OpenAI-compatible agent endpoint, such as the model gateway's agent
// alias; the live agent test runs a service process against it, and calls it
// directly, with MIKOSHI_AGENT_TOKEN as its bearer token, and skips when
// it is unset. The integration task leaves it unset.
const AgentEnv = "MIKOSHI_INTEGRATION_AGENT"

const (
	storageAccount = "admin"
	storageKey     = "secret"
)

// ServiceZone is the time zone every service process runs in, through TZ:
// one whose offset is never zero (+05:30 all year, with no daylight
// saving), so a time the service encodes in time.Local rather than
// time.UTC shows an offset in its JSON on any date. The process reads the
// host's zone database, so a host without the zone fails the launch
// rather than running the service in UTC.
const ServiceZone = "Asia/Kolkata"

// Main is the suite's TestMain: it builds cmd/server once, with the race
// detector so the service runs under it too, runs the tests, and removes
// the build.
func Main(m *testing.M) {
	processtest.Main(m, "./cmd/server")
}

// Options shapes one service process. The zero value runs the service on
// the base configuration file and the harness's own variables alone,
// against a throwaway database of its own.
type Options struct {
	// Database is the throwaway database the service connects to, so
	// several processes can share one; nil makes a new one for the process.
	Database *pgtest.Database
	// Env appends further KEY=VALUE overrides, applied last.
	Env []string
}

// Service is one running service process: its address, its captured
// output, and its exit.
type Service struct {
	*processtest.Process
	addr   string
	client *webtest.Client
}

// Database creates an empty throwaway database on the server [DSNEnv]
// names, dropped when the test ends, for one or more service processes to
// share through [Options].
func Database(t testing.TB) *pgtest.Database {
	t.Helper()
	return pgtest.Create(t, DSNEnv, databasePrefix)
}

// Migrated creates a throwaway database as [Database] does and applies
// the messaging migration set and Mikoshi's above it, declaring pgvector,
// as the service's migrator does, for a test that runs a domain's store
// against the schema without a service process.
func Migrated(t testing.TB) *pgtest.Database {
	t.Helper()
	messagingSet, err := msgpg.Migrations()
	if err != nil {
		t.Fatalf("messaging migrations: %v", err)
	}
	opts := migrate.Options{Extensions: []migrate.Extension{{Name: pgvector.Extension}}}
	return pgtest.MigratedWith(t, DSNEnv, databasePrefix, opts, messagingSet, data.Migrations())
}

// Start runs the service with opts and returns once it is live: Launch
// then Ready.
func Start(t testing.TB, opts Options) *Service {
	t.Helper()
	return Launch(t, opts).Ready(t)
}

// Launch runs the service with opts on a reserved loopback port and returns
// without waiting, so a test can start several processes at once; Ready
// waits for one. The service connects to opts.Database, or to a new
// throwaway database when it is nil, through the MIKOSHI_DATABASE_*
// overrides, to the gateway [StorageEnv] names through the
// MIKOSHI_STORAGE_* overrides, in the configured bucket unless opts.Env
// names another, and to the NATS server [NATSEnv] names through
// MIKOSHI_NATS_URL, owning the configured stream, and, through
// MIKOSHI_INGEST_NATS_QUEUE_URL and MIKOSHI_BUNREI_NATS_URL, for its
// follow queue and Bunrei's job stream too.
func Launch(t testing.TB, opts Options) *Service {
	t.Helper()
	addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(processtest.FreePort(t)))
	s := &Service{addr: addr, client: webtest.NewClient("http://" + addr)}
	s.Process = processtest.Launch(t, serviceEnvironment(t, opts, addr)...)
	return s
}

// Run runs the service once with opts on a reserved loopback port, as
// [Launch] configures it, waits for it to exit, and returns its stdout,
// stderr, and exit code apart: the shape of a case whose service is
// expected to exit on its own.
func Run(t testing.TB, opts Options) processtest.Result {
	t.Helper()
	addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(processtest.FreePort(t)))
	return processtest.Run(t, processtest.Cmd{Env: serviceEnvironment(t, opts, addr)})
}

func serviceEnvironment(t testing.TB, opts Options, addr string) []string {
	t.Helper()
	db := opts.Database
	if db == nil {
		db = Database(t)
	}
	return environment(t, opts, addr, db.DSN, storageEndpoint(t), natsURL(t))
}

// Ready waits until the service's liveness probe answers, failing the test
// with the captured output if the process exits or the failsafe elapses
// first. The server is alone in the top layer of the service's graph, so a
// live probe means every node beneath it started.
func (s *Service) Ready(t testing.TB) *Service {
	t.Helper()
	s.Await(t, "liveness", func() bool { return webtest.Live(s.URL()) })
	return s
}

func storageEndpoint(t testing.TB) string {
	t.Helper()
	endpoint := os.Getenv(StorageEnv)
	if endpoint == "" {
		t.Fatalf("%s is not set; run the suite through mise run integration", StorageEnv)
	}
	return endpoint
}

func natsURL(t testing.TB) string {
	t.Helper()
	url := os.Getenv(NATSEnv)
	if url == "" {
		t.Fatalf("%s is not set; run the suite through mise run integration", NATSEnv)
	}
	return url
}

// ForwardNATS starts a forwarder to the NATS server [NATSEnv] names and
// returns it with the override, MIKOSHI_NATS_URL, that points a service
// process's broker of [EventStream] through it, so an outage case severs
// the broker's connection at the network and restores it.
func ForwardNATS(t testing.TB) (*processtest.Forwarder, string) {
	t.Helper()
	return forwardNATS(t, "MIKOSHI_NATS_URL")
}

// ForwardJobNATS starts a forwarder to the NATS server [NATSEnv] names, as
// [ForwardNATS] does, and returns it with the override,
// MIKOSHI_BUNREI_NATS_URL, that points a service process's broker of
// Bunrei's [JobStream] through it.
func ForwardJobNATS(t testing.TB) (*processtest.Forwarder, string) {
	t.Helper()
	return forwardNATS(t, "MIKOSHI_BUNREI_NATS_URL")
}

func forwardNATS(t testing.TB, env string) (*processtest.Forwarder, string) {
	t.Helper()
	u, err := url.Parse(natsURL(t))
	if err != nil {
		t.Fatalf("parse the NATS URL: %v", err)
	}
	f := processtest.Forward(t, u.Host)
	return f, env + "=nats://" + f.Addr()
}

// Bucket returns a client of the bucket name on the gateway [StorageEnv]
// names, with the credentials the harness hands every service process, so
// a test can check what the service keeps there. It creates nothing.
func Bucket(t testing.TB, name string) storage.Client {
	t.Helper()
	cfg := storage.Config{
		Endpoint:  storageEndpoint(t),
		Container: name,
		Account:   storageAccount,
		Key:       storageKey,
	}
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("finalize the bucket's storage config: %v", err)
	}
	client, err := s3.New(cfg)
	if err != nil {
		t.Fatalf("new s3 client: %v", err)
	}
	return client
}

// Objects returns a started go-storage Store over [Bucket]'s client of the
// bucket name, the bucket ensured by its Start, and shuts it down when the
// test ends, for a test that runs a domain over the object store without
// a service process.
func Objects(t testing.TB, name string) *storage.Store {
	t.Helper()
	cfg := storage.Config{Container: name}
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("finalize the store's storage config: %v", err)
	}
	store := storage.New(Bucket(t, name), cfg)
	if err := store.Start(t.Context()); err != nil {
		t.Fatalf("start the store of %s: %v", name, err)
	}
	t.Cleanup(func() { _ = store.Shutdown(context.Background()) })
	return store
}

// BucketName returns a bucket name no other test uses, for a service
// process's MIKOSHI_STORAGE_CONTAINER or [Objects], and, when the test ends,
// deletes every object in the bucket and the bucket itself on the gateway
// [StorageEnv] names, so no test's bucket outlives it. A bucket that was
// never created is left as it is.
func BucketName(t testing.TB) string {
	t.Helper()
	name := "mikoshi-" + strconv.FormatInt(time.Now().UnixNano(), 36)
	client := awss3.New(awss3.Options{
		Region:       "us-east-1",
		Credentials:  credentials.NewStaticCredentialsProvider(storageAccount, storageKey, ""),
		BaseEndpoint: aws.String(storageEndpoint(t)),
		UsePathStyle: true,
	})
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), processtest.Failsafe)
		defer cancel()
		if err := deleteBucket(ctx, client, name); err != nil {
			t.Errorf("delete the test's bucket %s: %v", name, err)
		}
	})
	return name
}

func deleteBucket(ctx context.Context, client *awss3.Client, name string) error {
	pages := awss3.NewListObjectsV2Paginator(client, &awss3.ListObjectsV2Input{Bucket: aws.String(name)})
	for pages.HasMorePages() {
		page, err := pages.NextPage(ctx)
		if _, missing := errors.AsType[*types.NoSuchBucket](err); missing {
			return nil
		}
		if err != nil {
			return fmt.Errorf("list its objects: %w", err)
		}
		for _, o := range page.Contents {
			if _, err := client.DeleteObject(ctx, &awss3.DeleteObjectInput{Bucket: aws.String(name), Key: o.Key}); err != nil {
				return fmt.Errorf("delete object %s: %w", aws.ToString(o.Key), err)
			}
		}
	}
	_, err := client.DeleteBucket(ctx, &awss3.DeleteBucketInput{Bucket: aws.String(name)})
	return err
}

func environment(t testing.TB, opts Options, addr, dsn, storageEndpoint, natsURL string) []string {
	t.Helper()
	host, port, _ := net.SplitHostPort(addr)
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatalf("parse database DSN: %v", err)
	}
	password, _ := u.User.Password()
	if _, err := time.LoadLocation(ServiceZone); err != nil {
		t.Fatalf("load the service zone from the host's zone database: %v", err)
	}
	env := []string{
		"TZ=" + ServiceZone,
		"MIKOSHI_ENV=",
		"MIKOSHI_LOG_LEVEL=debug",
		"MIKOSHI_LOG_FORMAT=text",
		"MIKOSHI_SERVER_HOST=" + host,
		"MIKOSHI_SERVER_PORT=" + port,
		"MIKOSHI_DATABASE_HOST=" + u.Hostname(),
		"MIKOSHI_DATABASE_PORT=" + u.Port(),
		"MIKOSHI_DATABASE_NAME=" + u.Path[1:],
		"MIKOSHI_DATABASE_USER=" + u.User.Username(),
		"MIKOSHI_DATABASE_PASSWORD=" + password,
		"MIKOSHI_STORAGE_ENDPOINT=" + storageEndpoint,
		"MIKOSHI_STORAGE_ACCOUNT=" + storageAccount,
		"MIKOSHI_STORAGE_KEY=" + storageKey,
		"MIKOSHI_NATS_URL=" + natsURL,
		"MIKOSHI_INGEST_NATS_QUEUE_URL=" + natsURL,
		"MIKOSHI_BUNREI_NATS_URL=" + natsURL,
	}
	return append(env, opts.Env...)
}

// Kill ends the service process with SIGKILL, as a replica that crashes
// or is evicted ends, with no shutdown: it acknowledges no delivery and
// releases nothing it holds, which lapses as the process's connections
// drop or its deliveries' ack waits run out. It finds the process by the
// server port in its environment under /proc, so it runs on Linux alone,
// and waits for it to exit.
func (s *Service) Kill(t testing.TB) {
	t.Helper()
	_, port, _ := net.SplitHostPort(s.addr)
	want := []byte("MIKOSHI_SERVER_PORT=" + port)
	entries, err := os.ReadDir("/proc")
	if err != nil {
		t.Fatalf("list processes: %v", err)
	}
	for _, e := range entries {
		pid, err := strconv.Atoi(e.Name())
		if err != nil || pid == os.Getpid() {
			continue
		}
		environ, err := os.ReadFile("/proc/" + e.Name() + "/environ")
		if err != nil || !slices.ContainsFunc(bytes.Split(environ, []byte{0}), func(v []byte) bool { return bytes.Equal(v, want) }) {
			continue
		}
		if err := syscall.Kill(pid, syscall.SIGKILL); err != nil {
			t.Fatalf("kill process %d: %v", pid, err)
		}
		s.Wait(t)
		return
	}
	t.Fatalf("no process serves %s", s.addr)
}

// Addr is the service's address, host:port.
func (s *Service) Addr() string { return s.addr }

// URL is the service's base URL.
func (s *Service) URL() string { return "http://" + s.addr }

// Client returns the client bound to the service, one per process so its
// connection is reused across calls.
func (s *Service) Client() *webtest.Client { return s.client }
