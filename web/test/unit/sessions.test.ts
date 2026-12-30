// What the list of all chats shows of a session, and the read it comes from: a chat without a name
// goes by its time, one last active today shows the time and one before it the date, the path
// leaves the root out, and a blank filter isn't sent. A turn found has its passage as plain text. A
// context's own sessions are those of the read of all that are its own, read on until a page is
// filled or its own read's count is reached.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Client, RequestOptions } from "@standards-lab/web-app-sdk/api.js";

import {
  OWN_SIZE,
  chatRow,
  lastActive,
  ownSessions,
  saidRow,
  sessions,
} from "../../src/domains/sessions.ts";
import type { ListedSession } from "../../src/domains/sessions.ts";

const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();

const NOW = new Date(2026, 11, 30, 15, 0);

const listed: ListedSession = {
  id: "one",
  context_id: "psyops",
  name: "Night rates",
  created_at: at(22, 9, 14),
  active_at: at(30, 14, 52),
  path: [
    { id: "root", name: "root" },
    { id: "share", name: "share" },
    { id: "psyops", name: "psyops" },
  ],
  needs_decision: true,
};

const plain = (text: string) => text.replace(/\s/g, " ");

test("a chat last active today shows the time, and one before today the date", () => {
  assert.equal(plain(lastActive(at(30, 0, 5), NOW, "en-US")), "12:05 AM");
  assert.equal(lastActive(at(29, 23, 59), NOW, "en-US"), "Dec 29, 2026");
});

test("a row has the chat's name, its context's path below the root, and whether it waits", () => {
  const { when, ...row } = chatRow(listed, NOW, "en-US");
  assert.equal(plain(when), "2:52 PM");
  assert.deepEqual(row, {
    id: "one",
    name: "Night rates",
    waits: true,
    path: ["share", "psyops"],
    active: listed.active_at,
  });
});

test("a chat without a name is called by its time", () => {
  const { name } = chatRow({ ...listed, name: null }, NOW, "en-US");
  assert.equal(plain(name), "Chat of Dec 22, 2026, 9:14 AM");
});

test("the read sends the words, the context, the cursor, and the size, and leaves out blank words", async () => {
  const asked: [string, RequestOptions["query"]][] = [];
  const client = {
    get: async (path: string, { query }: RequestOptions) => {
      asked.push([path, query]);
      return { ok: true, data: { items: [], size: 1, more: false } };
    },
  } as unknown as Client;
  await sessions(client).all({ words: "tape", within: "share", cursor: "after", size: 1 });
  await sessions(client).all({ words: "" });
  assert.deepEqual(asked, [
    ["sessions", { q: "tape", context: "share", cursor: "after", size: 1 }],
    ["sessions", { q: undefined, context: undefined, cursor: undefined, size: undefined }],
  ]);
});

test("a turn found has who said it, its place, and its passage without Markdown's marks", () => {
  const { when, ...row } = saidRow(
    {
      said_at: at(29, 9),
      session_id: "one",
      seq: 3,
      context_id: "psyops",
      name: "Night rates",
      path: listed.path,
      role: "assistant",
      passage: "…the **second** crane's [brake](x) was worn…",
    },
    NOW,
    "en-US",
  );
  assert.equal(when, "Dec 29, 2026");
  assert.deepEqual(row, {
    id: "one",
    turn: 3,
    name: "Night rates",
    path: ["share", "psyops"],
    at: at(29, 9),
    role: "assistant",
    passage: "…the second crane's brake was worn…",
  });
});

function serviceOf(contexts: string[], size: number) {
  const all = contexts.map((context_id, index) => ({ ...listed, id: `${index}`, context_id }));
  const reads: string[] = [];
  const client = {
    get: async (path: string, { query }: { query: { cursor?: string } }) => {
      reads.push(path === "sessions" ? `from ${query.cursor ?? 0}` : "count");
      if (path !== "sessions") {
        const own = all.filter(({ context_id }) => context_id === "psyops");
        return { ok: true, data: { items: own.slice(0, 1), size: 1, total: own.length } };
      }
      const from = Number(query.cursor ?? 0);
      const isMore = from + size < all.length;
      const data = { items: all.slice(from, from + size), size, more: isMore };
      return { ok: true, data: { ...data, ...(isMore && { next: `${from + size}` }) } };
    },
  } as unknown as Client;
  return { read: ownSessions(client, "psyops"), reads };
}

const idsOf = (answer: Awaited<ReturnType<ReturnType<typeof ownSessions>>>) => {
  assert.ok(answer.ok);
  return { ids: answer.data.items.map(({ id }) => id), next: answer.data.next };
};

test("a context's own sessions leave out those beneath, and the read ends with the last of them", async () => {
  const { read, reads } = serviceOf(["below", "below", "psyops", "below", "psyops", "below"], 2);
  assert.deepEqual(idsOf(await read({})), { ids: ["2", "4"], next: undefined });
  assert.deepEqual(reads, ["count", "from 0", "from 2", "from 4"]);
  const early = serviceOf(["psyops", "below", "below", "below"], 2);
  assert.deepEqual(idsOf(await early.read({})), { ids: ["0"], next: undefined });
  assert.deepEqual(early.reads, ["count", "from 0"]);
  const none = serviceOf(["below"], 2);
  assert.deepEqual(idsOf(await none.read({})), { ids: [], next: undefined });
  assert.deepEqual(none.reads, ["count"]);
});

test("a filled page says where the next begins, and none follows the last own session", async () => {
  const { read, reads } = serviceOf([...Array(OWN_SIZE + 1).fill("psyops"), "below", "below"], 10);
  const first = idsOf(await read({}));
  assert.equal(first.ids.length, OWN_SIZE);
  const last = idsOf(await read({ cursor: first.next }));
  assert.deepEqual(last, { ids: [`${OWN_SIZE}`], next: undefined });
  assert.deepEqual(reads, ["count", "from 0", "from 10", "from 20"]);
});
