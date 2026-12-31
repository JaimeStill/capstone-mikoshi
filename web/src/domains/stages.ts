// The item view's reading of an item's ingest from the events an item's read delivers, as the five
// stages sl-stage-timeline shows: Uploaded, at the item's `mikoshi.item.created`; Queued, at its
// job's `bunrei.job.queued`; Processing, the job's latest attempt from its `started` to the job's
// end, failed with Bunrei's error when the job fails or is cancelled; Batches committed, counting
// the content's `mikoshi.content.batch.committed`, active while the job runs and complete at the
// ingest's end; and Ingested, complete at `mikoshi.content.ingested`, failed with the reason a
// `mikoshi.content.ingest.ended` carries. A `mikoshi.content.ingest.retried` restarts them: every
// stage but Uploaded reads only the events after the latest retry, so Batches committed counts from
// it. The job is the one the latest `queued` after the latest retry names, else, as when a retry
// follows the same job again, the one the events before it name: their latest `queued`'s, else the
// first job an event names, before the retry, then after it; a retry names no job. A stage that a
// later stage's event shows passed is complete, with no time when its own event wasn't read.
// Processing and Batches committed always carry a note, so a note that fills in moves nothing. The
// same events give the ingest's state: the outcome of its latest end, `pending` after a retry, and
// `running` once a running job's event or a batch commit follows the latest retry, or comes with
// no end or retry before it.
// Beside that reading, the same five stages are told from the service's record of the item's latest
// run, the first one Added for an item that isn't a file. While the run goes on the events move it:
// they add what the record didn't have when it was read, and nothing they say twice, late, or of
// another run counts. A run that the record says has ended is told by the record alone, and what
// that lacks is said to be no longer kept. A retry the record doesn't hold begins the run anew. An
// event belongs to a run by its job, and an end, which a retry of the same job can follow, by its
// time as well. Processing's note is its replica while the run goes on and its count of attempts
// once it has ended, so that its line stays. No stage carries a reason: the run's end does.
// See ../../../docs/ingest.md
// See ../../../docs/events.md

import type { TimelineStage } from "@standards-lab/web-components/stage-timeline.js";

import { isIngestState } from "./items.ts";
import type { IngestRun, IngestState, IngestStory, ItemType } from "./items.ts";
import { jobOf } from "./signals.ts";
import type { Received } from "./signals.ts";

/** An item's stages and whether its ingest has ended. */
export interface ItemStages {
  stages: TimelineStage[];
  ended: boolean;
}

/** The stages' names, in their order. */
export const STAGES = {
  uploaded: "Uploaded",
  queued: "Queued",
  processing: "Processing",
  batches: "Batches committed",
  ingested: "Ingested",
} as const;

/** What the first stage is called for an item that isn't a file. */
export const ADDED = "Added";

/** What the note of a stage says whose time the record of an ended run lacks. */
export const NO_TIME = "Its time is no longer kept";

/** What Processing's note says when the record of an ended run has its end and lacks its start. */
export const NO_START = "Its start is no longer kept";

/** What Processing's note says when a run ended before an attempt started. */
export const NO_ATTEMPT = "No attempt was made";

/** How a run ended: its `outcome`; `at`, when, and `took`, the milliseconds since it was submitted
 * or retried, each undefined where the record has none; and `reason`, why, in the service's words,
 * undefined for a completed run and where the service gave none. */
export interface RunEnd {
  outcome: IngestState;
  at?: string;
  took?: number;
  reason?: string;
}

/** An item's latest run: its five `stages`; the ingest's `state`; its `end`, undefined while it
 * goes on; `lacks`, whether the record of an ended run lacks a time that it had; `older`, whether
 * the content had been read before the item was added; and `behind`, whether the events tell of a
 * run or an end that the record doesn't hold, so that it is to be read again. */
export interface ItemRun {
  stages: TimelineStage[];
  state: IngestState;
  end?: RunEnd;
  lacks: boolean;
  older: boolean;
  behind: boolean;
}

/** What Processing's note says before an attempt starts. */
export const NO_REPLICA = "No replica yet";

