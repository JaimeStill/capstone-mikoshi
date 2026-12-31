// A search's answer as the search view shows it. A snippet is a window of about 200 characters of a
// hit's text around the query's first occurrence, found case-insensitively, or from the start where
// the query doesn't occur, cut at a word's edge, an ellipsis at each end it cuts short, the whole
// text where it fits. Each hit gives one match per distinct item it occurs in, in the hits' order,
// its id the text's SHA-256 and the item's, named by the item's name, with its media type, or else
// by its id. The URL's `field[op]=value` parameters are its filters, summed up on one line, a time
// in local time; the Filters dialog's conditions are seeded from them and written back, an `in`
// list's entries joined, the parameters no longer present deleted; a refused search names its
// filters as `filter[<i>]` or as `field[op]`; and a lexical-only answer names its reason in a short
// phrase of its own.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  SNIPPET_WIDTH,
  draftsOf,
  filterChanges,
  filterSummary,
  filtersFrom,
  filtersOf,
  hitItems,
  lexicalOnly,
  matchItem,
  matchesOf,
  refusedFilters,
  snippet,
} from "../../src/domains/search.ts";
import type { Hit, Reason } from "../../src/domains/search.ts";

const words = (count: number, word: string) => Array.from({ length: count }, () => word).join(" ");

const body = (text: string) => text.replace(/^…/, "").replace(/…$/, "");

describe("the snippet", () => {
  test("a query in the middle centres the window on it, cut at words, an ellipsis at each end", () => {
    const text = `${words(60, "alpha")} needle ${words(60, "omega")}`;
    const shown = snippet(text, "needle");
    assert.ok(shown.startsWith("…") && shown.endsWith("…"), shown);
    assert.ok(shown.includes("needle"));
    const kept = body(shown);
    assert.ok(kept.length <= SNIPPET_WIDTH && kept.length > SNIPPET_WIDTH - 40, `${kept.length}`);
    assert.match(kept, /^alpha( alpha)* needle omega( omega)*$/, "cut at word edges");
    const before = kept.indexOf("needle");
    const after = kept.length - before - "needle".length;
    assert.ok(Math.abs(before - after) < 20, `centred: ${before} before, ${after} after`);
  });

  test("a query at the start keeps the text's start, with no ellipsis there", () => {
    const text = `needle ${words(80, "omega")}`;
    const shown = snippet(text, "needle");
    assert.ok(shown.startsWith("needle omega"), shown);
    assert.ok(shown.endsWith("omega…"), shown);
  });

  test("a query at the end keeps the text's end, with no ellipsis there", () => {
    const text = `${words(80, "alpha")} needle`;
    const shown = snippet(text, "needle");
    assert.ok(shown.startsWith("…alpha"), shown);
    assert.ok(shown.endsWith("alpha needle"), shown);
  });

  test("a query the text doesn't hold shows the text's start", () => {
    const text = words(80, "alpha");
    const shown = snippet(text, "needle");
    assert.ok(shown.startsWith("alpha alpha") && shown.endsWith("alpha…"), shown);
    assert.ok(body(shown).length <= SNIPPET_WIDTH);
  });

  test("a text shorter than the window is shown whole, its whitespace collapsed", () => {
    assert.equal(snippet("  Both ghost\n tapes play.  ", "tapes"), "Both ghost tapes play.");
    assert.equal(snippet("Both ghost tapes play.", "absent"), "Both ghost tapes play.");
  });

  test("the query is found case-insensitively", () => {
    const text = `${words(60, "alpha")} The Ghost Tape ${words(60, "omega")}`;
    const shown = snippet(text, "ghost tape");
    assert.ok(shown.includes("The Ghost Tape"), shown);
    assert.ok(shown.startsWith("…") && shown.endsWith("…"), shown);
  });

  test("a word longer than the slack is cut where the window ends", () => {
    const text = `${"x".repeat(150)}needle${"y".repeat(150)}`;
    const shown = snippet(text, "needle");
    assert.equal(body(shown).length, SNIPPET_WIDTH);
    assert.ok(shown.includes("needle"));
  });
});

const occurrence = (item_id: string, index = 0) => ({
  item_id,
  source: "transcript",
  chunk: { source_text_sha256: "0a1b", chunker: 1, index },
  span: { start: 0, end: 10 },
});

const hit = (sha: string, text: string, items: string[]): Hit => ({
  text_sha256: sha,
  text,
  score: 0.03,
  ranks: { lexical: 1, semantic: null },
  occurrences: items.map((item, index) => occurrence(item, index)),
});

describe("the matches", () => {
  const hits = [
    hit("aa", "The ghost tape opens.", ["tape-1", "tape-1", "brief"]),
    hit("bb", "Both ghost tapes play.", ["summary", "tape-1"]),
  ];

  test("each hit gives one match per distinct item, in the hits' order, its id the text's and the item's", () => {
    const found = new Map([
      ["tape-1", { name: "ghost-tape-no-1.ogg", media_type: "audio/ogg" }],
      ["brief", { name: "psyops-brief.md", media_type: "text/markdown" }],
    ]);
    assert.deepEqual(matchesOf(hits, "ghost", found), [
      {
        id: "aa/tape-1",
        name: "ghost-tape-no-1.ogg",
        field: "content",
        snippet: "The ghost tape opens.",
        content_type: "audio/ogg",
      },
      {
        id: "aa/brief",
        name: "psyops-brief.md",
        field: "content",
        snippet: "The ghost tape opens.",
        content_type: "text/markdown",
      },
      {
        id: "bb/summary",
        name: "summary",
        field: "content",
        snippet: "Both ghost tapes play.",
        content_type: undefined,
      },
      {
        id: "bb/tape-1",
        name: "ghost-tape-no-1.ogg",
        field: "content",
        snippet: "Both ghost tapes play.",
        content_type: "audio/ogg",
      },
    ]);
  });

  test("each distinct item is read once, in order, and a match's id names its item", () => {
    assert.deepEqual(hitItems(hits), ["tape-1", "brief", "summary"]);
    assert.equal(matchItem("aa/tape-1"), "tape-1");
    assert.deepEqual(matchesOf([], "ghost", new Map()), []);
  });
});

