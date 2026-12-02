// The item view's reading of an item's ingest from the events an item's read delivers, as the five
// stages sl-stage-timeline shows: Uploaded, at the item's `mikoshi.item.created`; Queued, at its
// job's `bunrei.job.queued`; Processing, the job's latest attempt from its `started` to the job's
// end, failed with Bunrei's error when the job fails or is cancelled; Batches committed, counting
// the content's `mikoshi.content.batch.committed`, active while the job runs and complete at the
// ingest's end; and Ingested, complete at `mikoshi.content.ingested`, failed with the reason a
// `mikoshi.content.ingest.ended` carries. The job is the one the latest `queued` read names, else
// the first job an event names. A stage that a later stage's event shows passed is complete, with no
// time when its own event wasn't read. Processing and Batches committed always carry a note, so a
// note that fills in moves nothing.
// See ../../../docs/ingest.md
// See ../../../docs/events.md

import type { TimelineStage } from "@standards-lab/web-components/stage-timeline.js";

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
  const queued = events.filter(({ event }) => event.type === QUEUED);
  const latest = queued.at(-1);
  if (latest !== undefined) return jobOf(latest);
  for (const received of events) {
    const job = jobOf(received);
    if (job !== undefined) return job;
  }
  return undefined;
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
 * queueing, the job's latest attempt, the batches committed, and the ingest's end, and whether the
 * ingest has ended, by a `mikoshi.content.ingested` or a `mikoshi.content.ingest.ended` of its job.
 */
export function stagesOf(events: readonly Received[], item: string): ItemStages {
  const job = jobIn(events);
  const own = events.filter((received) => job !== undefined && jobOf(received) === job);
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
