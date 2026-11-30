// An answer folds its stream's events into items: a person's message, text growing one assistant
// message in progress, a tool call completed by its output, a committed turn completing the message,
// and `done` ending it, each event returning a new answer and leaving the old one as it was. An
// `error` ends it failed with its reason and message, and ending it stopped or failed marks what is
// in progress incomplete. A sub-agent's tagged event, an unknown type, and data that isn't a JSON
// object are skipped, and an ended answer takes no event.

import assert from "node:assert/strict";
import { test } from "node:test";

import { applyEvent, endAnswer, startAnswer } from "../../src/sdk/answer.ts";
import type { Answer, StreamEvent } from "../../src/sdk/answer.ts";

const event = (type: string, data: unknown): StreamEvent => ({ type, data: JSON.stringify(data) });

const fold = <T>(answer: Answer<T>, events: StreamEvent[]): Answer<T> =>
  events.reduce(applyEvent, answer);

const BEFORE = [{ type: "message" as const, role: "user" as const, content: [] }];

const user = (text: string, id?: string) => ({
  type: "message",
  role: "user",
  content: [{ type: "input_text", text }],
  ...(id && { id }),
});

const assistant = (text: string, status: string) => ({
  type: "message",
  role: "assistant",
  status,
  content: [{ type: "output_text", text }],
});

test("an answer starts streaming from the thread's items", () => {
  assert.deepEqual(startAnswer(BEFORE), { items: BEFORE, status: "streaming" });
});

test("the stream's events build the answer's items in order", () => {
  const answer = fold(startAnswer(BEFORE), [
    event("message_started", { id: "m1", text: "What changed?" }),
    event("text_delta", { delta: "Reading " }),
    event("text_delta", { delta: "the history." }),
    event("tool_call", { call_id: "c1", name: "history", arguments: "{}" }),
    event("tool_result", { call_id: "c1", name: "history", output: '{"events":[]}' }),
    event("turn_committed", { call: 1, citations: [] }),
    event("text_delta", { delta: "Nothing " }),
    event("text_delta", { delta: "changed." }),
  ]);
  assert.equal(answer.status, "streaming");
  assert.deepEqual(answer.items, [
    ...BEFORE,
    user("What changed?", "m1"),
    assistant("Reading the history.", "completed"),
    { type: "function_call", status: "completed", call_id: "c1", name: "history", arguments: "{}" },
    { type: "function_call_output", call_id: "c1", output: '{"events":[]}' },
    assistant("Nothing changed.", "in_progress"),
  ]);
  const done = applyEvent(answer, event("done", {}));
  assert.equal(done.status, "done");
  assert.deepEqual(done.items.at(-1), assistant("Nothing changed.", "completed"));
  assert.equal(done.error, undefined);
});

test("a tool call stays in progress until its output arrives", () => {
  const answer = fold(startAnswer([]), [
    event("tool_call", { call_id: "c1", name: "search", arguments: '{"query":"tape"}' }),
  ]);
  assert.deepEqual(answer.items, [
    {
      type: "function_call",
      status: "in_progress",
      call_id: "c1",
      name: "search",
      arguments: '{"query":"tape"}',
    },
  ]);
});

test("a committed turn completes the message in progress", () => {
  const answer = fold(startAnswer([]), [
    event("text_delta", { delta: "Done." }),
    event("turn_committed", { call: 1, citations: [] }),
  ]);
  assert.deepEqual(answer.items, [assistant("Done.", "completed")]);
  assert.equal(answer.status, "streaming");
});

test("each event returns a new answer and leaves the one it was given as it was", () => {
  const started = fold(startAnswer([]), [event("text_delta", { delta: "One" })]);
  const items = started.items;
  const grown = applyEvent(started, event("text_delta", { delta: " two" }));
  assert.notEqual(grown, started);
  assert.equal(started.items, items);
  assert.deepEqual(started.items, [assistant("One", "in_progress")]);
  assert.deepEqual(grown.items, [assistant("One two", "in_progress")]);
});

test("an error ends the answer failed, with its reason and message, what was in progress incomplete", () => {
  const answer = fold(startAnswer([]), [
    event("message_started", { id: "m1", text: "Go" }),
    event("text_delta", { delta: "Start" }),
    event("error", { reason: "model_error", message: "the model call failed" }),
  ]);
  assert.deepEqual(answer, {
    items: [user("Go", "m1"), assistant("Start", "incomplete")],
    status: "failed",
    error: { reason: "model_error", message: "the model call failed" },
  });
});

test("ending a streaming answer stops or fails it, and an ended answer stays as it is", () => {
  const streaming = fold(startAnswer([]), [event("text_delta", { delta: "Part" })]);
  const stopped = endAnswer(streaming, "stopped");
  assert.deepEqual(stopped, { items: [assistant("Part", "incomplete")], status: "stopped" });
  assert.equal(endAnswer(stopped, "failed", { reason: "client", message: "late" }), stopped);
  assert.equal(applyEvent(stopped, event("text_delta", { delta: "more" })), stopped);
});

test("a sub-agent's event, an unknown type, and data that isn't a JSON object are skipped", () => {
  const answer = startAnswer([]);
  for (const skipped of [
    event("text_delta", { delta: "sub-agent", agent: "a07b2e5d-4f6c-4d8e-8a1b-9c0d1e2f3a4b" }),
    event("message_started", { id: "m2", text: "to a sub-agent", agent: "a07b" }),
    event("subagent_started", { agent: "a07b", call_id: "c1", target: "t", name: "n" }),
    event("interaction_required", { interactions: [] }),
    { type: "text_delta", data: "not json" },
    event("text_delta", ["delta"]),
    event("text_delta", null),
  ]) {
    assert.equal(applyEvent(answer, skipped), answer, skipped.type);
  }
});
