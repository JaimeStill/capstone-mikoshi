// An answer folds its stream's events into items: a person's message, text growing one assistant
// message in progress, a tool call completed by its output, a committed turn completing the message,
// and `done` ending it, each event returning a new answer and leaving the old one as it was. An
// `error` ends it failed with its reason and message, and ending it stopped or failed marks what is
// in progress incomplete. Each committed turn adds the handles it cites to those the answer started
// from, each handle once, and a malformed citation is skipped. A sub-agent's tagged event, an unknown type, and data that isn't a JSON
// object are skipped, and an ended answer takes no event. A person's message the stream announces
// leaves the queue, matched by its id, else by its text, else as the message sent to open the
// stream; a stop keeps the committed items and queues the messages taken since ahead of the rest;
// and an answer the service queued queues the message sent to open it. An answer that stops for
// decisions ends asking, its items completed and the calls listed held; the calls the thread waited
// on stand until the stream's first event of the main agent. A sub-agent's start adds the sub-agent,
// once by its id, to those the thread holds.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  applyEvent,
  endAnswer,
  mergeCitations,
  queueMessage,
  startAnswer,
} from "../../src/sdk/answer.ts";
import type { Answer, PendingInteraction, StreamEvent } from "../../src/sdk/answer.ts";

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
  assert.deepEqual(startAnswer({ items: BEFORE }), {
    items: BEFORE,
    committed: 1,
    citations: [],
    queued: [],
    pending: [],
    subagents: [],
    taken: [],
    status: "streaming",
  });
});

const occurrence = (item_id: string, start: number) => ({
  item_id,
  source: "transcript",
  chunk: { source_text_sha256: "0a1b", chunker: 1, index: 0 },
  span: { start, end: start + 100 },
});

const H1 = { handle: "h1", occurrences: [occurrence("item-1", 0)] };
const H2 = { handle: "h2", occurrences: [occurrence("item-2", 0), occurrence("item-1", 200)] };
const H3 = { handle: "h3", occurrences: [occurrence("item-3", 0)] };

test("each committed turn adds the handles it cites after those the answer started from", () => {
  const answer = fold(startAnswer({ items: [], citations: [H1] }), [
    event("text_delta", { delta: "Both [h1] [h2]." }),
    event("turn_committed", { call: 1, citations: [H1, H2] }),
    event("text_delta", { delta: "And [h3]." }),
    event("turn_committed", { call: 2, citations: [H3] }),
  ]);
  assert.deepEqual(answer.citations, [H1, H2, H3]);
  const done = applyEvent(answer, event("done", {}));
  assert.deepEqual(done.citations, [H1, H2, H3], "done keeps them");
  assert.deepEqual(endAnswer(answer, "stopped").citations, [H1, H2, H3], "a stop keeps them");
});

test("a citation with no handle or no occurrences list, and an occurrence with no item, are skipped", () => {
  const answer = fold(startAnswer({ items: [] }), [
    event("turn_committed", {
      call: 1,
      citations: [{ occurrences: [] }, { handle: "h4" }, { handle: "h5", occurrences: [{}] }, H1],
    }),
    event("turn_committed", { call: 2, citations: "h1" }),
  ]);
  assert.deepEqual(answer.citations, [{ handle: "h5", occurrences: [] }, H1]);
});

test("merging citations keeps the first of each handle, in order", () => {
  const again = { handle: "h1", occurrences: [occurrence("item-9", 0)] };
  assert.deepEqual(mergeCitations([H1], [H2, again, H3, H2]), [H1, H2, H3]);
});

