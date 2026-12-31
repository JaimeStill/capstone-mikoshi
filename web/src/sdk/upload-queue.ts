// The stored queue of unfinished uploads: what an app keeps of each upload so that, after a reload,
// it can list the upload as waiting for its file and say why it failed, resume it with
// web-app-sdk's uploader's `open` once the file is given again, or place a file that completed
// before the reload. It keeps no file bytes, only an upload's location, what names its file and its
// destination, and how it failed, as JSON under one key of a Storage, sessionStorage in a browser.
// Every read and write is guarded: a storage that is missing or throws, or holds what isn't a
// queue, reads as empty, and a write it refuses is dropped, so the app works as it would with
// nothing stored.

/** The part of the Web Storage interface the queue uses; sessionStorage is one. */
export interface QueueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** One unfinished upload: the id the app gave it, the upload resource's location once the server
 * has made it, its file's name and size in bytes, the context its file is placed in, the file's
 * media type when the browser gave one, once the upload has completed, the id of the item it
 * created, which is yet to be placed, and, once it has failed, why, and whether the server refused
 * it. */
export interface PendingUpload {
  id: string;
  location?: string;
  name: string;
  size: number;
  context: string;
  type?: string;
  item?: string;
  why?: string;
  isRefused?: boolean;
}

/** The key a queue keeps its uploads under unless it is given another. */
export const QUEUE_KEY = "mikoshi.uploads";

const isPending = (value: unknown): value is PendingUpload => {
  if (value === null || typeof value !== "object") return false;
  const { id, location, name, size, context, type, item, why, isRefused } = value as Record<
    string,
    unknown
  >;
  return (
    typeof id === "string" &&
    typeof name === "string" &&
    typeof context === "string" &&
    Number.isSafeInteger(size) &&
    (size as number) >= 0 &&
    [location, type, item, why].every((it) => it === undefined || typeof it === "string") &&
    (isRefused === undefined || typeof isRefused === "boolean")
  );
};

/** A queue of unfinished uploads over the storage `storage` returns, kept under `key`, in the
 * order they were first put. `storage` is called on each read and write, so a storage the browser
 * refuses to hand out, its getter throwing, is a storage that throws. */
export class UploadQueue {
  readonly #storage: () => QueueStorage | undefined;
  readonly #key: string;

  constructor(storage: () => QueueStorage | undefined, key: string = QUEUE_KEY) {
    this.#storage = storage;
    this.#key = key;
  }

  /** Every stored upload, in the order first put; empty when the storage is missing, throws, or
   * holds no queue under the key. An entry that isn't an upload, or repeats an id, is skipped. */
  list(): PendingUpload[] {
    let text: string | null | undefined;
    try {
      text = this.#storage()?.getItem(this.#key);
    } catch {
      return [];
    }
    if (!text) return [];
    let stored: unknown;
    try {
      stored = JSON.parse(text);
    } catch {
      return [];
    }
    if (!Array.isArray(stored)) return [];
    const seen = new Set<string>();
    return stored.filter((entry): entry is PendingUpload => {
      if (!isPending(entry) || seen.has(entry.id)) return false;
      seen.add(entry.id);
      return true;
    });
  }

  /** The stored upload with id `id`, or undefined. */
  get(id: string): PendingUpload | undefined {
    return this.list().find((entry) => entry.id === id);
  }

  /** Stores `upload`, in its place when its id is stored, else last. */
  put(upload: PendingUpload): void {
    const entries = this.list();
    const at = entries.findIndex(({ id }) => id === upload.id);
    if (at === -1) entries.push({ ...upload });
    else entries[at] = { ...upload };
    this.#write(entries);
  }

  /** Forgets the upload with id `id`; the key is removed once none is left. */
  remove(id: string): void {
    const entries = this.list();
    const rest = entries.filter((entry) => entry.id !== id);
    if (rest.length !== entries.length) this.#write(rest);
  }

  #write(entries: PendingUpload[]): void {
    try {
      const storage = this.#storage();
      if (entries.length === 0) storage?.removeItem(this.#key);
      else storage?.setItem(this.#key, JSON.stringify(entries));
    } catch {
      return;
    }
  }
}
