// The stored queue of unfinished uploads: what it puts, replaces, and removes, kept as JSON under
// its key in the order first put; a storage that is missing, throws on each call or on being handed
// out, or holds what isn't a queue reads as empty, and a write it refuses is dropped. The storage
// is the test's own, a Map behind the Web Storage calls.

import assert from "node:assert/strict";
import { test } from "node:test";

import { QUEUE_KEY, UploadQueue } from "../../src/sdk/upload-queue.ts";
import type { PendingUpload, QueueStorage } from "../../src/sdk/upload-queue.ts";

function memory(): QueueStorage & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

const throwing: QueueStorage = {
  getItem: () => {
    throw new DOMException("denied", "SecurityError");
  },
  setItem: () => {
    throw new DOMException("full", "QuotaExceededError");
  },
  removeItem: () => {
    throw new DOMException("denied", "SecurityError");
  },
};

const CONTEXT = "2b7e1d3f-5e4c-4a9b-8d2f-3c8e6f9a1b22";

const upload = (n: number, fields: Partial<PendingUpload> = {}): PendingUpload => ({
  id: `upload-${n}`,
  location: `http://127.0.0.1:8080/api/uploads/${n}`,
  name: `tape-${n}.ogg`,
  size: 1000 * n,
  context: CONTEXT,
  ...fields,
});

test("an empty storage holds an empty queue", () => {
  assert.deepEqual(new UploadQueue(() => memory()).list(), []);
});

test("puts uploads in the order first put, as JSON under the key, and gets each by its id", () => {
  const storage = memory();
  const queue = new UploadQueue(() => storage);
  queue.put(upload(1));
  queue.put(upload(2));
  assert.deepEqual(queue.list(), [upload(1), upload(2)]);
  assert.deepEqual(JSON.parse(storage.items.get(QUEUE_KEY) ?? ""), [upload(1), upload(2)]);
  assert.deepEqual(queue.get("upload-2"), upload(2));
  assert.equal(queue.get("upload-3"), undefined);
});

test("putting a stored id replaces it in its place, as a completed upload records its item", () => {
  const storage = memory();
  const queue = new UploadQueue(() => storage);
  queue.put(upload(1));
  queue.put(upload(2));
  queue.put(upload(1, { item: "019a0008-7c3e-7a10-8b2d-4e5f6a7b8c08" }));
  assert.deepEqual(queue.list(), [
    upload(1, { item: "019a0008-7c3e-7a10-8b2d-4e5f6a7b8c08" }),
    upload(2),
  ]);
});

test("an upload that the server hasn't made has no location, and a failed one says why", () => {
  const storage = memory();
  const queue = new UploadQueue(() => storage);
  const unmade = { id: "upload-1", name: "a.ogg", size: 1, context: CONTEXT, why: "Unavailable" };
  const refused = upload(2, { why: "Not a file we take.", isRefused: true });
  queue.put(unmade);
  queue.put(refused);
  assert.deepEqual(queue.list(), [unmade, refused]);
});

test("removing forgets an upload, and the key once none is left", () => {
  const storage = memory();
  const queue = new UploadQueue(() => storage);
  queue.put(upload(1));
  queue.put(upload(2));
  queue.remove("upload-1");
  assert.deepEqual(queue.list(), [upload(2)]);
  queue.remove("upload-3");
  assert.deepEqual(queue.list(), [upload(2)]);
  queue.remove("upload-2");
  assert.deepEqual(queue.list(), []);
  assert.equal(storage.items.has(QUEUE_KEY), false);
});

test("a queue keeps its uploads under its own key", () => {
  const storage = memory();
  new UploadQueue(() => storage, "other").put(upload(1));
  assert.deepEqual(new UploadQueue(() => storage).list(), []);
  assert.deepEqual(new UploadQueue(() => storage, "other").list(), [upload(1)]);
});

test("a storage that throws reads as empty and drops each write", () => {
  for (const [name, storage] of [
    ["each call throwing", () => throwing],
    [
      "handing out throwing",
      () => {
        throw new DOMException("denied", "SecurityError");
      },
    ],
    ["missing", () => undefined],
  ] as const) {
    const queue = new UploadQueue(storage);
    assert.doesNotThrow(() => queue.put(upload(1)), name);
    assert.doesNotThrow(() => queue.remove("upload-1"), name);
    assert.deepEqual(queue.list(), [], name);
    assert.equal(queue.get("upload-1"), undefined, name);
  }
});

test("a stored value that isn't a queue reads as empty, and the next put replaces it", () => {
  for (const text of ["not json", "{}", "null", '"uploads"']) {
    const storage = memory();
    storage.setItem(QUEUE_KEY, text);
    const queue = new UploadQueue(() => storage);
    assert.deepEqual(queue.list(), [], text);
    queue.put(upload(1));
    assert.deepEqual(queue.list(), [upload(1)], text);
  }
});

test("an entry that isn't an upload, or repeats an id, is skipped", () => {
  const storage = memory();
  storage.setItem(
    QUEUE_KEY,
    JSON.stringify([
      upload(1),
      { ...upload(2), size: -1 },
      { ...upload(3), size: 1.5 },
      { ...upload(4), location: 4 },
      { ...upload(5), item: null },
      { ...upload(5), why: 503 },
      { ...upload(5), isRefused: "yes" },
      null,
      "upload-6",
      upload(7),
      { ...upload(1), name: "again.ogg" },
    ]),
  );
  assert.deepEqual(new UploadQueue(() => storage).list(), [upload(1), upload(7)]);
});
