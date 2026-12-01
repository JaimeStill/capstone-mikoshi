// A session's citations and its answers' marks: the turns' citations collect in order, each handle
// once. Each `[hN]` mark an assistant message writes, and each handle of a `[hN, hM]` mark, becomes
// a Markdown link to the item of the handle's first occurrence, the mark's text unchanged; a handle
// the citations don't hold stays plain text, and a mark none of whose handles they hold is left as
// written. The person's messages, tool calls, and their outputs are left as they are.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { ThreadItem } from "@standards-lab/web-components/chat-thread.js";

import type { Citation } from "../../src/components/origin-fields.ts";
import { linkCitations, linkedItems, turnCitations } from "../../src/domains/chat.ts";
import type { Turn } from "../../src/domains/chat.ts";

const occurrence = (item_id: string, start = 0) => ({
  item_id,
  source: "transcript",
  chunk: { source_text_sha256: "0a1b", chunker: 1, index: 0 },
  span: { start, end: start + 100 },
});

const H1: Citation = { handle: "h1", occurrences: [occurrence("tape-1")] };
const H2: Citation = {
  handle: "h2",
  occurrences: [occurrence("tape-2"), occurrence("tape-1", 200)],
};
const H3: Citation = { handle: "h3", occurrences: [occurrence("notes")] };
const CITED = [H1, H2, H3];

const href = (item: string) => `contexts/psyops/items/${item}`;

const turn = (seq: number, citations: Citation[]): Turn => ({
  seq,
  items: [],
  created_at: "2026-11-10T09:00:00Z",
  citations,
});

test("a session's citations are its turns', in order, each handle once", () => {
  assert.deepEqual(turnCitations([turn(1, []), turn(2, [H1, H2]), turn(3, [H2, H3])]), CITED);
  assert.deepEqual(turnCitations([]), []);
});

test("each mark links its handles to the item of their first occurrence", () => {
  assert.equal(
    linkCitations("Both tapes match [h1] [h2].", CITED, href),
    "Both tapes match \\[[h1](contexts/psyops/items/tape-1)\\] " +
      "\\[[h2](contexts/psyops/items/tape-2)\\].",
  );
  assert.equal(
    linkCitations("See [h1, h3].", CITED, href),
    "See \\[[h1](contexts/psyops/items/tape-1), [h3](contexts/psyops/items/notes)\\].",
  );
});

test("a handle the citations don't hold stays plain text", () => {
  assert.equal(
    linkCitations("Partly [h1,h9].", CITED, href),
    "Partly \\[[h1](contexts/psyops/items/tape-1), h9\\].",
  );
  assert.equal(
    linkCitations("Unknown [h9] and [h9, h10].", CITED, href),
    "Unknown [h9] and [h9, h10].",
  );
  assert.equal(
    linkCitations("No occurrences [h4].", [{ handle: "h4", occurrences: [] }], href),
    "No occurrences [h4].",
  );
  assert.equal(
    linkCitations("Brackets [note] and [h1x].", CITED, href),
    "Brackets [note] and [h1x].",
  );
});

test("only the assistant's text is linked", () => {
  const items: ThreadItem[] = [
    { type: "message", role: "user", content: [{ type: "input_text", text: "Cite [h1]." }] },
    { type: "function_call", call_id: "c1", name: "search", arguments: '{"query":"[h1]"}' },
    { type: "function_call_output", call_id: "c1", output: '{"hits":[{"handle":"h1"}]}' },
    {
      type: "message",
      role: "assistant",
      status: "completed",
      content: [{ type: "output_text", text: "It says so [h1]." }],
    },
  ];
  const linked = linkedItems(items, CITED, href);
  assert.deepEqual(linked.slice(0, 3), items.slice(0, 3));
  assert.deepEqual(linked[3], {
    ...items[3],
    content: [
      { type: "output_text", text: "It says so \\[[h1](contexts/psyops/items/tape-1)\\]." },
    ],
  });
  assert.deepEqual(linkedItems(items, [], href), items);
});
