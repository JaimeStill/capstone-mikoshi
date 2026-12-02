// The item view's reading of an item's ingest from its item's read: five stages, Uploaded at the
// item's creation, Queued at its job's `queued`, Processing over the latest attempt, its start,
// attempt, and replica, re-entered by a new attempt and failed with Bunrei's error, Batches
// committed counting the commits, active while the job runs and complete at the ingest's end, and
// Ingested at the ingest's end, failed with the reason its `ingest.ended` carries. A stage a later
// event shows passed is complete without its own event, and the ingest has ended at its end alone.

import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_REPLICA, STAGES, batchesText, stagesOf } from "../../src/domains/stages.ts";
import type { Received } from "../../src/domains/signals.ts";

const T0 = Date.parse("2026-12-02T10:00:00.000Z");
const iso = (ms: number): string => new Date(T0 + ms).toISOString();

const ITEM = "019adf00-0000-7000-8000-0000000000c3";
const JOB = "019adf00-0000-7000-8000-0000000000a1";
const OLD_JOB = "019adf00-0000-7000-8000-0000000000a0";
const SHA = "a".repeat(64);

let n = 0;

function event(type: string, ms: number, subject: string, data: unknown, job?: string): Received {
  n += 1;
  return {
    event: {
      id: `e${n}`,
      type,
      source: type.split(".")[0],
      subject,
      time: iso(ms),
      data,
      ...(job !== undefined && { extensions: { correlationid: job } }),
    },
    received: T0 + ms + 2,
  };
}

const created = (ms: number) => event("mikoshi.item.created", ms, ITEM, { sha256: SHA });
const bunrei = (name: string, ms: number, data: unknown = {}, job = JOB) =>
  event(`bunrei.job.${name}`, ms, job, data, job);
const content = (name: string, ms: number, data: Record<string, unknown> = {}, job = JOB) =>
  event(`mikoshi.content.${name}`, ms, SHA, { sha256: SHA, job, ...data }, job);

const states = (events: readonly Received[]) =>
  stagesOf(events, ITEM).stages.map(({ name, state }) => [name, state]);

const stage = (events: readonly Received[], name: string) =>
  stagesOf(events, ITEM).stages.find((s) => s.name === name);

test("no events read shows the five stages pending, each note already in place", () => {
  const { stages, ended } = stagesOf([], ITEM);
  assert.equal(ended, false);
  assert.deepEqual(
    stages.map(({ name, position, state, note }) => [name, position, state, note]),
    [
      [STAGES.uploaded, 1, "pending", undefined],
      [STAGES.queued, 2, "pending", undefined],
      [STAGES.processing, 3, "pending", NO_REPLICA],
      [STAGES.batches, 4, "pending", batchesText(0)],
      [STAGES.ingested, 5, "pending", undefined],
    ],
  );
});

test("the stages advance through a run that completes on its second attempt", () => {
  const run = [
    created(0),
    bunrei("queued", 100, { sha256: SHA }),
    bunrei("started", 200, { attempt: 1, replica: "bunrei-a1" }),
    bunrei("batch", 300),
    content("batch.committed", 310, { sequence: 4 }),
  ];
  assert.deepEqual(states(run), [
    [STAGES.uploaded, "complete"],
    [STAGES.queued, "complete"],
    [STAGES.processing, "active"],
    [STAGES.batches, "active"],
    [STAGES.ingested, "pending"],
  ]);
  assert.equal(stage(run, STAGES.uploaded)?.completedAt, iso(0));
  assert.equal(stage(run, STAGES.queued)?.completedAt, iso(100));
  assert.deepEqual(stage(run, STAGES.processing), {
    name: STAGES.processing,
    position: 3,
    state: "active",
    note: "bunrei-a1",
    startedAt: iso(200),
    attempt: 1,
  });
  assert.equal(stage(run, STAGES.batches)?.note, "1 batch committed");
  assert.equal(stage(run, STAGES.batches)?.startedAt, iso(200));

  run.push(bunrei("started", 400, { attempt: 2, replica: "bunrei-b2" }));
  assert.deepEqual(stage(run, STAGES.processing), {
    name: STAGES.processing,
    position: 3,
    state: "active",
    note: "bunrei-b2",
    startedAt: iso(400),
    attempt: 2,
  });

  run.push(content("batch.committed", 500, { sequence: 8 }));
  run.push(content("batch.committed", 501, { sequence: 8 }));
  assert.equal(stage(run, STAGES.batches)?.note, "2 batches committed");

  run.push(bunrei("completed", 600, { batches: 2 }));
  assert.equal(stage(run, STAGES.processing)?.state, "complete");
  assert.equal(stage(run, STAGES.processing)?.completedAt, iso(600));
  assert.equal(stage(run, STAGES.batches)?.state, "active");
  assert.equal(stagesOf(run, ITEM).ended, false);

  run.push(content("ingested", 700));
  assert.deepEqual(states(run), [
    [STAGES.uploaded, "complete"],
    [STAGES.queued, "complete"],
    [STAGES.processing, "complete"],
    [STAGES.batches, "complete"],
    [STAGES.ingested, "complete"],
  ]);
  assert.equal(stage(run, STAGES.batches)?.completedAt, iso(700));
  assert.equal(stage(run, STAGES.ingested)?.completedAt, iso(700));
  assert.equal(stagesOf(run, ITEM).ended, true);
});

