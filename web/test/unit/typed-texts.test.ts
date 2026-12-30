// The texts typed and not sent yet: each chat has its own, whichever context names it, and each
// context one for a new chat; one that is sent, or emptied, is gone; and those of a chat or a
// context that is gone go, the others staying.

import assert from "node:assert/strict";
import { test } from "node:test";

import { TypedTexts } from "../../src/sdk/typed-texts.ts";

const NEW = { context: "a" };
const CHAT = { context: "a", chat: "one" };
const OTHER = { context: "b", chat: "two" };

function typed(): TypedTexts {
  const texts = new TypedTexts();
  texts.keep(NEW, "for a new chat");
  texts.keep(CHAT, "for one");
  texts.keep(OTHER, "for two");
  return texts;
}

const all = (texts: TypedTexts) => [NEW, CHAT, OTHER].map((home) => texts.at(home));

test("each chat has its own text, whichever context names it, and each context one for a new chat", () => {
  const texts = typed();
  assert.deepEqual(all(texts), ["for a new chat", "for one", "for two"]);
  assert.equal(texts.at({ context: "b", chat: "one" }), "for one");
  assert.equal(texts.at({ context: "b" }), "");
  assert.equal(texts.at({ context: "one" }), "", "a context named as a chat is has none");
  texts.keep(CHAT, "for one, and more");
  assert.equal(texts.at(CHAT), "for one, and more");
});

test("a text sent, or emptied, is gone, and the others stay", () => {
  const texts = typed();
  texts.clear(CHAT);
  assert.deepEqual(all(texts), ["for a new chat", "", "for two"]);
  texts.keep(NEW, "");
  assert.deepEqual(all(texts), ["", "", "for two"]);
});

test("a chat that is gone takes its text, and a context its new chat's and its chats'", () => {
  const texts = typed();
  texts.drop(({ chat }) => chat === "two");
  assert.deepEqual(all(texts), ["for a new chat", "for one", ""]);
  texts.drop(({ context }) => context === "a");
  assert.deepEqual(all(texts), ["", "", ""]);
});
