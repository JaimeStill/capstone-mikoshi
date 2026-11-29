package config_test

import (
	"strings"
	"testing"
	"time"

	libconfig "github.com/standards-lab/go-core/config"

	"github.com/JaimeStill/capstone-mikoshi/internal/config"
	"github.com/JaimeStill/capstone-mikoshi/internal/config/configtest"
)

func TestAgent_FinalizeDefaults(t *testing.T) {
	cfg := configtest.Minimal()
	if err := cfg.Finalize(""); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	a := cfg.Agent
	if a.BaseURL != "" || a.Model != "agent" || a.Token != "" {
		t.Errorf("base_url, model, token = %q, %q, %q, want empty, agent, empty", a.BaseURL, a.Model, a.Token)
	}
	if a.Timeout.Duration() != 2*time.Minute || a.Lease.Duration() != 5*time.Minute {
		t.Errorf("timeout, lease = %s, %s, want 2m, 5m", a.Timeout, a.Lease)
	}
	if *a.MaxCalls != 8 || *a.ReadTextCap != 32<<10 || *a.ExtractTextCap != 128<<10 || *a.EventTextCap != 64<<10 {
		t.Errorf("max_calls, read_text_cap, extract_text_cap, event_text_cap = %d, %d, %d, %d, want 8, 32768, 131072, 65536",
			*a.MaxCalls, *a.ReadTextCap, *a.ExtractTextCap, *a.EventTextCap)
	}
	if !strings.Contains(a.SystemPrompt, "A person's message that arrives while you are answering may change the task: decide whether to fold it into the work in progress or to start over.") {
		t.Errorf("system_prompt = %q, want the default prompt, telling the model a mid-answer message may change the task", a.SystemPrompt)
	}
	if *a.MaxSubagents != 4 {
		t.Errorf("max_subagents = %d, want 4", *a.MaxSubagents)
	}
	if a.Env != (config.AgentEnv{}) {
		t.Errorf("Agent.Env = %+v, want empty under the empty prefix", a.Env)
	}
}

func TestAgent_MergeOverlaysSetFields(t *testing.T) {
	base := &config.Config{}
	base.Agent.BaseURL = "http://a/v1"
	base.Agent.SystemPrompt = "base prompt"
	base.Agent.Timeout = new(libconfig.Duration(time.Second))
	base.Agent.MaxCalls = new(3)
	base.Agent.MaxSubagents = new(2)

	overlay := &config.Config{}
	overlay.Agent.Token = "t"
	overlay.Agent.SystemPrompt = "overlay prompt"
	overlay.Agent.Lease = new(libconfig.Duration(time.Hour))
	overlay.Agent.EventTextCap = new(100)
	overlay.Agent.ExtractTextCap = new(300)
	overlay.Agent.MaxSubagents = new(6)

	base.Merge(overlay)

	a := base.Agent
	if a.BaseURL != "http://a/v1" || a.Token != "t" || a.SystemPrompt != "overlay prompt" {
		t.Errorf("base_url, token, system_prompt = %q, %q, %q, want http://a/v1, t, overlay prompt", a.BaseURL, a.Token, a.SystemPrompt)
	}
	if a.Timeout.Duration() != time.Second || a.Lease.Duration() != time.Hour {
		t.Errorf("timeout, lease = %s, %s, want 1s, 1h", a.Timeout, a.Lease)
	}
	if *a.MaxCalls != 3 || a.ReadTextCap != nil || *a.ExtractTextCap != 300 || *a.EventTextCap != 100 {
		t.Errorf("max_calls, read_text_cap, extract_text_cap, event_text_cap = %d, %v, %d, %d, want 3, unset, 300, 100",
			*a.MaxCalls, a.ReadTextCap, *a.ExtractTextCap, *a.EventTextCap)
	}
	if *a.MaxSubagents != 6 {
		t.Errorf("max_subagents = %d, want the overlay's 6", *a.MaxSubagents)
	}
}

