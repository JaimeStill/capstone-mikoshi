// The app's uploads: each file dropped or picked is created and sent through web-app-sdk's
// uploader under the API's uploads route, then, once the completing response names its file item,
// the one it created or the existing one of the same content and name, placed in its context
// through the items service, unless the reference's read finds the item placed there already: that
// upload is done, and its note says so. The page has one Uploads (page-uploads.ts), which lives as
// long as the page, so an upload goes on while another view shows. Each unfinished upload is kept
// in the stored queue (sdk/upload-queue.ts) over sessionStorage from its creation until it is
// placed: its location, its file's name, size, and type, its context, and, once completed, its
// item. `attach` lists a context's stored uploads after a reload, each as waiting for its file,
// and places each completed one.
//
// An upload that fails says why, and how much of it the server has. It is tried again under the id
// it has, from the server's offset with the uploader's `open`, or from its start when the server
// refused it with a 4xx or no longer has it; one whose item was made is only placed again. While
// the page lives it holds the file; after a reload the file is asked for, and one of another name
// or size isn't taken; the server fails the completion of a different file with its problem. The
// same file given again in the dialog tries it again too. A file sent a second time is one item
// still, since the service has one item for a content and a name, and a context holds an item
// once. A failed upload left out is forgotten and deleted on the server, unless its item was made,
// which stays. A cancel does the same to a running one. A refusal drops the upload from the queue;
// a failure with no response or a 5xx keeps it. The uploader's chunk size is the config's
// uploadChunkSize. Each upload started or resumed in this page is remembered with when it started
// and, once it completes, its item and content, so the signal-flow view can time the upload ahead
// of its item's creation.
// See ../../docs/items.md

import type { ClientProblemType, Problem } from "@standards-lab/web-app-sdk/api.js";
import type { Upload, Uploader } from "@standards-lab/web-app-sdk/upload.js";
import type { UploadItem } from "@standards-lab/web-components/upload-dropzone.js";

import type { items, Item } from "./domains/items.ts";
import type { UploadStart } from "./domains/signals.ts";
import type { UnfinishedUploads } from "./domains/uploads.ts";
import { problemText } from "./problem-text.ts";
import type { UploadQueue } from "./sdk/upload-queue.ts";

/** What an upload waiting for its file says, its state failed, as the dropzone has no waiting
 * state. */
export const WAITING = "Waiting for its file: drop or choose it again to resume.";

/** Why an upload found after a reload isn't done, as the context's list says it. */
export const CUT_OFF = "The page was closed or loaded again before all of it was sent.";

/** Why an upload failed that lost its connection. */
export const DISCONNECTED = "The connection was lost.";

/** Why an upload failed whose file the browser can't read. */
export const UNREADABLE = "The file can't be read any more: it was moved, changed or deleted.";

/** What a failed upload says when to try it again takes its file from the person anew. */
export const ASKS = "Try again asks for the file";

/** Why an upload waiting for its file doesn't go on with the file `name`. */
export function otherFile(name: string): string {
  return `${name} isn't the file that was being uploaded.`;
}

/** The note of an upload of file `name` whose item was already placed in its context. */
export function alreadyNote(name: string): string {
  return `${name} is already in this context`;
}

/** The route, under the API's base, the uploader creates uploads at. */
export const UPLOADS_PATH = "uploads";

/** `placed`'s detail: the context an item was placed in, and the item's id. */
export interface PlacedDetail {
  context: string;
  item: string;
}

/** An upload into a context that failed: its id; its file's name, size, and media type, empty when
 * the browser gave none; `sent`, the bytes of it the server has, undefined when that isn't known;
 * `why`; and `asks`, whether to try it again takes its file from the person anew. */
export interface FailedUpload {
  id: string;
  name: string;
  size: number;
  type: string;
  sent: number | undefined;
  why: string;
  asks: boolean;
}

/** What places an uploaded file's item: the items service's reads and writes of a reference. */
export type Placing = Pick<ReturnType<typeof items>, "placed" | "place">;

interface Run {
  row: UploadItem;
  context: string;
  type: string;
  file?: File;
  why?: string;
  sent?: number;
  location?: string;
  isRefused?: boolean;
  arrived?: string;
  started?: number;
  item?: Item;
  note?: string;
  abort?: AbortController;
  upload?: Upload;
}

const NETWORK: ClientProblemType = "urn:standards-lab:problem:network";
const NOT_FOUND = 404;

const refused = (problem: Problem) => problem.status >= 400 && problem.status < 500;

async function isReadable(file: File): Promise<boolean> {
  try {
    await file.slice(0, 1).arrayBuffer();
    return true;
  } catch {
    return false;
  }
}

const isSame = (row: Pick<UploadItem, "name" | "size">, file: File): boolean =>
  row.name === file.name && row.size === file.size;