const ITEM_CREATED = "mikoshi.item.created";
const ITEM_DELETED = "mikoshi.item.deleted";
const QUEUED = "bunrei.job.queued";
const STARTED = "bunrei.job.started";
const COMPLETED = "bunrei.job.completed";
const FAILED = "bunrei.job.failed";
const CANCELLED = "bunrei.job.cancelled";
const COMMITTED = "mikoshi.content.batch.committed";
const INGESTED = "mikoshi.content.ingested";
const ENDED = "mikoshi.content.ingest.ended";
const RETRIED = "mikoshi.content.ingest.retried";
const RUNNING = new Set([
  STARTED,
  "bunrei.job.output",
  "bunrei.job.batch",
  "bunrei.job.inference",
  "bunrei.job.part",
  COMMITTED,
]);

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

const timeOf = (received: Received | undefined): string | undefined => received?.event.time;

const dataOf = (received: Received | undefined): Record<string, unknown> =>
  record(received?.event.data);

/** What Batches committed's note says for `n` batches. */
export function batchesText(n: number): string {
  if (n === 0) return "No batches committed";
  return `${n} ${n === 1 ? "batch" : "batches"} committed`;
}

function jobIn(events: readonly Received[]): string | undefined {
  const latest = events.findLast(({ event }) => event.type === QUEUED);
  if (latest !== undefined) return jobOf(latest);
  for (const received of events) {
    if (received.event.type === RETRIED) continue;
    const job = jobOf(received);
    if (job !== undefined) return job;
  }
  return undefined;
}

function sinceRetry(events: readonly Received[]): {
  after: readonly Received[];
  job: string | undefined;
} {
  const at = events.findLastIndex(({ event }) => event.type === RETRIED);
  if (at === -1) return { after: events, job: jobIn(events) };
  const after = events.slice(at + 1);
  const queued = after.findLast(({ event }) => event.type === QUEUED);
  return { after, job: queued ? jobOf(queued) : (jobIn(events.slice(0, at)) ?? jobIn(after)) };
}

function endReason(ended: Received): string {
  const data = dataOf(ended);
  const outcome = text(data.outcome) ?? "failed";
  return text(data.error) ?? `The ingest ended ${outcome}.`;
}

function processing(
  started: Received | undefined,
  end: { completed?: Received; failed?: Received; cancelled?: Received },
  ingest: { ingested?: Received; ended?: Received },
): TimelineStage {
  const data = dataOf(started);
  const attempt = typeof data.attempt === "number" ? data.attempt : undefined;
  const stage: TimelineStage = {
    name: STAGES.processing,
    position: 3,
    state: "pending",
    note: text(data.replica) ?? NO_REPLICA,
    ...(started && { startedAt: timeOf(started) }),
    ...(attempt !== undefined && { attempt }),
  };
  if (end.completed) return { ...stage, state: "complete", completedAt: timeOf(end.completed) };
  if (end.failed) {
    return {
      ...stage,
      state: "failed",
      failedAt: timeOf(end.failed),
      reason: text(dataOf(end.failed).error) ?? "The job failed.",
    };
  }
  if (end.cancelled) {
    return {
      ...stage,
      state: "failed",
      failedAt: timeOf(end.cancelled),
      reason: "The job was cancelled.",
    };
  }
  if (ingest.ingested) return { ...stage, state: "complete" };
  if (ingest.ended) {
    return {
      ...stage,
      state: "failed",
      failedAt: timeOf(ingest.ended),
      reason: endReason(ingest.ended),
    };
  }
  return started ? { ...stage, state: "active" } : stage;
}

/**
 * The stages of item `item`'s ingest over `events`, its item's read: its creation, its job's
 * queueing, the job's latest attempt, the batches committed, and the ingest's end, each but the
 * creation since the latest retry, and whether the ingest has ended since it, by a
 * `mikoshi.content.ingested` or a `mikoshi.content.ingest.ended` of its job.
 */
