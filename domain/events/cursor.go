package events

import (
	"fmt"
	"strings"

	"github.com/JaimeStill/capstone-mikoshi/cursor"
)

const unread = "0:0"

type position struct {
	mikoshi cursor.Position
	bunrei  cursor.Position
}

func (p position) String() string {
	return p.mikoshi.String() + ":" + half(p.bunrei)
}

func half(p cursor.Position) string {
	if p.Created.IsZero() && p.Sequence == 0 {
		return unread
	}
	return p.String()
}

func parsePosition(s string) (position, error) {
	parts := strings.Split(s, ":")
	if len(parts) != 4 {
		return position{}, fmt.Errorf("%w: %q is not <created>:<sequence>:<created>:<sequence>", ErrUnknownCursor, s)
	}
	mikoshi, err := cursor.Parse(parts[0] + ":" + parts[1])
	if err != nil {
		return position{}, fmt.Errorf("%w: the MIKOSHI half: %w", ErrUnknownCursor, err)
	}
	p := position{mikoshi: mikoshi}
	if b := parts[2] + ":" + parts[3]; b != unread {
		if p.bunrei, err = cursor.Parse(b); err != nil {
			return position{}, fmt.Errorf("%w: the BUNREI_JOBS half: %w", ErrUnknownCursor, err)
		}
	}
	return p, nil
}
