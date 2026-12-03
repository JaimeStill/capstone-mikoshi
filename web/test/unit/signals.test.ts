// The signal-flow view's reading of the events it read. The jobs are Bunrei's, by `correlationid`
// and Mikoshi's content events' `job`, the latest to start first, each named by its `queued`, else
// the item created over its content, else the file the items read resolved for its content, else
// this browser's upload of it, else, named by no file, its content or id; the contents no file
// names are the ones the view asks the items read for. An event's file is its created item's, its
// job's, or its content's resolved name. A job's waterfall has an upload lane only for this
// browser's upload of its item, from its start to the item's creation; queue from `queued` to the
// first `started`, open while it waits; docproc and docinfer the span of their layers' events;
// model calls each inference's `took_ms` ending at its time, summed up; batch commit each batch to
// its commit by `jobsequence`, a mark for one not committed, summed up as the average; and relay to
// browser each of the job's events and its item's creation from its time to its receipt, summed up
// as p50 and p95 over those. The pressure is the jobs queued and not started, the oldest's wait,
// and the retries, newest first, each naming its job's file and its replica.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  eventFile,
  jobOption,
  jobWaterfall,
  jobsOf,
  percentile,
  pressureOf,
  queueText,
  retriesText,
  unnamedContents,
} from "../../src/domains/signals.ts";
import type { Received, UploadStart } from "../../src/domains/signals.ts";
import type { WaterfallLane } from "../../src/components/waterfall-axis.ts";

const T0 = Date.parse("2026-12-02T10:00:00.000Z");
const iso = (ms: number): string => new Date(T0 + ms).toISOString();

let n = 0;

function event(
  type: string,
  ms: number,
  fields: { subject?: string; data?: unknown; extensions?: Record<string, string> } = {},
  latency = 2,
): Received {
  n += 1;
  return {
    event: { id: `e${n}`, type, source: type.split(".")[0], time: iso(ms), ...fields },
    received: T0 + ms + latency,
  };
}

const JOB = "019adf00-0000-7000-8000-0000000000a1";
const OTHER = "019adf00-0000-7000-8000-0000000000b2";
const ITEM = "019adf00-0000-7000-8000-0000000000c3";
const SHA = "a".repeat(64);

const bunrei = (job: string, name: string, ms: number, data: unknown = {}, extra = {}) =>
  event(`bunrei.job.${name}`, ms, {
    subject: job,
    data,
    extensions: {
      correlationid: job,
      layer:
        { part: "docproc", output: "docproc", inference: "docinfer", batch: "docinfer" }[name] ??
        "bunrei",
      ...extra,
    },
  });

const content = (type: string, job: string, ms: number, data: Record<string, unknown> = {}) =>
  event(`mikoshi.content.${type}`, ms, {
    subject: SHA,
    data: { sha256: SHA, job, ...data },
    extensions: { layer: "mikoshi", correlationid: job },
  });

const created = (ms: number, item = ITEM, sha256 = SHA, name = "ghost-tape-3.ogg") =>
  event("mikoshi.item.created", ms, {
    subject: item,
    data: { id: item, name, sha256 },
    extensions: { layer: "mikoshi" },
  });

const run = (): Received[] => [
  created(100),
  bunrei(JOB, "queued", 200, { name: "ghost-tape-3.ogg", sha256: SHA }),
  bunrei(JOB, "started", 500, { attempt: 1, replica: "replica-a" }),
  bunrei(JOB, "part", 600),
  bunrei(JOB, "output", 700),
  bunrei(JOB, "inference", 900, { took_ms: 150 }),
  bunrei(JOB, "batch", 1000, {}, { jobsequence: "4" }),
  content("batch.committed", JOB, 1040, { sequence: 4 }),
  bunrei(JOB, "attempt.failed", 1100, { attempt: 1, error: "lost" }),
  bunrei(JOB, "started", 1200, { attempt: 2, replica: "replica-b" }),
  bunrei(JOB, "inference", 1400, { took_ms: 50 }),
  bunrei(JOB, "batch", 1500, {}, { jobsequence: "8" }),
  content("batch.committed", JOB, 1560, { sequence: 8 }),
  bunrei(JOB, "batch", 1600, {}, { jobsequence: "9" }),
  bunrei(JOB, "completed", 1700),
  content("ingested", JOB, 1750),
];

