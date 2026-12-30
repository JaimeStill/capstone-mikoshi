// A stored choice: one of a few names a reader picks that the app keeps per browser, as a layout,
// under one key of a Storage, localStorage in a browser. Every read and write is guarded: a storage
// that is missing or throws, or holds anything but one of the names, reads as the default, and a
// write it refuses is dropped, so the app works as it would with nothing stored.

/** The part of the Web Storage interface the choice uses; localStorage is one. */
export interface ChoiceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** What a choice is of: the storage's key, the names, and the one that holds without a choice. */
export interface ChoiceOf<Name extends string> {
  key: string;
  names: readonly Name[];
  fallback: Name;
}

/** A choice over the storage `storage` returns. `storage` is called on each read and write, so a
 * storage the browser refuses to hand out, its getter throwing, is a storage that throws. */
export class StoredChoice<Name extends string> {
  readonly #storage: () => ChoiceStorage | undefined;
  readonly #of: ChoiceOf<Name>;

  constructor(storage: () => ChoiceStorage | undefined, of: ChoiceOf<Name>) {
    this.#storage = storage;
    this.#of = of;
  }

  /** The name chosen, or the default when the storage is missing, throws, or holds none of them. */
  get(): Name {
    const { key, names, fallback } = this.#of;
    try {
      const stored = this.#storage()?.getItem(key);
      return names.find((name) => name === stored) ?? fallback;
    } catch {
      return fallback;
    }
  }

  /** Stores `name`; a write the storage refuses is dropped. */
  set(name: Name): void {
    try {
      this.#storage()?.setItem(this.#of.key, name);
    } catch {
      return;
    }
  }
}
