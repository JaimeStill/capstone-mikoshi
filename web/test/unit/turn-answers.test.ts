// A session's turns mark where each ends in the thread's items, and each marked turn's answer is
// the text of its assistant messages, joined in order; a turn with none, of tool calls or a
// person's messages alone, has no answer to save, and items after the last mark belong to no turn.
// A turn is found among them by its number.

import assert from "node:assert/strict";
import { test } from "node:test";

import { savableAnswers, threadItems, turnMarks, turnSpan } from "../../src/domains/chat.ts";
import type { SessionItem, Turn } from "../../src/domains/chat.ts";

const user = (text: string): SessionItem => ({
  type: "message",
  role: "user",
  content: [{ type: "input_text", text }],
});

const assistant = (text: string): SessionItem => ({
  type: "message",
  role: "assistant",
  status: "completed",
  content: [{ type: "output_text", text }],
});

const call: SessionItem = {
  type: "function_call",
  status: "completed",
  call_id: "call-1",
  name: "search",
  arguments: "{}",
};

const output: SessionItem = { type: "function_call_output", call_id: "call-1", output: "{}" };

const turn = (seq: number, items: SessionItem[]): Turn => ({
  seq,
  items,
  created_at: "2026-11-10T09:00:00Z",
  citations: [],
});

const TURNS = [
  turn(1, [user("What do the tapes say?"), assistant("Searching. "), call, output]),
  turn(2, [call, output]),
  turn(3, [assistant("Both tapes "), assistant("play the same message [h1].")]),
];

test("each turn's mark is where its items end in the thread", () => {
  assert.deepEqual(turnMarks(TURNS), [
    { seq: 1, end: 4 },
    { seq: 2, end: 6 },
    { seq: 3, end: 8 },
  ]);
  assert.deepEqual(turnMarks([]), []);
});

test("each marked turn's answer is its assistant messages' text, a turn with none left out", () => {
  const items = [...threadItems(TURNS), assistant("Not yet committed.")];
  assert.deepEqual(savableAnswers(items, turnMarks(TURNS)), [
    { seq: 1, text: "Searching. " },
    { seq: 3, text: "Both tapes play the same message [h1]." },
  ]);
  assert.deepEqual(savableAnswers([user("Hello.")], []), []);
});

test("a turn spans its items, by its number, and one the marks lack spans none", () => {
  const marks = turnMarks([
    turn(1, [user("a"), assistant("b")]),
    turn(3, [call, output, user("c")]),
  ]);
  assert.deepEqual(turnSpan(marks, 1), { start: 0, end: 2 });
  assert.deepEqual(turnSpan(marks, 3), { start: 2, end: 5 });
  assert.equal(turnSpan(marks, 2), undefined);
  assert.equal(turnSpan(marks, NaN), undefined);
  assert.equal(turnSpan([], 1), undefined);
});
