// The fixture's event relay, a fake of GET /api/events: the events Mikoshi's stream and Bunrei's
// job stream hold, merged into one log in the order they are appended, each a CloudEvents JSON
// document with its extensions at its top level, `layer` among them, and Bunrei's job events
// carrying the job's id as `correlationid`; beside the log, the items it knows created, which
// `itemsOver` reads by their content, as the items read by content does. An event's cursor is its
// place in the log, from 1. A read starts at the oldest event, or, with `start=end`, after the
// last, or, with a Last-Event-ID, after that cursor, which must be one the log gave out; it sends
// each event as an SSE event of its `id:` and its `data:`, with no `event:`, then waits for the
// next one appended, until its client goes. With `item`, a read carries only that item's events:
// Mikoshi's whose subject is the item or its content's SHA-256, and Bunrei's of the jobs over that
// content, as a `queued` or a content event names it. The log starts holding EARLIER's job begun
// before any read: queued, started, and a part, over an item, EARLIER.item, created before the
// log's first event, so no read holds its creation. Each read that opens at the end with no run
// going appends the scripted run, RUN_LENGTH events, an event every STEP ms, its times the moments
// each is appended: RUN.waiting's job is queued, and never starts; EARLIER's job goes on to its
// end; an item, RUN.item, is created and its job queued; its first attempt starts on
// RUN.replicas.first, runs docproc and docinfer, its inferences carrying `took_ms`, and commits a
// batch; then, as after a killed replica, its second attempt starts on RUN.replicas.second, commits
// another batch, and completes, and its content is ingested. A busy relay's run goes on with
// BUSY_LENGTH events of BUSY's jobs, BUSY.jobs more, each queued, run, and completed, the last
// named past 120 characters and retried BUSY.retries times across the two replicas, so the log
// holds more than two hundred events. Each item an upload creates appends its own
// `mikoshi.item.created` as the upload completes, and then its job's run. An ingesting item's run,
// which api.ts asks for as the item's first read opens, appends its history at once, its
// `mikoshi.item.created` at its creation, its job queued a second later, and, for a running item,
// its first attempt started, then plays the rest, an event every ITEM_STEP ms, waiting once its
// last attempt has started until the relay's hold, if any, settles. A run that completes commits a
// batch on each attempt, INGEST.attempts of them, each on the next of INGEST.replicas, then
// completes and is ingested; one that fails commits a batch on its first attempt, fails it and its
// second, each with INGEST.reason, then fails the job and ends the ingest `failed` with it. A retry
// of an item's ingest appends its `mikoshi.content.ingest.retried` at once, then plays its retry
// run under a job of its own, an event every ITEM_STEP ms, from its queueing: a run that completes
// commits a batch on its one attempt, completes, and is ingested; one that fails commits a batch on
// its first attempt and fails each of INGEST.attempts with INGEST.reason, then fails the job and
// ends the ingest `failed`. A retry that follows the item's job again plays, under that job, its
// next part, an inference, a committed batch, its completion, and the ingest, with no queueing and
// no start. An item's delete appends its `mikoshi.item.deleted`, which its open reads carry. The
// job that first read an item's content has an id made from the item's. A long relay's runs take
// INGEST.long's replicas, named past 180 characters, its attempts, three, and its reason, past 300
// characters.
// See ../../../../docs/events.md
// See ../../../../docs/ingest.md

import { randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";

/** An event as the relay sends it: a CloudEvents JSON document, its extensions at its top level. */
export type RelayEvent = Record<string, unknown> & {
  id: string;
  type: string;
  source: string;
  time: string;
};

/** One SSE event of a read: its cursor and its document. */
export interface RelayDelivery {
  id: string;
  data: RelayEvent;
}

/** The milliseconds between two of a run's events. */
export const STEP = 30;

/** The milliseconds between two of a busy run's events. */
export const BUSY_STEP = 2;

/** The job begun before any read, its file's name, its content, and the id of the item over that
 * content, created before the log's first event. */
export const EARLIER = {
  job: "019adf00-0000-7000-8000-00000000e001",
  name: "intercept-log-0412.txt",
  sha256: "e".repeat(64),
  item: "019adf00-0000-7000-8000-00000000e0c1",
};

/** The scripted run: its item, its file's name, the replicas its attempts run on, and the job
 * queued and never started. */
export const RUN = {
  item: { name: "ghost-tape-3.ogg", media_type: "audio/ogg" },
  replicas: { first: "bunrei-7f9c4d-a1", second: "bunrei-7f9c4d-b2" },
  waiting: { name: "vlf-channel-notes.pdf", media_type: "application/pdf" },
};

/** A busy relay's jobs past the scripted run's: how many, the last one's name, and how many times
 * it is retried. */
export const BUSY = {
  jobs: 38,
  name: `${"signals-collection-cell-overnight-intercept-transcript-".repeat(3)}final.ogg`,
  retries: 6,
};

/** The milliseconds between two of an ingesting item's run's events. */
export const ITEM_STEP = 100;

const LONG_REPLICA = "bunrei-ingest-workers-europe-west4-preemptible-pool-7f9c4d8b6a-".repeat(3);

/** An ingesting item's run: the replicas its attempts run on, in turn, how many attempts a run
 * that completes makes, and the reason a run that fails fails with; a long relay's in `long`. */
export const INGEST = {
  replicas: [RUN.replicas.first, RUN.replicas.second],
  attempts: 2,
  reason: "docproc: the document's cross-reference table is damaged",
  long: {
    replicas: ["x9k2", "m4q7", "z1w8"].map((tail) => `${LONG_REPLICA}${tail}`),
    attempts: 3,
    reason: `docproc: ${"the document's cross-reference table points past the end of the file, ".repeat(4)}and no repair recovered page one`,
  },
};

/** How an ingesting item's run ends. */
export type IngestOutcome = "completed" | "failed";

/** The item an upload created, as the relay's `mikoshi.item.created` carries it. */
export interface CreatedItem {
  id: string;
  type: string;
  name: string;
  media_type: string;
  sha256: string;
  size: number;
  route: string;
  kind: string | null;
  duration: number | null;
}

/** The id of the job that first read the content of the item with id `item`. */
export const jobOver = (item: string): string => `019adf01${item.slice(8)}`;

type Draft = Record<string, unknown> & { type: string; source: string };

/** The processing profile the relay's ingests run under. */
export const PROFILE = "mikoshi-ingest-v3";

/** A retry's data, as its `mikoshi.content.ingest.retried` carries it and the retry route answers
 * it. */
export interface RetriedData {
  sha256: string;
  profile: string;
  state: "pending";
  retries: number;
}

const mikoshi = (type: string, subject: string, data: unknown, job?: string): Draft => ({
  type,
  source: "mikoshi",
  subject,
  datacontenttype: "application/json",
  data,
  layer: "mikoshi",
  ...(job !== undefined && { correlationid: job }),
});

const LAYERS: Record<string, string> = {
  part: "docproc",
  output: "docproc",
  warning: "docproc",
  inference: "docinfer",
  batch: "docinfer",
  checkpoint: "docinfer",
};

const bunrei = (job: string, name: string, data: unknown, extensions = {}): Draft => ({
  type: `bunrei.job.${name}`,
  source: "bunrei",
  subject: job,
  datacontenttype: "application/json",
  data,
  layer: LAYERS[name] ?? "bunrei",
  correlationid: job,
  ...extensions,
});

const hex = (): string => randomBytes(32).toString("hex");

interface Content {
  job: string;
  name: string;
  sha256: string;
}

const queued = ({ job, name, sha256 }: Content, media_type = "audio/ogg") =>
  bunrei(job, "queued", { profile: PROFILE, name, media_type, size: 4096, sha256 });

const started = ({ job }: Content, attempt: number, replica: string) =>
  bunrei(job, "started", { attempt, replica, profile: { name: PROFILE } });

const part = ({ job }: Content, index: number) =>
  bunrei(job, "part", { part: { id: `p${index}`, depth: index === 0 ? 0 : 1 } });

const inference = ({ job }: Content, took: number) =>
  bunrei(job, "inference", { outcome: "complete", took_ms: took });

const batch = ({ job }: Content, sequence: number) =>
  bunrei(
    job,
    "batch",
    { chunks: [] },
    {
      jobsequence: sequence,
      batchdigest: "d".repeat(64),
      batchchunks: 4,
    },
  );

const committed = ({ job, sha256 }: Content, sequence: number) =>
  mikoshi(
    "mikoshi.content.batch.committed",
    sha256,
    { sha256, profile: PROFILE, job, sequence, digest: "d".repeat(64), chunks: 4 },
    job,
  );

const attemptFailed = ({ job }: Content, attempt: number, error: string) =>
  bunrei(job, "attempt.failed", { attempt, error });

const failed = ({ job }: Content, attempt: number, error: string) =>
  bunrei(job, "failed", { attempt, error });

const ended = ({ job, sha256 }: Content, error: string) =>
  mikoshi(
    "mikoshi.content.ingest.ended",
    sha256,
    { sha256, profile: PROFILE, job, outcome: "failed", error },
    job,
  );

const completed = ({ job }: Content, batches: number) =>
  bunrei(job, "completed", { batches, chunks: batches * 4, digest: "c".repeat(64), attempts: [] });

const ingested = ({ job, sha256 }: Content) =>
  mikoshi(
    "mikoshi.content.ingested",
    sha256,
    { sha256, profile: PROFILE, job, duration: 312 },
    job,
  );

const retried = (data: RetriedData) =>
  mikoshi("mikoshi.content.ingest.retried", data.sha256, data, randomUUID());

const itemCreated = (item: CreatedItem) => mikoshi("mikoshi.item.created", item.id, item);

const earlier: Content = { job: EARLIER.job, name: EARLIER.name, sha256: EARLIER.sha256 };

const fullRun = (content: Content): Draft[] => [
  started(content, 1, RUN.replicas.first),
  part(content, 0),
  bunrei(content.job, "output", { part: "p0", kind: "media" }),
  inference(content, 20),
  inference(content, 15),
  batch(content, 6),
  committed(content, 6),
  started(content, 2, RUN.replicas.second),
  part(content, 1),
  inference(content, 18),
  batch(content, 10),
  committed(content, 10),
  completed(content, 2),
  ingested(content),
];

const shortRun = (content: Content): Draft[] => [
  queued(content),
  started(content, 1, RUN.replicas.first),
  part(content, 0),
  inference(content, 12),
  batch(content, 4),
  committed(content, 4),
  completed(content, 1),
  ingested(content),
];

function busyRun(): Draft[] {
  const drafts: Draft[] = [];
  for (let n = 0; n < BUSY.jobs - 1; n += 1) {
    drafts.push(...shortRun({ job: randomUUID(), name: `vlf-sweep-${n + 1}.ogg`, sha256: hex() }));
  }
  const last: Content = { job: randomUUID(), name: BUSY.name, sha256: hex() };
  drafts.push(queued(last));
  const replicas = [RUN.replicas.first, RUN.replicas.second];
  for (let attempt = 1; attempt <= BUSY.retries; attempt += 1) {
    drafts.push(started(last, attempt, replicas[(attempt - 1) % 2]), part(last, attempt));
    drafts.push(inference(last, 10 + attempt), batch(last, attempt * 3));
    drafts.push(committed(last, attempt * 3));
    drafts.push(bunrei(last.job, "attempt.failed", { attempt, error: "replica lost" }));
  }
  drafts.push(started(last, BUSY.retries + 1, RUN.replicas.first), inference(last, 9));
  drafts.push(completed(last, BUSY.retries), ingested(last));
  return drafts;
}

function scripted(): { item: CreatedItem; drafts: Draft[] } {
  const sha256 = hex();
  const item: CreatedItem = {
    id: randomUUID(),
    type: "file",
    name: RUN.item.name,
    media_type: RUN.item.media_type,
    sha256,
    size: 4096,
    route: "audio",
    kind: null,
    duration: null,
  };
  const main: Content = { job: randomUUID(), name: item.name, sha256 };
  const waiting: Content = { job: randomUUID(), name: RUN.waiting.name, sha256: hex() };
  const [first, ...rest] = fullRun(main);
  const drafts = [
    queued(waiting, RUN.waiting.media_type),
    inference(earlier, 12),
    itemCreated(item),
    queued(main),
    first,
    batch(earlier, 3),
    committed(earlier, 3),
    completed(earlier, 1),
    ingested(earlier),
    ...rest,
  ];
  return { item, drafts };
}

/** How many events the scripted run appends. */
export const RUN_LENGTH = scripted().drafts.length;

/** How many events a busy relay appends after the scripted run's. */
export const BUSY_LENGTH = busyRun().length;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** The relay's log over `contentOf`, which finds an item's content's SHA-256 by its id; `busy`
 * runs BUSY's jobs after each scripted run, `long` plays INGEST.long's ingesting runs, and each
 * ingesting run, once its last attempt has started, waits on `hold` before it goes on. */
export class Relay {
  readonly #log: RelayEvent[] = [];
  readonly #waiting = new Set<() => void>();
  readonly #jobs = new Map<string, string>();
  readonly #items = new Map<string, string>();
  readonly #created: CreatedItem[] = [];
  readonly #contentOf: (item: string) => string | undefined;
  readonly #busy: boolean;
  readonly #long: boolean;
  readonly #hold: Promise<unknown> | undefined;
  readonly #ingesting = new Set<string>();
  /** When the relay was made, which is when a running item's job started. */
  readonly opened = new Date().toISOString();
  #running = false;

  constructor(
    contentOf: (item: string) => string | undefined,
    busy = false,
    long = false,
    hold?: Promise<unknown>,
  ) {
    this.#contentOf = contentOf;
    this.#busy = busy;
    this.#long = long;
    this.#hold = hold;
    this.#created.push({
      id: EARLIER.item,
      type: "file",
      name: EARLIER.name,
      media_type: "text/plain",
      sha256: EARLIER.sha256,
      size: 4096,
      route: "text",
      kind: null,
      duration: null,
    });
    const at = Date.now() - 60_000;
    [
      queued(earlier, "text/plain"),
      started(earlier, 1, RUN.replicas.first),
      part(earlier, 0),
    ].forEach((draft, index) => this.#append(draft, new Date(at + index * 1000).toISOString()));
  }

  /** The events the log holds. */
  get size(): number {
    return this.#log.length;
  }

  /** The content of the item with id `id`, the relay's own items among them. */
  contentOf(id: string): string | undefined {
    return this.#items.get(id) ?? this.#contentOf(id);
  }

  /** The items the relay knows created over the content whose SHA-256 is `sha256`, the earliest
   * first. */
  itemsOver(sha256: string): CreatedItem[] {
    return this.#created.filter((item) => item.sha256 === sha256);
  }

  /** Appends the deletion of the item with id `id` now. */
  deleted(id: string): void {
    this.#append(mikoshi("mikoshi.item.deleted", id, { id }));
  }

  /** The events the log holds over the content whose SHA-256 is `sha256`, the oldest first. */
  over(sha256: string): RelayEvent[] {
    return this.#log.filter((event) => this.#ofItem(event, "", sha256));
  }

  /** Appends `item`'s creation now, then its job's run. */
  uploaded(item: CreatedItem): void {
    this.#created.push(item);
    this.#append(itemCreated(item));
    void this.#play(shortRun({ job: randomUUID(), name: item.name, sha256: item.sha256 }), STEP);
  }

  /** Plays `item`'s ingesting run, once, ending as `outcome` says, its history from `running`'s
   * state: started when true, queued when false. `changed` hears each state the item's ingest
   * moves to. */
  ingest(
    item: CreatedItem & { created_at: string },
    running: boolean,
    outcome: IngestOutcome,
    changed: (state: string) => void,
  ): void {
    if (this.#ingesting.has(item.id)) return;
    this.#ingesting.add(item.id);
    const { created_at, ...created } = item;
    this.#created.push(created);
    const { replicas, attempts, reason } = this.#long ? INGEST.long : INGEST;
    const content: Content = { job: jobOver(item.id), name: item.name, sha256: item.sha256 };
    const at = Date.parse(created_at);
    this.#append(itemCreated(created), new Date(at).toISOString());
    this.#append(queued(content, item.media_type), new Date(at + 1000).toISOString());
    const first = started(content, 1, replicas[0]);
    if (running) this.#append(first, this.opened);
    const rest: Draft[] =
      outcome === "completed"
        ? [
            ...Array.from({ length: attempts }, (_, n) => [
              ...(n === 0 ? [] : [started(content, n + 1, replicas[n % replicas.length])]),
              part(content, n),
              inference(content, 14 + n),
              batch(content, (n + 1) * 4),
              committed(content, (n + 1) * 4),
            ]).flat(),
            completed(content, attempts),
            ingested(content),
          ]
        : [
            part(content, 0),
            batch(content, 4),
            committed(content, 4),
            attemptFailed(content, 1, reason),
            started(content, 2, replicas[1 % replicas.length]),
            attemptFailed(content, 2, reason),
            failed(content, 2, reason),
            ended(content, reason),
          ];
    void (async () => {
      if (!running) {
        await this.#play([first], ITEM_STEP);
        changed("running");
      }
      const held = rest.findLastIndex((draft) => draft.type === first.type) + 1;
      await this.#play(rest.slice(0, held), ITEM_STEP);
      await this.#hold;
      await this.#play(rest.slice(held), ITEM_STEP);
      changed(outcome);
    })();
  }

  /** Appends the `retries`-th retry of `item`'s ingest now, then plays its retry run, ending as
   * `outcome` says, and answers the retry's data. With `follows`, the run follows the job the
   * log last holds over `item`'s content again, with no queueing and no start, and completes.
   * `changed` hears each state the item's ingest moves to. */
  retry(
    item: CreatedItem,
    retries: number,
    outcome: IngestOutcome,
    changed: (state: string) => void,
    follows = false,
  ): RetriedData {
    if (!this.#created.some(({ id }) => id === item.id)) this.#created.push(item);
    const data: RetriedData = { sha256: item.sha256, profile: PROFILE, state: "pending", retries };
    this.#append(retried(data));
    const { replicas, attempts, reason } = this.#long ? INGEST.long : INGEST;
    if (follows) {
      const job = [...this.#jobs].findLast(([, sha256]) => sha256 === item.sha256)?.[0];
      const content: Content = {
        job: job ?? jobOver(item.id),
        name: item.name,
        sha256: item.sha256,
      };
      void (async () => {
        await this.#play([part(content, 1)], ITEM_STEP);
        changed("running");
        await this.#play(
          [
            inference(content, 15),
            batch(content, 8),
            committed(content, 8),
            completed(content, 1),
            ingested(content),
          ],
          ITEM_STEP,
        );
        changed("completed");
      })();
      return data;
    }
    const content: Content = { job: randomUUID(), name: item.name, sha256: item.sha256 };
    const first = started(content, 1, replicas[0]);
    const run: Draft[] =
      outcome === "completed"
        ? [
            first,
            part(content, 0),
            inference(content, 14),
            batch(content, 4),
            committed(content, 4),
            completed(content, 1),
            ingested(content),
          ]
        : [
            ...Array.from({ length: attempts }, (_, n) => [
              n === 0 ? first : started(content, n + 1, replicas[n % replicas.length]),
              part(content, n),
              ...(n === 0 ? [batch(content, 4), committed(content, 4)] : []),
              attemptFailed(content, n + 1, reason),
            ]).flat(),
            failed(content, attempts, reason),
            ended(content, reason),
          ];
    void (async () => {
      await this.#play([queued(content, item.media_type), first], ITEM_STEP);
      changed("running");
      await this.#play(run.slice(1), ITEM_STEP);
      changed(outcome);
    })();
    return data;
  }

  /** Starts the scripted run unless one is going. */
  run(): void {
    if (this.#running) return;
    this.#running = true;
    const { item, drafts } = scripted();
    this.#items.set(item.id, item.sha256);
    this.#created.push(item);
    void this.#play(drafts, STEP).then(async () => {
      if (this.#busy) await this.#play(busyRun(), BUSY_STEP);
      this.#running = false;
    });
  }

  async #play(drafts: readonly Draft[], step: number): Promise<void> {
    for (const draft of drafts) {
      await new Promise((resolve) => setTimeout(resolve, step));
      this.#append(draft);
    }
  }

  #append(draft: Draft, time = new Date().toISOString()): void {
    const event: RelayEvent = { specversion: "1.0", id: randomUUID(), time, ...draft };
    const data = isRecord(event.data) ? event.data : {};
    if (event.type === "bunrei.job.queued" && typeof data.sha256 === "string") {
      this.#jobs.set(String(event.correlationid), data.sha256);
    }
    if (event.type.startsWith("mikoshi.content.") && typeof data.job === "string") {
      this.#jobs.set(data.job, String(data.sha256));
    }
    this.#log.push(event);
    for (const wake of this.#waiting) wake();
    this.#waiting.clear();
  }

  #ofItem(event: RelayEvent, item: string, sha256: string | undefined): boolean {
    if (event.type.startsWith("bunrei.job.")) {
      return sha256 !== undefined && this.#jobs.get(String(event.correlationid)) === sha256;
    }
    return event.subject === item || (sha256 !== undefined && event.subject === sha256);
  }

  /** A read from cursor `from`, the events after it, of the item with id `item` alone when given,
   * of `types` alone when any are given, until `request`'s client goes. */
  async *read(
    from: number,
    request: IncomingMessage,
    item?: string,
    types: readonly string[] = [],
  ): AsyncGenerator<RelayDelivery> {
    let gone = false;
    let wake = () => {};
    const close = () => {
      gone = true;
      wake();
    };
    request.socket.once("close", close);
    const sha256 = item === undefined ? undefined : this.contentOf(item);
    try {
      let at = from;
      while (!gone) {
        while (at < this.#log.length && !gone) {
          const event = this.#log[at];
          at += 1;
          if (types.length > 0 && !types.includes(event.type)) continue;
          if (item !== undefined && !this.#ofItem(event, item, sha256)) continue;
          yield { id: String(at), data: event };
        }
        if (gone) return;
        await new Promise<void>((resolve) => {
          wake = resolve;
          this.#waiting.add(resolve);
        });
      }
    } finally {
      request.socket.off("close", close);
    }
  }
}
