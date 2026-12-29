package chat

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/standards-lab/go-ai/protocol"
	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/sqlate"
	"github.com/standards-lab/sqlate/query"
)

const (
	passageLength = 200
	passageLead   = 60
	passageSlack  = 20
	longestMark   = 32
)

// Said returns one page of the turns in which something was said, of the
// sessions of every context, the latest first, each with a passage of it,
// and the read's paging, honoring the parsed query's page or cursor and
// size, the total not counted. It reads what people wrote and what the
// agent answered, and neither what a tool or a sub-agent returned nor any
// sub-agent's own session.
//
// "q", required, at most 200 characters, holds the words: a turn answers
// it when what was said in it holds each of them, in any case and with its
// accents as they are, as a whole word or a part of one. One of them must
// have two characters: one alone is in almost every turn, so q without
// such a word is ErrValidation. "context" is
// [Service.AllSessions]'s, and so are the refusals of any other filter, of
// a sort, and of a cursor.
//
// The read has the policy's SaidLimit for each of its statements, and one
// that takes longer is ended in the database: ErrSaidTooLong.
func (s *Service) Said(ctx context.Context, q web.Query) ([]SaidTurn, web.Paging, error) {
	if len(q.Sort) > 0 {
		return nil, web.Paging{}, fmt.Errorf("%w: what was said is read latest first and takes no sort", ErrValidation)
	}
	f, err := sessionFilterOf(q.Filters)
	if err != nil {
		return nil, web.Paging{}, err
	}
	if !slices.ContainsFunc(f.words, func(w string) bool { return utf8.RuneCountInString(w) > 1 }) {
		return nil, web.Paging{}, fmt.Errorf("%w: q must hold a word of at least 2 characters", ErrValidation)
	}
	return s.store.said(ctx, q, f, s.policy.SaidLimit)
}

