// An answer folds its stream's events into items: a person's message, text growing one assistant
// message in progress, a tool call completed by its output, a committed turn completing the
// message, and `done` ending it, each event returning a new answer and leaving the old one as it
// was. An `error` ends it failed with its reason and message. Each main-agent turn committed marks
// the session's next turn, numbered after the last the answer holds, and a sub-agent's marks none.
// Each committed turn adds the handles it cites to those the answer started from, each handle once,
// and a malformed citation is skipped. An unknown type, data that isn't a JSON object, and an
// `agent` that isn't an id are skipped, and an ended answer takes no event. A person's message the
// stream announces leaves the queue, matched by its id, else by its text, else as the message sent
// to open the stream; a stop or a failure keeps the committed items and queues the messages taken
// since ahead of the rest, and the message sent to open the stream after them once the stream
// opened; and an answer the service queued queues the message sent to open it. An answer that stops
// for decisions ends asking, its items completed and the calls listed held, each with its agent;
// the calls the thread waited on stand until the stream's first event of the main agent. A
// sub-agent's start adds the sub-agent, once by its id, running, a restart keeping its place, and
// its thread begins with the start call's instruction. Its tagged events build its own thread and
// citations, its pause and end mark its status, its end holding its analysis and adding its result
// to the main thread, ahead of the main agent's message in progress, its pause holding the calls it
// waits on, as listed, until it starts again or ends, and a message it takes leaves the queue for
// its thread, never going back on a stop.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  applyEvent,
  beginAnswer,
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
    turns: [],
    citations: [],
    queued: [],
    pending: [],
    subagents: [],
    threads: {},
    taken: [],
    begun: false,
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

