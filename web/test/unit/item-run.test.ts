// The five stages of an item's latest run, told from the service's record and moved by the events
// of its item's read while the run goes on: each way a run ends, which the record alone tells; a
// retry the record holds or doesn't, under a job of its own or its job again; events late, twice,
// and in any order; a record with gaps, whose missing times are said to be no longer kept; an item
// that isn't a file; content read before the item was added; and the item's own deletion.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { IngestRun, IngestStory } from "../../src/domains/items.ts";
import {
  ADDED,
  NO_ATTEMPT,
  NO_REPLICA,
  NO_START,
  NO_TIME,
  STAGES,
  batchesText,
  isDeleted,
  runOf,
} from "../../src/domains/stages.ts";
import type { ItemRun } from "../../src/domains/stages.ts";
import type { Received } from "../../src/domains/signals.ts";

const T0 = Date.parse("2026-12-02T10:00:00.000Z");
const iso = (seconds: number): string => new Date(T0 + seconds * 1000).toISOString();

const ITEM = "019adf00-0000-7000-8000-0000000000c3";
const JOB = "019adf00-0000-7000-8000-0000000000a1";
const NEXT_JOB = "019adf00-0000-7000-8000-0000000000a2";
const REQUEST = "019adf00-0000-7000-8000-0000000000e9";
const SHA = "a".repeat(64);

let n = 0;

function event(
  type: string,
  at: number,
  subject: string,
  data: unknown,
  correlationid = REQUEST,
): Received {
  n += 1;
  const time = iso(at);
  return {
    event: {
      id: `e${n}`,
      type,
      source: type.split(".")[0],
      subject,
      time,
      data,
      extensions: { correlationid },
    },
    received: Date.parse(time) + 2,
  };
}

const bunrei = (name: string, at: number, data: unknown = {}, job = JOB) =>
  event(`bunrei.job.${name}`, at, job, data, job);
const started = (attempt: number, at: number, job = JOB) =>
  bunrei("started", at, { attempt, replica: `bunrei-${attempt}` }, job);
const content = (name: string, at: number, data: Record<string, unknown> = {}, job = JOB) =>
  event(`mikoshi.content.${name}`, at, SHA, { sha256: SHA, job, ...data }, job);
const committed = (sequence: number, at: number, job = JOB) =>
  content("batch.committed", at, { sequence, chunks: 4 }, job);
const retried = (retries: number, at: number) =>
  event("mikoshi.content.ingest.retried", at, SHA, { sha256: SHA, state: "pending", retries });

const run = (over: Partial<IngestRun> = {}): IngestRun => ({
  retry: 0,
  job_id: JOB,
  queued_at: iso(1),
  started_at: null,
  attempt: null,
  processed_at: null,
  ended_at: null,
  outcome: null,
  error: null,
  batches: 0,
  chunks: 0,
  ...over,
});

const ended = (over: Partial<IngestRun> = {}): IngestRun =>
  run({
    started_at: iso(2),
    attempt: 1,
    processed_at: iso(30),
    ended_at: iso(31),
    outcome: "completed",
    batches: 3,
    chunks: 12,
    ...over,
  });

const REASON = "the table is damaged";
const failure = { outcome: "failed", error: REASON } as const;

const story = (runs: IngestRun[], over: Partial<IngestStory> = {}): IngestStory => {
  const last = runs.at(-1);
  return {
    sha256: SHA,
    profile: "standard@v1",
    added_at: iso(0),
    state: last ? (last.outcome ?? (last.started_at ? "running" : "pending")) : null,
    retries: last?.retry ?? 0,
    runs,
    ...over,
  };
};

const states = ({ stages }: ItemRun) => stages.map(({ state }) => state);

const stage = ({ stages }: ItemRun, name: string) => {
  const found = stages.find((each) => each.name === name);
  assert.ok(found, name);
  return found;
};

const note = (item: ItemRun, name: string) => stage(item, name).note;

const NAMES = Object.values(STAGES);

