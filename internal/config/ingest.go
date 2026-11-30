package config

import (
	"errors"
	"fmt"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	libconfig "github.com/standards-lab/go-core/config"
	"github.com/standards-lab/go-messaging/nats"
)

const (
	defaultIngestProfile    = "standard@v1"
	defaultIngestFollowers  = 8
	defaultIngestMaxDeliver = 5
	defaultIngestAckWait    = 30 * time.Second
	defaultIngestStream     = "MIKOSHI_WORK"
	defaultIngestSubject    = "mikoshi-work.ingest"
	defaultIngestDeadLetter = "mikoshi-work.dead"
)

var (
	defaultIngestBackoff = []libconfig.Duration{
		libconfig.Duration(30 * time.Second), libconfig.Duration(2 * time.Minute), libconfig.Duration(10 * time.Minute),
	}
	versionedProfile = regexp.MustCompile(`^\S+@v[1-9][0-9]*$`)
)

// IngestConfig is how Mikoshi ingests its content through Bunrei: Profile,
// the versioned Bunrei processing profile every submission names;
// Followers, the most job follows one replica runs at once; and the follow
// queue's delivery policy, go-messaging's messaging.Worker fields of the
// same names: MaxDeliver, the attempts on one follow; AckWait, a
// delivery's life with no successful extension; and Backoff, the wait
// after each failed attempt, the last repeated. NATSQueue is the follow
// queue itself, go-messaging's NATS work queue on a stream Mikoshi owns,
// its subjects outside the mikoshi.> its event stream captures. A file's
// Backoff replaces the one beneath it whole. Pointer fields distinguish
// unset from zero.
type IngestConfig struct {
	Profile    string               `json:"profile"`
	Followers  *int                 `json:"followers"`
	MaxDeliver *int                 `json:"max_deliver"`
	AckWait    *libconfig.Duration  `json:"ack_wait"`
	Backoff    []libconfig.Duration `json:"backoff"`
	NATSQueue  nats.QueueConfig     `json:"nats_queue"`
	// Env records the environment-variable names Finalize composed and read.
	Env IngestEnv `json:"-"`
}

// IngestEnv holds the environment-variable names of the ingest block.
type IngestEnv struct {
	Profile    string
	Followers  string
	MaxDeliver string
	AckWait    string
	Backoff    string
}

// Merge overlays src's set fields onto the receiver; a set Backoff
// replaces the receiver's whole.
func (c *IngestConfig) Merge(src *IngestConfig) {
	if src == nil {
		return
	}
	if src.Profile != "" {
		c.Profile = src.Profile
	}
	mergePtr(&c.Followers, src.Followers)
	mergePtr(&c.MaxDeliver, src.MaxDeliver)
	mergePtr(&c.AckWait, src.AckWait)
	if src.Backoff != nil {
		c.Backoff = src.Backoff
	}
	c.NATSQueue.Merge(&src.NATSQueue)
}

// Finalize applies the defaults, the standard@v1 profile, 8 followers, 5
// deliveries, a 30s ack wait, a backoff of 30s, 2m, and 10m, and a follow
// queue Mikoshi owns on the stream MIKOSHI_WORK, its work subject
// mikoshi-work.ingest and its dead letters on mikoshi-work.dead; reads the
// block's environment overrides, the backoff as a comma-separated list of
// durations and the queue's as <PREFIX>_INGEST_NATS_QUEUE_URL and the rest
// go-messaging's provider reads; and validates: a profile of the form
// <name>@v<version>, followers and max_deliver at least 1, a positive
// ack_wait, no negative backoff, and a queue go-messaging's provider
// accepts. An empty prefix composes empty names, which disable the
// overrides.
func (c *IngestConfig) Finalize(envPrefix string) error {
	if c.Profile == "" {
		c.Profile = defaultIngestProfile
	}
	if c.Followers == nil {
		c.Followers = new(defaultIngestFollowers)
	}
	if c.MaxDeliver == nil {
		c.MaxDeliver = new(defaultIngestMaxDeliver)
	}
	if c.AckWait == nil {
		c.AckWait = new(libconfig.Duration(defaultIngestAckWait))
	}
	if c.Backoff == nil {
		c.Backoff = append([]libconfig.Duration{}, defaultIngestBackoff...)
	}
	c.defaultQueue()
	c.Env = IngestEnv{
		Profile:    libconfig.EnvName(envPrefix, "ingest_profile"),
		Followers:  libconfig.EnvName(envPrefix, "ingest_followers"),
		MaxDeliver: libconfig.EnvName(envPrefix, "ingest_max_deliver"),
		AckWait:    libconfig.EnvName(envPrefix, "ingest_ack_wait"),
		Backoff:    libconfig.EnvName(envPrefix, "ingest_backoff"),
	}
	if err := c.applyEnv(); err != nil {
		return err
	}
	if err := c.NATSQueue.Finalize(libconfig.EnvName(envPrefix, "ingest")); err != nil {
		return err
	}
	return c.validate()
}

func (c *IngestConfig) defaultQueue() {
	q := &c.NATSQueue
	if q.Stream == "" {
		q.Stream = defaultIngestStream
	}
	if q.Subject == "" {
		q.Subject = defaultIngestSubject
	}
	if q.DeadLetter == "" {
		q.DeadLetter = defaultIngestDeadLetter
	}
	if q.Owner == nil {
		q.Owner = new(true)
	}
}

func (c *IngestConfig) applyEnv() error {
	if v := os.Getenv(c.Env.Profile); v != "" {
		c.Profile = v
	}
	if err := libconfig.SetFromEnv(&c.Followers, c.Env.Followers, strconv.Atoi); err != nil {
		return err
	}
	if err := libconfig.SetFromEnv(&c.MaxDeliver, c.Env.MaxDeliver, strconv.Atoi); err != nil {
		return err
	}
	if err := libconfig.SetDurationFromEnv(&c.AckWait, c.Env.AckWait); err != nil {
		return err
	}
	backoff := &c.Backoff
	if err := libconfig.SetFromEnv(&backoff, c.Env.Backoff, parseDurations); err != nil {
		return err
	}
	c.Backoff = *backoff
	return nil
}

func (c *IngestConfig) validate() error {
	var errs []error
	if !versionedProfile.MatchString(c.Profile) {
		errs = append(errs, fmt.Errorf("profile must be <name>@v<version>, got %q", c.Profile))
	}
	if *c.Followers < 1 {
		errs = append(errs, fmt.Errorf("followers must be at least 1, got %d", *c.Followers))
	}
	if *c.MaxDeliver < 1 {
		errs = append(errs, fmt.Errorf("max_deliver must be at least 1, got %d", *c.MaxDeliver))
	}
	if *c.AckWait <= 0 {
		errs = append(errs, fmt.Errorf("ack_wait must be positive, got %s", c.AckWait))
	}
	for i, d := range c.Backoff {
		if d < 0 {
			errs = append(errs, fmt.Errorf("backoff[%d] must not be negative, got %s", i, d))
		}
	}
	return errors.Join(errs...)
}

func parseDurations(v string) ([]libconfig.Duration, error) {
	items := strings.Split(v, ",")
	ds := make([]libconfig.Duration, len(items))
	for i, item := range items {
		if err := ds[i].Set(strings.TrimSpace(item)); err != nil {
			return nil, err
		}
	}
	return ds, nil
}