func (s *store) said(ctx context.Context, q web.Query, f sessionFilter, limit time.Duration) ([]SaidTurn, web.Paging, error) {
	d := query.Directives{Total: query.TotalNone, Sort: []query.Sort{{Field: "said_at", Descending: true}}}
	var paging web.Paging
	page, err := s.db.Transact(ctx, func(tx *sqlate.Tx) ([]SaidTurn, error) {
		if _, err := s.saidSettings.Exec(ctx, tx, query.Args{"timeout": strconv.FormatInt(max(limit.Milliseconds(), 1), 10)}); err != nil {
			return nil, err
		}
		in, err := s.contextIn(ctx, tx, f)
		if err != nil {
			return nil, err
		}
		page, p, err := pageOf(ctx, tx, s.saidTurns, d, q, longestFirst(f.patterns()).With("context_id", in))
		paging = p
		if err != nil || len(page) == 0 {
			return page, err
		}
		if err := s.passagesIn(ctx, tx, page, f.words); err != nil {
			return nil, err
		}
		paths, err := pathsOver(ctx, s, tx, page, func(t SaidTurn) string { return t.ContextID })
		for i, t := range page {
			page[i].Path = paths[t.ContextID]
		}
		return page, err
	}, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	if ended, ok := errors.AsType[interface {
		error
		SQLState() string
	}](err); ok && ended.SQLState() == queryCanceled && ctx.Err() == nil {
		return nil, web.Paging{}, fmt.Errorf("%w: %w", ErrSaidTooLong, err)
	}
	return page, paging, err
}

func longestFirst(patterns []string) query.Args {
	slices.SortStableFunc(patterns, func(a, b string) int { return utf8.RuneCountInString(b) - utf8.RuneCountInString(a) })
	for len(patterns) < 3 {
		patterns = append(patterns, "%")
	}
	return query.Args{"first": patterns[0], "second": patterns[1], "third": patterns[2], "rest": patterns[3:]}
}

const queryCanceled = "57014"

func (s *store) passagesIn(ctx context.Context, tx *sqlate.Tx, page []SaidTurn, words []string) error {
	type turn struct {
		session string
		seq     int
	}
	ids, seqs := make([]string, len(page)), make([]int, len(page))
	at := make(map[turn]*SaidTurn, len(page))
	for i := range page {
		ids[i], seqs[i] = page[i].SessionID, page[i].Seq
		at[turn{ids[i], seqs[i]}] = &page[i]
	}
	rows, err := s.saidMessages.All(ctx, tx, query.Args{"session_ids": ids, "seqs": seqs})
	if err != nil {
		return err
	}
	for _, row := range rows {
		if t := at[turn{row.SessionID, row.Seq}]; t != nil {
			t.Role, t.Passage = passage(sayings(row.Items), row.Children, words)
		}
	}
	return nil
}

type saying struct {
	role    protocol.Role
	text    string
	child   string
	instead string
}

func (s saying) words(children []string) string {
	if s.child != "" && slices.Contains(children, s.child) {
		return s.instead
	}
	return s.text
}

func sayings(items []protocol.Item) []saying {
	var out []saying
	for _, item := range items {
		m, ok := item.(protocol.Message)
		if !ok {
			continue
		}
		one := saying{role: m.Role}
		switch m.Role {
		case protocol.RoleAssistant:
			one.text = answerText([]protocol.Item{m})
		case protocol.RoleUser:
			one.text = personText(m)
			switch sent := present(m, func(string) bool { return true }).(type) {
			case SubagentResult:
				one.child = sent.SubagentID
			case RedirectedMessage:
				one.child, one.instead = sent.To, personText(sent.Message)
			}
		}
		if one.text != "" {
			out = append(out, one)
		}
	}
	return out
}

func saidArgs(items []protocol.Item) query.Args {
	said := sayings(items)
	texts, children, instead := make([]string, len(said)), make([]string, len(said)), make([]string, len(said))
	for i, one := range said {
		texts[i], children[i], instead[i] = valid(one.text), valid(one.child), valid(one.instead)
	}
	return query.Args{"texts": texts, "children": children, "instead": instead}
}

func valid(text string) string { return strings.ToValidUTF8(text, string(utf8.RuneError)) }

func personText(m protocol.Message) string {
	var text strings.Builder
	for _, part := range m.Content {
		if t, ok := part.(protocol.InputText); ok {
			text.WriteString(t.Text)
		}
	}
	return text.String()
}

func passage(said []saying, children, words []string) (protocol.Role, string) {
	var (
		role protocol.Role
		line string
		at   int
		best int
	)
	for _, one := range said {
		text := oneLine(one.words(children))
		if line == "" {
			role, line = one.role, text
		}
		lower := strings.ToLower(text)
		for _, word := range words {
			from := strings.Index(lower, strings.ToLower(word))
			if from < 0 {
				continue
			}
			window, held := head(lower[from:], passageLength-passageLead), 0
			for _, other := range words {
				if strings.Contains(window, strings.ToLower(other)) {
					held++
				}
			}
			if held = max(held, 1); held > best {
				role, line, at, best = one.role, text, utf8.RuneCountInString(lower[:from]), held
			}
		}
	}
	return role, around([]rune(line), at)
}

func head(text string, n int) string {
	for i := range text {
		if n == 0 {
			return text[:i]
		}
		n--
	}
	return text
}

func around(line []rune, at int) string {
	from := max(0, min(at-passageLead, len(line)-passageLength))
	to := min(len(line), from+passageLength)
	if from > 0 {
		if space := slices.Index(line[from:min(at, from+passageSlack)], ' '); space >= 0 {
			from = whole(line, from+space+1)
		} else {
			from = whole(line, from)
		}
	}
	if to < len(line) {
		if space := lastSpace(line[to-passageSlack : to+1]); space >= 0 {
			to += space - passageSlack
		} else {
			to = whole(line, to)
		}
	}
	text := string(line[from:to])
	if from > 0 {
		text = "…" + text
	}
	if to < len(line) {
		text += "…"
	}
	return text
}

func lastSpace(line []rune) int {
	for i, r := range slices.Backward(line) {
		if r == ' ' {
			return i
		}
	}
	return -1
}

func whole(line []rune, at int) int {
	for back := range longestMark {
		if at-back <= 0 || !within(line, at-back) {
			return at - back
		}
	}
	return at
}

const joiner = '\u200d'

var joined = &unicode.RangeTable{
	R16: []unicode.Range16{
		{Lo: 0x0e33, Hi: 0x0eb3, Stride: 0x80},
		{Lo: 0x1160, Hi: 0x11ff, Stride: 1},
		{Lo: 0x200c, Hi: 0x200d, Stride: 1},
		{Lo: 0xd7b0, Hi: 0xd7ff, Stride: 1},
		{Lo: 0xff9e, Hi: 0xff9f, Stride: 1},
	},
	R32: []unicode.Range32{
		{Lo: 0x1f3fb, Hi: 0x1f3ff, Stride: 1},
		{Lo: 0xe0020, Hi: 0xe007f, Stride: 1},
	},
}

func within(line []rune, at int) bool {
	if at <= 0 || at >= len(line) {
		return false
	}
	before, after := line[at-1], line[at]
	if before == joiner || unicode.In(after, unicode.M, joined) {
		return true
	}
	if strings.ContainsRune("\u094d\u09cd\u0acd\u0b4d\u0c4d\u0d4d", before) {
		return unicode.IsLetter(after)
	}
	flags := 0
	for flags < at && unicode.Is(unicode.Regional_Indicator, line[at-1-flags]) {
		flags++
	}
	return flags%2 == 1 && unicode.Is(unicode.Regional_Indicator, after)
}
