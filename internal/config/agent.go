package config

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"time"

	libconfig "github.com/standards-lab/go-core/config"
)

const (
	defaultAgentModel          = "agent"
	defaultAgentTimeout        = 2 * time.Minute
	defaultAgentMaxCalls       = 8
	defaultAgentMaxSubagents   = 4
	defaultAgentLease          = 5 * time.Minute
	defaultAgentReadTextCap    = 32 << 10
	defaultAgentExtractTextCap = 128 << 10
	defaultAgentEventTextCap   = 64 << 10
	maxAgentEventTextCap       = 512 << 10
)

const defaultAgentSystemPrompt = "You answer questions about the documents in one context, the set of items the person selected. " +
	"Find what the context holds with the search, list, and read tools, and answer only from what they return. " +
	"Each search hit and read chunk carries a handle, such as h3. Cite each passage you use by writing its handle in square brackets right after the statement it supports, such as [h3], or [h3, h5] for several. " +
	"When the context does not hold the answer, say so. " +
	"A person's message that arrives while you are answering may change the task: decide whether to fold it into the work in progress or to start over."

// AgentConfig is the agent the chat answers through: its OpenAI-compatible
// base URL, the served model, the bearer token, the timeout of one model
// call, and the default system prompt; the most model calls one answer
// makes, the most sub-agents one answer runs at once, the lease a
// session's answer holds, renewed on each model call, and the most bytes
// of text the read tool returns, the extract tool sends the model, and a
// turn's event carries. An empty BaseURL configures no agent: the chat
// answers no message, and the session routes still serve. Token comes from
// the secrets layer or the environment, never a committed file, and
// Finalize's errors never carry it. Pointer fields distinguish unset from
// zero.
type AgentConfig struct {
	BaseURL        string              `json:"base_url"`
	Model          string              `json:"model"`
	Token          string              `json:"token"`
	Timeout        *libconfig.Duration `json:"timeout"`
	SystemPrompt   string              `json:"system_prompt"`
	MaxCalls       *int                `json:"max_calls"`
	MaxSubagents   *int                `json:"max_subagents"`
	Lease          *libconfig.Duration `json:"lease"`
	ReadTextCap    *int                `json:"read_text_cap"`
	ExtractTextCap *int                `json:"extract_text_cap"`
	EventTextCap   *int                `json:"event_text_cap"`
	// Env records the environment-variable names Finalize composed and read.
	Env AgentEnv `json:"-"`
}

// AgentEnv holds the environment-variable names of the agent block.
type AgentEnv struct {
	BaseURL        string
	Model          string
	Token          string
	Timeout        string
	SystemPrompt   string
	MaxCalls       string
	MaxSubagents   string
	Lease          string
	ReadTextCap    string
	ExtractTextCap string
	EventTextCap   string
}

// Merge overlays src's set fields onto the receiver.
func (c *AgentConfig) Merge(src *AgentConfig) {
	if src == nil {
		return
	}
	for _, f := range []struct{ dest, src *string }{
		{&c.BaseURL, &src.BaseURL},
		{&c.Model, &src.Model},
		{&c.Token, &src.Token},
		{&c.SystemPrompt, &src.SystemPrompt},
	} {
		if *f.src != "" {
			*f.dest = *f.src
		}
	}
	mergePtr(&c.Timeout, src.Timeout)
	mergePtr(&c.Lease, src.Lease)
	mergePtr(&c.MaxCalls, src.MaxCalls)
	mergePtr(&c.MaxSubagents, src.MaxSubagents)
	mergePtr(&c.ReadTextCap, src.ReadTextCap)
	mergePtr(&c.ExtractTextCap, src.ExtractTextCap)
	mergePtr(&c.EventTextCap, src.EventTextCap)
}