describe("the filters", () => {
  test("the URL's field[op]=value parameters are the filters, in order; q and others are none", () => {
    const params = new URLSearchParams(
      "q=ghost&route%5Beq%5D=audio&size=5&type[in]=file,record&kind[null]=&created_at[ge]=2026-01-01T05:00:00Z",
    );
    assert.deepEqual(filtersOf(params), [
      { field: "route", op: "eq", value: "audio" },
      { field: "type", op: "in", value: "file,record" },
      { field: "kind", op: "null", value: "" },
      { field: "created_at", op: "ge", value: "2026-01-01T05:00:00Z" },
    ]);
    assert.deepEqual(filtersOf(new URLSearchParams("q=ghost")), []);
  });

  test("the summary names each filter on one line, a time in local time", () => {
    const zone = () => 300;
    assert.equal(
      filterSummary(
        [
          { field: "route", op: "eq", value: "audio" },
          { field: "created_at", op: "ge", value: "2026-01-01T05:00:00Z" },
          { field: "type", op: "in", value: "file,record" },
          { field: "kind", op: "notnull", value: "" },
        ],
        zone,
      ),
      "route eq audio · created_at ge 2026-01-01 00:00 · type in file, record · kind notnull",
    );
    assert.equal(filterSummary([], zone), "");
    assert.equal(
      filterSummary([{ field: "created_at", op: "lt", value: "soon" }], zone),
      "created_at lt soon",
      "a time that doesn't read is shown as it is",
    );
  });
});

describe("the Filters dialog", () => {
  test("its conditions are the URL's filters, each value as the URL holds it", () => {
    assert.deepEqual(
      draftsOf([
        { field: "type", op: "in", value: "file,record" },
        { field: "created_at", op: "ge", value: "2026-01-01T05:00:00Z" },
      ]),
      [
        { field: "type", op: "in", value: "file,record" },
        { field: "created_at", op: "ge", value: "2026-01-01T05:00:00Z" },
      ],
    );
  });

  test("the filters it writes hold each value as text, one in list per field", () => {
    assert.deepEqual(
      filtersFrom([
        { field: "duration", op: "gt", value: 90.5 },
        { field: "type", op: "in", value: ["file", "record"] },
        { field: "kind", op: "null" },
        { field: "created_at", op: "ge", value: "2026-01-01T05:00:00Z" },
        { field: "type", op: "in", value: ["analysis"] },
      ]),
      [
        { field: "duration", op: "gt", value: "90.5" },
        { field: "type", op: "in", value: "file,record,analysis" },
        { field: "kind", op: "null", value: "" },
        { field: "created_at", op: "ge", value: "2026-01-01T05:00:00Z" },
      ],
    );
  });

  test("its changes set each filter and delete each no longer present", () => {
    assert.deepEqual(
      filterChanges(
        [
          { field: "route", op: "eq", value: "audio" },
          { field: "type", op: "in", value: "file" },
        ],
        [
          { field: "type", op: "in", value: "file,record" },
          { field: "kind", op: "null", value: "" },
        ],
      ),
      { "route[eq]": undefined, "type[in]": "file,record", "kind[null]": "" },
    );
  });
});

describe("a refused search's filters", () => {
  const filters = [
    { field: "route", op: "eq", value: "audio" },
    { field: "type", op: "eq", value: "file" },
    { field: "duration", op: "in", value: "1,x" },
  ];
  const problem = (status: number, detail: string) => ({
    type: "about:blank",
    title: "x",
    status,
    detail,
  });

  test("filter[<i>] names the i-th filter sent", () => {
    assert.deepEqual(
      refusedFilters(
        problem(400, 'invalid search request: filter[2]: "duration" reads a number'),
        filters,
      ),
      [2],
    );
    assert.deepEqual(refusedFilters(problem(400, "filter[7]: out of range"), filters), []);
  });

  test("field[op] names each filter with that field and operator", () => {
    assert.deepEqual(
      refusedFilters(
        problem(400, 'query type[eq]="file,record": operator "eq" takes one value'),
        filters,
      ),
      [1],
    );
    assert.deepEqual(
      refusedFilters(problem(400, 'query q="": a search requires a non-empty query'), filters),
      [],
    );
  });

  test("no other problem names any", () => {
    assert.deepEqual(refusedFilters(problem(503, "filter[0] route[eq]=x"), filters), []);
  });
});

describe("the lexical-only row", () => {
  test("a ranking that ran says nothing", () => {
    assert.equal(lexicalOnly({ ran: true }), "");
  });

  test("each reason has a plain phrase of its own, and an unknown reason or none a plain one", () => {
    const reasons: Reason[] = [
      "no_endpoint",
      "no_active_space",
      "endpoint_unreachable",
      "endpoint_error",
      "dimension_mismatch",
    ];
    const phrases = reasons.map((reason) => lexicalOnly({ ran: false, reason }));
    assert.equal(new Set(phrases).size, reasons.length);
    for (const phrase of phrases) assert.match(phrase, /^Searched by words alone: \S/);
    assert.equal(
      lexicalOnly({ ran: false, reason: "toString" as Reason }),
      "Searched by words alone",
    );
    assert.equal(lexicalOnly({ ran: false }), "Searched by words alone");
  });
});
