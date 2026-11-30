// A stored flag: one yes-or-no choice a reader makes that the app keeps per browser, as a docked
// pane collapsed, under one key of a Storage, localStorage in a browser. It stores "true" while the
// flag is set and removes the key once it is cleared. Every read and write is guarded: a storage
// that is missing or throws, or holds anything but "true", reads as cleared, and a write it refuses
// is dropped, so the app works as it would with nothing stored.

/** The part of the Web Storage interface the flag uses; localStorage is one. */
export interface FlagStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** A flag over the storage `storage` returns, kept under `key`. `storage` is called on each read
 * and write, so a storage the browser refuses to hand out, its getter throwing, is a storage that
 * throws. */
export class StoredFlag {
  readonly #storage: () => FlagStorage | undefined;
  readonly #key: string;

  constructor(storage: () => FlagStorage | undefined, key: string) {
    this.#storage = storage;
    this.#key = key;
  }

  /** Whether the flag is set: false when the storage is missing, throws, or holds anything but
   * "true" under the key. */
  get(): boolean {
    try {
      return this.#storage()?.getItem(this.#key) === "true";
    } catch {
      return false;
    }
  }

  /** Sets the flag when `value` is true and clears it otherwise; a write the storage refuses is
   * dropped. */
  set(value: boolean): void {
    try {
      const storage = this.#storage();
      if (value) storage?.setItem(this.#key, "true");
      else storage?.removeItem(this.#key);
    } catch {
      return;
    }
  }
}
