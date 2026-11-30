// An analysis's origin apart from its rendering: its kind by the fields only that kind keeps, each
// kind's label, the words a chunk key and a span show as, and the ids a host labels, each once.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  chunkText,
  KIND_LABELS,
  originIds,
  originKind,
  spanText,
} from "../../src/components/origin-fields.ts";
import type { Origin } from "../../src/components/origin-fields.ts";

const CONTEXT = "4d9a3f5b-7a6e-4c1d-8f4b-5e0a8b1c3d44";
const TARGET = "3c8f2e4a-6f5d-4b0c-9e3a-4d9f7a0b2c33";
const ITEM = "019a0001-7c3e-7a10-8b2d-4e5f6a7b8c01";
const OTHER = "019a0006-7c3e-7a10-8b2d-4e5f6a7b8c06";
const CONTINUED = "019a0009-7c3e-7a10-8b2d-4e5f6a7b8c09";

const occurrence = (item_id: string) => ({
  item_id,
  source: "transcript",
  chunk: { source_text_sha256: "ab".repeat(32), chunker: 1, index: 0 },
  span: { start: 0, end: 10 },
});

const saved: Origin = {
  context_id: CONTEXT,
  session_id: "7d4e9b2a-1c3f-4a5b-9d8e-6f7a8b9c0d1e",
  turn_seq: 3,
  model: "a-model",
  system_prompt: "Cite by handle.",
  messages: ["What do the tapes say?"],
  citations: [{ handle: "h1", occurrences: [occurrence(ITEM), occurrence(OTHER)] }],
};

const extraction: Origin = {
  context_id: CONTEXT,
  session_id: "7d4e9b2a-1c3f-4a5b-9d8e-6f7a8b9c0d1e",
  model: "a-model",
  instruction: "List the people.",
  schema: { type: "object" },
  citations: [],
};

const bound: Origin = {
  context_id: CONTEXT,
  target_context_id: TARGET,
  session_id: "7d4e9b2a-1c3f-4a5b-9d8e-6f7a8b9c0d1e",
  model: "a-model",
  instruction: "Brief me.",
  citations: [{ handle: "h1", occurrences: [occurrence(ITEM)] }],
  subagent_session_id: "a07b2e5d-4f6c-4d8e-8a1b-9c0d1e2f3a4b",
  continues: CONTINUED,
};

test("a turn makes a saved answer, a target context a bound analysis, and neither an extraction", () => {
  assert.equal(originKind(saved), "saved-answer");
  assert.equal(originKind(extraction), "extraction");
  assert.equal(originKind(bound), "bound-analysis");
  assert.equal(originKind({ ...saved, turn_seq: 0 }), "saved-answer");
});

test("each kind has its label", () => {
  assert.deepEqual(KIND_LABELS, {
    "saved-answer": "Saved answer",
    extraction: "Extraction",
    "bound-analysis": "Bound analysis",
  });
});

test("a chunk key shows its hash cut to 12 digits, its chunker, and its index; a span its bytes", () => {
  assert.equal(
    chunkText({ source_text_sha256: "0a1b2c3d4e5f".padEnd(64, "9"), chunker: 1, index: 4 }),
    "sha256:0a1b2c3d4e5f… chunker 1, index 4",
  );
  assert.equal(
    chunkText({ source_text_sha256: "0a1b", chunker: 2, index: 0 }),
    "sha256:0a1b chunker 2, index 0",
  );
  assert.equal(spanText({ start: 1024, end: 1388 }), "bytes 1024–1388");
});

test("the ids to label are the contexts, then the continued analysis and the cited items, each once", () => {
  assert.deepEqual(originIds(saved), { contexts: [CONTEXT], items: [ITEM, OTHER] });
  assert.deepEqual(originIds(extraction), { contexts: [CONTEXT], items: [] });
  assert.deepEqual(originIds(bound), { contexts: [CONTEXT, TARGET], items: [CONTINUED, ITEM] });
});
