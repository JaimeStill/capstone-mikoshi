// What the list of all chats shows of a session, and the read it comes from: a chat without a name
// goes by its time, one last active today shows the time and one before it the date, the path
// leaves the root out, and a blank filter isn't sent.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Client, RequestOptions } from "@standards-lab/web-app-sdk/api.js";

import { chatRow, lastActive, sessions } from "../../src/domains/sessions.ts";
import type { ListedSession } from "../../src/domains/sessions.ts";

const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();

const NOW = new Date(2026, 11, 30, 15, 0);

const listed: ListedSession = {
  id: "one",
  context_id: "psyops",
  name: "Night rates",
  saved: false,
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
