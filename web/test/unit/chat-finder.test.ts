// The finder of chats over a service that answers when a case says and a clock that a case moves:
// words wait until the typing stops, a context doesn't; the newest look alone is shown, whichever
// answers last; the rows found stay while newer words are looked for, but not once that is slow or
// the context is another; a page more is added after those read; and a failure of either can be
// tried again. The rows can be read again, as many as are shown, which stay until the answer is
// there and when it is a refusal, and edited where they stand, what is read meanwhile read anew.
// The search of what was said waits longer, asks only for words that its service
// takes, shows once the names answer the same words, and fails or holds apart from them.

import assert from "node:assert/strict";
import { test } from "node:test";

import { ChatFinder, ChatSearch, FIND_DELAY, SAID_DELAY, SLOW } from "../../src/sdk/chat-finder.ts";
import type {
  FinderAnswer,
  FinderClock,
  FinderManner,
  FinderQuery,
} from "../../src/sdk/chat-finder.ts";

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

const pending = () => {
  const asked: Asked[] = [];
  const service = (query: FinderQuery, signal: AbortSignal) =>
    new Promise<Answer>((resolve) => {
      asked.push({
        query,
        signal,
        answer: async (answer) => {
          resolve(answer);
          await new Promise((done) => setImmediate(done));
        },
      });
    });
  return { asked, service };
};

const clockwork = () => {
  let now = 0;
  let timers: { at: number; work: () => void }[] = [];
  const wait: FinderClock = (ms, work) => {
    const timer = { at: now + ms, work };
    timers.push(timer);
    return () => {
      timers = timers.filter((it) => it !== timer);
    };
  };
  const pass = (ms: number) => {
    now += ms;
    const due = timers.filter(({ at }) => at <= now);
    timers = timers.filter(({ at }) => at > now);
    for (const { work } of due) work();
  };
  return { wait, pass, waiting: () => timers.length };
};