test("each main-agent turn committed marks the session's next turn, a sub-agent's none", () => {
  const answer = fold(startAnswer({ items: BEFORE, turns: [{ seq: 4, end: 1 }] }), [
    event("message_started", { text: "Go on." }),
    event("text_delta", { delta: "First." }),
    event("text_delta", { delta: "Aside.", agent: "agent-1" }),
    event("turn_committed", { call: 1, citations: [], agent: "agent-1" }),
    event("turn_committed", { call: 1, citations: [] }),
    event("tool_result", { call_id: "call-1", name: "read", output: "{}" }),
    event("turn_committed", { call: 0, citations: [] }),
  ]);
  assert.deepEqual(answer.turns, [
    { seq: 4, end: 1 },
    { seq: 5, end: 3 },
    { seq: 6, end: 4 },
  ]);
  const fresh = fold(startAnswer({ items: [] }), [
    event("text_delta", { delta: "Done." }),
    event("turn_committed", { call: 1, citations: [] }),
  ]);
  assert.deepEqual(fresh.turns, [{ seq: 1, end: 1 }]);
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

test("an error ends the answer failed, with its reason and message, the message it took queued again", () => {
  const answer = fold(startAnswer({ items: [] }), [
    event("message_started", { id: "m1", text: "Go" }),
    event("text_delta", { delta: "Start" }),
    event("error", { reason: "model_error", message: "the model call failed" }),
  ]);
  assert.deepEqual(answer, {
    items: [],
    committed: 0,
    turns: [],
    citations: [],
    queued: [{ id: "m1", text: "Go", interrupt: false }],
    pending: [],
    subagents: [],
    threads: {},
    taken: [],
    begun: false,
    status: "failed",
    error: { reason: "model_error", message: "the model call failed" },
  });
});

test("ending a streaming answer stops or fails it, and an ended answer stays as it is", () => {
  const streaming = fold(startAnswer({ items: [] }), [event("text_delta", { delta: "Part" })]);
  const failed = endAnswer(streaming, "failed", { reason: "client", message: "lost" });
  assert.deepEqual([failed.items, failed.error?.message], [[], "lost"]);
  const stopped = endAnswer(streaming, "stopped");
  assert.deepEqual(stopped, {
    items: [],
    committed: 0,
    turns: [],
    citations: [],
    queued: [],
    pending: [],
    subagents: [],
    threads: {},
    taken: [],
    begun: false,
    status: "stopped",
  });
  assert.equal(endAnswer(stopped, "failed", { reason: "client", message: "late" }), stopped);
  assert.equal(applyEvent(stopped, event("text_delta", { delta: "more" })), stopped);
});

test("an unknown type, data that isn't a JSON object, and an agent that isn't an id are skipped", () => {
  const answer = startAnswer({ items: [] });
  for (const skipped of [
    event("unknown", { agent: "a07b" }),
    event("text_delta", { delta: "sub-agent", agent: 7 }),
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

test("a stop or a failure queues the message sent to open the stream, once the stream opened", () => {
  const sent = startAnswer(
    { items: [], queued: [queued("Before", false, "q1")] },
    queued("Go", true),
  );
  for (const status of ["stopped", "failed"] as const) {
    assert.deepEqual(endAnswer(sent, status).queued, [queued("Before", false, "q1")]);
    const ended = endAnswer(beginAnswer(sent), status);
    assert.deepEqual(ended.queued, [queued("Before", false, "q1"), queued("Go", true)]);
    assert.equal(ended.sent, undefined);
  }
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
  agent: null,
  name: "start_subagent",
  arguments: '{"target":"share"}',
};
const SUB_CALL: PendingInteraction = {
  id: "p2",
  call_id: "call-2/call-3",
  agent: "a1",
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

test("a call that doesn't say which agent asks is held as one that doesn't, and one with no id isn't held", () => {
  const { agent, ...unsaid } = CALL;
  assert.equal(agent, null);
  const held = (interactions: unknown[]) =>
    applyEvent(startAnswer({ items: [] }), event("interaction_required", { interactions })).pending;
  assert.deepEqual(held([unsaid]), [unsaid]);
  assert.deepEqual(held([{ ...CALL, agent: "" }]), [unsaid]);
  assert.deepEqual(held([{ ...CALL, agent: 7 }]), [unsaid]);
  assert.deepEqual(
    held([
      { ...CALL, id: "" },
      { ...CALL, id: undefined },
    ]),
    [],
  );
});

test("two calls that share a call id are both held, each its own agent's", () => {
  const alike = { ...SUB_CALL, id: "p3", agent: null };
  const answer = applyEvent(
    startAnswer({ items: [] }),
    event("interaction_required", { interactions: [alike, SUB_CALL] }),
  );
  assert.deepEqual(answer.pending, [alike, SUB_CALL]);
});

test("the calls the thread waited on stand until the main agent's first event", () => {
  const answer = startAnswer({ items: [], pending: [CALL] });
  assert.deepEqual(answer.pending, [CALL]);
  const tagged = applyEvent(answer, event("text_delta", { delta: "sub", agent: "a1" }));
  assert.deepEqual(tagged.pending, [CALL], "a sub-agent's event leaves them");
  assert.equal(applyEvent(answer, event("unknown", {})), answer);
  assert.deepEqual(applyEvent(answer, event("message_started", { text: "Hi" })).pending, []);
  assert.deepEqual(endAnswer(answer, "queued").pending, [CALL], "a queued answer keeps them");
});

test("a sub-agent's start adds it, once by its id, running, and a restart keeps its place", () => {
  const held = {
    agent: "a0",
    call_id: "call-0",
    target: "root",
    name: "Earlier",
    status: "finished" as const,
    item_id: "item-0",
  };
  const started = { agent: "a1", call_id: "call-2", target: "share", name: "Survey" };
  const answer = fold(startAnswer({ items: [], subagents: [held] }), [
    event("subagent_started", started),
    event("subagent_started", { ...started, name: "Survey again" }),
    event("subagent_started", { call_id: "call-9" }),
    event("subagent_started", { ...held, call_id: "call-7" }),
  ]);
  assert.deepEqual(answer.subagents, [
    { ...held, call_id: "call-7", status: "running" },
    { ...started, name: "Survey again", status: "running" },
  ]);
  assert.deepEqual(answer.items, []);
  assert.deepEqual(answer.threads, {}, "no start call in the thread, so no instruction");
});

test("a sub-agent's tagged events build its own thread, its status following its runs", () => {
  const start = {
    call_id: "call-b",
    name: "start_subagent",
    arguments: JSON.stringify({ target: "psyops", instruction: "Brief the tapes.", name: "Brief" }),
  };
  const cited = [H1];
  const sub = (type: string, data: Record<string, unknown>) =>
    event(type, { ...data, agent: "a1" });
  const streaming = fold(startAnswer({ items: [] }), [
    event("message_started", { id: "m1", text: "Go" }),
    event("tool_call", start),
    event("subagent_started", { agent: "a1", call_id: "call-b", target: "psyops", name: "Brief" }),
    event("tool_result", { call_id: "call-b", name: "start_subagent", output: "{}" }),
    sub("tool_call", { call_id: "call-1", name: "search", arguments: "{}" }),
    sub("tool_result", { call_id: "call-1", name: "search", output: "{}" }),
    sub("text_delta", { delta: "Brief " }),
    sub("text_delta", { delta: "[h1]." }),
  ]);
  assert.equal(streaming.items.length, 3, "the main thread keeps the main agent's items");
  assert.deepEqual(streaming.subagents, [
    { agent: "a1", call_id: "call-b", target: "psyops", name: "Brief", status: "running" },
  ]);
  assert.deepEqual(streaming.threads.a1.items, [
    user("Brief the tapes."),
    {
      type: "function_call",
      status: "completed",
      call_id: "call-1",
      name: "search",
      arguments: "{}",
    },
    { type: "function_call_output", call_id: "call-1", output: "{}" },
    assistant("Brief [h1].", "in_progress"),
  ]);
  const committed = fold(streaming, [
    sub("turn_committed", { call: 1, citations: cited }),
    sub("subagent_paused", { interactions: [] }),
  ]);
  assert.deepEqual(committed.threads.a1.items.at(-1), assistant("Brief [h1].", "completed"));
  assert.deepEqual(committed.threads.a1.citations, cited);
  assert.deepEqual(committed.citations, [], "the main agent's citations are its own");
  assert.equal(committed.subagents[0].status, "paused");
  const finished = applyEvent(
    applyEvent(committed, sub("text_delta", { delta: "More" })),
    sub("subagent_finished", { status: "finished", item_id: "item-9" }),
  );
  assert.deepEqual(finished.subagents[0], {
    agent: "a1",
    call_id: "call-b",
    target: "psyops",
    name: "Brief",
    status: "finished",
    item_id: "item-9",
  });
  assert.deepEqual(finished.threads.a1.items.at(-1), assistant("More", "completed"));
  assert.deepEqual(
    finished.items.at(-1),
    {
      type: "subagent_result",
      subagent_id: "a1",
      target: "psyops",
      name: "Brief",
      status: "finished",
      item_id: "item-9",
    },
    "its end adds its result to the main thread, its analysis linked",
  );
  const failed = applyEvent(
    fold(committed, [sub("text_delta", { delta: "More" }), event("text_delta", { delta: "So " })]),
    sub("subagent_finished", { status: "failed", error: "the model call failed" }),
  );
  assert.equal(failed.subagents[0].status, "failed");
  assert.deepEqual(failed.threads.a1.items.at(-1), assistant("More", "incomplete"));
  assert.deepEqual(
    failed.items.slice(-2),
    [
      {
        type: "subagent_result",
        subagent_id: "a1",
        target: "psyops",
        name: "Brief",
        status: "failed",
        error: "the model call failed",
      },
      assistant("So ", "in_progress"),
    ],
    "the result goes ahead of the main agent's message in progress, its error kept",
  );
  const grown = applyEvent(failed, event("text_delta", { delta: "on." }));
  assert.deepEqual(grown.items.at(-1), assistant("So on.", "in_progress"));
  const redirected = applyEvent(finished, sub("message_redirected", { status: "stopped" }));
  assert.equal(redirected.subagents[0].status, "stopped");
});

test("a paused sub-agent holds the calls it waits on, as the event lists them, until it starts again or ends", () => {
  const sub = (type: string, data: Record<string, unknown>) =>
    event(type, { agent: "a1", ...data });
  const started = fold(startAnswer({ items: [] }), [
    event("subagent_started", { agent: "a1", call_id: "call-b", target: "psyops", name: "Brief" }),
  ]);
  const asked = {
    id: "i1",
    call_id: "call-b/call-1",
    agent: "a1",
    name: "extract",
    arguments: "{}",
  };
  const paused = applyEvent(started, sub("subagent_paused", { interactions: [asked] }));
  assert.deepEqual(paused.subagents[0], {
    agent: "a1",
    call_id: "call-b",
    target: "psyops",
    name: "Brief",
    status: "paused",
    waiting: [asked],
  });
  assert.deepEqual(paused.pending, [], "not yet the answer's to decide");
  const still = applyEvent(paused, sub("message_redirected", { status: "paused" }));
  assert.deepEqual(still.subagents[0].waiting, paused.subagents[0].waiting);
  const resumed = applyEvent(
    paused,
    event("subagent_started", { agent: "a1", call_id: "call-b", target: "psyops", name: "Brief" }),
  );
  assert.equal(resumed.subagents[0].status, "running");
  assert.equal("waiting" in resumed.subagents[0], false);
  const ended = applyEvent(paused, sub("subagent_finished", { status: "stopped" }));
  assert.equal("waiting" in ended.subagents[0], false);
});

test("a message a sub-agent takes leaves the queue for its thread, never going back on a stop", () => {
  const thread = { items: [user("Earlier")], citations: [] };
  const answer = fold(
    startAnswer(
      {
        items: [],
        queued: [{ id: "q1", text: "Faster", interrupt: false, to: "a1" }],
        threads: { a1: thread },
      },
      { text: "Go", interrupt: false },
    ),
    [event("message_started", { id: "q1", text: "Faster", agent: "a1" })],
  );
  assert.deepEqual(answer.queued, []);
  assert.deepEqual(answer.taken, []);
  assert.deepEqual(answer.threads.a1.items, [user("Earlier"), user("Faster", "q1")]);
  assert.equal(answer.sent?.text, "Go", "the message sent to open the stream is still to come");
  assert.deepEqual(endAnswer(answer, "stopped").queued, []);
});

test("ending an answer failed or stopped marks what a sub-agent had in progress incomplete", () => {
  const answer = fold(startAnswer({ items: [] }), [
    event("text_delta", { delta: "Part", agent: "a1" }),
  ]);
  for (const status of ["failed", "stopped"] as const) {
    assert.deepEqual(endAnswer(answer, status).threads.a1.items, [assistant("Part", "incomplete")]);
  }
  assert.deepEqual(endAnswer(answer, "queued").threads.a1.items, [
    assistant("Part", "in_progress"),
  ]);
});
