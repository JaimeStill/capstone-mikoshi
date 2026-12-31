// A choice a person makes for the page and the browser's other tabs alike, as the layout
// (layout.ts) and the look of a sound (sound-look.ts): a stored choice (sdk/stored-choice.ts) over
// localStorage that is held in memory too, so one the storage refuses lasts as long as the page.
// See ../../docs/client.md

import { StoredChoice } from "./sdk/stored-choice.ts";
import type { ChoiceOf } from "./sdk/stored-choice.ts";

/** A choice held while the page is open, stored per browser, and followed from its other tabs. */
export class HeldChoice<Name extends string> {
  readonly #key: string;
  readonly #stored: StoredChoice<Name>;
  #held: Name;

  constructor(of: ChoiceOf<Name>) {
    this.#key = of.key;
    this.#stored = new StoredChoice(() => localStorage, of);
    this.#held = this.#stored.get();
    this.follow(() => (this.#held = this.#stored.get()));
  }

  /** The name that holds. */
  get held(): Name {
    return this.#held;
  }

  /** Holds `name`, and stores it. */
  choose(name: Name): void {
    this.#held = name;
    this.#stored.set(name);
  }

  /** Calls `changed` once `held` is what another tab stored or cleared, until `signal` aborts. */
  follow(changed: () => void, signal?: AbortSignal): void {
    const heard = ({ key }: StorageEvent) => {
      if (key === this.#key || key === null) changed();
    };
    addEventListener("storage", heard, { signal });
  }
}