function start(manner?: FinderManner) {
  const { asked, service } = pending();
  const { wait, pass, waiting } = clockwork();
  const finder = new ChatFinder<string, string>(service, wait, manner);
  return { finder, asked, pass, waiting };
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

test("read again, the rows stay until as many are there, in one change", async () => {
  const { finder, asked } = await found(["a", "b"], "after:b");
  void finder.more();
  await asked[1].answer(page(["c", "d"], "after:d"));
  let changes = 0;
  finder.addEventListener("change", () => (changes += 1));
  void finder.refresh();
  assert.equal(asked[2].query.cursor, undefined);
  await asked[2].answer(page(["d", "a"], "after:a"));
  assert.equal(asked[3].query.cursor, "after:a");
  assert.equal(changes, 0);
  assert.equal(finder.state, "ready");
  assert.equal(finder.rest, "more");
  assert.deepEqual(finder.items, ["a", "b", "c", "d"]);
  await asked[3].answer(page(["b", "c"], "after:c"));
  assert.equal(asked.length, 4);
  assert.equal(changes, 1);
  assert.deepEqual(finder.items, ["d", "a", "b", "c"]);
  void finder.more();
  assert.equal(asked[4].query.cursor, "after:c");
});

test("a refresh that is refused leaves the rows as they are", async () => {
  const { finder, asked } = await found(["a"], "after:a");
  void finder.refresh();
  await asked[1].answer(refused("unreachable"));
  assert.deepEqual([finder.state, finder.rest, finder.problem], ["ready", "more", undefined]);
  assert.deepEqual(finder.items, ["a"]);
});

test("a page more asked for while the rows are read again comes with them", async () => {
  const { finder, asked } = await found(["a"], "after:a");
  void finder.refresh();
  void finder.more();
  assert.equal(finder.rest, "reading");
  await asked[1].answer(page(["z"], "after:z"));
  await asked[2].answer(page(["a"], "after:a"));
  assert.equal(asked.length, 3);
  assert.deepEqual(finder.items, ["z", "a"]);
  assert.equal(finder.rest, "more");
  void finder.refresh();
  void finder.more();
  await asked[3].answer(refused("too slow"));
  assert.deepEqual([finder.rest, finder.problem], ["failed", "too slow"]);
});

test("a page more under way as the rows are read again isn't lost", async () => {
  const { finder, asked } = await found(["a"], "after:a");
  void finder.more();
  void finder.refresh();
  assert.equal(asked[1].signal.aborted, true);
  await asked[2].answer(page(["a"], "after:a"));
  await asked[3].answer(page(["b"]));
  assert.deepEqual(finder.items, ["a", "b"]);
  assert.equal(finder.rest, "none");
});

test("newer words win over a refresh, and one while they are looked for asks for them", async () => {
  const { finder, asked, pass } = await found(["a"]);
  void finder.refresh();
  finder.look({ words: "crane" });
  assert.equal(asked[1].signal.aborted, true);
  pass(FIND_DELAY);
  void finder.refresh();
  assert.equal(asked[2].signal.aborted, true);
  assert.equal(asked[3].query.words, "crane");
  assert.deepEqual(finder.items, ["a"]);
  await asked[3].answer(page(["c"]));
  assert.deepEqual(finder.items, ["c"]);
  assert.equal(finder.found.words, "crane");
});

test("a row edited stays in its place, one taken away counts no more, and nothing changed isn't told", async () => {
  const { finder, asked } = await found(["a", "b", "c"]);
  let changes = 0;
  finder.addEventListener("change", () => (changes += 1));
  finder.edit((row) => (row === "b" ? "B" : row));
  assert.deepEqual(finder.items, ["a", "B", "c"]);
  finder.edit((row) => row);
  assert.equal(changes, 1);
  finder.edit((row) => (row === "a" ? undefined : row));
  assert.deepEqual(finder.items, ["B", "c"]);
  assert.equal(finder.total, 8);
  assert.equal(asked.length, 1);
});

test("rows being read as one is edited are read anew, since they may not have the change", async () => {
  const { finder, asked } = await found(["a", "b"]);
  void finder.refresh();
  finder.edit((row) => (row === "a" ? undefined : row));
  assert.equal(asked[1].signal.aborted, true);
  await asked[1].answer(page(["a", "b"]));
  assert.deepEqual(finder.items, ["b"]);
  await asked[2].answer(page(["b"]));
  assert.deepEqual(finder.items, ["b"]);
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

test("what its service isn't asked for reads nothing, and more words are waited for", async () => {
  const { finder, asked, pass } = start({ takes: ({ words }) => words.length > 1 });
  finder.look({ words: "c" });
  assert.equal(finder.state, "idle");
  finder.again();
  finder.look({ words: "cr" });
  assert.equal(finder.state, "reading");
  assert.equal(asked.length, 0);
  pass(FIND_DELAY);
  assert.equal(asked.length, 1);
  await asked[0].answer(page(["a"]));
  finder.look({ words: "" });
  assert.equal(finder.state, "idle");
  assert.deepEqual(finder.items, []);
});

function startSearch() {
  const names = pending();
  const said = pending();
  const clock = clockwork();
  const search = new ChatSearch<string, string, string>(names.service, said.service, clock.wait);
  return { search, names: names.asked, said: said.asked, pass: clock.pass };
}

async function searched(words = "crane") {
  const started = startSearch();
  started.search.look({ words: "" });
  await started.names[0].answer(page(["all"]));
  started.search.look({ words });
  started.pass(SAID_DELAY);
  return started;
}

test("what was said is searched after the names, once the typing stops, and not without words", async () => {
  const { search, names, said, pass } = startSearch();
  search.look({ words: "" });
  await names[0].answer(page(["all"]));
  assert.equal(search.saidState, "none");
  for (const words of ["cr", "crane"]) {
    search.look({ words });
    pass(SAID_DELAY - 1);
  }
  assert.equal(said.length, 0);
  assert.equal(search.saidState, "reading");
  pass(1);
  assert.deepEqual(
    said.map(({ query }) => query),
    [{ words: "crane", within: undefined }],
  );
  search.look({ words: "" });
  assert.equal(search.saidState, "none");
  assert.equal(said[0].signal.aborted, true);
});

test("words of one letter each are too short for what was said, counted as a reader sees them", async () => {
  const { search, said, pass } = await searched("a 🏗");
  assert.equal(search.saidState, "short");
  assert.equal(said.length, 0);
  search.look({ words: "a 起重" });
  pass(SAID_DELAY);
  assert.equal(said.length, 1);
});

test("what was said shows only once the names answer the same words", async () => {
  const { search, names, said } = await searched();
  await said[0].answer(page(["turn"]));
  assert.equal(search.said.state, "ready");
  assert.equal(search.saidState, "reading");
  await names[1].answer(page(["a"]));
  assert.equal(search.saidState, "ready");
  assert.deepEqual(search.said.items, ["turn"]);
});

test("words changed under way drop what was said for the old ones, whichever answers last", async () => {
  const { search, names, said, pass } = await searched("old");
  await names[1].answer(page(["a"]));
  await said[0].answer(page(["old turn"]));
  search.look({ words: "new" });
  assert.deepEqual(search.said.items, []);
  assert.equal(search.saidState, "reading");
  pass(SAID_DELAY);
  search.look({ words: "newest" });
  pass(SAID_DELAY);
  assert.equal(said[1].signal.aborted, true);
  await names.at(-1)?.answer(page(["b"]));
  await said[2].answer(page(["newest turn"]));
  await said[1].answer(page(["new turn"]));
  assert.deepEqual(search.said.items, ["newest turn"]);
  assert.equal(search.saidState, "ready");
});

test("the names hold when the search of what was said fails, which is tried again alone", async () => {
  const { search, names, said } = await searched();
  await names[1].answer(page(["a"]));
  await said[0].answer(refused("too slow"));
  assert.equal(search.saidState, "failed");
  assert.equal(search.said.problem, "too slow");
  assert.deepEqual(search.names.items, ["a"]);
  search.said.again();
  assert.equal(search.saidState, "reading");
  await said[1].answer(page(["turn"]));
  assert.equal(search.saidState, "ready");
  assert.equal(names.length, 2);
});

test("what was said holds when the names fail", async () => {
  const { search, names, said } = await searched();
  await said[0].answer(page(["turn"]));
  await names[1].answer(refused("unreachable"));
  assert.equal(search.names.state, "failed");
  assert.equal(search.saidState, "ready");
  search.names.again();
  assert.equal(search.saidState, "reading");
  await names[2].answer(page(["a"]));
  assert.equal(search.saidState, "ready");
  assert.equal(said.length, 1);
});

test("both are read again, what is shown of each staying", async () => {
  const { search, names, said } = await searched();
  await names[1].answer(page(["a"]));
  await said[0].answer(page(["turn"]));
  search.refresh();
  assert.equal(search.saidState, "ready");
  assert.deepEqual([search.names.items, search.said.items], [["a"], ["turn"]]);
  await names[2].answer(page(["b"]));
  await said[1].answer(page(["newer"]));
  assert.deepEqual([search.names.items, search.said.items], [["b"], ["newer"]]);
});

test("stopped, both halves drop what they read, and each change of either is told", async () => {
  const { search, names, said } = await searched();
  let changes = 0;
  search.addEventListener("change", () => (changes += 1));
  await names[1].answer(page(["a"]));
  assert.equal(changes, 1);
  await said[0].answer(page(["turn"], "after"));
  assert.equal(changes, 2);
  void search.said.more();
  search.stop();
  assert.equal(said[1].signal.aborted, true);
});
