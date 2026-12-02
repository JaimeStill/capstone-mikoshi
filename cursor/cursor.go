package cursor

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// ErrMalformed is the error [Parse] wraps for text that is not a
// Position's String.
var ErrMalformed = errors.New("cursor: not <created>:<sequence>")

// Position is a place in the MIKOSHI stream: the stream's creation time,
// as History.Info reports it, and a sequence in that stream.
type Position struct {
	Created  time.Time
	Sequence uint64
}

// String returns p as <created>:<sequence>: Created in Unix nanoseconds
// and Sequence, each in decimal.
func (p Position) String() string {
	return strconv.FormatInt(p.Created.UnixNano(), 10) + ":" + strconv.FormatUint(p.Sequence, 10)
}

// Of reports whether p was taken in the stream created at created, so its
// Sequence still names the event it was given for.
func (p Position) Of(created time.Time) bool {
	return p.Created.Equal(created)
}

// Parse reads the Position whose String is s, its Created in UTC. Text
// that is not exactly a Position's String, such as a bare sequence, a
// part with a sign or a leading zero, or a creation time that is not
// after the Unix epoch, fails with an error wrapping [ErrMalformed].
func Parse(s string) (Position, error) {
	created, seq, ok := strings.Cut(s, ":")
	if !ok {
		return Position{}, fmt.Errorf("%w: %q", ErrMalformed, s)
	}
	ns, err := strconv.ParseInt(created, 10, 64)
	if err != nil || ns <= 0 {
		return Position{}, fmt.Errorf("%w: %q", ErrMalformed, s)
	}
	n, err := strconv.ParseUint(seq, 10, 64)
	if err != nil {
		return Position{}, fmt.Errorf("%w: %q", ErrMalformed, s)
	}
	p := Position{Created: time.Unix(0, ns).UTC(), Sequence: n}
	if p.String() != s {
		return Position{}, fmt.Errorf("%w: %q", ErrMalformed, s)
	}
	return p, nil
}