const lane = (lanes: WaterfallLane[] | undefined, key: string) =>
  lanes?.find((each) => each.key === key);

describe("the jobs", () => {
  test("each job the events hold, the latest to start first, named by its queued", () => {
    const events = [
      ...run(),
      bunrei(OTHER, "queued", 300, { name: "notes.pdf", sha256: "b".repeat(64) }),
    ];
    assert.deepEqual(
      jobsOf(events).map(({ id, name, start }) => [id, name, start - T0]),
      [
        [OTHER, "notes.pdf", 300],
        [JOB, "ghost-tape-3.ogg", 200],
      ],
    );
  });

  test("a job whose queued wasn't read is named by the item created over its content", () => {
    const events = [created(100, ITEM, SHA, "tape.ogg"), content("batch.committed", JOB, 900)];
    assert.equal(jobsOf(events)[0].name, "tape.ogg");
  });

  test("else by this browser's upload of its content, else its content, else its id", () => {
    const uploads: UploadStart[] = [{ started: T0, name: "upload.ogg", item: ITEM, sha256: SHA }];
    assert.equal(jobsOf([content("batch.committed", JOB, 900)], uploads)[0].name, "upload.ogg");
    assert.equal(
      jobsOf([content("batch.committed", JOB, 900)])[0].name,
      `content ${"a".repeat(12)}`,
    );
    assert.equal(jobsOf([bunrei(JOB, "started", 900, { attempt: 1 })])[0].name, "job 019adf00");
  });

  test("a job whose item's creation wasn't read is named by its content's resolved name", () => {
    const names = new Map([[SHA, "resolved.ogg"]]);
    const uploads: UploadStart[] = [{ started: T0, name: "upload.ogg", item: ITEM, sha256: SHA }];
    const [job] = jobsOf([content("batch.committed", JOB, 900)], uploads, names);
    assert.deepEqual([job.name, job.named], ["resolved.ogg", true]);
    const [read] = jobsOf(
      [created(100, ITEM, SHA, "tape.ogg"), content("ingested", JOB, 900)],
      [],
      names,
    );
    assert.equal(read.name, "tape.ogg", "an item created in the read names its job first");
  });

  test("the contents no file names are those to resolve, each once", () => {
    const other = "b".repeat(64);
    const events = [
      content("batch.committed", JOB, 900),
      content("ingested", JOB, 950),
      event("mikoshi.content.ingested", 960, {
        subject: other,
        data: { sha256: other, job: OTHER },
      }),
      bunrei("019adf00-0000-7000-8000-0000000000d4", "started", 970, { attempt: 1 }),
    ];
    assert.deepEqual(unnamedContents(jobsOf(events)), [other, SHA]);
    assert.deepEqual(unnamedContents(jobsOf(events, [], new Map([[SHA, "a.ogg"]]))), [other]);
    const named = jobsOf(
      events,
      [],
      new Map([
        [SHA, "a.ogg"],
        [other, "b.ogg"],
      ]),
    );
    assert.deepEqual(unnamedContents(named), []);
    assert.deepEqual(
      named.map(({ name, named }) => [name, named]),
      [
        ["job 019adf00", false],
        ["b.ogg", true],
        ["a.ogg", true],
      ],
      "a job whose content no event names stays named by its id",
    );
  });

  test("events of no job, and a job with no time, are left out", () => {
    const untimed = bunrei(OTHER, "started", 0);
    delete (untimed.event as { time?: string }).time;
    assert.deepEqual(jobsOf([created(100), untimed]), []);
  });

  test("an option names the job's file and its start time", () => {
    const [job] = jobsOf(run());
    assert.equal(
      jobOption(job, (ms) => new Date(ms).toISOString()),
      `ghost-tape-3.ogg · ${iso(200)}`,
    );
  });
});

