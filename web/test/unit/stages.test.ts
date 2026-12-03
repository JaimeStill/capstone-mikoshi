// The item view's reading of an item's ingest from its item's read: five stages, Uploaded at the
// item's creation, Queued at its job's `queued`, Processing over the latest attempt, its start,
// attempt, and replica, re-entered by a new attempt and failed with Bunrei's error, Batches
// committed counting the commits, active while the job runs and complete at the ingest's end, and
// Ingested at the ingest's end, failed with the reason its `ingest.ended` carries. A stage a later
// event shows passed is complete without its own event, and the ingest has ended at its end alone.
// A retry restarts every stage but Uploaded at the latest `retried`: a resubmission follows the job
// the latest `queued` after it names, and a retry that follows the job again keeps the job the
// events before it name; Batches committed counts only the commits after it. The ingest's state is
// the item's read's until an event shows a later one: an end's outcome, a retry's pending, or an
// attempt's start.

import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_REPLICA, STAGES, batchesText, ingestOf, stagesOf } from "../../src/domains/stages.ts";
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

const retried = (ms: number, retries = 1) =>
  event(
    "mikoshi.content.ingest.retried",
    ms,
    SHA,
    { sha256: SHA, profile: "mikoshi-ingest-v3", state: "pending", retries },
    "019adf00-0000-7000-8000-0000000000e9",
  );

const failedRun = (): Received[] => [
  created(0),
  bunrei("queued", 100, { sha256: SHA }, OLD_JOB),
  bunrei("started", 200, { attempt: 1, replica: "bunrei-a1" }, OLD_JOB),
  content("batch.committed", 300, { sequence: 4 }, OLD_JOB),
  bunrei("started", 400, { attempt: 2, replica: "bunrei-b2" }, OLD_JOB),
  content("batch.committed", 500, { sequence: 8 }, OLD_JOB),
  bunrei("failed", 600, { attempt: 2, error: "the table is damaged" }, OLD_JOB),
  content("ingest.ended", 610, { outcome: "failed", error: "the table is damaged" }, OLD_JOB),
];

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

test("a retry restarts every stage but Uploaded, and Batches committed counts from it", () => {
  const run = [...failedRun(), retried(1000)];
  const { stages, ended } = stagesOf(run, ITEM);
  assert.equal(ended, false, "the ingest ended before the retry, not since");
  assert.deepEqual(
    stages.map(({ name, state, note, attempt }) => [name, state, note, attempt]),
    [
      [STAGES.uploaded, "complete", undefined, undefined],
      [STAGES.queued, "pending", undefined, undefined],
      [STAGES.processing, "pending", NO_REPLICA, undefined],
      [STAGES.batches, "pending", batchesText(0), undefined],
      [STAGES.ingested, "pending", undefined, undefined],
    ],
  );
  assert.equal(stages[0].completedAt, iso(0));

  run.push(bunrei("queued", 1100, { sha256: SHA }));
  run.push(bunrei("started", 1200, { attempt: 1, replica: "bunrei-c3" }));
  assert.equal(stage(run, STAGES.queued)?.completedAt, iso(1100), "the resubmitted job's queueing");
  assert.deepEqual(stage(run, STAGES.processing), {
    name: STAGES.processing,
    position: 3,
    state: "active",
    note: "bunrei-c3",
    startedAt: iso(1200),
    attempt: 1,
  });
  assert.equal(stage(run, STAGES.batches)?.note, batchesText(0));
  assert.equal(stage(run, STAGES.batches)?.startedAt, iso(1200));

  run.push(content("batch.committed", 1300, { sequence: 4 }));
  run.push(bunrei("completed", 1400, { batches: 1 }));
  run.push(content("ingested", 1500));
  assert.equal(stage(run, STAGES.batches)?.note, "1 batch committed");
  assert.deepEqual(states(run), [
    [STAGES.uploaded, "complete"],
    [STAGES.queued, "complete"],
    [STAGES.processing, "complete"],
    [STAGES.batches, "complete"],
    [STAGES.ingested, "complete"],
  ]);
  assert.equal(stagesOf(run, ITEM).ended, true);
});

