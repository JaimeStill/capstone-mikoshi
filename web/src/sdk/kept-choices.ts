// The choices a person made on the calls each session waits on, not yet known to have been taken:
// one for each call, by the id of its interaction, which no other call ever has, though the model
// gives a later one the same call id. They are in memory alone and go with the page. Sending them
// leaves them as they are: a choice goes once its call no longer waits.
// See ../../../docs/chat.md

const NONE: ReadonlyMap<string, never> = new Map<string, never>();

/** The kept choices, each of type `C`: `of`, a session's, by the interaction's id; `choose`, one
 * made or changed; `keepOnly`, those on the calls that still wait, the session's others dropped;
 * and `forget`, a session's, once it is gone. A map that `of` gave never changes. */
export class KeptChoices<C> {
  readonly #sessions = new Map<string, ReadonlyMap<string, C>>();

  /** Session `session`'s choices, by the interaction's id. */
  of(session: string): ReadonlyMap<string, C> {
    return this.#sessions.get(session) ?? NONE;
  }

  /** Keeps `choice` as the one on the interaction `id` of session `session`. */
  choose(session: string, id: string, choice: C): void {
    this.#sessions.set(session, new Map([...this.of(session), [id, choice]]));
  }

  /** Drops session `session`'s choices but those on `waiting`, the calls it waits on now. */
  keepOnly(session: string, waiting: readonly { id: string }[]): void {
    const ids = new Set(waiting.map(({ id }) => id));
    const kept = [...this.of(session)].filter(([id]) => ids.has(id));
    if (kept.length === 0) this.forget(session);
    else this.#sessions.set(session, new Map(kept));
  }

  /** Drops every choice of session `session`. */
  forget(session: string): void {
    this.#sessions.delete(session);
  }
}
