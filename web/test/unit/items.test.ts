// The app's mapping of an item to the document list's item: the media type becomes the content
// type and the ingest state the status, toned by the state, each of the six states its own tone,
// and the API's other fields pass through or drop, renaming nothing in the item.

import assert from "node:assert/strict";
import { test } from "node:test";

import { documentItem, ingestTone } from "../../src/domains/items.ts";
import type { IngestState, Item } from "../../src/domains/items.ts";

const ITEM: Item = {
  id: "019a0001-7c3e-7a10-8b2d-4e5f6a7b8c01",
  type: "file",
  name: "ghost-tape-no-1.ogg",
  media_type: "audio/ogg",
  sha256: "01".repeat(32),
  size: 2_481_204,
  route: "audio",
  kind: "ogg",
  duration: 312.4,
  created_at: "2026-11-01T10:00:00Z",
  ingest: "completed",
};

test("an item maps to the list's item, its media type the content type and its ingest the status", () => {
  assert.deepEqual(documentItem(ITEM), {
    id: ITEM.id,
    name: "ghost-tape-no-1.ogg",
    content_type: "audio/ogg",
    size: 2_481_204,
    created_at: "2026-11-01T10:00:00Z",
    status: "completed",
    status_tone: "complete",
  });
  assert.equal(ITEM.media_type, "audio/ogg");
  assert.equal(ITEM.ingest, "completed");
});

const TONES: [IngestState, string | null][] = [
  ["pending", null],
  ["running", "active"],
  ["completed", "complete"],
  ["incomplete", "incomplete"],
  ["failed", "failed"],
  ["cancelled", null],
];

for (const [state, tone] of TONES) {
  test(`the ${state} ingest state shows ${tone ?? "muted"}`, () => {
    assert.equal(ingestTone(state), tone);
    assert.deepEqual(
      {
        status: documentItem({ ...ITEM, ingest: state }).status,
        tone: documentItem({ ...ITEM, ingest: state }).status_tone,
      },
      { status: state, tone },
    );
  });
}

test("a state the client doesn't know, or an inherited name, stays muted", () => {
  assert.equal(ingestTone("queued"), null);
  assert.equal(ingestTone("toString"), null);
});
