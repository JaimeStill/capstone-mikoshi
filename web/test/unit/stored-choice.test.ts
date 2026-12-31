// The stored choice: a name set is stored under its key and read again; a storage that is missing,
// throws on each call or on being handed out, or holds anything but one of the names reads as the
// default, and a write it refuses is dropped. What the side pane's flag stored before it was a
// choice, "true" or nothing, holds, and a choice made in another tab is the next one read. The
// storage is the test's own, a Map behind the Web Storage calls.

import assert from "node:assert/strict";
import { test } from "node:test";

import { StoredChoice } from "../../src/sdk/stored-choice.ts";
import type { ChoiceOf, ChoiceStorage } from "../../src/sdk/stored-choice.ts";

const FRUIT: ChoiceOf<"apple" | "pear"> = {
  key: "test.fruit",
  names: ["apple", "pear"],
  fallback: "apple",
};

function memory(stored?: string): ChoiceStorage & { items: Map<string, string> } {
  const items = new Map(stored === undefined ? [] : [[FRUIT.key, stored]]);
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
  };
}

const refuse = () => {
  throw new DOMException("denied", "SecurityError");
};

test("without a choice, the default holds, and nothing is stored", () => {
  const storage = memory();
  assert.equal(new StoredChoice(() => storage, FRUIT).get(), "apple");
  assert.equal(storage.items.size, 0);
});

test("a choice is stored under its key and read again, the default too", () => {
  const storage = memory();
  const choice = new StoredChoice(() => storage, FRUIT);
  for (const name of FRUIT.names.toReversed()) {
    choice.set(name);
    assert.deepEqual([...storage.items], [[FRUIT.key, name]]);
    assert.equal(new StoredChoice(() => storage, FRUIT).get(), name);
  }
});

test("a stored value that is none of the names reads as the default", () => {
  for (const value of ["", "PEAR", " pear", "plum", '"pear"', "toString"]) {
    assert.equal(new StoredChoice(() => memory(value), FRUIT).get(), "apple", value);
  }
});

test("a storage that is missing, refused, or throws reads as the default and drops each write", () => {
  for (const storage of [
    () => undefined,
    refuse,
    () => ({ getItem: refuse, setItem: refuse }),
  ] as (() => ChoiceStorage | undefined)[]) {
    const choice = new StoredChoice(storage, FRUIT);
    assert.doesNotThrow(() => choice.set("pear"));
    assert.equal(choice.get(), "apple");
  }
});

const COLLAPSED: ChoiceOf<"true" | "false"> = {
  key: FRUIT.key,
  names: ["true", "false"],
  fallback: "false",
};

test("a choice of true or false reads what a flag stored: true, or nothing once cleared", () => {
  assert.equal(new StoredChoice(() => memory("true"), COLLAPSED).get(), "true");
  assert.equal(new StoredChoice(() => memory(), COLLAPSED).get(), "false");
  for (const value of ["1", "yes", "", "TRUE", '"true"']) {
    assert.equal(new StoredChoice(() => memory(value), COLLAPSED).get(), "false", value);
  }
});

test("a choice made in another tab is the next one read", () => {
  const storage = memory("true");
  const [here, there] = [1, 2].map(() => new StoredChoice(() => storage, COLLAPSED));
  assert.equal(here.get(), "true");
  there.set("false");
  assert.equal(here.get(), "false");
});
