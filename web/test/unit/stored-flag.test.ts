// The stored flag: set, it stores "true" under its key, and cleared, it removes the key; a storage
// that is missing, throws on each call or on being handed out, or holds anything but "true" reads
// as cleared, and a write it refuses is dropped. The storage is the test's own, a Map behind the
// Web Storage calls.

import assert from "node:assert/strict";
import { test } from "node:test";

import { StoredFlag } from "../../src/sdk/stored-flag.ts";
import type { FlagStorage } from "../../src/sdk/stored-flag.ts";

const KEY = "test.flag";

function memory(): FlagStorage & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

const throwing: FlagStorage = {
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

test("a flag with nothing stored is cleared", () => {
  assert.equal(new StoredFlag(() => memory(), KEY).get(), false);
});

test("setting a flag stores true under its key, and clearing it removes the key", () => {
  const storage = memory();
  const flag = new StoredFlag(() => storage, KEY);
  flag.set(true);
  assert.equal(flag.get(), true);
  assert.deepEqual([...storage.items], [[KEY, "true"]]);
  flag.set(false);
  assert.equal(flag.get(), false);
  assert.deepEqual([...storage.items], []);
});

test("a flag reads its own key alone", () => {
  const storage = memory();
  new StoredFlag(() => storage, "other.flag").set(true);
  assert.equal(new StoredFlag(() => storage, KEY).get(), false);
});

test("anything stored but true reads as cleared", () => {
  for (const value of ["false", "1", "yes", "", "TRUE", '"true"']) {
    const storage = memory();
    storage.items.set(KEY, value);
    assert.equal(new StoredFlag(() => storage, KEY).get(), false, value);
  }
});

test("a missing storage reads as cleared and drops every write", () => {
  const flag = new StoredFlag(() => undefined, KEY);
  flag.set(true);
  assert.equal(flag.get(), false);
});

test("a storage that throws on each call reads as cleared and drops every write", () => {
  const flag = new StoredFlag(() => throwing, KEY);
  assert.doesNotThrow(() => flag.set(true));
  assert.doesNotThrow(() => flag.set(false));
  assert.equal(flag.get(), false);
});

test("a storage the browser refuses to hand out reads as cleared and drops every write", () => {
  const flag = new StoredFlag(() => {
    throw new DOMException("denied", "SecurityError");
  }, KEY);
  assert.doesNotThrow(() => flag.set(true));
  assert.equal(flag.get(), false);
});
