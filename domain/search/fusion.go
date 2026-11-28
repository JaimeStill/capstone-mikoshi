package search

import (
	"cmp"
	"slices"
	"strings"
)

// Fuse fuses the lexical and semantic rankings, each a list of chunk text
// SHA-256s best first, by reciprocal rank fusion with constant k. Each
// distinct text is one hit scoring the sum of 1/(k + rank) over the
// rankings that hold it, its rank 1-based, and carrying its rank in each,
// nil in one that does not hold it; a text repeated within a ranking
// keeps its first rank. The hits are ordered by score, highest first,
// ties by SHA-256, and the first size are returned, with neither text nor
// occurrences.
func Fuse(k, size int, lexical, semantic []string) []Hit {
	var hits []*Hit
	byText := map[string]*Hit{}
	add := func(ranking []string, rank func(*Hit) **int) {
		for i, sum := range ranking {
			h, ok := byText[sum]
			if !ok {
				h = &Hit{TextSHA256: sum}
				byText[sum] = h
				hits = append(hits, h)
			}
			if *rank(h) != nil {
				continue
			}
			*rank(h) = new(i + 1)
			h.Score += 1 / float64(k+i+1)
		}
	}
	add(lexical, func(h *Hit) **int { return &h.Ranks.Lexical })
	add(semantic, func(h *Hit) **int { return &h.Ranks.Semantic })

	slices.SortFunc(hits, func(a, b *Hit) int {
		return cmp.Or(cmp.Compare(b.Score, a.Score), strings.Compare(a.TextSHA256, b.TextSHA256))
	})
	out := make([]Hit, 0, min(max(size, 0), len(hits)))
	for _, h := range hits[:cap(out)] {
		out = append(out, *h)
	}
	return out
}
