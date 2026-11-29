package search_test

import (
	"fmt"
	"reflect"
	"testing"

	"github.com/JaimeStill/capstone-mikoshi/domain/search"
)

func TestFuse_ScoresEachTextBySumOfReciprocalRanks(t *testing.T) {
	got := search.Fuse(60, 10, []string{"a", "b", "c"}, []string{"c", "d"})
	want := []search.Hit{
		{TextSHA256: "c", Score: 1.0/63 + 1.0/61, Ranks: search.Ranks{Lexical: new(3), Semantic: new(1)}},
		{TextSHA256: "a", Score: 1.0 / 61, Ranks: search.Ranks{Lexical: new(1)}},
		{TextSHA256: "b", Score: 1.0 / 62, Ranks: search.Ranks{Lexical: new(2)}},
		{TextSHA256: "d", Score: 1.0 / 62, Ranks: search.Ranks{Semantic: new(2)}},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("Fuse = %s, want %s", hits(got), hits(want))
	}
}

func TestFuse_BreaksTiesBySHA256(t *testing.T) {
	got := search.Fuse(1, 10, []string{"y", "x"}, []string{"x", "y"})
	if len(got) != 2 || got[0].TextSHA256 != "x" || got[1].TextSHA256 != "y" || got[0].Score != got[1].Score {
		t.Errorf("Fuse = %s, want x then y on one score", hits(got))
	}
}

func TestFuse_ReturnsTheTopSize(t *testing.T) {
	got := search.Fuse(60, 2, []string{"a", "b", "c"}, nil)
	if len(got) != 2 || got[0].TextSHA256 != "a" || got[1].TextSHA256 != "b" {
		t.Errorf("Fuse = %s, want a and b", hits(got))
	}
	if got := search.Fuse(60, 5, nil, nil); got == nil || len(got) != 0 {
		t.Errorf("Fuse of no rankings = %#v, want no hits", got)
	}
}

func TestFuse_ARepeatedTextKeepsItsFirstRank(t *testing.T) {
	got := search.Fuse(60, 10, []string{"a", "a", "b"}, nil)
	if len(got) != 2 || *got[0].Ranks.Lexical != 1 || got[0].Score != 1.0/61 || *got[1].Ranks.Lexical != 3 {
		t.Errorf("Fuse = %s, want a at rank 1 scored once and b at rank 3", hits(got))
	}
}

func hits(list []search.Hit) string {
	out := make([]string, len(list))
	for i, h := range list {
		out[i] = fmt.Sprintf("%s(%.6f lexical %v semantic %v)", h.TextSHA256, h.Score, deref(h.Ranks.Lexical), deref(h.Ranks.Semantic))
	}
	return fmt.Sprint(out)
}

func deref(r *int) any {
	if r == nil {
		return nil
	}
	return *r
}
