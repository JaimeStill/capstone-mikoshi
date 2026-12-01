// The page's notices: a keyed set of short notices, each its key, its text, and the href it links
// to, held for as long as the page lives, so a notice set while one view shows is there under
// another. Setting a notice under a key the set doesn't hold adds it and announces it, once;
// setting one under a key it holds replaces it in place, unannounced, so a notice that only changes
// its text or link is not announced again; clearing a key removes its notice, and a notice set
// under that key again is new, and announced. An app shows the set and speaks each announcement.

/** A notice: its key, the text it shows, and the href it links to. */
export interface Notice {
  key: string;
  text: string;
  href: string;
}

/** `announce`'s detail: the notice newly set. */
export interface AnnounceDetail {
  notice: Notice;
}

/** The page's notices, in the order their keys were first set: `list`, the notices; `size`, how
 * many; `set`, a notice under its key; and `clear`, a key's notice. Dispatches `change`, an Event,
 * each time the set changes, and `announce`, a CustomEvent of AnnounceDetail, each time a notice
 * is set under a key the set didn't hold, before its `change`. */
export class Notices extends EventTarget {
  readonly #held = new Map<string, Notice>();

  /** The notices, in the order their keys were first set. */
  list(): Notice[] {
    return [...this.#held.values()];
  }

  /** How many notices the set holds. */
  get size(): number {
    return this.#held.size;
  }

  /** The notice under key `key`, or undefined. */
  get(key: string): Notice | undefined {
    return this.#held.get(key);
  }

  /** Sets `notice` under its key: new, it is added and announced; held, it replaces the one held,
   * in its place. A notice equal to the one held changes nothing. */
  set(notice: Notice): void {
    const held = this.#held.get(notice.key);
    if (held && held.text === notice.text && held.href === notice.href) return;
    this.#held.set(notice.key, { ...notice });
    if (!held) {
      this.dispatchEvent(
        new CustomEvent<AnnounceDetail>("announce", { detail: { notice: { ...notice } } }),
      );
    }
    this.dispatchEvent(new Event("change"));
  }

  /** Clears key `key`'s notice; a key the set doesn't hold changes nothing. */
  clear(key: string): void {
    if (!this.#held.delete(key)) return;
    this.dispatchEvent(new Event("change"));
  }
}
