// The event feed: one read of its sequence, opened by `start` and ended by `stop`, each event it
// delivers kept in order with the moment it arrived, and `change` after each; a read that fails
// leaves the feed failed with its message, and one that ends leaves it stopped; `start` again opens
// a new read and forgets the last.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { EventFeed } from "../../src/sdk/event-feed.ts";
import type { FeedEvent, FeedSequence } from "../../src/sdk/event-feed.ts";

const event = (id: string): FeedEvent => ({ id, type: "a.b", source: "test" });

interface Script {
  sequence: FeedSequence;
  push(event: FeedEvent): void;
  fail(error: Error): void;
  end(): void;
  signals: AbortSignal[];
}

function script(): Script {
  const queue: (FeedEvent | Error | null)[] = [];
  let wake = () => {};
  const signals: AbortSignal[] = [];
  const next = () =>
    new Promise<void>((resolve) => {
      wake = resolve;
    });
  const sequence: FeedSequence = {
    read: ({ signal }) => {
      if (signal) signals.push(signal);
      return (async function* () {
        while (!signal?.aborted) {
          if (queue.length === 0) {
            const aborted = new Promise<void>((resolve) =>
              signal?.addEventListener("abort", () => resolve()),
            );
            await Promise.race([next(), aborted]);
            continue;
          }
          const item = queue.shift();
          if (item === null) return;
          if (item instanceof Error) throw item;
          if (item) yield { event: item };
        }
      })();
    },
  };
  const put = (item: FeedEvent | Error | null) => {
    queue.push(item);
    wake();
  };
  return {
    sequence,
    push: put,
    fail: put,
    end: () => put(null),
    signals,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the event feed", () => {
  test("keeps each event in order with the moment it arrived, and changes after each", async () => {
    const { sequence, push } = script();
    let clock = 1000;
    const feed = new EventFeed(sequence, () => clock);
    let changes = 0;
    feed.addEventListener("change", () => (changes += 1));
    assert.equal(feed.state, "idle");
    feed.start();
    assert.equal(feed.state, "reading");
    push(event("1"));
    await settle();
    clock = 1500;
    push(event("2"));
    await settle();
    assert.deepEqual(
      feed.events.map(({ event, received }) => [event.id, received]),
      [
        ["1", 1000],
        ["2", 1500],
      ],
    );
    assert.equal(changes, 3, "the start, then each event");
  });

  test("stop ends the read and keeps what it read", async () => {
    const { sequence, push, signals } = script();
    const feed = new EventFeed(sequence);
    feed.start();
    push(event("1"));
    await settle();
    feed.stop();
    assert.equal(signals[0].aborted, true, "the read's signal aborts");
    assert.equal(feed.state, "stopped");
    push(event("2"));
    await settle();
    assert.deepEqual(
      feed.events.map(({ event }) => event.id),
      ["1"],
    );
  });

  test("a failed read leaves the feed failed with its message", async () => {
    const { sequence, fail } = script();
    const feed = new EventFeed(sequence);
    feed.start();
    fail(new Error("the relay is gone"));
    await settle();
    assert.equal(feed.state, "failed");
    assert.equal(feed.failure, "the relay is gone");
  });

  test("a read that ends leaves the feed stopped", async () => {
    const { sequence, end } = script();
    const feed = new EventFeed(sequence);
    feed.start();
    end();
    await settle();
    assert.equal(feed.state, "stopped");
  });

  test("start again opens a new read and forgets the last", async () => {
    const { sequence, push, signals } = script();
    const feed = new EventFeed(sequence);
    feed.start();
    push(event("1"));
    await settle();
    feed.start();
    assert.equal(signals[0].aborted, true, "the first read ends");
    assert.equal(feed.events.length, 0);
    push(event("2"));
    await settle();
    assert.deepEqual(
      feed.events.map(({ event }) => event.id),
      ["2"],
    );
  });
});