test("a completed run is told by its record, with when it ended and in how long", () => {
  const told = runOf(story([ended({ attempt: 2 })]), [], "file");
  assert.deepEqual(
    told.stages.map(({ name, position }) => [name, position]),
    NAMES.map((name, at) => [name, at + 1]),
  );
  assert.deepEqual(states(told), ["complete", "complete", "complete", "complete", "complete"]);
  assert.deepEqual(
    told.stages.map(({ startedAt, completedAt }) => [startedAt ?? null, completedAt]),
    [
      [null, iso(0)],
      [null, iso(1)],
      [iso(2), iso(30)],
      [iso(2), iso(30)],
      [null, iso(31)],
    ],
  );
  assert.equal(stage(told, STAGES.processing).attempt, 2);
  assert.equal(note(told, STAGES.processing), "2 attempts");
  assert.equal(note(told, STAGES.batches), batchesText(3));
  assert.deepEqual(told.end, { outcome: "completed", at: iso(31), took: 30_000 });
  assert.equal(told.state, "completed");
  assert.deepEqual([told.lacks, told.older, told.behind], [false, false, false]);
});

const ENDS: [string, Partial<IngestRun>, string[]][] = [
  [
    "in part",
    { outcome: "incomplete" },
    ["complete", "complete", "complete", "incomplete", "incomplete"],
  ],
  [
    "in part with nothing committed",
    { outcome: "incomplete", batches: 0 },
    ["complete", "complete", "complete", "failed", "failed"],
  ],
  [
    "failed after a batch",
    { outcome: "failed" },
    ["complete", "complete", "failed", "incomplete", "failed"],
  ],
  [
    "failed with nothing committed",
    { outcome: "failed", batches: 0 },
    ["complete", "complete", "failed", "failed", "failed"],
  ],
  [
    "stopped after a batch",
    { outcome: "cancelled" },
    ["complete", "complete", "failed", "incomplete", "failed"],
  ],
];

for (const [how, over, expected] of ENDS) {
  test(`a run that ended ${how} says why at its end, and in no stage`, () => {
    const told = runOf(story([ended({ error: REASON, ...over })]), [], "file");
    assert.deepEqual(states(told), expected);
    assert.equal(told.end?.reason, REASON);
    assert.equal(told.end?.outcome, over.outcome);
    assert.ok(told.stages.every(({ reason }) => reason === undefined));
    assert.equal(told.lacks, false);
  });
}

test("an end with no reason has none, whether it is missing or blank", () => {
  for (const error of [null, " "]) {
    const told = runOf(story([ended({ outcome: "cancelled", error })]), [], "file");
    assert.equal(told.end?.reason, undefined);
  }
});

test("a refused submission failed before an attempt was made, and lacks nothing", () => {
  const refused = run({ job_id: null, ended_at: iso(1), ...failure });
  const told = runOf(story([refused]), [], "file");
  assert.deepEqual(states(told), ["complete", "complete", "failed", "failed", "failed"]);
  assert.equal(note(told, STAGES.processing), NO_ATTEMPT);
  assert.equal(stage(told, STAGES.processing).completedAt, iso(1));
  assert.equal(told.lacks, false);
});

test("a run the follow gave up on failed by the service's clock, with no length of its own", () => {
  const told = runOf(story([ended({ processed_at: null, ...failure })]), [], "file");
  const { startedAt, completedAt } = stage(told, STAGES.processing);
  assert.deepEqual([startedAt, completedAt], [null, iso(31)]);
  assert.equal(told.lacks, false);
});

