// The page's answers: a session's answer streams from the thread's items and the handles they cite,
// changing as each event arrives, until `done` ends it; a second answer doesn't start while one
// streams. An abort stops the answer, as does a stream that ends with no event that ends it; a
// refusal and a failed read fail it with what the problem says, but a 202 queues the message. A
// message sent while the answer streams joins its queue on a 202 until the stream announces it,
// resolves to the problem that refused it otherwise, and starts the next answer from a stream the
// service opens for it once the last answer ends. Decisions' resumed answer starts only once its
// stream opens: a refusal resolves to its problem and leaves the session's answer, and the calls it
// waits on, as they were. Each stream is the test's own, its events given one at a time.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { StreamEvent } from "../../src/sdk/answer.ts";
import { CLIENT_FAILURE, SessionStreams } from "../../src/sdk/session-streams.ts";
import type { AnswerChangeDetail, OpenedStream } from "../../src/sdk/session-streams.ts";

const event = (type: string, data: unknown): StreamEvent => ({ type, data: JSON.stringify(data) });

interface Scripted {
  push(event: StreamEvent): void;
  end(): void;
  fail(error: Error): void;
  signal?: AbortSignal;
  open(signal: AbortSignal): Promise<OpenedStream>;
}

function scripted(): Scripted {
  const queue: (StreamEvent | Error | null)[] = [];
  let wake = () => {};
  const next = async (): Promise<StreamEvent | Error | null> => {
    while (queue.length === 0) await new Promise<void>((resolve) => (wake = resolve));
    return queue.shift() ?? null;
  };
  const add = (entry: StreamEvent | Error | null) => {
    queue.push(entry);
    wake();
  };
  const script: Scripted = {
    push: add,
    end: () => add(null),
    fail: add,
    async open(signal) {
      script.signal = signal;
      signal.addEventListener("abort", () => add(null));
      async function* events() {
        for (;;) {
          const entry = await next();
          if (entry === null) return;
          if (entry instanceof Error) throw entry;
          yield entry;
        }
      }
      return { ok: true, data: events() };
    },
  };
  return script;
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

const SESSION = "c3d4e5f6-a7b8-4c9d-8e0f-2a3b4c5d6e7f";

test("a session's answer streams from the thread's items to its done, announcing each change", async () => {
  const streams = new SessionStreams<{ type: "note" }>();
  const changed: string[] = [];
  streams.addEventListener("change", (e) =>
    changed.push((e as CustomEvent<AnswerChangeDetail>).detail.session),
  );
  const stream = scripted();
  assert.equal(
    streams.start(SESSION, { items: [{ type: "note" }] }, (signal) => stream.open(signal)),
    true,
  );
  assert.equal(streams.streaming(SESSION), true);
  assert.deepEqual(streams.answer(SESSION)?.items, [{ type: "note" }]);
  stream.push(event("text_delta", { delta: "Hello" }));
  await settled();
  assert.equal(streams.answer(SESSION)?.items.length, 2);
  stream.push(event("done", {}));
  await settled();
  assert.equal(streams.answer(SESSION)?.status, "done");
  assert.equal(streams.streaming(SESSION), false);
  assert.deepEqual(changed, [SESSION, SESSION, SESSION]);
  assert.equal(streams.answer("another"), undefined);
});

test("a session's answer starts from the handles the thread cites and adds each turn's", async () => {
  const streams = new SessionStreams();
  const stream = scripted();
  const cited = (handle: string, item_id: string) => ({
    handle,
    occurrences: [
      {
        item_id,
        source: "transcript",
        chunk: { source_text_sha256: "0a1b", chunker: 1, index: 0 },
        span: { start: 0, end: 10 },
      },
    ],
  });
  streams.start(SESSION, { items: [], citations: [cited("h1", "item-1")] }, (signal) =>
    stream.open(signal),
  );
  assert.deepEqual(streams.answer(SESSION)?.citations, [cited("h1", "item-1")]);
  stream.push(event("turn_committed", { call: 1, citations: [cited("h2", "item-2")] }));
  await settled();
  assert.deepEqual(streams.answer(SESSION)?.citations, [
    cited("h1", "item-1"),
    cited("h2", "item-2"),
  ]);
});

test("a session's second answer doesn't start while one streams, and does once it has ended", async () => {
  const streams = new SessionStreams();
  const first = scripted();
  streams.start(SESSION, { items: [] }, (signal) => first.open(signal));
  let opened = false;
  const refused = streams.start(SESSION, { items: [] }, (signal) => {
    opened = true;
    return first.open(signal);
  });
  assert.equal(refused, false);
  assert.equal(opened, false);
  first.push(event("done", {}));
  await settled();
  const second = scripted();
  assert.equal(
    streams.start(SESSION, { items: [] }, (signal) => second.open(signal)),
    true,
  );
  assert.equal(streams.answer(SESSION)?.status, "streaming");
});

test("an abort stops the answer, aborting its stream's signal", async () => {
  const streams = new SessionStreams();
  const stream = scripted();
  streams.start(SESSION, { items: [] }, (signal) => stream.open(signal));
  stream.push(event("text_delta", { delta: "Part" }));
  await settled();
  streams.abort(SESSION);
  await settled();
  assert.equal(stream.signal?.aborted, true);
  const answer = streams.answer(SESSION);
  assert.equal(answer?.status, "stopped");
  assert.equal(answer?.error, undefined);
});

test("a stream that ends with no event that ends it stops the answer", async () => {
  const streams = new SessionStreams();
  const stream = scripted();
  streams.start(SESSION, { items: [] }, (signal) => stream.open(signal));
  stream.push(event("text_delta", { delta: "Part" }));
  stream.end();
  await settled();
  assert.equal(streams.answer(SESSION)?.status, "stopped");
});

test("a refused stream fails the answer with its problem", async () => {
  const streams = new SessionStreams();
  streams.start(SESSION, { items: [] }, async () => ({
    ok: false,
    problem: { title: "Service Unavailable", detail: "no agent is configured" },
  }));
  await settled();
  assert.deepEqual(streams.answer(SESSION), {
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
    status: "failed",
    error: { reason: CLIENT_FAILURE, message: "Service Unavailable: no agent is configured" },
  });
});

test("a failed read fails the answer with the error's message", async () => {
  const streams = new SessionStreams();
  const stream = scripted();
  streams.start(SESSION, { items: [] }, (signal) => stream.open(signal));
  stream.fail(new Error("Network error"));
  await settled();
  assert.deepEqual(streams.answer(SESSION)?.error, {
    reason: CLIENT_FAILURE,
    message: "Network error",
  });
});

const QUEUED_PROBLEM = { title: "Response not decodable", status: 202 };

test("a 202 for the message that opens an answer queues it", async () => {
  const streams = new SessionStreams();
  streams.start(SESSION, { items: [] }, async () => ({ ok: false, problem: QUEUED_PROBLEM }), {
    text: "Hello",
    interrupt: false,
  });
  await settled();
  const answer = streams.answer(SESSION);
  assert.equal(answer?.status, "queued");
  assert.deepEqual(answer?.queued, [{ text: "Hello", interrupt: false }]);
  assert.equal(answer?.error, undefined);
});

test("a message sent while the answer streams joins its queue until the stream announces it", async () => {
  const streams = new SessionStreams();
  const stream = scripted();
  streams.start(SESSION, { items: [] }, (signal) => stream.open(signal));
  const sent = { text: "Also this", interrupt: true };
  const refused = await streams.queue(
    SESSION,
    async () => ({ ok: false, problem: QUEUED_PROBLEM }),
    sent,
  );
  assert.equal(refused, undefined);
  assert.deepEqual(streams.answer(SESSION)?.queued, [sent]);
  stream.push(event("message_started", { id: "q1", text: "Also this" }));
  await settled();
  assert.deepEqual(streams.answer(SESSION)?.queued, []);
  assert.equal(streams.answer(SESSION)?.items.length, 1);
});

test("a message queued with no answer here starts nothing, and a stream opened for it goes on from the thread", async () => {
  const streams = new SessionStreams<{ type: string }>();
  const sent = { text: "Go on", interrupt: false };
  const thread = { items: [{ type: "message" }], pending: [] };
  const queued = async () => ({ ok: false as const, problem: QUEUED_PROBLEM });
  assert.equal(await streams.queue(SESSION, queued, sent, thread), undefined);
  assert.equal(streams.answer(SESSION), undefined);
  const stream = scripted();
  assert.equal(
    await streams.queue(SESSION, (signal) => stream.open(signal), sent, thread),
    undefined,
  );
  assert.equal(streams.streaming(SESSION), true);
  stream.push(event("message_started", { id: "q1", text: sent.text }));
  await settled();
  assert.equal(streams.answer(SESSION)?.items.length, 2);
});

test("a message refused while the answer streams resolves to its problem, the answer unchanged", async () => {
  const streams = new SessionStreams();
  const stream = scripted();
  streams.start(SESSION, { items: [] }, (signal) => stream.open(signal));
  const problem = { title: "Conflict", detail: "the lease is held", status: 409 };
  const refused = await streams.queue(SESSION, async () => ({ ok: false, problem }), {
    text: "No",
    interrupt: false,
  });
  assert.deepEqual(refused, problem);
  assert.deepEqual(streams.answer(SESSION)?.queued, []);
  assert.equal(streams.streaming(SESSION), true);
});

test("a stream opened for a message sent while the answer streams starts the next once it ends", async () => {
  const streams = new SessionStreams();
  const first = scripted();
  streams.start(SESSION, { items: [] }, (signal) => first.open(signal));
  first.push(event("text_delta", { delta: "First" }));
  await settled();
  const second = scripted();
  const queued = streams.queue(SESSION, (signal) => second.open(signal), {
    text: "Next",
    interrupt: false,
  });
  await settled();
  assert.equal(streams.answer(SESSION)?.items.length, 1, "the first answer reads on");
  first.push(event("done", {}));
  assert.equal(await queued, undefined);
  assert.equal(streams.streaming(SESSION), true);
  second.push(event("message_started", { id: "m2", text: "Next" }));
  await settled();
  const answer = streams.answer(SESSION);
  assert.equal(answer?.items.length, 2);
  assert.equal(answer?.sent, undefined);
  streams.abort(SESSION);
  assert.equal(second.signal?.aborted, true);
});

test("a resumed answer starts once its stream opens, and a refusal leaves the answer asking", async () => {
  const streams = new SessionStreams();
  const call = { id: "p1", call_id: "call-1", name: "history", arguments: "{}" };
  const asking = scripted();
  streams.start(SESSION, { items: [] }, (signal) => asking.open(signal));
  asking.push(event("interaction_required", { interactions: [call] }));
  await settled();
  const before = streams.answer(SESSION);
  assert.equal(before?.status, "asking");

  const problem = { title: "Conflict", detail: "nothing pending", status: 409 };
  assert.deepEqual(
    await streams.resume(SESSION, { items: [] }, async () => ({ ok: false, problem })),
    problem,
  );
  assert.equal(streams.answer(SESSION), before);

  const resumed = scripted();
  assert.equal(
    await streams.resume(SESSION, { items: [] }, (signal) => resumed.open(signal)),
    undefined,
  );
  assert.equal(streams.streaming(SESSION), true);
  assert.deepEqual(streams.answer(SESSION)?.pending, []);
  resumed.push(event("tool_result", { call_id: "call-1", name: "history", output: "{}" }));
  resumed.push(event("done", {}));
  await settled();
  assert.equal(streams.answer(SESSION)?.status, "done");
  assert.equal(streams.answer(SESSION)?.items.length, 1);
});