describe("a job's waterfall", () => {
  test("its lanes from the events, with no upload lane for an upload this browser didn't make", () => {
    const shown = jobWaterfall(JOB, run());
    assert.equal(shown?.origin, iso(100), "the item's creation, its relay span the earliest");
    assert.deepEqual(
      shown?.lanes.map(({ key }) => key),
      ["queue", "docproc", "docinfer", "model calls", "batch commit", "relay to browser"],
    );
    assert.deepEqual(lane(shown?.lanes, "queue")?.spans, [{ start: iso(200), end: iso(500) }]);
    assert.deepEqual(lane(shown?.lanes, "docproc")?.spans, [{ start: iso(600), end: iso(700) }]);
    assert.deepEqual(lane(shown?.lanes, "docinfer")?.spans, [{ start: iso(900), end: iso(1600) }]);
    const model = lane(shown?.lanes, "model calls");
    assert.deepEqual(model?.spans, [
      { start: iso(750), end: iso(900) },
      { start: iso(1350), end: iso(1400) },
    ]);
    assert.equal(model?.summary, "2 calls, 200ms total");
    const batch = lane(shown?.lanes, "batch commit");
    assert.deepEqual(batch?.spans, [
      { start: iso(1000), end: iso(1040) },
      { start: iso(1500), end: iso(1560) },
    ]);
    assert.deepEqual(batch?.marks, [{ at: iso(1600) }], "a batch not committed is a mark");
    assert.equal(batch?.summary, "avg 50ms");
    const relay = lane(shown?.lanes, "relay to browser");
    assert.equal(relay?.spans?.length, run().length, "each of the job's events and its item's");
    assert.deepEqual(relay?.spans?.[0], { start: iso(100), end: iso(102) });
    assert.equal(relay?.summary, "p50 2ms, p95 2ms");
  });

  test("this browser's upload of the job's item is a lane from its start to the item's creation", () => {
    const uploads: UploadStart[] = [
      { started: T0 - 400, name: "other.ogg", item: OTHER },
      { started: T0 - 300, name: "ghost-tape-3.ogg", item: ITEM, sha256: SHA },
    ];
    const shown = jobWaterfall(JOB, run(), uploads);
    assert.deepEqual(shown?.lanes[0], {
      key: "upload",
      label: "upload",
      spans: [{ start: iso(-300), end: iso(100) }],
    });
    assert.equal(shown?.origin, iso(-300));
  });

  test("an upload not yet completed, or of another item, adds no lane", () => {
    const uploads: UploadStart[] = [{ started: T0 - 300, name: "ghost-tape-3.ogg" }];
    assert.equal(lane(jobWaterfall(JOB, run(), uploads)?.lanes, "upload"), undefined);
  });

  test("a queued job not started has an open queue span, and one begun before the read none", () => {
    const waiting = jobWaterfall(OTHER, [bunrei(OTHER, "queued", 300, { name: "n", sha256: SHA })]);
    assert.deepEqual(lane(waiting?.lanes, "queue")?.spans, [{ start: iso(300) }]);
    const begun = jobWaterfall(JOB, run().slice(3));
    assert.deepEqual(lane(begun?.lanes, "queue")?.spans, []);
    assert.equal(begun?.origin, iso(600), "only the part read");
  });

  test("a job the events don't hold has no waterfall", () => {
    assert.equal(jobWaterfall(OTHER, run()), undefined);
  });

  test("the relay's p50 and p95 are over the job's events and its item's, not every event read", () => {
    const events = [
      ...run().map((received, index) => ({ ...received, received: received.received + index })),
      ...Array.from({ length: 20 }, (_, index) => bunrei(OTHER, "part", 2000 + index, {}, {})).map(
        (received, index) => ({ ...received, received: received.received + 1000 + index * 10 }),
      ),
    ];
    const relay = lane(jobWaterfall(JOB, events)?.lanes, "relay to browser");
    assert.equal(relay?.summary, "p50 9ms, p95 17ms");
  });

  test("the percentile is by nearest rank", () => {
    assert.equal(percentile([], 0.5), undefined);
    assert.equal(percentile([5, 1, 3], 0.5), 3);
    assert.equal(percentile([1, 2, 3, 4], 0.95), 4);
  });
});