export function stagesOf(events: readonly Received[], item: string): ItemStages {
  const { after, job } = sinceRetry(events);
  const own = after.filter((received) => job !== undefined && jobOf(received) === job);
  const first = (type: string) => own.find(({ event }) => event.type === type);
  const created = events.find(({ event }) => event.type === ITEM_CREATED && event.subject === item);
  const queued = first(QUEUED);
  const starts = own.filter(({ event }) => event.type === STARTED);
  const completed = first(COMPLETED);
  const failed = first(FAILED);
  const cancelled = first(CANCELLED);
  const ingested = first(INGESTED);
  const ended = ingested ? undefined : first(ENDED);
  const end = ingested ?? ended;
  const sequences = new Set(
    own
      .filter(({ event }) => event.type === COMMITTED)
      .map((received) => String(dataOf(received).sequence ?? received.event.id)),
  );
  const begun = starts.length > 0 || completed || failed || cancelled || end;
  const passed = (at: Received | undefined, reached: unknown): TimelineStage["state"] =>
    at || reached ? "complete" : "pending";
  const stages: TimelineStage[] = [
    {
      name: STAGES.uploaded,
      position: 1,
      state: passed(created, queued || begun),
      completedAt: timeOf(created),
    },
    {
      name: STAGES.queued,
      position: 2,
      state: passed(queued, begun),
      completedAt: timeOf(queued),
    },
    processing(starts.at(-1), { completed, failed, cancelled }, { ingested, ended }),
    {
      name: STAGES.batches,
      position: 4,
      state: end ? "complete" : starts.length > 0 ? "active" : "pending",
      note: batchesText(sequences.size),
      startedAt: timeOf(starts[0]),
      completedAt: timeOf(end),
    },
    ingested
      ? { name: STAGES.ingested, position: 5, state: "complete", completedAt: timeOf(ingested) }
      : ended
        ? {
            name: STAGES.ingested,
            position: 5,
            state: "failed",
            failedAt: timeOf(ended),
            reason: endReason(ended),
          }
        : { name: STAGES.ingested, position: 5, state: "pending" },
  ];
  return { stages, ended: end !== undefined };
}

/**
 * The ingest state `events`, an item's read, show, else `state`, the item's read's: the outcome
 * of a `mikoshi.content.ingest.ended` or `completed` at a `mikoshi.content.ingested`, whichever
 * is latest when no `mikoshi.content.ingest.retried` follows it; else `running` at an attempt's
 * `started`, output, batch, inference, or part, or a `mikoshi.content.batch.committed`, after the
 * latest retry, so a retry that follows a running job again shows `running`; else the state the
 * latest retry carries, `pending`.
 */
export function ingestOf(events: readonly Received[], state: IngestState): IngestState {
  const at = events.findLastIndex(({ event }) => [ENDED, INGESTED, RETRIED].includes(event.type));
  const latest = events[at];
  const shown = (value: unknown, otherwise: IngestState): IngestState =>
    isIngestState(value) ? value : otherwise;
  if (latest?.event.type === ENDED) return shown(dataOf(latest).outcome, "failed");
  if (latest?.event.type === INGESTED) return "completed";
  if (events.slice(at + 1).some(({ event }) => RUNNING.has(event.type))) return "running";
  return latest ? shown(dataOf(latest).state, "pending") : state;
}

const isBefore = (a: string | null | undefined, b: string | null | undefined): boolean =>
  Date.parse(a ?? "") < Date.parse(b ?? "");

const attemptsText = (n: number): string => `${n} ${n === 1 ? "attempt" : "attempts"}`;

const emptyRun = (retry: number, queued_at: string | null): IngestRun => ({
  retry,
  job_id: null,
  queued_at,
  started_at: null,
  attempt: null,
  processed_at: null,
  ended_at: null,
  outcome: null,
  error: null,
  batches: 0,
  chunks: 0,
});

function retryAfter(
  events: readonly Received[],
  retries: number,
  since: string | null,
): IngestRun | undefined {
  let latest: IngestRun | undefined;
  for (const { event } of events) {
    if (event.type !== RETRIED || isBefore(event.time, since)) continue;
    const retry = record(event.data).retries;
    if (typeof retry !== "number" || retry <= (latest?.retry ?? retries)) continue;
    latest = emptyRun(retry, event.time ?? null);
  }
  return latest;
}

const NAMES_JOB = new Set([QUEUED, ...RUNNING, COMPLETED, INGESTED, ENDED]);

const endJob = (received: Received): string | undefined => text(dataOf(received).job);

