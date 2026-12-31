// The fixture's record of what happened to an item's content, a fake of GET /api/items/{id}/ingest:
// the run that the state its ingest had at first implies, unless the relay's events hold that run's
// queueing, then what the events add, as the service's follow writes each to its record. A run is
// opened by a retry, takes the job queued next or, where none is, the one that goes on, with that
// job's start and attempt, and changes no more once it has ended.
// See ../../../../docs/ingest.md

import type { IngestRun, IngestState, IngestStory } from "../../../src/domains/items.ts";
import { INGEST, PROFILE, jobOver } from "./relay.ts";
import type { RelayEvent } from "./relay.ts";

/** Why a run that ended in part did, in the record of an item whose ingest is `incomplete`. */
export const PART_REASON =
  "the committed batches tally 2 batches of 8 chunks, the manifest 3 of 12 chunks";

/** What the record is made of, of the item it is read for. */
export interface Recorded {
  id: string;
  sha256: string;
  created_at: string;
}

const empty = (retry: number, queued_at: string): IngestRun => ({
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

const REASONS: Partial<Record<IngestState, string>> = {
  failed: INGEST.reason,
  incomplete: PART_REASON,
};

function firstRun(item: Recorded, state: IngestState, opened: string): IngestRun[] {
  if (state === "pending") return [];
  const after = (seconds: number) =>
    new Date(Date.parse(item.created_at) + seconds * 1000).toISOString();
  const run = { ...empty(0, after(1)), job_id: jobOver(item.id), attempt: 1 };
  if (state === "running") return [{ ...run, started_at: opened }];
  const batches = state === "failed" ? 0 : 2;
  return [
    {
      ...run,
      started_at: after(2),
      processed_at: after(30),
      ended_at: after(31),
      outcome: state,
      error: REASONS[state] ?? null,
      batches,
      chunks: batches * 4,
    },
  ];
}

const dataOf = ({ data }: RelayEvent) => (data ?? {}) as Record<string, unknown>;

const jobOf = (event: RelayEvent): string => String(dataOf(event).job ?? event.correlationid);

/** The record of `item`, whose ingest was `state` at first and, when that is `running`, started at
 * `opened`, after `events`, the relay's over its content. */
export function storyOf(
  item: Recorded,
  state: IngestState,
  opened: string,
  events: readonly RelayEvent[],
): IngestStory {
  const isTold = events.some(
    (event) => event.type === "bunrei.job.queued" && jobOf(event) === jobOver(item.id),
  );
  const runs = isTold ? [] : firstRun(item, state, opened);
  const processed = new Map<string, string>();
  for (const event of events) {
    const latest = runs.at(-1);
    const data = dataOf(event);
    if (event.type === "mikoshi.content.ingest.retried") {
      if (latest?.outcome && latest.outcome !== "completed") {
        runs.push(empty(Number(data.retries), event.time));
      }
      continue;
    }
    const job = jobOf(event);
    if (!latest) {
      if (event.type === "bunrei.job.queued") runs.push({ ...empty(0, event.time), job_id: job });
      continue;
    }
    if (latest.outcome) continue;
    if (latest.job_id === null) {
      const same = runs.findLast(({ job_id }) => job_id === job);
      latest.job_id = job;
      latest.started_at = same?.started_at ?? null;
      latest.attempt = same?.attempt ?? null;
      latest.batches = same?.batches ?? 0;
      latest.chunks = same?.chunks ?? 0;
    }
    if (latest.job_id !== job) continue;
    switch (event.type) {
      case "bunrei.job.started":
        latest.started_at ??= event.time;
        latest.attempt = Number(data.attempt);
        break;
      case "bunrei.job.completed":
      case "bunrei.job.failed":
        processed.set(job, event.time);
        break;
      case "mikoshi.content.batch.committed":
        latest.batches += 1;
        latest.chunks += Number(data.chunks);
        break;
      case "mikoshi.content.ingested":
      case "mikoshi.content.ingest.ended":
        latest.processed_at = processed.get(job) ?? null;
        latest.ended_at = event.time;
        latest.outcome = (data.outcome as IngestState | undefined) ?? "completed";
        latest.error = (data.error as string | undefined) ?? null;
        break;
    }
  }
  const last = runs.at(-1);
  return {
    sha256: item.sha256,
    profile: PROFILE,
    added_at: item.created_at,
    state: last ? (last.outcome ?? (last.started_at ? "running" : "pending")) : null,
    retries: last?.retry ?? 0,
    runs,
  };
}
