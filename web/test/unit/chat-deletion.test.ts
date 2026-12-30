// The deletion of a chat over a fake service: it asks with the chat it read, and a press reads the
// chat again, so nothing is deleted when its name, its activity, its calls, or its unsent messages
// differ from what was shown, which must stand anew before a press deletes; nor while the chat
// can't be read, is gone, or is answering; nor once the deletion is cancelled, until its delete is
// sent. A refused delete keeps its reason. The clock is the test's own, so the hold lasts until a
// case lets it pass.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";

import { ChatDeletion } from "../../src/chat-deletion.ts";
import type { ChatContents, ChatDeletionState } from "../../src/chat-deletion.ts";

const HOLD = 20;

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());

const CONTENTS: ChatContents = {
  name: "The tapes",
  activity: "2026-11-20T14:00:00Z",
  calls: 1,
  unsent: ["m1", "m2"],
};

function begin() {
  const states: ChatDeletionState[] = [];
  const all = {
    contents: CONTENTS,
    trouble: undefined as { status: number; text: string } | undefined,
    refusal: undefined as { status: number; text: string } | undefined,
    isAnswering: false,
    removed: 0,
    beforeRead: () => {},
    beforeRemove: () => {},
    states,
  };
  const deletion = new ChatDeletion(
    {
      read: async () => {
        all.beforeRead();
        return all.trouble
          ? { ok: false, trouble: all.trouble }
          : { ok: true, data: { ...all.contents } };
      },
      answering: () => all.isAnswering,
      remove: async () => {
        all.beforeRemove();
        if (all.refusal) return { ok: false, trouble: all.refusal };
        all.removed += 1;
        return { ok: true, data: undefined };
      },
    },
    (state) => states.push(state),
    HOLD,
  );
  return Object.assign(all, { deletion });
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

async function passes(time: number): Promise<void> {
  mock.timers.tick(time);
  await settled();
}

test("a press deletes the chat it asked about, once", async () => {
  const all = begin();
  await all.deletion.look();
  assert.deepEqual(all.states, [
    { at: "reading" },
    { at: "asking", contents: CONTENTS, ready: true, changed: false },
  ]);
  const [gone, twice] = await Promise.all([all.deletion.delete(), all.deletion.delete()]);
  assert.deepEqual([gone, twice], [CONTENTS, undefined]);
  assert.equal(all.removed, 1);
});

describe("a chat that changed since it was shown isn't deleted, and is asked about anew", () => {
  const changes: [string, Partial<ChatContents>][] = [
    ["another name", { name: "The other tapes" }],
    ["something said", { activity: "2026-11-20T14:05:00Z" }],
    ["another call", { calls: 2 }],
    ["another unsent message", { unsent: ["m1", "m2", "m3"] }],
    ["an unsent message fewer", { unsent: ["m1"] }],
    ["an unsent message in another's place", { unsent: ["m1", "m3"] }],
  ];
  for (const [what, change] of changes) {
    test(what, async () => {
      const all = begin();
      await all.deletion.look();
      all.contents = { ...CONTENTS, ...change };
      const first = all.deletion.delete();
      await settled();
      assert.deepEqual(all.states.at(-1), {
        at: "asking",
        contents: all.contents,
        ready: false,
        changed: true,
      });
      assert.equal(await all.deletion.delete(), undefined, "a double click's second press");
      await passes(HOLD - 1);
      assert.equal(await all.deletion.delete(), undefined, "a press before the hold is over");
      await passes(1);
      assert.equal(await first, undefined);
      assert.equal(all.removed, 0);
      assert.deepEqual(await all.deletion.delete(), all.contents);
      assert.equal(all.removed, 1);
    });
  }
});

test("a chat that can't be read, first or on the press, isn't deleted", async () => {
  const all = begin();
  all.trouble = { status: 503, text: "restarting" };
  await all.deletion.look();
  assert.deepEqual(all.states.at(-1), { at: "unread", problem: "restarting", gone: false });
  assert.equal(await all.deletion.delete(), undefined);
  all.trouble = undefined;
  await all.deletion.look();
  all.trouble = { status: 404, text: "none" };
  assert.equal(await all.deletion.delete(), undefined);
  assert.deepEqual(all.states.at(-1), { at: "unread", problem: "none", gone: true });
  assert.equal(all.removed, 0);
});

test("a refused delete keeps its reason, and a press sends it again", async () => {
  const all = begin();
  await all.deletion.look();
  all.refusal = { status: 409, text: "another answer holds the session" };
  assert.equal(await all.deletion.delete(), undefined);
  assert.deepEqual(all.states.at(-1), {
    at: "asking",
    contents: CONTENTS,
    ready: true,
    changed: false,
    problem: "another answer holds the session",
  });
  all.refusal = undefined;
  assert.deepEqual(await all.deletion.delete(), CONTENTS);
});

test("while an answer runs nothing is deleted, and the chat is read again after it", async () => {
  const all = begin();
  await all.deletion.look();
  all.isAnswering = true;
  all.deletion.answered();
  all.deletion.answered();
  assert.deepEqual(all.states.slice(2), [{ at: "answering" }]);
  assert.equal(await all.deletion.delete(), undefined);
  all.isAnswering = false;
  all.contents = { ...CONTENTS, activity: "2026-11-20T14:05:00Z" };
  all.deletion.answered();
  await settled();
  await passes(HOLD);
  assert.deepEqual(all.states.slice(3), [
    { at: "reading" },
    { at: "asking", contents: all.contents, ready: false, changed: false },
    { at: "asking", contents: all.contents, ready: true, changed: false },
  ]);
  assert.equal(all.removed, 0);
});

test("an answer that starts while a press reads the chat stops the delete", async () => {
  const all = begin();
  await all.deletion.look();
  all.beforeRead = () => (all.isAnswering = true);
  assert.equal(await all.deletion.delete(), undefined);
  assert.deepEqual([all.states.at(-1), all.removed], [{ at: "answering" }, 0]);
});

test("cancelled before its delete is sent it sends none, and after, it says what went", async () => {
  const before = begin();
  await before.deletion.look();
  before.beforeRead = () => before.deletion.cancel();
  assert.equal(await before.deletion.delete(), undefined);
  assert.equal(before.removed, 0);

  const after = begin();
  await after.deletion.look();
  after.beforeRemove = () => after.deletion.cancel();
  assert.deepEqual(await after.deletion.delete(), CONTENTS);
});
