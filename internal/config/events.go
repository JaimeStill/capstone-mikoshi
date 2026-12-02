package config

import (
	"fmt"
	"strconv"

	libconfig "github.com/standards-lab/go-core/config"
)

const defaultEventsMaxReads = 128

// EventsConfig is the service-owned policy of the event relay: the most
// reads of GET /api/events one replica serves at once. It is fixed at
// startup. Pointer fields distinguish unset from zero.
type EventsConfig struct {
	MaxReads *int `json:"max_reads"`
	// Env records the environment-variable names Finalize composed and read.
	Env EventsEnv `json:"-"`
}

// EventsEnv holds the environment-variable names of the events block.
type EventsEnv struct {
	MaxReads string
}

// Merge overlays src's set fields onto the receiver.
func (c *EventsConfig) Merge(src *EventsConfig) {
	if src == nil {
		return
	}
	mergePtr(&c.MaxReads, src.MaxReads)
}

// Finalize applies the default, 128 concurrent reads, reads the block's
// environment override, and validates that max_reads is positive. An empty
// prefix composes an empty name, which disables the override.
func (c *EventsConfig) Finalize(envPrefix string) error {
	if c.MaxReads == nil {
		c.MaxReads = new(defaultEventsMaxReads)
	}
	c.Env = EventsEnv{MaxReads: libconfig.EnvName(envPrefix, "events_max_reads")}
	if err := libconfig.SetFromEnv(&c.MaxReads, c.Env.MaxReads, strconv.Atoi); err != nil {
		return err
	}
	if *c.MaxReads < 1 {
		return fmt.Errorf("max_reads must be positive, got %d", *c.MaxReads)
	}
	return nil
}
