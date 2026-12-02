package cursor_test

import (
	"errors"
	"testing"
	"time"

	"github.com/JaimeStill/capstone-mikoshi/cursor"
)

var created = time.Date(2026, 12, 2, 9, 30, 15, 123456789, time.UTC)

func TestPosition_StringIsCreatedNanosecondsAndSequence(t *testing.T) {
	p := cursor.Position{Created: created, Sequence: 42}
	if got, want := p.String(), "1796203815123456789:42"; got != want {
		t.Errorf("String = %q, want %q", got, want)
	}
}

func TestParse_ReadsBackItsString(t *testing.T) {
	want := cursor.Position{Created: created, Sequence: 42}
	got, err := cursor.Parse(want.String())
	if err != nil {
		t.Fatalf("Parse(%q): %v", want.String(), err)
	}
	if !got.Created.Equal(want.Created) || got.Created.Location() != time.UTC || got.Sequence != want.Sequence {
		t.Errorf("Parse = %+v, want %+v in UTC", got, want)
	}
}

func TestParse_RefusesAnyOtherText(t *testing.T) {
	for name, s := range map[string]string{
		"empty":                  "",
		"a bare sequence":        "42",
		"no sequence":            "1796203815123456789:",
		"no creation time":       ":42",
		"a third part":           "1796203815123456789:42:1",
		"letters":                "h4:42",
		"a signed creation time": "+1796203815123456789:42",
		"a signed sequence":      "1796203815123456789:+42",
		"a leading zero":         "1796203815123456789:042",
		"the epoch":              "0:42",
		"a negative time":        "-5:42",
		"an overflowing time":    "99999999999999999999:42",
	} {
		if _, err := cursor.Parse(s); !errors.Is(err, cursor.ErrMalformed) {
			t.Errorf("%s: Parse(%q) error = %v, want ErrMalformed", name, s, err)
		}
	}
}

func TestPosition_OfTheStreamCreatedThen(t *testing.T) {
	p := cursor.Position{Created: created, Sequence: 1}
	if !p.Of(created.In(time.FixedZone("x", 3600))) {
		t.Error("Of the same instant = false, want true")
	}
	if p.Of(created.Add(time.Nanosecond)) {
		t.Error("Of another creation time = true, want false")
	}
}
