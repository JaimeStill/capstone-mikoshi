// The signal-flow view's reading of the events the relay delivers: which ingest jobs they hold,
// each job's latency waterfall, and the pressure on the jobs' queue, as pure functions of the
// events read, each with the moment it arrived, and the uploads this browser started. A job is
// Bunrei's: its events carry its id as their `correlationid`, and Mikoshi's content events name it
// as their data's `job`. A job's content is the SHA-256 its `queued` or a content event names, and
// the item created over that content, by `mikoshi.item.created`, names its file where `queued`
// doesn't. Only what was read is shown: a job that began before the read shows from its first event
// read.
// See ../../../docs/events.md
// See ../../../docs/ingest.md

import type { WaterfallLane, WaterfallSpan } from "../components/waterfall-axis.ts";
import { durationText, timeOf } from "../components/waterfall-axis.ts";
import type { Received } from "../sdk/event-feed.ts";

export type { Received } from "../sdk/event-feed.ts";

/** An upload this browser started: when it started, in epoch milliseconds, its file's name, and,
 * once it completed, its item's id and its content's SHA-256. */
export interface UploadStart {
  started: number;
  name: string;
  item?: string;
  sha256?: string;
}

/** A job the events hold: its id, its file's name, its content's SHA-256 when an event names it,
 * and `start`, the epoch milliseconds of its earliest event read. */
export interface Job {
  id: string;
  name: string;
  sha256?: string;
  start: number;
}

/** A job's waterfall: its axis's origin, an RFC 3339 instant, and its lanes. */
export interface JobWaterfall {
  origin: string;
  lanes: WaterfallLane[];
}

/** A retry the job events show: a `started` of an attempt after the first, or an
 * `attempt.failed`, with the replica that ran the attempt when its `started` was read. */
export interface Retry {
  job: string;
  attempt: number;
  failed: boolean;
  replica?: string;
  at: number;
}

/** The pressure on the jobs: how many are queued and not yet started, the oldest of them, how
 * long it has waited, in milliseconds, and the retries, newest first. */
export interface Pressure {
  queued: number;
  oldest?: { job: string; name: string; wait: number };
  retries: Retry[];
}

/** The lanes' keys, in the order shown. */
export const LANES = {
  upload: "upload",
  queue: "queue",
  docproc: "docproc",
  docinfer: "docinfer",
  model: "model calls",
  batch: "batch commit",
  relay: "relay to browser",
} as const;

const JOB_PREFIX = "bunrei.job.";
const CONTENT_PREFIX = "mikoshi.content.";
const ITEM_CREATED = "mikoshi.item.created";
const QUEUED = "bunrei.job.queued";
const STARTED = "bunrei.job.started";
const ATTEMPT_FAILED = "bunrei.job.attempt.failed";
const INFERENCE = "bunrei.job.inference";
const BATCH = "bunrei.job.batch";
const COMMITTED = "mikoshi.content.batch.committed";
const ENDS = new Set(["bunrei.job.completed", "bunrei.job.failed", "bunrei.job.cancelled"]);

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

const count = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

const at = (ms: number): string => new Date(ms).toISOString();

const timeIn = ({ event }: Received): number | null => timeOf(event.time);

/** The id of the job event `received` belongs to, or undefined for an event of no job. */
export function jobOf({ event }: Received): string | undefined {
  if (event.type.startsWith(JOB_PREFIX)) return text(event.extensions?.correlationid);
  if (event.type.startsWith(CONTENT_PREFIX)) {
    return text(record(event.data).job) ?? text(event.extensions?.correlationid);
  }
  return undefined;
}

function contentOf({ event }: Received): string | undefined {
  if (event.type === QUEUED) return text(record(event.data).sha256);
  if (event.type.startsWith(CONTENT_PREFIX)) {
    return text(record(event.data).sha256) ?? text(event.subject);
  }
  return undefined;
}

const short = (id: string): string => id.slice(0, 8);

function byJob(events: readonly Received[]): Map<string, Received[]> {
  const jobs = new Map<string, Received[]>();
  for (const received of events) {
    const job = jobOf(received);
    if (job === undefined) continue;
    const own = jobs.get(job);
    if (own) own.push(received);
    else jobs.set(job, [received]);
  }
  return jobs;
}

function created(events: readonly Received[], sha256: string | undefined): Received | undefined {
  if (sha256 === undefined) return undefined;
  return events.find(
    ({ event }) => event.type === ITEM_CREATED && record(event.data).sha256 === sha256,
  );
}

/** The jobs `events` hold, the latest to start first: each named by its `queued`'s file name, else
 * the name of the item created over its content, else the name of this browser's upload of that
 * content in `uploads`, else its content's SHA-256's first twelve digits, else its id's first
 * eight. A job with no event that has a time is left out. */
