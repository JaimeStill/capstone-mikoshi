package events

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"uuid"

	"github.com/JaimeStill/capstone-bunrei/client"
	"github.com/standards-lab/go-core/event"
	"github.com/standards-lab/go-messaging"
)

// Jobs is Bunrei's job stream as the relay reads it: Stream, its
// History; Prefix, the namespace of its event types, such as bunrei.job;
// and Profile, the Bunrei processing profile Mikoshi submits its content
// under.
type Jobs struct {
	Stream  messaging.History
	Prefix  string
	Profile string
}

type matcher struct {
	store   *store
	profile string
	types   []string
	content string
	jobs    map[string]bool
}

func (m *matcher) keep(ctx context.Context, e event.Event) (bool, error) {
	wanted := len(m.types) == 0 || slices.Contains(m.types, e.Type)
	job := e.Extensions[client.ExtCorrelation]
	if mine, seen := m.jobs[job]; seen {
		return wanted && mine, nil
	}
	if e.Type != client.TypeQueued && !wanted {
		return false, nil
	}
	mine, settled, err := m.match(ctx, job, e)
	if err != nil {
		return false, err
	}
	if settled {
		m.jobs[job] = mine
	}
	return wanted && mine, nil
}

func (m *matcher) match(ctx context.Context, job string, e event.Event) (mine, settled bool, err error) {
	if _, err := uuid.Parse(job); err != nil {
		return false, false, nil
	}
	content, recorded, err := m.store.submission(ctx, job)
	if err != nil {
		return false, false, fmt.Errorf("events: find job %s: %w", job, err)
	}
	if recorded {
		return m.content == "" || content == m.content, true, nil
	}
	if e.Type != client.TypeQueued {
		return false, false, nil
	}
	var q client.Queued
	if json.Unmarshal(e.Data, &q) != nil || q.Profile != m.profile || (m.content != "" && q.SHA256 != m.content) {
		return false, true, nil
	}
	held, err := m.store.held(ctx, q.SHA256)
	if err != nil {
		return false, false, fmt.Errorf("events: find the content of job %s: %w", job, err)
	}
	return held, true, nil
}
