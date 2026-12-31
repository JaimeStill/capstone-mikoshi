// The fixture's record of what happened to an item's content, over HTTP: it agrees with the event
// relay, so that the stages told from the record and its events, as a run goes on, are those the
// record alone tells once it has ended, for a run that completes, one that fails, and a retry under
// a job of its own or its job again. Each ended item has a record from the start, one the client
// can't read answers in its place, and a delete is told on the item's open read.

import assert from "node:assert/strict";
import { test } from "node:test";

import { ITEMS, problem } from "./support/api.ts";
import type { FixtureOptions, Placed } from "./support/api.ts";
import { serveBuild } from "./support/build.ts";
import { ITEM_STEP } from "./support/relay.ts";

import type { IngestStory } from "../../src/domains/items.ts";
import { isDeleted, runOf } from "../../src/domains/stages.ts";
import type { ItemRun } from "../../src/domains/stages.ts";
import type { Received } from "../../src/domains/signals.ts";

type Context = { after(fn: () => Promise<void> | void): void };

async function serve(t: Context, fixture: FixtureOptions = {}) {
  const app = await serveBuild({ fixture });
  t.after(() => app.stop());
  const call = (path: string, init?: RequestInit) => fetch(`${app.origin}/api/${path}`, init);
  const story = async ({ item }: Placed): Promise<IngestStory> => {
    const response = await call(`items/${item.id}/ingest`);
    assert.equal(response.status, 200);
    return (await response.json()) as IngestStory;
  };
  const listen = ({ item }: Placed): Received[] => {
    const events: Received[] = [];
    const abort = new AbortController();
    t.after(() => abort.abort());
    void (async () => {
      const { body } = await call(`events?item=${item.id}`, { signal: abort.signal });
      let rest = "";
      for await (const piece of body!.pipeThrough(new TextDecoderStream())) {
        const parts = (rest + piece).split("\n\n");
        rest = parts.pop()!;
        for (const part of parts) {
          const { correlationid, ...event } = JSON.parse(part.replace(/^[^]*?^data: /m, ""));
          events.push({ event: { ...event, extensions: { correlationid } }, received: Date.now() });
        }
      }
    })().catch(() => {});
    return events;
  };
  return { call, story, listen };
}

async function reached(what: () => boolean): Promise<void> {
  const until = Date.now() + 10_000;
  while (!what()) {
    assert.ok(Date.now() < until, "the run ended");
    await new Promise((resolve) => setTimeout(resolve, ITEM_STEP / 4));
  }
}

const told = ({ stages, state, end }: ItemRun) => ({ stages, state, end });

for (const [placed, outcome] of [
  [ITEMS.opord, "completed"],
  [ITEMS.notes, "failed"],
] as const) {
  test(`the record of a run that ${outcome} agrees with its events`, async (t) => {
    const { story, listen } = await serve(t);
    const before = await story(placed);
    const events = listen(placed);
    await reached(() => runOf(before, events, "file").end !== undefined);
    const moved = runOf(before, events, "file");
    assert.equal(moved.behind, true);
    assert.equal(moved.state, outcome);
    assert.deepEqual(told(runOf(await story(placed), [], "file")), told(moved));
  });
}

for (const retryFollows of [false, true]) {
  test(`a retry's run agrees with its events, ${retryFollows ? "its job again" : "a new job"}`, async (t) => {
    const { call, story, listen } = await serve(t, { retryFollows });
    const before = await story(ITEMS.plan);
    assert.equal(before.state, "failed");
    const events = listen(ITEMS.plan);
    await call(`items/${ITEMS.plan.item.id}/ingest/retry`, { method: "POST" });
    await reached(() => runOf(before, events, "file").state === "completed");
    const after = await story(ITEMS.plan);
    assert.deepEqual([after.retries, after.runs.length], [1, 2]);
    assert.equal(after.runs[1].job_id === after.runs[0].job_id, retryFollows);
    assert.deepEqual(told(runOf(after, [], "file")), told(runOf(before, events, "file")));
  });
}

test("each item whose ingest ended has its record from the start", async (t) => {
  const { story } = await serve(t);
  for (const placed of [ITEMS.tape1, ITEMS.plan, ITEMS.contact, ITEMS.tape2, ITEMS.summary]) {
    const { state, end, lacks } = runOf(await story(placed), [], placed.item.type);
    assert.deepEqual([state, end?.outcome, lacks], [placed.item.ingest, placed.item.ingest, false]);
  }
});

test("the read can be refused in the fixture's place, and an unknown item's is", async (t) => {
  const { call } = await serve(t, {
    telling: (id) => (id === ITEMS.plan.item.id ? problem(503) : undefined),
  });
  const status = async (id: string) => (await call(`items/${id}/ingest`)).status;
  assert.equal(await status(ITEMS.plan.item.id), 503);
  assert.equal(await status(ITEMS.tape1.item.id), 200);
  assert.equal(await status(crypto.randomUUID()), 404);
});

test("an item's delete is told on its open read", async (t) => {
  const { call, listen } = await serve(t);
  const { id } = ITEMS.plan.item;
  const events = listen(ITEMS.plan);
  assert.equal((await call(`items/${id}`, { method: "DELETE" })).status, 204);
  await reached(() => isDeleted(events, id));
});
