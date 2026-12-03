// The app's uploads: each file dropped or picked on a context's view, created and sent through
// web-app-sdk's uploader under the API's uploads route, then, once the completing response names
// its file item, the one it created or the existing one of the same content and name, placed in the
// context through the items service, unless the reference's read finds the item placed there
// already: that row is done, and its note says so, for the view to show beside the dropzone. One
// Uploads lives as long as the page, so an upload goes on while another view shows. Each unfinished
// upload is kept in the stored queue (sdk/upload-queue.ts) over sessionStorage from its creation
// until it is placed: its location, its file's name and size, its context, and, once completed, its
// item. On a context's view mounting, `attach` lists each of its stored uploads not running as
// waiting for its file and places each completed one. A file given again with the name and size of
// one waiting in the same context resumes it with the uploader's `open`, from the server's offset;
// the server fails the completion of a different file with its problem. A cancel aborts the
// upload's request and deletes it on the server. A refusal the server answers with a 4xx ends the
// upload and drops it from the queue; a failure with no response or a 5xx keeps it, so the file
// given again resumes it. The uploader's chunk size is the config's uploadChunkSize. Each upload
// started or resumed in this page is remembered with when it started and, once it completes, its
// item and content, so the signal-flow view can time the upload ahead of its item's creation.
// See ../../docs/items.md

import type { Problem } from "@standards-lab/web-app-sdk/api.js";
import { createUploader } from "@standards-lab/web-app-sdk/upload.js";
import type { Upload, Uploader } from "@standards-lab/web-app-sdk/upload.js";
import type { UploadItem } from "@standards-lab/web-components/upload-dropzone.js";

import { api, apiBase, problemText } from "./api.ts";
import { appConfig } from "./config.ts";
import { items } from "./domains/items.ts";
import type { Item } from "./domains/items.ts";
import type { UploadStart } from "./domains/signals.ts";
import { UploadQueue } from "./sdk/upload-queue.ts";
import type { PendingUpload } from "./sdk/upload-queue.ts";

/** What an upload waiting for its file says, its state failed, as the dropzone has no waiting
 * state. */
export const WAITING = "Waiting for its file: drop or choose it again to resume.";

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

interface Run {
  row: UploadItem;
  context: string;
  started?: number;
  item?: Item;
  note?: string;
  abort?: AbortController;
  upload?: Upload;
}

const refused = (problem: Problem) => problem.status >= 400 && problem.status < 500;

/** The page's uploads over `uploader`, kept in `queue`: `rows`, a context's uploads as the dropzone
 * lists them; `notes`, what its uploads say beside the dropzone; `add`, files given on a context's
 * view; `cancel`, an upload by its id; and `attach`, a context's stored uploads, on its view
 * mounting. Dispatches `change` each time a row changes and `placed`, a CustomEvent of
 * PlacedDetail, each time an item is placed in its context. */
export class Uploads extends EventTarget {
  readonly #uploader: Uploader;
  readonly #queue: UploadQueue;
  readonly #runs = new Map<string, Run>();

  constructor(uploader: Uploader, queue: UploadQueue) {
    super();
    this.#uploader = uploader;
    this.#queue = queue;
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
    return [...this.#runs.values()].filter((run) => run.context === context).map(({ row }) => row);
  }

  /** The notes of context `context`'s uploads, in the order each upload was first listed: one for
   * each whose item was already placed in the context. */
  notes(context: string): string[] {
    return [...this.#runs.values()].flatMap((run) =>
      run.context === context && run.note !== undefined ? [run.note] : [],
    );
  }

  /** Lists each upload stored for context `context` that isn't listed yet: as waiting for its file,
   * or, completed, placed, as is a completed one whose placing failed. Resolves once every
   * completed one is placed or refused. */
  async attach(context: string): Promise<void> {
    const placing: Promise<void>[] = [];
    for (const stored of this.#queue.list()) {
      const { id, name, size, item } = stored;
      const listed = this.#runs.get(id);
      if (stored.context !== context) continue;
      if (listed && (item === undefined || listed.row.state !== "failed")) continue;
      if (item === undefined) {
        this.#runs.set(id, {
          context,
          row: { id, name, size, sent: 0, state: "failed", message: WAITING },
        });
        continue;
      }
      const run: Run = {
        context,
        abort: new AbortController(),
        row: { id, name, size, sent: size, state: "uploading" },
      };
      this.#runs.set(id, run);
      placing.push(this.#place(run, stored, item));
    }
    this.#changed();
    await Promise.all(placing);
  }