func TestAgent_FinalizeEnvOverrides(t *testing.T) {
	t.Setenv("MIKOSHI_AGENT_BASE_URL", "https://agent.example/v1")
	t.Setenv("MIKOSHI_AGENT_MODEL", "gpt-oss")
	t.Setenv("MIKOSHI_AGENT_TOKEN", "from-env")
	t.Setenv("MIKOSHI_AGENT_TIMEOUT", "10s")
	t.Setenv("MIKOSHI_AGENT_SYSTEM_PROMPT", "be brief")
	t.Setenv("MIKOSHI_AGENT_MAX_CALLS", "4")
	t.Setenv("MIKOSHI_AGENT_MAX_SUBAGENTS", "2")
	t.Setenv("MIKOSHI_AGENT_LEASE", "30s")
	t.Setenv("MIKOSHI_AGENT_READ_TEXT_CAP", "1000")
	t.Setenv("MIKOSHI_AGENT_EXTRACT_TEXT_CAP", "3000")
	t.Setenv("MIKOSHI_AGENT_EVENT_TEXT_CAP", "2000")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}

	a := cfg.Agent
	if a.BaseURL != "https://agent.example/v1" || a.Model != "gpt-oss" || a.Token != "from-env" || a.SystemPrompt != "be brief" {
		t.Errorf("base_url, model, token, system_prompt = %q, %q, %q, %q, want the environment's", a.BaseURL, a.Model, a.Token, a.SystemPrompt)
	}
	if a.Timeout.Duration() != 10*time.Second || a.Lease.Duration() != 30*time.Second {
		t.Errorf("timeout, lease = %s, %s, want 10s, 30s", a.Timeout, a.Lease)
	}
	if *a.MaxCalls != 4 || *a.ReadTextCap != 1000 || *a.ExtractTextCap != 3000 || *a.EventTextCap != 2000 {
		t.Errorf("max_calls, read_text_cap, extract_text_cap, event_text_cap = %d, %d, %d, %d, want 4, 1000, 3000, 2000",
			*a.MaxCalls, *a.ReadTextCap, *a.ExtractTextCap, *a.EventTextCap)
	}
	if *a.MaxSubagents != 2 {
		t.Errorf("max_subagents = %d, want the environment's 2", *a.MaxSubagents)
	}
	want := config.AgentEnv{
		BaseURL:        "MIKOSHI_AGENT_BASE_URL",
		Model:          "MIKOSHI_AGENT_MODEL",
		Token:          "MIKOSHI_AGENT_TOKEN",
		Timeout:        "MIKOSHI_AGENT_TIMEOUT",
		SystemPrompt:   "MIKOSHI_AGENT_SYSTEM_PROMPT",
		MaxCalls:       "MIKOSHI_AGENT_MAX_CALLS",
		MaxSubagents:   "MIKOSHI_AGENT_MAX_SUBAGENTS",
		Lease:          "MIKOSHI_AGENT_LEASE",
		ReadTextCap:    "MIKOSHI_AGENT_READ_TEXT_CAP",
		ExtractTextCap: "MIKOSHI_AGENT_EXTRACT_TEXT_CAP",
		EventTextCap:   "MIKOSHI_AGENT_EVENT_TEXT_CAP",
	}
	if a.Env != want {
		t.Errorf("Agent.Env = %+v, want %+v", a.Env, want)
	}
}

func TestAgent_FinalizeAcceptsALeaseEqualToTheTimeout(t *testing.T) {
	t.Setenv("MIKOSHI_AGENT_TIMEOUT", "1m")
	t.Setenv("MIKOSHI_AGENT_LEASE", "1m")

	cfg := configtest.Minimal()
	if err := cfg.Finalize("mikoshi"); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
}

func TestAgent_FinalizeRejectsInvalidAgent(t *testing.T) {
	const token = "s3cret-token"
	cases := map[string]struct {
		env  map[string]string
		want string
	}{
		"timeout zero":                  {map[string]string{"TIMEOUT": "0s"}, "timeout must be positive"},
		"timeout not a duration":        {map[string]string{"TIMEOUT": "soon"}, "MIKOSHI_AGENT_TIMEOUT"},
		"lease negative":                {map[string]string{"LEASE": "-1m"}, "lease must be positive"},
		"lease shorter than timeout":    {map[string]string{"TIMEOUT": "2m", "LEASE": "1m"}, "lease must be at least timeout"},
		"max calls zero":                {map[string]string{"MAX_CALLS": "0"}, "max_calls must be positive"},
		"max calls not a number":        {map[string]string{"MAX_CALLS": "many"}, "MIKOSHI_AGENT_MAX_CALLS"},
		"max subagents zero":            {map[string]string{"MAX_SUBAGENTS": "0"}, "max_subagents must be positive"},
		"max subagents not a number":    {map[string]string{"MAX_SUBAGENTS": "few"}, "MIKOSHI_AGENT_MAX_SUBAGENTS"},
		"read text cap negative":        {map[string]string{"READ_TEXT_CAP": "-1"}, "read_text_cap must be positive"},
		"extract text cap zero":         {map[string]string{"EXTRACT_TEXT_CAP": "0"}, "extract_text_cap must be positive"},
		"extract text cap negative":     {map[string]string{"EXTRACT_TEXT_CAP": "-5"}, "extract_text_cap must be positive"},
		"extract text cap not a number": {map[string]string{"EXTRACT_TEXT_CAP": "lots"}, "MIKOSHI_AGENT_EXTRACT_TEXT_CAP"},
		"event text cap zero":           {map[string]string{"EVENT_TEXT_CAP": "0"}, "event_text_cap must be positive"},
		"event text cap over 512 KiB":   {map[string]string{"EVENT_TEXT_CAP": "524289"}, "event_text_cap must be at most"},
		"base_url unparsable":           {map[string]string{"BASE_URL": "http://[::1"}, "base_url must be an absolute"},
		"base_url relative":             {map[string]string{"BASE_URL": "agent/v1"}, "base_url must be an absolute"},
		"base_url without host":         {map[string]string{"BASE_URL": "http:///v1"}, "base_url must be an absolute"},
		"base_url another scheme":       {map[string]string{"BASE_URL": "ftp://host/v1"}, "base_url must be an absolute"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Setenv("MIKOSHI_AGENT_TOKEN", token)
			for k, v := range tc.env {
				t.Setenv("MIKOSHI_AGENT_"+k, v)
			}

			cfg := configtest.Minimal()
			err := cfg.Finalize("mikoshi")
			if err == nil {
				t.Fatal("Finalize accepted an invalid agent block")
			}
			if !strings.Contains(err.Error(), "agent:") || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("error = %v, want the agent block wrap naming %s", err, tc.want)
			}
			if strings.Contains(err.Error(), token) {
				t.Errorf("error = %v, carries the token", err)
			}
		})
	}
}
