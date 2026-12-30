// The finder of chats over a service that answers when a case says and a clock that a case moves:
// words wait until the typing stops, a context doesn't; the newest look alone is shown, whichever
// answers last; the rows found stay while newer words are looked for, but not once that is slow or
// the context is another; a page more is added after those read; and a failure of either can be
// tried again.

import assert from "node:assert/strict";
import { test } from "node:test";

import { ChatFinder, FIND_DELAY, SLOW } from "../../src/sdk/chat-finder.ts";
import type { FinderAnswer, FinderQuery } from "../../src/sdk/chat-finder.ts";

type Answer = FinderAnswer<string, string>;

interface Asked {
  query: FinderQuery;
  signal: AbortSignal;
  answer: (answer: Answer) => Promise<void>;
}

const page = (items: string[], next?: string): Answer => ({
  ok: true,
  data: { items, total: 9, ...(next !== undefined && { next }) },
});

const refused = (problem: string): Answer => ({ ok: false, problem });

function start() {
  const asked: Asked[] = [];
  let now = 0;
  let timers: { at: number; work: () => void }[] = [];
  const finder = new ChatFinder<string, string>(
    (query, signal) =>
      new Promise((resolve) => {
        asked.push({
          query,
          signal,
          answer: async (answer) => {
            resolve(answer);
            await new Promise((done) => setImmediate(done));
          },
        });
      }),
    (ms, work) => {
      const timer = { at: now + ms, work };
      timers.push(timer);
      return () => {
        timers = timers.filter((it) => it !== timer);
      };
    },
  );
  const pass = (ms: number) => {
    now += ms;
    const due = timers.filter(({ at }) => at <= now);
    timers = timers.filter(({ at }) => at > now);
    for (const { work } of due) work();
  };
  return { finder, asked, pass, waiting: () => timers.length };
}

async function found(items = ["a", "b"], next?: string) {
  const started = start();
  started.finder.look({ words: "" });
  await started.asked[0].answer(page(items, next));
  return started;
}

test("the first look is read at once, and says so until it is answered", async () => {
  const { finder, asked } = start();
  finder.look({ words: "tape", within: "share" });
  assert.deepEqual(
    asked.map(({ query }) => query),
    [{ words: "tape", within: "share" }],
  );
  assert.equal(finder.state, "reading");
  await asked[0].answer(page(["a"]));
  assert.equal(finder.state, "ready");
  assert.deepEqual(finder.items, ["a"]);
  assert.equal(finder.total, 9);
  assert.equal(finder.rest, "none");
});

test("words are looked for once, after the typing stops", async () => {
  const { finder, asked, pass } = await found();
  for (const words of ["c", "cr", "crane"]) {
    finder.look({ words });
    pass(FIND_DELAY - 1);
  }
  assert.equal(asked.length, 1);
  pass(1);
  assert.deepEqual(asked[1].query, { words: "crane", within: undefined });
  assert.equal(asked.length, 2);
});

test("words that differ in white space alone aren't looked for again", async () => {
  const { finder, asked, pass } = await found();
  finder.look({ words: "night crane" });
  pass(FIND_DELAY);
  finder.look({ words: " night  crane " });
  pass(FIND_DELAY);
  assert.equal(asked.length, 2);
  assert.equal(asked[1].signal.aborted, false);
});

test("words cleared and another context are looked for at once", async () => {
  const { finder, asked, pass } = await found();
  finder.look({ words: "crane" });
  pass(FIND_DELAY);
  finder.look({ words: "" });
  finder.look({ words: "", within: "share" });
  assert.deepEqual(
    asked.slice(2).map(({ query }) => query),
    [
      { words: "", within: undefined },
      { words: "", within: "share" },
    ],
  );
});

test("only the newest look shows, though an older one answers last", async () => {
  const { finder, asked, pass } = await found();
  finder.look({ words: "old" });
  pass(FIND_DELAY);
  finder.look({ words: "new" });
  pass(FIND_DELAY);
  assert.equal(asked[1].signal.aborted, true);
  await asked[2].answer(page(["new"]));
  await asked[1].answer(page(["old"]));
  assert.deepEqual(finder.items, ["new"]);
  assert.equal(finder.found.words, "new");
});

test("the rows found stay for a quick answer to newer words, and go when it is slow", async () => {
  const { finder, asked, pass } = await found();
  finder.look({ words: "crane" });
  pass(FIND_DELAY);
  assert.equal(finder.state, "ready");
  assert.deepEqual(finder.items, ["a", "b"]);
  assert.equal(finder.found.words, "");
  pass(SLOW - FIND_DELAY);
  assert.equal(finder.state, "reading");
  assert.deepEqual(finder.items, []);
  await asked[1].answer(page(["c"]));
  assert.equal(finder.state, "ready");
  assert.deepEqual(finder.items, ["c"]);
});

test("the rows of another context go at once", async () => {
  const { finder } = await found();
  finder.look({ words: "", within: "share" });
  assert.equal(finder.state, "reading");
  assert.deepEqual(finder.items, []);
});

test("a page more is added after those read, asked for once by its cursor", async () => {
  const { finder, asked } = await found(["a", "b"], "after:b");
  assert.equal(finder.rest, "more");
  void finder.more();
  void finder.more();
  assert.equal(finder.rest, "reading");
  assert.equal(asked.length, 2);
  assert.equal(asked[1].query.cursor, "after:b");
  await asked[1].answer(page(["c"]));
  assert.deepEqual(finder.items, ["a", "b", "c"]);
  assert.equal(finder.rest, "none");
});

test("a page more that comes after a newer look isn't added", async () => {
  const { finder, asked, pass } = await found(["a"], "after:a");
  void finder.more();
  finder.look({ words: "crane" });
  await asked[1].answer(page(["b"]));
  assert.deepEqual(finder.items, ["a"]);
  pass(FIND_DELAY);
  await asked[2].answer(page(["c"]));
  assert.deepEqual(finder.items, ["c"]);
});

test("a page more that fails keeps the rows and can be asked for again", async () => {
  const { finder, asked } = await found(["a"], "after:a");
  void finder.more();
  await asked[1].answer(refused("too slow"));
  assert.equal(finder.state, "ready");
  assert.equal(finder.rest, "failed");
  assert.equal(finder.problem, "too slow");
  assert.deepEqual(finder.items, ["a"]);
  void finder.more();
  await asked[2].answer(page(["b"]));
  assert.deepEqual(finder.items, ["a", "b"]);
  assert.equal(finder.problem, undefined);
});

test("a first page that fails says why, and again looks for the same", async () => {
  const { finder, asked } = start();
  finder.look({ words: "crane", within: "share" });
  await asked[0].answer(refused("unreachable"));
  assert.equal(finder.state, "failed");
  assert.equal(finder.problem, "unreachable");
  finder.again();
  assert.equal(finder.state, "reading");
  assert.equal(finder.problem, undefined);
  assert.deepEqual(asked[1].query, asked[0].query);
  await asked[1].answer(page(["a"]));
  assert.equal(finder.state, "ready");
});

test("stopped, it drops the read and what it waits for", async () => {
  const { finder, asked, pass, waiting } = await found();
  finder.look({ words: "crane" });
  finder.stop();
  assert.equal(waiting(), 0);
  finder.look({ words: "berth" });
  pass(FIND_DELAY);
  finder.stop();
  assert.equal(asked[1].signal.aborted, true);
});