describe("the pressure", () => {
  test("the jobs queued and not started, the oldest named with its wait, and each retry with its replica", () => {
    const events = [
      ...run(),
      bunrei(OTHER, "queued", 300, { name: "notes.pdf", sha256: "b".repeat(64) }),
      bunrei("019adf00-0000-7000-8000-0000000000d4", "queued", 800, {
        name: "later.pdf",
        sha256: "c".repeat(64),
      }),
    ];
    const pressure = pressureOf(events, T0 + 5300);
    assert.equal(pressure.queued, 2);
    assert.deepEqual(pressure.oldest, { job: OTHER, name: "notes.pdf", wait: 5000 });
    assert.deepEqual(
      pressure.retries.map(({ attempt, name, failed, replica }) => [
        attempt,
        name,
        failed,
        replica,
      ]),
      [
        [2, "ghost-tape-3.ogg", false, "replica-b"],
        [1, "ghost-tape-3.ogg", true, "replica-a"],
      ],
    );
    assert.equal(queueText(pressure), "Queue: 2 jobs waiting, oldest notes.pdf for 5s");
    assert.equal(
      retriesText(pressure),
      "Retries: 2: attempt 2 of ghost-tape-3.ogg on replica-b, " +
        "attempt 1 of ghost-tape-3.ogg failed on replica-a",
    );
  });

  test("a retry whose job's queued and item weren't read names the content's resolved file", () => {
    const events = [
      bunrei(JOB, "started", 500, { attempt: 2, replica: "replica-b" }),
      content("batch.committed", JOB, 600, { sequence: 4 }),
    ];
    assert.equal(
      retriesText(pressureOf(events, T0 + 1000, [], new Map([[SHA, "resolved.ogg"]]))),
      "Retries: 1: attempt 2 of resolved.ogg on replica-b",
    );
    assert.equal(
      retriesText(pressureOf(events, T0 + 1000)),
      `Retries: 1: attempt 2 of content ${"a".repeat(12)} on replica-b`,
    );
  });

  test("no job waiting and no retry", () => {
    const pressure = pressureOf(run().slice(0, 3), T0 + 1000);
    assert.equal(queueText(pressure), "Queue: no job waiting");
    assert.equal(retriesText(pressure), "Retries: none");
  });

  test("a queued job that ended without starting doesn't wait", () => {
    const events = [
      bunrei(OTHER, "queued", 300, { name: "n", sha256: SHA }),
      bunrei(OTHER, "cancelled", 400),
    ];
    assert.equal(pressureOf(events, T0 + 1000).queued, 0);
  });
});

describe("the events' files", () => {
  test("an item's creation, a job's event, and a content's event name their file", () => {
    const events = run();
    const jobs = jobsOf(events);
    const file = (received: Received) => eventFile(received, events, jobs);
    assert.equal(file(events[0]), "ghost-tape-3.ogg", "the created item's own name");
    assert.equal(file(events[2]), "ghost-tape-3.ogg", "a Bunrei event by its job");
    assert.equal(file(events[7]), "ghost-tape-3.ogg", "a content event by its job");
  });

  test("an item's and a reference's events name the item another event created", () => {
    const events = [
      created(100),
      event("mikoshi.context.item.added", 200, {
        subject: OTHER,
        data: { context_id: OTHER, item_id: ITEM },
      }),
      event("mikoshi.item.deleted", 300, { subject: ITEM, data: { id: ITEM } }),
      event("mikoshi.item.deleted", 400, { subject: OTHER, data: { id: OTHER } }),
    ];
    assert.deepEqual(
      events.map((received) => eventFile(received, events, [])),
      ["ghost-tape-3.ogg", "ghost-tape-3.ogg", "ghost-tape-3.ogg", undefined],
    );
  });

  test("a content's event whose job no file names takes the content's resolved name, else none", () => {
    const events = [content("ingested", JOB, 900)];
    const names = new Map([[SHA, "resolved.ogg"]]);
    assert.equal(eventFile(events[0], events, jobsOf(events), names), "resolved.ogg");
    assert.equal(eventFile(events[0], events, jobsOf(events, [], names)), "resolved.ogg");
    assert.equal(eventFile(events[0], events, jobsOf(events)), undefined);
    const started = bunrei(JOB, "started", 900, { attempt: 1 });
    assert.equal(eventFile(started, [started], jobsOf([started])), undefined);
  });
});