function jobSince(events: readonly Received[], since: string | null): string | null {
  const own = events.filter(
    ({ event }) => NAMES_JOB.has(event.type) && !isBefore(event.time, since),
  );
  const named = own.findLast(({ event }) => event.type === QUEUED);
  if (named) return jobOf(named) ?? null;
  const jobs = own.map((it) => (it.event.type === ENDED ? endJob(it) : jobOf(it)));
  return jobs.find((job) => job !== undefined) ?? null;
}

interface MovedRun {
  run: IngestRun;
  replica?: string;
  isJobFailed: boolean;
}

function moved(
  from: IngestRun,
  events: readonly Received[],
  runs: readonly IngestRun[],
  since: string | null,
): MovedRun {
  const run = { ...from, job_id: from.job_id ?? jobSince(events, since) };
  const same = runs.findLast(({ job_id }) => job_id !== null && job_id === run.job_id);
  const own = events.filter((received) => run.job_id !== null && jobOf(received) === run.job_id);
  const ofType = (type: string) => own.filter(({ event }) => event.type === type);
  const starts = ofType(STARTED).map((received) => {
    const { attempt, replica } = dataOf(received);
    return {
      at: received.event.time ?? null,
      attempt: typeof attempt === "number" ? attempt : 1,
      replica: text(replica),
    };
  });
  const first = starts.reduce<string | null>(
    (at, start) => (at === null || isBefore(start.at, at) ? start.at : at),
    null,
  );
  const attempt = Math.max(
    run.attempt ?? 0,
    same?.attempt ?? 0,
    ...starts.map((start) => start.attempt),
  );
  const queued = ofType(QUEUED).find(({ event }) => !isBefore(event.time, since));
  const committed = new Map(
    ofType(COMMITTED).map((received) => {
      const { sequence, chunks } = dataOf(received);
      return [String(sequence ?? received.event.id), typeof chunks === "number" ? chunks : 0];
    }),
  );
  const chunks = [...committed.values()].reduce((sum, count) => sum + count, 0);
  const work = own.find(({ event }) => [COMPLETED, FAILED, CANCELLED].includes(event.type));
  const end = events.find((received) => {
    const { type, time } = received.event;
    if ((type !== INGESTED && type !== ENDED) || isBefore(time, since)) return false;
    const job = endJob(received);
    return job === undefined || job === run.job_id;
  });
  const { outcome, error } = dataOf(end);
  const ended = isIngestState(outcome) ? outcome : "failed";
  return {
    run: {
      ...run,
      queued_at: run.queued_at ?? queued?.event.time ?? null,
      started_at: run.started_at ?? same?.started_at ?? first,
      attempt: attempt || null,
      processed_at: run.processed_at ?? work?.event.time ?? null,
      ended_at: end?.event.time ?? null,
      outcome: end ? (end.event.type === INGESTED ? "completed" : ended) : null,
      error: end ? (text(error) ?? null) : null,
      batches: Math.max(run.batches, same?.batches ?? 0, committed.size),
      chunks: Math.max(run.chunks, same?.chunks ?? 0, chunks),
    },
    replica: starts.find((start) => start.attempt === attempt)?.replica,
    isJobFailed: work !== undefined && work.event.type !== COMPLETED,
  };
}

const hasBegun = (run: IngestRun): boolean =>
  run.started_at !== null || run.processed_at !== null || run.batches > 0;

function activeStages({ run, replica, isJobFailed }: MovedRun, begun: boolean): TimelineStage[] {
  const isQueued = begun || run.queued_at !== null || run.job_id !== null;
  const worked = isJobFailed ? "failed" : "complete";
  const active = begun ? "active" : "pending";
  return [
    {
      name: STAGES.queued,
      position: 2,
      state: isQueued ? "complete" : "pending",
      completedAt: run.queued_at,
    },
    {
      name: STAGES.processing,
      position: 3,
      state: run.processed_at === null ? active : worked,
      startedAt: run.started_at,
      completedAt: run.processed_at,
      attempt: run.attempt,
      note: replica ?? NO_REPLICA,
    },
    {
      name: STAGES.batches,
      position: 4,
      state: active,
      startedAt: run.started_at,
      note: batchesText(run.batches),
    },
    { name: STAGES.ingested, position: 5, state: "pending" },
  ];
}

const isRead = (run: IngestRun): boolean =>
  run.outcome === "completed" || run.outcome === "incomplete";