export function jobsOf(events: readonly Received[], uploads: readonly UploadStart[] = []): Job[] {
  const jobs: Job[] = [];
  for (const [id, own] of byJob(events)) {
    const times = own.map(timeIn).filter((ms): ms is number => ms !== null);
    if (times.length === 0) continue;
    const sha256 = own.map(contentOf).find((sha) => sha !== undefined);
    const queued = own.find(({ event }) => event.type === QUEUED);
    const item = created(events, sha256);
    const name =
      text(record(queued?.event.data).name) ??
      text(record(item?.event.data).name) ??
      uploads.find((upload) => sha256 !== undefined && upload.sha256 === sha256)?.name ??
      (sha256 === undefined ? `job ${short(id)}` : `content ${sha256.slice(0, 12)}`);
    jobs.push({ id, name, start: Math.min(...times), ...(sha256 !== undefined && { sha256 }) });
  }
  return jobs.sort((a, b) => b.start - a.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** What a job's option in the job select says: its file's name and when it started, by `time`. */
export function jobOption(job: Job, time: (ms: number) => string): string {
  return `${job.name} · ${time(job.start)}`;
}

/** The value at fraction `q` of `values`, by nearest rank, or undefined for none. */
export function percentile(values: readonly number[], q: number): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(q * sorted.length)));
  return sorted[rank - 1];
}

const latency = (received: Received): number | null => {
  const sent = timeIn(received);
  return sent === null ? null : Math.max(0, received.received - sent);
};

const spanOf = (times: readonly number[]): WaterfallSpan[] =>
  times.length === 0 ? [] : [{ start: at(Math.min(...times)), end: at(Math.max(...times)) }];

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const layerTimes = (own: readonly Received[], layer: string): number[] =>
  own
    .filter(({ event }) => event.extensions?.layer === layer)
    .map(timeIn)
    .filter((ms): ms is number => ms !== null);

function uploadLane(
  events: readonly Received[],
  sha256: string | undefined,
  uploads: readonly UploadStart[],
): WaterfallLane | undefined {
  if (sha256 === undefined) return undefined;
  for (const upload of uploads) {
    if (upload.item === undefined) continue;
    const item = events.find(
      ({ event }) =>
        event.type === ITEM_CREATED &&
        event.subject === upload.item &&
        record(event.data).sha256 === sha256,
    );
    const end = item ? timeIn(item) : null;
    if (end === null) continue;
    return {
      key: LANES.upload,
      label: LANES.upload,
      spans: [{ start: at(upload.started), end: at(Math.max(end, upload.started)) }],
    };
  }
  return undefined;
}

function queueLane(own: readonly Received[]): WaterfallLane {
  const queued = own.find(({ event }) => event.type === QUEUED);
  const from = queued ? timeIn(queued) : null;
  const lane: WaterfallLane = { key: LANES.queue, label: LANES.queue, spans: [] };
  if (from === null) return lane;
  const started = own.find(({ event }) => event.type === STARTED);
  const to = started ? timeIn(started) : null;
  const ended = own.some(({ event }) => ENDS.has(event.type));
  if (to !== null) lane.spans = [{ start: at(from), end: at(to) }];
  else if (!ended) lane.spans = [{ start: at(from) }];
  return lane;
}

function modelLane(own: readonly Received[]): WaterfallLane {
  const spans: WaterfallSpan[] = [];
  let total = 0;
  for (const received of own) {
    if (received.event.type !== INFERENCE) continue;
    const end = timeIn(received);
    const took = count(record(received.event.data).took_ms);
    if (end === null || took === undefined) continue;
    total += took;
    spans.push({ start: at(end - took), end: at(end) });
  }
  return {
    key: LANES.model,
    label: LANES.model,
    spans,
    summary:
      spans.length === 0
        ? ""
        : `${plural(spans.length, "call", "calls")}, ${durationText(total)} total`,
  };
}

function batchLane(own: readonly Received[]): WaterfallLane {
  const spans: WaterfallSpan[] = [];
  const marks: { at: string }[] = [];
  const took: number[] = [];
  const commits = own.filter(({ event }) => event.type === COMMITTED);
  for (const batch of own) {
    if (batch.event.type !== BATCH) continue;
    const from = timeIn(batch);
    if (from === null) continue;
    const sequence = Number(batch.event.extensions?.jobsequence);
    const commit = commits.find(({ event }) => Number(record(event.data).sequence) === sequence);
    const to = commit ? timeIn(commit) : null;
    if (Number.isFinite(sequence) && to !== null && to >= from) {
      spans.push({ start: at(from), end: at(to) });
      took.push(to - from);
    } else {
      marks.push({ at: at(from) });
    }
  }
  const average = took.length === 0 ? undefined : took.reduce((a, b) => a + b, 0) / took.length;
  return {
    key: LANES.batch,
    label: LANES.batch,
    spans,
    marks,
    summary: average === undefined ? "" : `avg ${durationText(Math.round(average))}`,
  };
}

function relayLane(own: readonly Received[], events: readonly Received[]): WaterfallLane {
  const spans: WaterfallSpan[] = [];
  for (const received of own) {
    const sent = timeIn(received);
    if (sent === null) continue;
    spans.push({ start: at(sent), end: at(Math.max(sent, received.received)) });
  }
  const latencies = events.map(latency).filter((ms): ms is number => ms !== null);
  const p50 = percentile(latencies, 0.5);
  const p95 = percentile(latencies, 0.95);
  return {
    key: LANES.relay,
    label: LANES.relay,
    spans,
    summary:
      p50 === undefined || p95 === undefined
        ? ""
        : `p50 ${durationText(p50)}, p95 ${durationText(p95)}`,
  };
}

