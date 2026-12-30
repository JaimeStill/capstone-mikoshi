// The texts a person typed and hasn't sent, one for each place where a message is written, a chat
// or, for a chat that isn't begun, a context, so that each is there again when the person comes
// back to it. They are in memory alone and go with the page. A text that was sent isn't one of
// them: from then on it is a message, whose copy unsent-messages.ts keeps until the service has it.
// See ../../../docs/client.md

import type { Home } from "./unsent-messages.ts";

/** The typed texts: `at`, the one of a home; `keep`, as it is typed; `clear`, once it is sent; and
 * `drop`, those whose home is gone. A chat's is its own whichever context names it. */
export class TypedTexts {
  readonly #texts = new Map<string, { home: Home; text: string }>();

  /** The text typed at `home`, "" for none. */
  at(home: Home): string {
    return this.#texts.get(keyOf(home))?.text ?? "";
  }

  /** Keeps `text` as what is typed at `home`, "" for nothing. */
  keep(home: Home, text: string): void {
    if (text === "") this.clear(home);
    else this.#texts.set(keyOf(home), { home, text });
  }

  /** Forgets the text typed at `home`. */
  clear(home: Home): void {
    this.#texts.delete(keyOf(home));
  }

  /** Forgets the text of each home that `isGone` says is gone. */
  drop(isGone: (home: Home) => boolean): void {
    for (const [key, { home }] of this.#texts) if (isGone(home)) this.#texts.delete(key);
  }
}

const keyOf = ({ context, chat }: Home): string =>
  chat === undefined ? `context ${context}` : `chat ${chat}`;
