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
// See ../../../docs/ingest.md
// See ../../../docs/events.md

import type { TimelineStage } from "@standards-lab/web-components/stage-timeline.js";

import { isIngestState } from "./items.ts";
import type { IngestState } from "./items.ts";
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

/** What Processing's note says before an attempt starts. */
export const NO_REPLICA = "No replica yet";

const ITEM_CREATED = "mikoshi.item.created";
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