/** The page's uploads over `uploader`, kept in `queue`, placed through `placing`, and read and
 * deleted after a reload through `unfinished`: `rows`, a context's uploads as the dropzone lists
 * them; `notes`, what its uploads say beside the dropzone; `failures`, its failed ones; `add`,
 * files given for a context; `retry` and `leave`, a failed upload by its id, tried again or left
 * out; `cancel`, a running one by its id; and `attach`, a context's stored uploads, on its view
 * mounting. Dispatches `change` each time a row changes and `placed`, a CustomEvent of
 * PlacedDetail, each time an item is placed in its context. */
export class Uploads extends EventTarget {
  readonly #uploader: Uploader;
  readonly #queue: UploadQueue;
  readonly #placing: Placing;
  readonly #unfinished: UnfinishedUploads;
  readonly #runs = new Map<string, Run>();

  constructor(
    uploader: Uploader,
    queue: UploadQueue,
    placing: Placing,
    unfinished: UnfinishedUploads,
  ) {
    super();
    this.#uploader = uploader;
    this.#queue = queue;
    this.#placing = placing;
    this.#unfinished = unfinished;
  }

  /** Each upload started or resumed in this page, in the order each was first listed: when it
   * started and its file's name, and, once it completed, its item's id and content's SHA-256. */
  starts(): UploadStart[] {
    return [...this.#runs.values()].flatMap(({ started, row, item }) =>
      started === undefined
        ? []
        : [{ started, name: row.name, ...(item && { item: item.id, sha256: item.sha256 }) }],
    );
  }

  /** Context `context`'s uploads, in the order each was first listed. */
  rows(context: string): UploadItem[] {
    return this.#of(context).map(({ row }) => row);
  }

  /** The notes of context `context`'s uploads, in the order each upload was first listed: one for
   * each whose item was already placed in the context. */
  notes(context: string): string[] {
    return this.#of(context).flatMap(({ note }) => (note === undefined ? [] : [note]));
  }

  /** The failed uploads into context `context`, in the order each was first listed. */
  failures(context: string): FailedUpload[] {
    return this.#of(context)
      .filter(({ row }) => row.state === "failed")
      .map(({ row: { id, name, size, message }, type, sent, why, file, arrived }) => ({
        id,
        name,
        size,
        type,
        sent,
        why: why ?? message ?? "",
        asks: file === undefined && arrived === undefined,
      }));
  }

  /** Lists each upload stored for context `context` that isn't listed yet: as waiting for its file,
   * with what the server has of it, or, completed, as being placed, as is a completed one whose
   * placing failed. Resolves once each is listed. */
  async attach(context: string): Promise<void> {
    const stored = this.#queue.list().filter((it) => it.context === context);
    for (const { id, name, size, type = "", item } of stored) {
      const listed = this.#runs.get(id);
      if (item === undefined || (listed && listed.row.state !== "failed")) continue;
      const run: Run = {
        ...listed,
        context,
        type,
        arrived: item,
        abort: new AbortController(),
        row: { id, name, size, sent: size, state: "uploading" },
      };
      this.#runs.set(id, run);
      void this.#place(run, item);
    }
    this.#changed();
    const waiting = stored.filter(({ id, item }) => item === undefined && !this.#runs.has(id));
    const sent = await Promise.all(waiting.map((it) => this.#unfinished.sent(it.location)));
    for (const [at, { id, name, size, type = "", location }] of waiting.entries()) {
      if (this.#runs.has(id) || !this.#queue.get(id)) continue;
      this.#runs.set(id, {
        context,
        type,
        location,
        sent: sent[at],
        why: CUT_OFF,
        row: { id, name, size, sent: sent[at] ?? 0, state: "failed", message: WAITING },
      });
    }
    if (waiting.length > 0) this.#changed();
  }

  /** Uploads each of `files` into context `context`: one with the name and size of an upload that
   * failed or waits there tries that one again, and any other is a new upload. */
  add(context: string, files: readonly File[]): void {
    for (const file of files) {
      const failed = this.#of(context).find(
        ({ row, arrived }) => row.state === "failed" && arrived === undefined && isSame(row, file),
      );
      const waiting = this.#queue
        .list()
        .find(
          (stored) =>
            stored.context === context &&
            stored.item === undefined &&
            isSame(stored, file) &&
            !this.#runs.has(stored.id),
        );
      if (failed) this.retry(failed.row.id, file);
      else if (waiting) void this.#resume(waiting.id, context, waiting.location, file);
      else void this.#start(crypto.randomUUID(), context, file);
    }
  }

  /** Tries the failed upload with id `id` again: places the item it made, or else sends the rest
   * of its file, `file` when it is given, which must have the name and size of the one it had,
   * and else the one the page holds. Does nothing to an upload that hasn't failed, or without
   * its file. */
  retry(id: string, file?: File): void {
    const run = this.#runs.get(id);
    if (run?.row.state !== "failed") return;
    if (run.arrived !== undefined) {
      run.abort = new AbortController();
      this.#set(run, { state: "uploading", message: undefined });
      void this.#place(run, run.arrived);
      return;
    }
    if (file && !isSame(run.row, file)) {
      run.why = otherFile(file.name);
      this.#set(run, { message: `${run.why} ${WAITING}` });
      return;
    }
    const sending = file ?? run.file;
    if (!sending) return;
    const { context, location, isRefused } = run;
    if (location === undefined || isRefused) void this.#start(id, context, sending);
    else void this.#resume(id, context, location, sending);
  }

  /** Leaves out the failed upload with id `id`: forgets it, and deletes what was sent of it on the
   * server. The item of one whose file had arrived stays. An upload that hasn't failed is left as
   * it is. */
  leave(id: string): void {
    const run = this.#runs.get(id);
    if (run?.row.state !== "failed") return;
    this.#runs.delete(id);
    this.#queue.remove(id);
    this.#changed();
    if (run.arrived === undefined && run.location !== undefined) {
      void this.#unfinished.remove(run.location);
    }
  }

  /** Cancels the running upload with id `id`: aborts its request, deletes it on the server, and
   * forgets it. An upload not running is left as it is. */
  cancel(id: string): void {
    const run = this.#runs.get(id);
    if (run?.row.state !== "uploading") return;
    run.abort?.abort();
    this.#queue.remove(id);
    this.#set(run, { state: "cancelled" });
    void run.upload?.cancel();
  }

  #of(context: string): Run[] {
    return [...this.#runs.values()].filter((run) => run.context === context);
  }

  #begin(id: string, context: string, file: File, location?: string): Run {
    const run: Run = {
      context,
      file,
      location,
      type: file.type,
      abort: new AbortController(),
      started: Date.now(),
      row: { id, name: file.name, size: file.size, sent: 0, state: "uploading" },
    };
    this.#runs.set(id, run);
    this.#changed();
    return run;
  }

