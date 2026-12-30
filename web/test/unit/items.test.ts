// The app's mapping of an item to the document list's item: the media type becomes the content type
// and the ingest state the status, toned by the state, each of the six states its own tone, and the
// API's other fields pass through or drop, renaming nothing in the item. An item covered from below
// the listed context is marked with the path of its first placement under it, a detail after its
// type; the type shows in words where the client has them; one placed in the context itself, or
// selected by a query context alone, is not.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Context } from "../../src/domains/contexts.ts";
import { coveredMark, documentItem, ingestTone, typeLabel } from "../../src/domains/items.ts";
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
  contexts: [],
  ingest: "completed",
};

test("an item maps to the list's item, its media type the content type and its ingest the status", () => {
  assert.deepEqual(documentItem(ITEM), {
    id: ITEM.id,
    name: "ghost-tape-no-1.ogg",
    content_type: "audio/ogg",
    type_label: "Audio",
    details: [],
    size: 2_481_204,
    created_at: "2026-11-01T10:00:00Z",
    status: "completed",
    status_tone: "complete",
  });
  assert.equal(ITEM.media_type, "audio/ogg");
  assert.equal(ITEM.ingest, "completed");
});

const LABELS: [string, string | undefined][] = [
  ["application/pdf", "PDF"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Word"],
  ["text/markdown; charset=utf-8", "Markdown"],
  ["Image/PNG", "Image"],
  ["video/mp4", "Video"],
  ["application/zip", undefined],
  ["application/x-audio", undefined],
];

for (const [type, label] of LABELS) {
  test(`${type} shows ${label ? `as ${label}` : "as it is"}`, () => {
    assert.equal(typeLabel(type), label);
  });
}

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

const context = (id: string, parent: string | null, name: string): Context => ({
  id,
  parent_id: parent,
  name,
  kind: "explicit",
  filter: null,
  created_at: "2026-11-02T09:30:00Z",
});

const ROOT = context("root", null, "root");
const SHARE = context("share", "root", "share");
const PSYOPS = context("psyops", "share", "psyops");
const INTEL = context("intel", "share", "intelligence");
const VIEWS = context("views", "root", "views");
const PATHS: Record<string, Context[]> = {
  root: [ROOT],
  share: [ROOT, SHARE],
  psyops: [ROOT, SHARE, PSYOPS],
  intel: [ROOT, SHARE, INTEL],
  views: [ROOT, VIEWS],
};

function reader() {
  const read: string[] = [];
  const pathOf = (id: string) => {
    read.push(id);
    return Promise.resolve(PATHS[id]);
  };
  return { read, pathOf };
}

test("an item covered from below is marked with its placement's path from the root", async () => {
  const { pathOf } = reader();
  const placed = { ...ITEM, contexts: ["psyops"] };
  assert.equal(await coveredMark(placed, "root", pathOf), "in share/psyops");
  assert.equal(await coveredMark(placed, "share", pathOf), "in share/psyops");
  const marked = documentItem(placed, "in share/psyops");
  assert.deepEqual(marked.details, ["in share/psyops"]);
  assert.equal(marked.content_type, "audio/ogg");
});

test("an item placed in the listed context itself is not marked, and reads no path", async () => {
  const { read, pathOf } = reader();
  assert.equal(
    await coveredMark({ ...ITEM, contexts: ["intel", "psyops"] }, "psyops", pathOf),
    undefined,
  );
  assert.deepEqual(read, []);
});

test("of several placements, the first under the listed context marks the item", async () => {
  const { pathOf } = reader();
  const item = { ...ITEM, contexts: ["views", "intel", "psyops"] };
  assert.equal(await coveredMark(item, "root", pathOf), "in views");
  assert.equal(await coveredMark(item, "share", pathOf), "in share/intelligence");
});

test("an item no placement under the context covers, a query context's match, is not marked", async () => {
  const { pathOf } = reader();
  assert.equal(await coveredMark({ ...ITEM, contexts: ["psyops"] }, "views", pathOf), undefined);
  assert.equal(await coveredMark(ITEM, "views", pathOf), undefined);
  assert.equal(await coveredMark({ ...ITEM, contexts: ["gone"] }, "root", pathOf), undefined);
  assert.deepEqual(documentItem(ITEM, undefined).details, []);
});