// Finalize applies the defaults, the model agent, the model gateway's
// alias, a 2m timeout, the default system prompt, 8 model calls per answer, 4
// sub-agents at once, a 5m lease, 32 KiB of read text, 128 KiB of extract
// text, and 64 KiB of event text; reads the block's environment overrides;
// and validates: a timeout, a lease, a most model calls, a most
// sub-agents, and the three text caps positive, the lease at least the
// timeout, the event text cap at most 512 KiB, so a turn's event stays
// well under 1 MB, and, when BaseURL is set, an absolute http or https
// URL. An empty prefix composes empty names, which disable the overrides.
func (c *AgentConfig) Finalize(envPrefix string) error {
	c.applyDefaults()
	c.Env = AgentEnv{
		BaseURL:        libconfig.EnvName(envPrefix, "agent_base_url"),
		Model:          libconfig.EnvName(envPrefix, "agent_model"),
		Token:          libconfig.EnvName(envPrefix, "agent_token"),
		Timeout:        libconfig.EnvName(envPrefix, "agent_timeout"),
		SystemPrompt:   libconfig.EnvName(envPrefix, "agent_system_prompt"),
		MaxCalls:       libconfig.EnvName(envPrefix, "agent_max_calls"),
		MaxSubagents:   libconfig.EnvName(envPrefix, "agent_max_subagents"),
		Lease:          libconfig.EnvName(envPrefix, "agent_lease"),
		ReadTextCap:    libconfig.EnvName(envPrefix, "agent_read_text_cap"),
		ExtractTextCap: libconfig.EnvName(envPrefix, "agent_extract_text_cap"),
		EventTextCap:   libconfig.EnvName(envPrefix, "agent_event_text_cap"),
	}
	if err := c.applyEnv(); err != nil {
		return err
	}
	return c.validate()
}

func (c *AgentConfig) applyDefaults() {
	if c.Model == "" {
		c.Model = defaultAgentModel
	}
	if c.Timeout == nil {
		c.Timeout = new(libconfig.Duration(defaultAgentTimeout))
	}
	if c.SystemPrompt == "" {
		c.SystemPrompt = defaultAgentSystemPrompt
	}
	if c.MaxCalls == nil {
		c.MaxCalls = new(defaultAgentMaxCalls)
	}
	if c.MaxSubagents == nil {
		c.MaxSubagents = new(defaultAgentMaxSubagents)
	}
	if c.Lease == nil {
		c.Lease = new(libconfig.Duration(defaultAgentLease))
	}
	if c.ReadTextCap == nil {
		c.ReadTextCap = new(defaultAgentReadTextCap)
	}
	if c.ExtractTextCap == nil {
		c.ExtractTextCap = new(defaultAgentExtractTextCap)
	}
	if c.EventTextCap == nil {
		c.EventTextCap = new(defaultAgentEventTextCap)
	}
}

func (c *AgentConfig) applyEnv() error {
	for _, f := range []struct {
		dest *string
		name string
	}{
		{&c.BaseURL, c.Env.BaseURL},
		{&c.Model, c.Env.Model},
		{&c.Token, c.Env.Token},
		{&c.SystemPrompt, c.Env.SystemPrompt},
	} {
		if v := os.Getenv(f.name); v != "" {
			*f.dest = v
		}
	}
	if err := libconfig.SetDurationFromEnv(&c.Timeout, c.Env.Timeout); err != nil {
		return err
	}
	if err := libconfig.SetDurationFromEnv(&c.Lease, c.Env.Lease); err != nil {
		return err
	}
	for _, f := range []struct {
		dest **int
		name string
	}{
		{&c.MaxCalls, c.Env.MaxCalls},
		{&c.MaxSubagents, c.Env.MaxSubagents},
		{&c.ReadTextCap, c.Env.ReadTextCap},
		{&c.ExtractTextCap, c.Env.ExtractTextCap},
		{&c.EventTextCap, c.Env.EventTextCap},
	} {
		if err := libconfig.SetFromEnv(f.dest, f.name, strconv.Atoi); err != nil {
			return err
		}
	}
	return nil
}

func (c *AgentConfig) validate() error {
	for _, f := range []struct {
		name  string
		value time.Duration
	}{
		{"timeout", c.Timeout.Duration()},
		{"lease", c.Lease.Duration()},
	} {
		if f.value <= 0 {
			return fmt.Errorf("%s must be positive, got %s", f.name, f.value)
		}
	}
	for _, f := range []struct {
		name  string
		value int
	}{
		{"max_calls", *c.MaxCalls},
		{"max_subagents", *c.MaxSubagents},
		{"read_text_cap", *c.ReadTextCap},
		{"extract_text_cap", *c.ExtractTextCap},
		{"event_text_cap", *c.EventTextCap},
	} {
		if f.value < 1 {
			return fmt.Errorf("%s must be positive, got %d", f.name, f.value)
		}
	}
	if *c.Lease < *c.Timeout {
		return fmt.Errorf("lease must be at least timeout (%s), got %s", *c.Timeout, *c.Lease)
	}
	if *c.EventTextCap > maxAgentEventTextCap {
		return fmt.Errorf("event_text_cap must be at most %d, got %d", maxAgentEventTextCap, *c.EventTextCap)
	}
	if c.BaseURL == "" {
		return nil
	}
	u, err := url.Parse(c.BaseURL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return errors.New("base_url must be an absolute http or https URL")
	}
	return nil
}