test("a retry that follows the job again keeps the job, and only the latest retry restarts", () => {
  const run = [...failedRun(), retried(1000), content("ingest.ended", 1050, {}, OLD_JOB)];
  run.push(retried(2000, 2));
  run.push(content("batch.committed", 2100, { sequence: 12 }, OLD_JOB));
  assert.equal(stage(run, STAGES.batches)?.note, "1 batch committed");
  assert.equal(stage(run, STAGES.processing)?.attempt, undefined, "no attempt since the retry");
  run.push(content("ingested", 2200, {}, OLD_JOB));
  assert.deepEqual(states(run), [
    [STAGES.uploaded, "complete"],
    [STAGES.queued, "complete"],
    [STAGES.processing, "complete"],
    [STAGES.batches, "complete"],
    [STAGES.ingested, "complete"],
  ]);
  assert.equal(stage(run, STAGES.queued)?.completedAt, undefined, "queued before the retry");
});

test("a retry's correlation id is never taken for the job", () => {
  const run = [retried(1000), bunrei("started", 1100, { attempt: 1, replica: "bunrei-a1" })];
  assert.equal(stage(run, STAGES.processing)?.state, "active");
  assert.equal(stage(run, STAGES.processing)?.note, "bunrei-a1");
});

test("the ingest's state is the item's read's until an event shows a later one", () => {
  assert.equal(ingestOf([], "failed"), "failed");
  assert.equal(ingestOf([created(0)], "pending"), "pending");
  const run = failedRun();
  assert.equal(ingestOf(run.slice(0, 3), "pending"), "running", "an attempt started");
  assert.equal(ingestOf(run, "running"), "failed", "the end's outcome");
  run.push(retried(1000));
  assert.equal(ingestOf(run, "failed"), "pending", "the retry's state");
  run.push(bunrei("queued", 1100, { sha256: SHA }));
  assert.equal(ingestOf(run, "failed"), "pending", "queued again, not yet started");
  run.push(bunrei("started", 1200, { attempt: 1, replica: "bunrei-c3" }));
  assert.equal(ingestOf(run, "failed"), "running");
  run.push(content("ingest.ended", 1300, { outcome: "cancelled" }));
  assert.equal(ingestOf(run, "failed"), "cancelled");
  run.push(content("ingest.ended", 1400, { outcome: "unheard-of" }));
  assert.equal(ingestOf(run, "failed"), "failed", "an outcome the client doesn't know");
  run.push(content("ingested", 1500));
  assert.equal(ingestOf(run, "failed"), "completed");
});

test("a retry that follows a running job again shows running at the job's next event", () => {
  const run = [
    ...failedRun().slice(0, 4),
    content("ingest.ended", 610, { outcome: "failed", error: "the follow ran out" }, OLD_JOB),
    retried(1000),
  ];
  assert.equal(ingestOf(run, "failed"), "pending", "no job event since the retry");
  run.push(bunrei("batch", 1100, { sequence: 12 }, OLD_JOB));
  assert.equal(ingestOf(run, "failed"), "running", "the job's batch, with no started");
  run.push(content("batch.committed", 1200, { sequence: 12 }, OLD_JOB));
  assert.equal(ingestOf(run, "failed"), "running", "the batch committed");
  run.push(content("ingested", 1300, {}, OLD_JOB));
  assert.equal(ingestOf(run, "running"), "completed", "the end follows");
  for (const name of ["output", "inference", "part"]) {
    const event = bunrei(name, 1100, {}, OLD_JOB);
    assert.equal(ingestOf([retried(1000), event], "failed"), "running", name);
  }
  const late = [...failedRun(), bunrei("batch", 700, { sequence: 12 }, OLD_JOB)];
  assert.equal(ingestOf(late, "running"), "failed", "a job event after an end with no retry");
});
