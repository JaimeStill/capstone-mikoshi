// What an item's row in a context's list says: its fields as the API gives them, its type in words
// where the client has them, and what marks it by its ingest state, nothing for one wholly read and
// a state the client doesn't know as it is. An item covered from below the context shown is placed
// by the names beneath it, down to its first placement under it; one placed in the context itself,
// or selected by a query context alone, is not.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Context } from "../../src/domains/contexts.ts";
import { fileRow, placeBelow, readMark, typeLabel } from "../../src/domains/items.ts";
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

test("a file's row has its fields, its type in words, and no mark once it is wholly read", () => {
  assert.deepEqual(fileRow(ITEM, ["psyops"]), {
    id: ITEM.id,
    name: "ghost-tape-no-1.ogg",
    mediaType: "audio/ogg",
    type: "Audio",
    size: 2_481_204,
    created: "2026-11-01T10:00:00Z",
    place: ["psyops"],
    mark: undefined,
  });
  assert.equal(fileRow({ ...ITEM, media_type: "application/zip" }).type, "application/zip");
  assert.deepEqual(fileRow({ ...ITEM, ingest: "failed" }).mark, readMark("failed"));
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

const MARKS: [IngestState, ReturnType<typeof readMark>][] = [
  ["pending", { text: "Waiting to be read" }],
  ["running", { text: "Being read", tone: "active" }],
  ["completed", undefined],
  ["incomplete", { text: "Read in part", tone: "incomplete" }],
  ["failed", { text: "Couldn't be read", tone: "failed" }],
  ["cancelled", { text: "Stopped" }],
];

for (const [state, mark] of MARKS) {
  test(`the ${state} ingest state is marked ${mark?.text ?? "by nothing"}`, () => {
    assert.deepEqual(readMark(state), mark);
  });
}

test("a state the client doesn't know, or an inherited name, shows as it is, muted", () => {
  assert.deepEqual(readMark("queued"), { text: "queued" });
  assert.deepEqual(readMark("toString"), { text: "toString" });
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

test("an item covered from below is placed by the names beneath the context shown", async () => {
  const { pathOf } = reader();
  const placed = { ...ITEM, contexts: ["psyops"] };
  assert.deepEqual(await placeBelow(placed, "root", pathOf), ["share", "psyops"]);
  assert.deepEqual(await placeBelow(placed, "share", pathOf), ["psyops"]);
});

test("an item placed in the listed context itself has no place beneath it, and reads no path", async () => {
  const { read, pathOf } = reader();
  const item = { ...ITEM, contexts: ["intel", "psyops"] };
  assert.equal(await placeBelow(item, "psyops", pathOf), undefined);
  assert.deepEqual(read, []);
});

test("of several placements, the first under the listed context is the item's", async () => {
  const { pathOf } = reader();
  const item = { ...ITEM, contexts: ["views", "intel", "psyops"] };
  assert.deepEqual(await placeBelow(item, "root", pathOf), ["views"]);
  assert.deepEqual(await placeBelow(item, "share", pathOf), ["intelligence"]);
});

test("an item no placement under the context covers, a query context's match, has none", async () => {
  const { pathOf } = reader();
  assert.equal(await placeBelow({ ...ITEM, contexts: ["psyops"] }, "views", pathOf), undefined);
  assert.equal(await placeBelow(ITEM, "views", pathOf), undefined);
  assert.equal(await placeBelow({ ...ITEM, contexts: ["gone"] }, "root", pathOf), undefined);
});
