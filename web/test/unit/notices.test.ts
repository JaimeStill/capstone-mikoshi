// The page's notices: a notice set under a new key is added, announced once, and listed in the
// order its key was first set; one set again under its key replaces it in place, unannounced, and
// an equal one changes nothing; a cleared key's notice leaves, and set again it is announced again.

import assert from "node:assert/strict";
import { test } from "node:test";

import { Notices } from "../../src/sdk/notices.ts";
import type { AnnounceDetail, Notice } from "../../src/sdk/notices.ts";

function watched() {
  const notices = new Notices();
  const announced: Notice[] = [];
  let changes = 0;
  notices.addEventListener("announce", (event) => {
    announced.push((event as CustomEvent<AnnounceDetail>).detail.notice);
  });
  notices.addEventListener("change", () => {
    changes += 1;
  });
  return { notices, announced, changes: () => changes };
}

const waiting: Notice = { key: "decisions:a", text: "A decision waits", href: "contexts/x/chat/a" };
const other: Notice = { key: "decisions:b", text: "Another waits", href: "contexts/x/chat/b" };

test("a notice set under a new key is listed and announced once", () => {
  const { notices, announced, changes } = watched();
  assert.equal(notices.size, 0);
  notices.set(waiting);
  notices.set(other);
  assert.deepEqual(notices.list(), [waiting, other]);
  assert.equal(notices.size, 2);
  assert.deepEqual(notices.get(waiting.key), waiting);
  assert.deepEqual(announced, [waiting, other]);
  assert.equal(changes(), 2);
});

test("a notice set again under its key replaces it in place, unannounced", () => {
  const { notices, announced, changes } = watched();
  notices.set(waiting);
  notices.set(other);
  const moved = { ...waiting, href: "contexts/x/chat/a?agent=s" };
  notices.set(moved);
  assert.deepEqual(notices.list(), [moved, other]);
  assert.deepEqual(announced, [waiting, other]);
  assert.equal(changes(), 3);
  notices.set({ ...moved });
  assert.equal(changes(), 3, "an equal notice changes nothing");
});

test("a cleared key's notice leaves, and set again it is announced again", () => {
  const { notices, announced, changes } = watched();
  notices.set(waiting);
  notices.clear(waiting.key);
  assert.deepEqual(notices.list(), []);
  assert.equal(changes(), 2);
  notices.clear(waiting.key);
  assert.equal(changes(), 2, "clearing a key not held changes nothing");
  notices.set(waiting);
  assert.deepEqual(announced, [waiting, waiting]);
});

test("the set holds its own copy of each notice", () => {
  const { notices } = watched();
  const given = { ...waiting };
  notices.set(given);
  given.text = "changed";
  assert.equal(notices.get(waiting.key)?.text, waiting.text);
});