test("events move a run that goes on, and the record's end then tells the same", () => {
  const recorded = story([run()]);
  const events: Received[] = [bunrei("queued", 1)];
  const at = () => runOf(recorded, events, "file");

  assert.deepEqual(states(at()), ["complete", "complete", "pending", "pending", "pending"]);
  assert.equal(note(at(), STAGES.processing), NO_REPLICA);
  assert.equal(at().state, "pending");

  events.push(started(1, 2));
  assert.deepEqual(states(at()), ["complete", "complete", "active", "active", "pending"]);
  assert.equal(note(at(), STAGES.processing), "bunrei-1");
  assert.equal(at().state, "running");

  events.push(committed(4, 10), started(2, 12));
  assert.equal(note(at(), STAGES.processing), "bunrei-2");
  assert.equal(stage(at(), STAGES.processing).attempt, 2);
  assert.equal(stage(at(), STAGES.processing).startedAt, iso(2), "since the job's first start");
  assert.equal(note(at(), STAGES.batches), batchesText(1));

  events.push(committed(8, 20), bunrei("completed", 30));
  assert.deepEqual(states(at()), ["complete", "complete", "complete", "active", "pending"]);
  assert.equal(at().end, undefined);
  assert.equal(at().behind, false);

  events.push(content("ingested", 31));
  const last = at();
  assert.equal(last.behind, true, "the record doesn't hold the end");
  const read = runOf(story([ended({ attempt: 2, batches: 2 })]), events, "file");
  assert.deepEqual({ ...last, behind: false }, read);
});

test("a job that failed fails Processing before the ingest's end is told", () => {
  const events = [started(1, 2), bunrei("failed", 30, { error: REASON })];
  const told = runOf(story([run()]), events, "file");
  assert.deepEqual(states(told), ["complete", "complete", "failed", "active", "pending"]);
  assert.equal(told.end, undefined);
});

test("events that come late, twice, and in any order tell the same run", () => {
  const events = [
    bunrei("queued", 1),
    started(1, 2),
    committed(4, 10),
    started(2, 12),
    committed(8, 20),
    bunrei("completed", 30),
    content("ingested", 31),
  ];
  for (let length = 1; length <= events.length; length += 1) {
    const some = events.slice(0, length);
    const told = runOf(story([run()]), some, "file");
    assert.deepEqual(runOf(story([run()]), some.toReversed(), "file"), told, `${length} reversed`);
    assert.deepEqual(runOf(story([run()]), [...some, ...some], "file"), told, `${length} twice`);
  }
});

test("a record read partway stands where the events of its beginning are gone", () => {
  const recorded = story([run({ started_at: iso(2), attempt: 3, batches: 5 })]);
  const told = runOf(recorded, [committed(40, 20)], "file");
  assert.deepEqual(states(told), ["complete", "complete", "active", "active", "pending"]);
  assert.equal(stage(told, STAGES.processing).attempt, 3);
  assert.equal(note(told, STAGES.batches), batchesText(5));
  assert.equal(note(told, STAGES.processing), NO_REPLICA);
  assert.equal(
    note(runOf(recorded, [started(2, 12)], "file"), STAGES.processing),
    NO_REPLICA,
    "an earlier attempt's replica isn't the latest's",
  );
});

test("once the record says that the run ended, its events count for nothing", () => {
  const recorded = story([ended({ ...failure })]);
  const late = [
    started(7, 40),
    committed(99, 41),
    content("ingested", 42),
    bunrei("queued", 43, {}, NEXT_JOB),
  ];
  assert.deepEqual(runOf(recorded, late, "file"), runOf(recorded, [], "file"));
});

