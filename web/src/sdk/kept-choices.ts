// The choices a person made on the calls each session waits on, and how sending them went: one
// choice for each call, by the id of its interaction, which no other call ever has, though the
// model gives a later one the same call id. They are in memory alone and go with the page. Sending
// them leaves them as they are: a choice goes once a read shows that its call no longer waits.
// Nothing here sends: once every call that waits has a choice and none is on its way, the call
// pressed last is open again, so only a person's press can send them. A refusal ran nothing; when
// no answer came, or the answer stopped before the choices were kept, each call approved may have
// run, and that stays known for as long as the call waits.
// See ../../../docs/chat.md

/** A choice as far as it is kept: whether it approves or denies, or neither yet. */
export interface KeptChoice {
  decision?: "approve" | "deny";
}

/** How sending a session's choices went, where a person is asked again: `last`, the call pressed
 * last; `why` it is asked again; `ran`, the calls that may have run already; and `barred`, those
 * the service said can't be approved. */
export interface SendOutcome {
  last?: string;
  why?: string;
  ran: ReadonlySet<string>;
  barred: ReadonlySet<string>;
}

interface Held<C> {
  choices: ReadonlyMap<string, C>;
  outcome: SendOutcome;
  approved: ReadonlySet<string>;
  stage?: "sending" | "taken";
}

const NO_IDS: ReadonlySet<string> = new Set();

const NOTHING: SendOutcome = { ran: NO_IDS, barred: NO_IDS };

/** The kept choices, each of type `C`: `of`, a session's, by the interaction's id; `choose`, one
 * made or changed; `outcome`, how sending them went; `send`, their going, once at a time; then
 * `taken`, the service opened the resumed answer, `refused`, or `lost`, no answer came; `cut`,
 * a resumed answer that ended before its time, or `settled`, one that came to its end; `waits`,
 * the calls that wait, as a read shows them; and `forget`, a session that is gone. A map that
 * `of` gave never changes. */
export class KeptChoices<C extends KeptChoice> {
  readonly #sessions = new Map<string, Held<C>>();

  /** Session `session`'s choices, by the interaction's id. */
  of(session: string): ReadonlyMap<string, C> {
    return this.#held(session).choices;
  }

  /** How sending session `session`'s choices went. */
  outcome(session: string): SendOutcome {
    return this.#held(session).outcome;
  }

  /** Whether session `session`'s choices are on their way, the service yet to answer. */
  isSending(session: string): boolean {
    return this.#held(session).stage === "sending";
  }

  /** Keeps `choice` as the one on the interaction `id` of session `session`, unless its choices are
   * on their way. */
  choose(session: string, id: string, choice: C): void {
    if (this.isSending(session)) return;
    const held = this.#held(session);
    this.#set(session, { choices: new Map([...held.choices, [id, choice]]) });
  }

  /** Session `session`'s choices go, those of `approved` approving, by a press on `last`. Returns
   * false, and changes nothing, while others are on their way. */
  send(session: string, last: string, approved: Iterable<string>): boolean {
    if (this.isSending(session)) return false;
    const { ran, barred } = this.outcome(session);
    this.#set(session, {
      stage: "sending",
      approved: new Set(approved),
      outcome: { last, ran, barred },
    });
    return true;
  }

  /** The service opened the resumed answer for session `session`'s choices. */
  taken(session: string): void {
    if (this.isSending(session)) this.#set(session, { stage: "taken" });
  }

  /** The service refused session `session`'s choices, for `why`, and ran nothing; `barred` is a
   * call that it says can't be approved. */
  refused(session: string, why: string, barred?: string): void {
    if (!this.isSending(session)) return;
    const { outcome } = this.#held(session);
    const all = barred === undefined ? outcome.barred : new Set([...outcome.barred, barred]);
    this.#set(session, { stage: undefined, outcome: { ...outcome, why, barred: all } });
  }

  /** No answer came to session `session`'s choices, as `why` says: each approved may have run. */
  lost(session: string, why: string): void {
    if (this.isSending(session)) this.#mayHaveRun(session, why);
  }

  /** The answer that took session `session`'s choices ended before its time, as `why` says: each
   * approved that still waits may have run. */
  cut(session: string, why: string): void {
    if (this.#held(session).stage === "taken") this.#mayHaveRun(session, why);
  }

  /** The answer that took session `session`'s choices came to its end, and kept them. */
  settled(session: string): void {
    if (this.#held(session).stage === "taken") this.#set(session, { stage: undefined });
  }

  /** Session `session` waits on `waiting` now: its other choices go, with all that was known of
   * their calls. With a choice on each of `waiting`, and none on its way, the call pressed last is
   * open again, or the last of them. */
  waits(session: string, waiting: readonly { id: string }[]): void {
    const { choices, outcome, stage } = this.#held(session);
    const ids = new Set(waiting.map(({ id }) => id));
    const kept = new Map([...choices].filter(([id]) => ids.has(id)));
    const here = (all: ReadonlySet<string>) => new Set([...all].filter((id) => ids.has(id)));
    const { last, why } = outcome;
    const isLastHere = last !== undefined && (ids.has(last) || stage === "sending");
    if (stage !== "sending" && ids.size > 0) {
      const isOpen = [...ids].some((id) => kept.get(id)?.decision === undefined);
      const again = last !== undefined && ids.has(last) ? last : waiting[waiting.length - 1].id;
      const choice = kept.get(again);
      if (!isOpen && choice) kept.set(again, { ...choice, decision: undefined });
    }
    this.#set(session, {
      choices: kept,
      outcome: {
        ...(isLastHere && { last, why }),
        ran: here(outcome.ran),
        barred: here(outcome.barred),
      },
    });
  }

  /** Drops all that is kept of session `session`. */
  forget(session: string): void {
    this.#sessions.delete(session);
  }

  #held(session: string): Held<C> {
    return (
      this.#sessions.get(session) ?? { choices: new Map(), outcome: NOTHING, approved: NO_IDS }
    );
  }

  #set(session: string, change: Partial<Held<C>>): void {
    this.#sessions.set(session, { ...this.#held(session), ...change });
  }

  #mayHaveRun(session: string, why: string): void {
    const { outcome, approved } = this.#held(session);
    const ran = new Set([...outcome.ran, ...approved]);
    this.#set(session, { stage: undefined, outcome: { ...outcome, why, ran } });
  }
}
