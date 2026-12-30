// Locks shared by the pages of one origin. The browser's are taken from a LockManager, waited for
// or not, and freed by the release. The claims that stand in for them give a lock to one page: of
// two that see no claim and write at one time, the last to write has it; a held claim is renewed,
// so it never goes stale; and a storage that is refused locks nothing.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CLAIM_RENEWS,
  CLAIM_SETTLES,
  CLAIM_STALE,
  storedLocks,
  webLocks,
} from "../../src/sdk/page-locks.ts";
import type { LockSource } from "../../src/sdk/page-locks.ts";
import type { PageClock, PageStorage } from "../../src/sdk/page-storage.ts";

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function clockOf(): PageClock & { pass(ms: number): Promise<void> } {
  let at = 0;
  const waits: { until: number; done: () => void }[] = [];
  return {
    now: () => at,
    wait: (ms) => new Promise((done) => waits.push({ until: at + ms, done })),
    async pass(ms) {
      const end = at + ms;
      for (;;) {
        await settle();
        const next = waits.sort((a, b) => a.until - b.until)[0];
        if (next === undefined || next.until > end) break;
        waits.shift();
        at = next.until;
        next.done();
      }
      at = end;
    },
  };
}

const storageOf = (entries: Map<string, string>, isLate: () => boolean): PageStorage => ({
  length: 0,
  key: () => null,
  getItem: (key) => (isLate() ? null : (entries.get(key) ?? null)),
  setItem: (key, value) => void entries.set(key, value),
  removeItem: (key) => void entries.delete(key),
});

test("the browser's locks are held until released, waited for or not", async () => {
  let held: unknown;
  let tail = Promise.resolve();
  const source: LockSource = {
    request: (_name, { ifAvailable }, give) => {
      if (ifAvailable && held !== undefined) return Promise.resolve(give(null));
      const run = async () => {
        held = {};
        await give(held);
        held = undefined;
      };
      return (tail = tail.then(run));
    },
  };
  const locks = webLocks(source);
  const release = await locks.take("a", true);
  assert.ok(release);
  assert.equal(await locks.take("a", false), undefined);
  let isTaken = false;
  const waiting = locks.take("a", true).then((next) => {
    isTaken = true;
    return next;
  });
  await settle();
  assert.equal(isTaken, false);
  release();
  assert.ok(await waiting);
});

test("of two pages that claim at one time, one has the lock", async () => {
  const clock = clockOf();
  const entries = new Map<string, string>();
  const isLate = () => clock.now() < CLAIM_SETTLES;
  const [first, second] = ["first", "second"].map((by) =>
    storedLocks(
      () => storageOf(entries, isLate),
      clock,
      () => by,
    ),
  );
  const taking = Promise.all([first.take("a", false), second.take("a", false)]);
  await clock.pass(CLAIM_SETTLES);
  const taken = await taking;
  assert.deepEqual(
    taken.map((release) => release !== undefined),
    [false, true],
  );
  await clock.pass(CLAIM_STALE * 2);
  const again = first.take("a", false);
  await clock.pass(CLAIM_SETTLES);
  assert.equal(await again, undefined, "a held claim never goes stale");
  taken[1]?.();
  const next = first.take("a", true);
  await clock.pass(CLAIM_RENEWS + CLAIM_SETTLES);
  assert.ok(await next);
});

test("a storage that is refused locks nothing", async () => {
  const locks = storedLocks(
    () => {
      throw new Error("SecurityError");
    },
    clockOf(),
    () => "one",
  );
  assert.ok(await locks.take("a", false));
});