  /** Uploads each of `files` into context `context`: one with the name and size of an upload
   * waiting there resumes it, and any other is a new upload. */
  add(context: string, files: readonly File[]): void {
    for (const file of files) {
      const waiting = this.#queue
        .list()
        .find(
          (stored) =>
            stored.context === context &&
            stored.item === undefined &&
            stored.name === file.name &&
            stored.size === file.size &&
            this.#runs.get(stored.id)?.row.state !== "uploading",
        );
      void (waiting ? this.#resume(waiting, file) : this.#start(context, file));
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

  async #start(context: string, file: File): Promise<void> {
    const id = crypto.randomUUID();
    const abort = new AbortController();
    const run: Run = {
      context,
      abort,
      started: Date.now(),
      row: { id, name: file.name, size: file.size, sent: 0, state: "uploading" },
    };
    this.#runs.set(id, run);
    this.#changed();
    const created = await this.#uploader.create(UPLOADS_PATH, file, { signal: abort.signal });
    if (abort.signal.aborted) {
      if (created.ok) void created.data.cancel();
      return;
    }
    if (!created.ok) return this.#fail(run, created.problem);
    run.upload = created.data;
    const stored = {
      id,
      location: created.data.location,
      name: file.name,
      size: file.size,
      context,
    };
    this.#queue.put(stored);
    await this.#send(run, created.data, stored);
  }

  async #resume(stored: PendingUpload, file: File): Promise<void> {
    const abort = new AbortController();
    const run: Run = {
      context: stored.context,
      abort,
      started: Date.now(),
      row: { id: stored.id, name: file.name, size: file.size, sent: 0, state: "uploading" },
    };
    this.#runs.set(stored.id, run);
    this.#changed();
    const opened = await this.#uploader.open(stored.location, file, { signal: abort.signal });
    if (abort.signal.aborted) return;
    if (!opened.ok) return this.#fail(run, opened.problem);
    run.upload = opened.data;
    await this.#send(run, opened.data, stored);
  }

  async #send(run: Run, upload: Upload, stored: PendingUpload): Promise<void> {
    const signal = run.abort?.signal;
    const sent = await upload.send<Item>({
      signal,
      progress: (bytes) => this.#set(run, { sent: bytes }),
    });
    if (signal?.aborted) return;
    if (!sent.ok) return this.#fail(run, sent.problem);
    run.item = sent.data;
    const completed = { ...stored, item: sent.data.id };
    this.#queue.put(completed);
    await this.#place(run, completed, sent.data.id);
  }

  async #place(run: Run, stored: PendingUpload, item: string): Promise<void> {
    const signal = run.abort?.signal;
    const already = await items(api()).placed(stored.context, item, signal);
    if (signal?.aborted) return;
    if (already.ok) {
      this.#queue.remove(stored.id);
      run.note = alreadyNote(run.row.name);
      this.#set(run, { state: "done", sent: run.row.size });
      return;
    }
    const placed = await items(api()).place(stored.context, item, signal);
    if (signal?.aborted) return;
    if (!placed.ok) return this.#fail(run, placed.problem);
    this.#queue.remove(stored.id);
    this.#set(run, { state: "done", sent: run.row.size });
    this.dispatchEvent(
      new CustomEvent<PlacedDetail>("placed", { detail: { context: stored.context, item } }),
    );
  }

  #fail(run: Run, problem: Problem): void {
    if (refused(problem)) this.#queue.remove(run.row.id);
    this.#set(run, { state: "failed", message: problemText(problem) });
  }

  #set(run: Run, change: Partial<UploadItem>): void {
    run.row = { ...run.row, ...change };
    this.#changed();
  }

  #changed(): void {
    this.dispatchEvent(new Event("change"));
  }
}

let shared: Uploads | undefined;

/** The page's Uploads, made on the first call: its uploader under the API's base, repeating a
 * failed request up to 5 times a second apart, its appends no larger than the config's
 * uploadChunkSize, and its queue over sessionStorage. */
export function uploads(): Uploads {
  shared ??= new Uploads(
    createUploader({
      base: apiBase(),
      attempts: 5,
      delay: 1000,
      chunkSize: appConfig().uploadChunkSize,
    }),
    new UploadQueue(() => sessionStorage),
  );
  return shared;
}