  async #start(id: string, context: string, file: File): Promise<void> {
    await this.#create(this.#begin(id, context, file), file);
  }

  async #create(run: Run, file: File): Promise<void> {
    const signal = run.abort?.signal;
    const created = await this.#uploader.create(UPLOADS_PATH, file, { signal });
    if (signal?.aborted) {
      if (created.ok) void created.data.cancel();
      return;
    }
    if (!created.ok) return this.#fail(run, created.problem);
    await this.#send(run, created.data);
  }

  async #resume(id: string, context: string, location: string, file: File): Promise<void> {
    const run = this.#begin(id, context, file, location);
    const signal = run.abort?.signal;
    const opened = await this.#uploader.open(location, file, { signal });
    if (signal?.aborted) return;
    if (opened.ok) return this.#send(run, opened.data);
    if (opened.problem.status !== NOT_FOUND) return this.#fail(run, opened.problem);
    this.#queue.remove(id);
    run.location = undefined;
    await this.#create(run, file);
  }

  async #send(run: Run, upload: Upload): Promise<void> {
    const signal = run.abort?.signal;
    const { context, type } = run;
    const { id, name, size } = run.row;
    const { location } = upload;
    run.upload = upload;
    run.location = location;
    const stored = { id, location, name, size, context, ...(type && { type }) };
    this.#queue.put(stored);
    const sent = await upload.send<Item>({
      signal,
      progress: (bytes) => this.#set(run, { sent: bytes }),
    });
    if (signal?.aborted) return;
    if (!sent.ok) return this.#fail(run, sent.problem);
    run.item = sent.data;
    run.arrived = sent.data.id;
    this.#queue.put({ ...stored, item: sent.data.id });
    await this.#place(run, sent.data.id);
  }

  async #place(run: Run, item: string): Promise<void> {
    const signal = run.abort?.signal;
    const { context } = run;
    const already = await this.#placing.placed(context, item, signal);
    if (signal?.aborted) return;
    if (!already.ok) {
      const placed = await this.#placing.place(context, item, signal);
      if (signal?.aborted) return;
      if (!placed.ok) return this.#fail(run, placed.problem);
    }
    this.#queue.remove(run.row.id);
    run.file = undefined;
    if (already.ok) run.note = alreadyNote(run.row.name);
    this.#set(run, { state: "done", sent: run.row.size });
    if (already.ok) return;
    this.dispatchEvent(new CustomEvent<PlacedDetail>("placed", { detail: { context, item } }));
  }

  async #fail(run: Run, problem: Problem): Promise<void> {
    run.isRefused = refused(problem);
    if (run.isRefused) this.#queue.remove(run.row.id);
    const isDisconnected = problem.type === NETWORK;
    const isLost = isDisconnected && run.file !== undefined && !(await isReadable(run.file));
    const { arrived, location } = run;
    if (arrived !== undefined) run.sent = run.row.size;
    else run.sent = location === undefined ? 0 : await this.#unfinished.sent(location);
    if (run.abort?.signal.aborted) return;
    if (isLost) run.file = undefined;
    run.why = isLost ? UNREADABLE : isDisconnected ? DISCONNECTED : problemText(problem);
    this.#set(run, { state: "failed", message: run.why });
  }

  #set(run: Run, change: Partial<UploadItem>): void {
    run.row = { ...run.row, ...change };
    this.#changed();
  }

  #changed(): void {
    this.dispatchEvent(new Event("change"));
  }
}