test("a retry the record doesn't hold begins the run anew, under the job queued next", () => {
  const recorded = story([ended({ ...failure })]);
  const events = [
    started(1, 2),
    committed(4, 10),
    content("ingest.ended", 31, failure),
    retried(1, 100),
  ];
  const at = () => runOf(recorded, events, "file");
  assert.deepEqual(states(at()), ["complete", "complete", "pending", "pending", "pending"]);
  assert.equal(stage(at(), STAGES.queued).completedAt, iso(100));
  assert.equal(note(at(), STAGES.batches), batchesText(0));
  assert.deepEqual([at().state, at().end, at().behind], ["pending", undefined, true]);

  events.push(bunrei("attempt.failed", 29), committed(8, 30));
  assert.deepEqual(states(at()).slice(2), ["pending", "pending", "pending"], "the old run's, late");

  events.push(bunrei("queued", 101, {}, NEXT_JOB), started(1, 102, NEXT_JOB));
  events.push(committed(4, 110, NEXT_JOB));
  assert.deepEqual(states(at()).slice(2), ["active", "active", "pending"]);
  assert.equal(note(at(), STAGES.batches), batchesText(1));

  const reread = story([
    ended({ ...failure }),
    run({ retry: 1, job_id: null, queued_at: iso(100) }),
  ]);
  assert.deepEqual({ ...at(), behind: false }, runOf(reread, events, "file"));

  events.push(content("ingested", 131, {}, NEXT_JOB));
  assert.deepEqual(at().end, { outcome: "completed", at: iso(131), took: 31_000 });
});

test("a retry that follows its job again keeps the job's start, attempt, and batches", () => {
  const before = ended({ processed_at: null, attempt: 2, ...failure });
  const events = [content("ingest.ended", 31, failure), retried(1, 100)];
  events.push(committed(16, 105));
  const told = runOf(story([before]), events, "file");
  assert.deepEqual(states(told), ["complete", "complete", "active", "active", "pending"]);
  assert.equal(stage(told, STAGES.processing).attempt, 2);
  assert.equal(stage(told, STAGES.processing).startedAt, iso(2));
  assert.equal(note(told, STAGES.batches), batchesText(3));

  const followed = run({
    retry: 1,
    queued_at: iso(100),
    started_at: iso(2),
    attempt: 2,
    batches: 3,
  });
  const reread = runOf(story([before, followed]), events, "file");
  assert.deepEqual(reread, { ...told, behind: false }, "the earlier end isn't this run's");
});

test("a retry of a refused submission waits, then ends as its own end tells", () => {
  const refused = run({ job_id: null, ended_at: iso(1), ...failure });
  const again = run({ retry: 1, job_id: null, queued_at: iso(100) });
  const refusal = (at: number) =>
    event("mikoshi.content.ingest.ended", at, SHA, { sha256: SHA, ...failure });
  const recorded = story([refused, again]);
  assert.equal(runOf(recorded, [refusal(1), retried(1, 100)], "file").state, "pending");
  const told = runOf(recorded, [refusal(1), retried(1, 100), refusal(101)], "file");
  assert.equal(told.state, "failed");
  assert.equal(note(told, STAGES.processing), NO_ATTEMPT);
});

test("only a retry after the record's run counts, and the latest of several", () => {
  const recorded = story([ended({ ...failure })]);
  const older = [retried(4, -900), retried(1, -1000)];
  assert.equal(runOf(recorded, older, "file").behind, false, "of a record that was deleted");
  const events = [retried(2, 200), retried(1, 100)];
  const told = runOf(recorded, events, "file");
  assert.equal(stage(told, STAGES.queued).completedAt, iso(200));
});

test("a record with gaps says which times are no longer kept", () => {
  const old = { started_at: null, attempt: null, processed_at: null };
  const kept = runOf(story([ended(old)]), [], "file");
  assert.deepEqual(states(kept), ["complete", "complete", "complete", "complete", "complete"]);
  assert.equal(kept.lacks, true);
  assert.equal(note(kept, STAGES.processing), NO_TIME);
  assert.equal(stage(kept, STAGES.processing).completedAt, null);
  assert.equal(note(kept, STAGES.queued), undefined);
  assert.equal(kept.end?.took, 30_000);

  const retry = runOf(story([ended({ ...old, retry: 2, queued_at: null })]), [], "file");
  assert.equal(note(retry, STAGES.queued), NO_TIME);
  assert.deepEqual(retry.end, { outcome: "completed", at: iso(31) }, "no length without a start");

  const failed = runOf(story([ended({ ...old, batches: 0, ...failure })]), [], "file");
  assert.equal(note(failed, STAGES.processing), NO_START);
  assert.equal(failed.lacks, true);

  const begun = runOf(story([ended({ started_at: null })]), [], "file");
  assert.equal(note(begun, STAGES.processing), NO_START);
  assert.equal(stage(begun, STAGES.processing).completedAt, iso(30));
});