const lacksStart = (run: IngestRun): boolean =>
  run.started_at === null &&
  (isRead(run) || run.batches > 0 || (run.job_id !== null && run.processed_at === null));

const lacksEnd = (run: IngestRun): boolean => isRead(run) && run.processed_at === null;

function endedStages(run: IngestRun): TimelineStage[] {
  const { outcome, processed_at, ended_at, batches } = run;
  const startedAt = processed_at === null ? null : run.started_at;
  const isWhole = outcome === "completed";
  const partly = batches > 0 ? "incomplete" : "failed";
  const attempts = run.attempt ?? (run.started_at === null ? 0 : 1);
  const made = attempts === 0 ? NO_ATTEMPT : attemptsText(attempts);
  return [
    {
      name: STAGES.queued,
      position: 2,
      state: "complete",
      completedAt: run.queued_at,
      ...(run.queued_at === null && { note: NO_TIME }),
    },
    {
      name: STAGES.processing,
      position: 3,
      state: isRead(run) ? "complete" : "failed",
      startedAt,
      completedAt: isRead(run) ? processed_at : (processed_at ?? ended_at),
      attempt: run.attempt,
      note: lacksEnd(run) ? NO_TIME : lacksStart(run) ? NO_START : made,
    },
    {
      name: STAGES.batches,
      position: 4,
      state: isWhole ? "complete" : partly,
      startedAt,
      completedAt: processed_at ?? ended_at,
      note: batchesText(batches),
    },
    {
      name: STAGES.ingested,
      position: 5,
      state: isWhole ? "complete" : outcome === "incomplete" ? partly : "failed",
      completedAt: ended_at,
    },
  ];
}

function endOf(run: IngestRun): RunEnd | undefined {
  const { outcome, queued_at, ended_at } = run;
  if (outcome === null) return undefined;
  const took = Date.parse(ended_at ?? "") - Date.parse(queued_at ?? "");
  const reason = text(run.error);
  return {
    outcome,
    ...(ended_at !== null && { at: ended_at }),
    ...(took >= 0 && { took }),
    ...(reason !== undefined && { reason }),
  };
}

/**
 * The latest run of an item of type `type`, from `story`, the service's record of its content, and
 * `events`, its item's read. While the record's latest run goes on, the events move it; once the
 * record says that it has ended, they count for nothing but a retry since. In a run that ended in
 * part, Batches committed and Ingested are incomplete; in one that failed or was stopped,
 * Processing and Ingested failed, and Batches committed is incomplete where any was committed. A
 * stage with nothing done before the end failed. Processing and Batches committed always carry a
 * note.
 */
export function runOf(story: IngestStory, events: readonly Received[], type: ItemType): ItemRun {
  const latest = story.runs.at(-1);
  const known = latest ?? emptyRun(0, null);
  const reached = known.ended_at ?? known.queued_at ?? (latest ? null : story.added_at);
  const again = retryAfter(events, story.retries, reached);
  const isTold = again === undefined && known.outcome !== null;
  const from = again ?? known;
  const since = from.queued_at ?? (latest ? null : story.added_at);
  const now: MovedRun = isTold
    ? { run: known, isJobFailed: false }
    : moved(from, events, story.runs, since);
  const { run } = now;
  const end = endOf(run);
  const begun = hasBegun(run) || (!again && story.state === "running");
  const isNews = latest === undefined && run.job_id !== null;
  const added: TimelineStage = {
    name: type === "file" ? STAGES.uploaded : ADDED,
    position: 1,
    state: "complete",
    completedAt: story.added_at,
  };
  return {
    stages: [added, ...(end ? endedStages(run) : activeStages(now, begun))],
    state: end?.outcome ?? (begun ? "running" : "pending"),
    end,
    lacks: isTold && (run.queued_at === null || lacksStart(run) || lacksEnd(run)),
    older: end !== undefined && isBefore(run.ended_at, story.added_at),
    behind: !isTold && (again !== undefined || isNews || end !== undefined),
  };
}

/** Whether `events` tell that the item `item` was deleted. */
export const isDeleted = (events: readonly Received[], item: string): boolean =>
  events.some(({ event }) => event.type === ITEM_DELETED && event.subject === item);