test("the stream's events build the answer's items in order", () => {
  const answer = fold(startAnswer({ items: BEFORE }), [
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
  const answer = fold(startAnswer({ items: [] }), [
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
  const answer = fold(startAnswer({ items: [] }), [
    event("text_delta", { delta: "Done." }),
    event("turn_committed", { call: 1, citations: [] }),
  ]);
  assert.deepEqual(answer.items, [assistant("Done.", "completed")]);
  assert.equal(answer.status, "streaming");
});

test("each event returns a new answer and leaves the one it was given as it was", () => {
  const started = fold(startAnswer({ items: [] }), [event("text_delta", { delta: "One" })]);
  const items = started.items;
  const grown = applyEvent(started, event("text_delta", { delta: " two" }));
  assert.notEqual(grown, started);
  assert.equal(started.items, items);
  assert.deepEqual(started.items, [assistant("One", "in_progress")]);
  assert.deepEqual(grown.items, [assistant("One two", "in_progress")]);
});

test("an error ends the answer failed, with its reason and message, what was in progress incomplete", () => {
  const answer = fold(startAnswer({ items: [] }), [
    event("message_started", { id: "m1", text: "Go" }),
    event("text_delta", { delta: "Start" }),
    event("error", { reason: "model_error", message: "the model call failed" }),
  ]);
  assert.deepEqual(answer, {
    items: [user("Go", "m1"), assistant("Start", "incomplete")],
    committed: 0,
    citations: [],
    queued: [],
    pending: [],
    subagents: [],
    taken: [{ id: "m1", text: "Go", interrupt: false }],
    status: "failed",
    error: { reason: "model_error", message: "the model call failed" },
  });
});

test("ending a streaming answer stops or fails it, and an ended answer stays as it is", () => {
  const streaming = fold(startAnswer({ items: [] }), [event("text_delta", { delta: "Part" })]);
  const failed = endAnswer(streaming, "failed", { reason: "client", message: "lost" });
  assert.deepEqual(failed.items, [assistant("Part", "incomplete")]);
  const stopped = endAnswer(streaming, "stopped");
  assert.deepEqual(stopped, {
    items: [],
    committed: 0,
    citations: [],
    queued: [],
    pending: [],
    subagents: [],
    taken: [],
    status: "stopped",
  });
  assert.equal(endAnswer(stopped, "failed", { reason: "client", message: "late" }), stopped);
  assert.equal(applyEvent(stopped, event("text_delta", { delta: "more" })), stopped);
});

test("a sub-agent's event, an unknown type, and data that isn't a JSON object are skipped", () => {
  const answer = startAnswer({ items: [] });
  for (const skipped of [
    event("text_delta", { delta: "sub-agent", agent: "a07b2e5d-4f6c-4d8e-8a1b-9c0d1e2f3a4b" }),
    event("message_started", { id: "m2", text: "to a sub-agent", agent: "a07b" }),
    event("subagent_paused", { agent: "a07b", interactions: [] }),
    { type: "text_delta", data: "not json" },
    event("text_delta", ["delta"]),
    event("text_delta", null),
  ]) {
    assert.equal(applyEvent(answer, skipped), answer, skipped.type);
  }
});

const queued = (text: string, interrupt: boolean, id?: string) => ({
  ...(id && { id }),
  text,
  interrupt,
});

test("an announced message leaves the queue by its id, else by its text, else as the message sent", () => {
  const answer = fold(
    startAnswer(
      { items: [], queued: [queued("A", true, "q1"), queued("B", false)] },
      queued("C", true),
    ),
    [
      event("message_started", { id: "m3", text: "C" }),
      event("message_started", { id: "q1", text: "A" }),
      event("message_started", { id: "m2", text: "B" }),
    ],
  );
  assert.deepEqual(answer.items, [user("C", "m3"), user("A", "q1"), user("B", "m2")]);
  assert.deepEqual(answer.queued, []);
  assert.equal(answer.sent, undefined);
  assert.deepEqual(answer.taken, [
    queued("C", true, "m3"),
    queued("A", true, "q1"),
    queued("B", false, "m2"),
  ]);
  const committed = applyEvent(answer, event("turn_committed", { call: 1, citations: [] }));
  assert.deepEqual(committed.taken, [], "a committed turn holds them");
  assert.equal(committed.committed, 3);
});

test("a stop keeps the committed items and queues the messages taken since ahead of those queued", () => {
  const answer = fold(startAnswer({ items: BEFORE, queued: [queued("Later", false, "q9")] }), [
    event("message_started", { id: "m1", text: "First" }),
    event("text_delta", { delta: "Answered." }),
    event("turn_committed", { call: 1, citations: [] }),
    event("message_started", { id: "m2", text: "Second" }),
    event("text_delta", { delta: "Part" }),
  ]);
  const stopped = endAnswer(answer, "stopped");
  assert.deepEqual(stopped.items, [
    ...BEFORE,
    user("First", "m1"),
    assistant("Answered.", "completed"),
  ]);
  assert.deepEqual(stopped.queued, [queued("Second", false, "m2"), queued("Later", false, "q9")]);
  assert.deepEqual(stopped.taken, []);
  assert.equal(stopped.status, "stopped");
});

test("an answer the service queued queues the message sent to open it, after those queued", () => {
  const answer = queueMessage(startAnswer({ items: [] }, queued("Now", true)), queued("Q", false));
  assert.deepEqual(answer.queued, [queued("Q", false)]);
  const ended = endAnswer(answer, "queued");
  assert.equal(ended.status, "queued");
  assert.deepEqual(ended.queued, [queued("Q", false), queued("Now", true)]);
  assert.equal(ended.sent, undefined);
  assert.equal(ended.error, undefined);
});

const CALL: PendingInteraction = {
  id: "p1",
  call_id: "call-1",
  name: "start_subagent",
  arguments: '{"target":"share"}',
};
const SUB_CALL: PendingInteraction = {
  id: "p2",
  call_id: "call-2/call-3",
  name: "extract",
  arguments: "{}",
};

test("an answer that stops for decisions ends asking, holding the calls it lists", () => {
  const answer = fold(startAnswer({ items: [] }), [
    event("text_delta", { delta: "Asking" }),
    event("tool_call", { call_id: "call-1", name: "start_subagent", arguments: "{}" }),
    event("turn_committed", { call: 1, citations: [] }),
    event("interaction_required", { interactions: [CALL, SUB_CALL, { id: "no call id" }] }),
  ]);
  assert.equal(answer.status, "asking");
  assert.deepEqual(answer.pending, [CALL, SUB_CALL]);
  assert.deepEqual(
    answer.items.map((item) => ("status" in item ? item.status : undefined)),
    ["completed", "completed"],
  );
  assert.equal(applyEvent(answer, event("done", {})), answer, "an ended answer takes no event");
});

test("the calls the thread waited on stand until the main agent's first event", () => {
  const answer = startAnswer({ items: [], pending: [CALL] });
  assert.deepEqual(answer.pending, [CALL]);
  const tagged = applyEvent(answer, event("text_delta", { delta: "sub", agent: "a1" }));
  assert.equal(tagged, answer);
  assert.equal(applyEvent(answer, event("unknown", {})), answer);
  assert.deepEqual(applyEvent(answer, event("message_started", { text: "Hi" })).pending, []);
  assert.deepEqual(endAnswer(answer, "queued").pending, [CALL], "a queued answer keeps them");
});

test("a sub-agent's start adds it, once by its id, to the thread's sub-agents", () => {
  const held = { agent: "a0", call_id: "call-0", target: "root", name: "Earlier" };
  const started = { agent: "a1", call_id: "call-2", target: "share", name: "Survey" };
  const answer = fold(startAnswer({ items: [], subagents: [held] }), [
    event("subagent_started", started),
    event("subagent_started", { ...started, name: "Survey again" }),
    event("subagent_started", { call_id: "call-9" }),
  ]);
  assert.deepEqual(answer.subagents, [held, { ...started, name: "Survey again" }]);
  assert.deepEqual(answer.items, []);
});