test("a run that fails shows Processing and Ingested failed with their reasons", () => {
  const run = [
    created(0),
    bunrei("queued", 100, { sha256: SHA }),
    bunrei("started", 200, { attempt: 1, replica: "bunrei-a1" }),
    bunrei("attempt.failed", 300, { attempt: 1, error: "replica lost" }),
    bunrei("started", 400, { attempt: 2, replica: "bunrei-b2" }),
    bunrei("attempt.failed", 500, { attempt: 2, error: "the table is damaged" }),
  ];
  assert.equal(stage(run, STAGES.processing)?.state, "active", "an attempt failed isn't final");
  run.push(bunrei("failed", 510, { attempt: 2, error: "the table is damaged" }));
  assert.deepEqual(stage(run, STAGES.processing), {
    name: STAGES.processing,
    position: 3,
    state: "failed",
    note: "bunrei-b2",
    startedAt: iso(400),
    attempt: 2,
    failedAt: iso(510),
    reason: "the table is damaged",
  });
  run.push(content("ingest.ended", 520, { outcome: "failed", error: "the table is damaged" }));
  const { stages, ended } = stagesOf(run, ITEM);
  assert.equal(ended, true);
  assert.deepEqual(stages[4], {
    name: STAGES.ingested,
    position: 5,
    state: "failed",
    failedAt: iso(520),
    reason: "the table is damaged",
  });
  assert.equal(stages[3].state, "complete");
  assert.equal(stages[3].note, "No batches committed");
});

test("an ingest that ends with no reason says how it ended; a cancelled job fails Processing", () => {
  const run = [
    bunrei("queued", 100, { sha256: SHA }),
    bunrei("started", 200, { attempt: 1, replica: "bunrei-a1" }),
    bunrei("cancelled", 300),
    content("ingest.ended", 310, { outcome: "cancelled" }),
  ];
  assert.equal(stage(run, STAGES.processing)?.reason, "The job was cancelled.");
  assert.equal(stage(run, STAGES.ingested)?.reason, "The ingest ended cancelled.");
});

test("a stage a later event shows passed is complete with no time of its own", () => {
  const run = [bunrei("started", 200, { attempt: 3, replica: "bunrei-c3" })];
  assert.deepEqual(
    stagesOf(run, ITEM)
      .stages.slice(0, 2)
      .map(({ state, completedAt }) => [state, completedAt]),
    [
      ["complete", undefined],
      ["complete", undefined],
    ],
  );
  assert.equal(stage(run, STAGES.processing)?.attempt, 3);
});

test("the stages follow the job the latest queued names, and the item's own creation", () => {
  const run = [
    event("mikoshi.item.created", 0, "019adf00-0000-7000-8000-0000000000ff", { sha256: SHA }),
    bunrei("queued", 50, { sha256: SHA }, OLD_JOB),
    bunrei("failed", 60, { attempt: 1, error: "old" }, OLD_JOB),
    bunrei("queued", 100, { sha256: SHA }),
    bunrei("started", 200, { attempt: 1, replica: "bunrei-a1" }),
  ];
  assert.deepEqual(states(run), [
    [STAGES.uploaded, "complete"],
    [STAGES.queued, "complete"],
    [STAGES.processing, "active"],
    [STAGES.batches, "active"],
    [STAGES.ingested, "pending"],
  ]);
  assert.equal(stage(run, STAGES.uploaded)?.completedAt, undefined, "another item's creation");
  assert.equal(stage(run, STAGES.queued)?.completedAt, iso(100));
});