test("a job stopped in the queue made no attempt, which isn't a gap", () => {
  const stopped = ended({ started_at: null, attempt: null, batches: 0, outcome: "cancelled" });
  const told = runOf(story([stopped]), [], "file");
  assert.equal(note(told, STAGES.processing), NO_ATTEMPT);
  assert.equal(told.lacks, false);
});

test("a run that goes on lacks nothing, whatever its record misses", () => {
  const recorded = story([run({ retry: 1, queued_at: null })], { state: "running" });
  const told = runOf(recorded, [], "file");
  assert.equal(told.lacks, false);
  assert.equal(told.state, "running");
  assert.deepEqual(states(told), ["complete", "complete", "active", "active", "pending"]);
});

test("content that was never submitted waits, until its events tell of a job", () => {
  const recorded = story([]);
  const waiting = runOf(recorded, [], "file");
  assert.deepEqual(states(waiting), ["complete", "pending", "pending", "pending", "pending"]);
  assert.deepEqual([waiting.state, waiting.behind], ["pending", false]);
  const gone = [bunrei("queued", -90, {}, NEXT_JOB), content("ingested", -60, {}, NEXT_JOB)];
  assert.deepEqual(runOf(recorded, gone, "file"), waiting, "of content that was deleted before");
  const told = runOf(recorded, [...gone, bunrei("queued", 1), started(1, 2)], "file");
  assert.equal(stage(told, STAGES.queued).completedAt, iso(1));
  assert.deepEqual([told.state, told.behind], ["running", true]);
});

test("the first stage of a record and of an analysis is Added", () => {
  for (const type of ["record", "analysis"] as const) {
    const [first] = runOf(story([ended()]), [], type).stages;
    assert.deepEqual([first.name, first.state, first.completedAt], [ADDED, "complete", iso(0)]);
  }
});

test("content read before the item was added says so, until it is retried", () => {
  const recorded = story([ended({ ...failure })], { added_at: iso(500) });
  assert.equal(runOf(recorded, [], "file").older, true);
  assert.equal(runOf(recorded, [retried(1, 600)], "file").older, false);
  assert.equal(runOf(story([ended()]), [], "file").older, false);
});

test("a retry taken from here waits, begun by nothing before it, until it is told of", () => {
  const events = [bunrei("queued", 1), started(1, 2), committed(4, 20), bunrei("failed", 30)];
  const recorded = story([ended({ ...failure, batches: 1 })]);
  assert.equal(runOf(recorded, events, "file").state, "failed");
  const asked = runOf(recorded, events, "file", 1);
  assert.equal(asked.state, "pending");
  assert.equal(asked.end, undefined);
  assert.equal(asked.behind, true);
  assert.deepEqual(
    asked.stages.map(({ state }) => state),
    ["complete", "pending", "pending", "pending", "pending"],
  );
  const heard = [...events, retried(1, 100), bunrei("queued", 101, {}, NEXT_JOB)];
  const begun = [...heard, started(1, 102, NEXT_JOB)];
  assert.deepEqual(runOf(recorded, begun, "file", 1), runOf(recorded, begun, "file"));
  assert.equal(runOf(recorded, begun, "file", 1).state, "running");
  const told = story([ended(failure), run({ retry: 1, job_id: NEXT_JOB, queued_at: iso(100) })]);
  assert.deepEqual(runOf(told, events, "file", 1), runOf(told, events, "file"));
});

test("an item is deleted when its own deletion is told, and no other's", () => {
  const deleted = (id: string) => event("mikoshi.item.deleted", 5, id, { id });
  assert.equal(isDeleted([deleted(REQUEST)], ITEM), false);
  assert.equal(isDeleted([deleted(REQUEST), deleted(ITEM)], ITEM), true);
});