/**
 * The waterfall of job `job` over `events`, each lane's times RFC 3339 instants: upload, from the
 * start of this browser's upload in `uploads` whose item `mikoshi.item.created` names, by its id or
 * its content, to that event, shown only for such an upload; queue, from `queued` to the first
 * `started`, open while neither has come nor the job ended; docproc and docinfer, the span of the
 * events their `layer` names; model calls, each inference's `took_ms` as a span ending at its
 * event, summed up as its count and total; batch commit, each Bunrei `batch` to the
 * `mikoshi.content.batch.committed` of its `jobsequence`, a mark where none was read, summed up as
 * the commits' average; and relay to browser, each of the job's events from its time to its
 * receipt, summed up as the p50 and p95 of every event read. The origin is the earliest time a
 * lane holds. Undefined for a job the events don't hold.
 */
export function jobWaterfall(
  job: string,
  events: readonly Received[],
  uploads: readonly UploadStart[] = [],
): JobWaterfall | undefined {
  const own = byJob(events).get(job);
  if (own === undefined) return undefined;
  const sha256 = own.map(contentOf).find((sha) => sha !== undefined);
  const item = created(events, sha256);
  const upload = uploadLane(events, sha256, uploads);
  const lanes: WaterfallLane[] = [
    ...(upload ? [upload] : []),
    queueLane(own),
    { key: LANES.docproc, label: LANES.docproc, spans: spanOf(layerTimes(own, "docproc")) },
    { key: LANES.docinfer, label: LANES.docinfer, spans: spanOf(layerTimes(own, "docinfer")) },
    modelLane(own),
    batchLane(own),
    relayLane(item ? [item, ...own] : own, events),
  ];
  const times = lanes.flatMap((lane) => [
    ...(lane.spans ?? []).map((span) => Date.parse(span.start)),
    ...(lane.marks ?? []).map((mark) => Date.parse(mark.at)),
  ]);
  if (times.length === 0) return undefined;
  return { origin: at(Math.min(...times)), lanes };
}

/** The pressure the job events in `events` show at `now`, epoch milliseconds: the jobs queued and
 * neither started nor ended, the oldest named as `jobsOf` names it with how long it has waited,
 * and each retry, newest first. */
export function pressureOf(
  events: readonly Received[],
  now: number,
  uploads: readonly UploadStart[] = [],
): Pressure {
  const names = new Map(jobsOf(events, uploads).map((job) => [job.id, job.name]));
  let queued = 0;
  let oldest: Pressure["oldest"];
  const retries: Retry[] = [];
  for (const [job, own] of byJob(events)) {
    const queuedAt = own.find(({ event }) => event.type === QUEUED);
    const since = queuedAt ? timeIn(queuedAt) : null;
    const waiting = !own.some(({ event }) => event.type === STARTED || ENDS.has(event.type));
    if (since !== null && waiting) {
      queued += 1;
      const wait = Math.max(0, now - since);
      if (oldest === undefined || wait > oldest.wait) {
        oldest = { job, name: names.get(job) ?? `job ${short(job)}`, wait };
      }
    }
    const replicas = new Map<number, string>();
    for (const received of own) {
      const { type, data } = received.event;
      const attempt = count(record(data).attempt);
      const time = timeIn(received);
      if (attempt === undefined || time === null) continue;
      if (type === STARTED) {
        const replica = text(record(data).replica);
        if (replica !== undefined) replicas.set(attempt, replica);
        if (attempt > 1) {
          retries.push({
            job,
            attempt,
            failed: false,
            at: time,
            ...(replica !== undefined && { replica }),
          });
        }
      } else if (type === ATTEMPT_FAILED) {
        const replica = replicas.get(attempt);
        retries.push({
          job,
          attempt,
          failed: true,
          at: time,
          ...(replica !== undefined && { replica }),
        });
      }
    }
  }
  retries.sort((a, b) => b.at - a.at);
  return { queued, retries, ...(oldest && { oldest }) };
}

/** What the queue's pressure says: none waiting, or how many jobs wait and the oldest's name and
 * wait. */
export function queueText({ queued, oldest }: Pressure): string {
  if (queued === 0 || oldest === undefined) return "Queue: no job waiting";
  return `Queue: ${plural(queued, "job", "jobs")} waiting, oldest ${oldest.name} for ${durationText(
    Math.floor(oldest.wait / 1000) * 1000,
  )}`;
}

/** What a retry says: its attempt, whether it failed, and the replica that ran it. */
export function retryText({ attempt, failed, replica }: Retry): string {
  const on = replica === undefined ? "" : ` on ${replica}`;
  return failed ? `attempt ${attempt} failed${on}` : `attempt ${attempt}${on}`;
}

/** What the retries' pressure says: none, or how many and each, newest first. */
export function retriesText({ retries }: Pressure): string {
  if (retries.length === 0) return "Retries: none";
  return `Retries: ${retries.length}: ${retries.map(retryText).join(", ")}`;
}
