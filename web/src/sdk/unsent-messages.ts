// The messages a person wrote that the service isn't known to have. Before a message goes, a copy
// of it is written, under a key of its own, to the storage the pages of the origin share, and the
// copy goes only when the service has the message, or when the person discards it. A copy whose
// storage is refused or full is the page's alone, and says so (`lasting`).
//
// The service has the message when its answer is a 2xx, or when a read of the chat shows the text
// in a queued message or a turn that is new since the copy's `before`, the chat as it was last read
// when the message went. A text that is new accounts for one message: those known to be another
// message's, one that a 2xx took meanwhile or that was already waiting in the queue, are counted
// off, and a text that clears one copy is counted off the others. A 4xx says that the message
// wasn't taken, so a copy it refused is cleared by no read. After any other answer, none, or a page
// that closed meanwhile, the chat is looked at for some seconds: with its last activity as it was,
// or, for a message to the main agent, with no name yet, the message wasn't sent, and otherwise it
// may have arrived (`doubt`).
//
// Nothing here sends by itself. `press`, a person's Send again, reads the chat first, and lets the
// message go only when it isn't there and the person was told of any doubt before. A lock of the
// copy's own (page-locks.ts), held from the press until the outcome is known, keeps every other
// page, and a second press, from sending it too, and tells a page that opens which copies still
// have one that minds them: those left without are looked after by the first page that takes their
// lock.
// See ../../../docs/client.md

import type { PageLocks, Release } from "./page-locks.ts";
import type { PageClock, PageStorage } from "./page-storage.ts";

/** A chat as a read of it shows it: when it was last active, an RFC 3339 string; whether it has no
 * name yet; its turns, each its number and what a person said in it, `to` the sub-agent it was sent
 * to; and its queued messages, each with when it was queued. */
export interface ChatReading {
  activity: string;
  unnamed: boolean;
  turns: readonly { seq: number; said: readonly { text: string; to?: string }[] }[];
  queued: readonly { id: string; text: string; at: string }[];
}

/** A chat as it was last read when a message went: its last activity, the number of its last turn,
 * the ids of its queued messages, those of them that say the same, and how many messages that say
 * the same the service had taken since that read. */
export interface Before {
  activity: string;
  turn: number;
  queued: readonly string[];
  same: readonly string[];
  known: number;
}

/** What a page does about a message: it is being sent, its chat is being looked at, or it wasn't
 * sent, or may not have been, and waits for the person. */
export type CopyState = "sending" | "looking" | "unsent";

/** The copy of a message: its id; its text; its context, its chat once it has one, and the
 * sub-agent it is sent to, absent for the main agent; when it was written; the chat before it,
 * absent when it hadn't been read; its state; whether it may have arrived; whether the service
 * refused it; whether its chat, or the context a chat was to be made in, is gone; whether its chat
 * couldn't be read when it was to be sent again; the problem its last try met; and whether the
 * person discarded it. */
export interface Copy {
  id: string;
  text: string;
  context: string;
  chat?: string;
  to?: string;
  at: number;
  before?: Before;
  state: CopyState;
  doubt: boolean;
  refused: boolean;
  gone: boolean;
  unread: boolean;
  problem?: string;
  discarded: boolean;
}

/** A copy as the page shows it: `lasting`, whether it outlasts the page. */
export interface UnsentMessage extends Copy {
  lasting: boolean;
}

/** A message to write a copy of. */
export interface Draft {
  text: string;
  context: string;
  chat?: string;
  to?: string;
}

/** Where messages are written: a chat, or, with no chat, the place in a context where one begins.
 * */
export interface Home {
  context: string;
  chat?: string;
}

/** Why a request wasn't answered as asked: its status, 0 or absent when no answer came, and its
 * text. */
export interface Trouble {
  status?: number;
  text: string;
}

/** What a request to the service resolves to. */
export type Asked<T> = { ok: true; data: T } | { ok: false; trouble: Trouble };

/** The service the messages are the chats of: `create`, a chat in a context, by its id and as it is
 * read, and `read`, a chat. */
export interface ChatService {
  create(context: string): Promise<Asked<{ chat: string; reading: ChatReading }>>;
  read(context: string, chat: string): Promise<Asked<ChatReading>>;
}

/** What the messages are kept with. */
export interface UnsentDependencies {
  storage(): PageStorage | undefined;
  locks: PageLocks;
  clock: PageClock;
  service: ChatService;
  id(): string;
}

/** What a stream's opening resolves to, as far as a message's fate goes. */
export type Sent =
  { ok: true } | { ok: false; problem: { title: string; detail?: string; status?: number } };

/** What each copy's key begins with, its id after it. */
export const COPY_KEY = "mikoshi.unsent.";

/** What each copy's lock is named, its id after it. */
export const COPY_LOCK = "mikoshi.unsent-lock.";

/** The waits, in milliseconds, before each look at a chat whose message's fate isn't known. */
export const LOOKS: readonly number[] = [0, 1000, 2000, 3000];

/** How long a page waits before it asks whether another still minds a copy, in milliseconds: one
 * that has just written it takes its lock meanwhile. */
export const MINDED = 300;

interface Baseline {
  reading: ChatReading;
  known: readonly string[];
}

const NOT_FOUND = 404;

const NEVER = { activity: "", turn: Infinity, queued: [] };

const lastTurn = ({ turns }: ChatReading): number => turns.at(-1)?.seq ?? 0;

const isText = (value: unknown): value is string => typeof value === "string";

const isOptional = (value: unknown): boolean => value === undefined || isText(value);

const isBefore = (value: unknown): value is Before => {
  if (value === null || typeof value !== "object") return false;
  const { activity, turn, queued, same, known } = value as Partial<Record<keyof Before, unknown>>;
  return (
    isText(activity) &&
    typeof turn === "number" &&
    typeof known === "number" &&
    [queued, same].every((ids) => Array.isArray(ids) && ids.every(isText))
  );
};

const STATES: readonly unknown[] = ["sending", "looking", "unsent"] satisfies CopyState[];

function parsed(id: string, entry: string | null): Copy | undefined {
  try {
    const value: unknown = JSON.parse(entry ?? "null");
    if (value === null || typeof value !== "object") return undefined;
    const copy = value as Record<keyof Copy, unknown>;
    if (!isText(copy.text) || !isText(copy.context) || copy.text.trim() === "") return undefined;
    if (!isOptional(copy.chat) || !isOptional(copy.to)) return undefined;
    return {
      id,
      text: copy.text,
      context: copy.context,
      ...(isText(copy.chat) && { chat: copy.chat }),
      ...(isText(copy.to) && { to: copy.to }),
      at: typeof copy.at === "number" ? copy.at : 0,
      ...(isBefore(copy.before) && { before: copy.before }),
      state: STATES.includes(copy.state) ? (copy.state as CopyState) : "looking",
      doubt: copy.doubt !== false,
      refused: copy.refused === true,
      gone: copy.gone === true,
      unread: copy.unread === true,
      ...(isText(copy.problem) && { problem: copy.problem }),
      discarded: copy.discarded === true,
    };
  } catch {
    return undefined;
  }
}

const others = ({ before }: Copy, reading: ChatReading): number => {
  if (before === undefined) return 0;
  const waiting = new Set(reading.queued.map(({ id }) => id));
  return before.known + before.same.filter((id) => !waiting.has(id)).length;
};

const fresh = (
  { text, to }: Pick<Copy, "text" | "to">,
  since: Pick<Before, "activity" | "turn" | "queued">,
  reading: ChatReading,
): number =>
  reading.queued.filter(
    (message) =>
      message.text === text &&
      !since.queued.includes(message.id) &&
      !(Date.parse(message.at) < Date.parse(since.activity)),
  ).length +
  reading.turns
    .filter(({ seq }) => seq > since.turn)
    .flatMap(({ said }) => said)
    .filter((said) => said.text === text && said.to === to).length;

const isShown = (copy: Copy, reading: ChatReading): boolean =>
  copy.before !== undefined && fresh(copy, copy.before, reading) > others(copy, reading);

const mayHaveArrived = ({ before, to }: Copy, reading: ChatReading): boolean =>
  before?.activity !== reading.activity && !(reading.unnamed && to === undefined);

const troubleOf = ({
  title,
  detail,
  status,
}: Extract<Sent, { ok: false }>["problem"]): Trouble => ({
  status,
  text: detail ? `${title}: ${detail}` : title,
});

const within = ({ status = 0 }: Trouble, hundred: number) => Math.floor(status / 100) === hundred;

/** The page's unsent messages: `start`, which takes up those the storage holds; `at`, those of one
 * home, and `list`, all of them, the oldest first; `write`, a copy of a message about to go;
 * `create`, the chat of a first message; `carry`, the sending of a message its copy follows;
 * `saw`, a read of a chat; `press`, a person's Send again; `discard`, `restore`, and `leave`;
 * `forget`, the messages that went with their chat; `lost`, a chat that is gone; and `heard`, a
 * change another page made to the storage. Dispatches `change`, an Event, each time a copy
 * changes. */
export class UnsentMessages extends EventTarget {
  readonly #given: UnsentDependencies;
  readonly #copies = new Map<string, Copy>();
  readonly #unkept = new Set<string>();
  readonly #held = new Map<string, Release>();
  readonly #pressed = new Set<string>();
  readonly #awaited = new Set<string>();
  readonly #baselines = new Map<string, Baseline>();

  constructor(given: UnsentDependencies) {
    super();
    this.#given = given;
  }

  /** Takes up the copies the storage holds: one that waits for the person is shown as it is, and
   * one that was being sent, looked for, or discarded is taken up once no page minds it any more.
   * An entry that can't be read is left where it is. */
  start(): void {
    for (const id of this.#stored()) {
      const copy = this.#read(id);
      if (copy === undefined) continue;
      this.#copies.set(id, copy);
      if (copy.state !== "unsent" || copy.discarded) void this.#recover(id);
    }
    this.#changed();
  }

  /** Every copy, the oldest first. */
  list(): UnsentMessage[] {
    return [...this.#copies.values()]
      .sort((a, b) => a.at - b.at)
      .map((copy) => ({ ...copy, lasting: !this.#unkept.has(copy.id) }));
  }

  /** The copies of `home` a person can act on, the oldest first: not one being sent, nor one that
   * another page discarded. */
  at(home: Home): UnsentMessage[] {
    return this.list().filter(
      (copy) =>
        copy.state !== "sending" &&
        (!copy.discarded || this.#held.has(copy.id)) &&
        this.#isAt(copy, home),
    );
  }

  /** Writes the copy of `draft`, about to be sent, and returns its id. The messages discarded at
   * its home go for good. */
  write({ text, context, chat, to }: Draft): string {
    this.leave({ context, chat });
    const id = this.#given.id();
    this.#save({
      id,
      text,
      context,
      ...(chat !== undefined && { chat }),
      ...(to !== undefined && { to }),
      at: this.#given.clock.now(),
      ...(chat !== undefined && this.#before(chat, text)),
      state: "sending",
      doubt: false,
      refused: false,
      gone: false,
      unread: false,
      discarded: false,
    });
    return id;
  }

  /** Makes the chat of copy `id`, which has none, and resolves to its id once the copy holds it, or
   * to undefined when none was made, and the message so wasn't sent. */
  async create(id: string): Promise<string | undefined> {
    await this.#hold(id);
    const copy = this.#copies.get(id);
    if (copy === undefined) return undefined;
    const made = await this.#given.service.create(copy.context);
    if (!made.ok) {
      this.#settle(id, { gone: made.trouble.status === NOT_FOUND, problem: made.trouble.text });
      return undefined;
    }
    const { chat, reading } = made.data;
    this.#baselines.set(chat, { reading, known: [] });
    this.#save({ ...copy, chat, ...this.#before(chat, copy.text) });
    return chat;
  }

  /** `open`, which sends copy `id`'s message, with the copy following its outcome: cleared by a
   * 2xx, unsent by a 4xx, and otherwise the chat looked at. */
  carry<R extends Sent>(
    id: string,
    open: (signal: AbortSignal) => Promise<R>,
  ): (signal: AbortSignal) => Promise<R> {
    return async (signal) => {
      await this.#hold(id);
      const sent = await open(signal);
      const trouble = sent.ok ? undefined : troubleOf(sent.problem);
      if (trouble === undefined || within(trouble, 2)) this.#taken(id);
      else if (within(trouble, 4) && trouble.status !== NOT_FOUND) this.#refuse(id, trouble.text);
      else void this.#look(id, trouble);
      return sent;
    };
  }

  /** Takes in `reading`, a read of chat `chat`: clears each copy whose message it shows, and is
   * what the chat's next message goes by, unless a later one was seen. */
  saw(chat: string, reading: ChatReading): void {
    for (const { id } of this.list()) {
      const copy = this.#copies.get(id);
      if (copy?.chat !== chat || copy.state === "sending" || copy.refused) continue;
      if (!isShown(copy, reading)) continue;
      this.#clear(id);
      this.#account(
        chat,
        copy.text,
        (other) => this.#isMinded(other) && fresh(other, other.before ?? NEVER, reading) > 0,
      );
    }
    const last = this.#baselines.get(chat);
    if (last && Date.parse(reading.activity) < Date.parse(last.reading.activity)) return;
    this.#baselines.set(chat, { reading, known: this.#stillKnown(last, reading) });
  }

  /** A person's Send again of copy `id`: resolves to whether the message is to go now, through
   * `create` when it has no chat, and then `carry`. The chat is read first. It isn't to go when the
   * chat shows it, when the chat is gone or can't be read, when it may have arrived and the person
   * hadn't been told, or while it is under way here or in another page. */
  async press(id: string): Promise<boolean> {
    if (this.#pressed.has(id) || this.#held.has(id)) return false;
    this.#pressed.add(id);
    try {
      if (!(await this.#hold(id, false))) return false;
      const copy = this.#latest(id);
      if (copy === undefined || copy.state !== "unsent" || copy.discarded || copy.gone) {
        this.#release(id);
        return false;
      }
      if (copy.chat === undefined) return this.#go({ ...copy });
      this.#save({ ...copy, state: "looking" });
      const read = await this.#given.service.read(copy.context, copy.chat);
      if (!read.ok) {
        const gone = read.trouble.status === NOT_FOUND;
        this.#settle(id, { gone, unread: !gone, problem: read.trouble.text });
        return false;
      }
      this.saw(copy.chat, read.data);
      const now = this.#copies.get(id);
      if (now === undefined) return false;
      const doubt = !now.refused && mayHaveArrived(now, read.data);
      if (doubt && !now.doubt) {
        this.#settle(id, { doubt });
        return false;
      }
      return this.#go({ ...now, doubt, ...(!doubt && this.#before(copy.chat, copy.text)) });
    } finally {
      this.#pressed.delete(id);
    }
  }

  /** Discards copy `id`, which `restore` puts back until a message is written at its home, or the
   * person leaves it. Nothing is discarded while it is under way. */
  async discard(id: string): Promise<void> {
    if (this.#held.has(id) || !(await this.#hold(id, false))) return;
    const copy = this.#latest(id);
    if (copy?.state === "unsent") this.#save({ ...copy, discarded: true });
    else this.#release(id);
  }

  /** Puts the discarded copy `id` back. */
  restore(id: string): void {
    const copy = this.#copies.get(id);
    if (!copy?.discarded || !this.#held.has(id)) return;
    this.#save({ ...copy, discarded: false });
    this.#release(id);
  }

  /** The person leaves `home`: what this page discarded there goes for good. */
  leave(home: Home): void {
    for (const copy of [...this.#copies.values()]) {
      if (copy.discarded && this.#held.has(copy.id) && this.#isAt(copy, home)) this.#clear(copy.id);
    }
  }

  /** The person deleted the copies `ids` with their chat: they go for good. */
  forget(ids: readonly string[]): void {
    for (const id of ids) if (this.#copies.has(id)) this.#clear(id);
  }

  /** Chat `chat` is gone, so its copies can't be sent. */
  lost(chat: string): void {
    for (const copy of [...this.#copies.values()]) {
      if (copy.chat !== chat || copy.state !== "unsent" || copy.gone) continue;
      this.#save({ ...copy, gone: true });
    }
  }

  /** Another page changed key `key` of the storage from `before` to `after`, null for no entry; a
   * null key is a storage that was emptied, whose copies stay this page's. */
  heard(key: string | null, before: string | null, after: string | null): void {
    if (key === null) {
      for (const id of this.#copies.keys()) this.#unkept.add(id);
      this.#changed();
      return;
    }
    if (!key.startsWith(COPY_KEY)) return;
    const id = key.slice(COPY_KEY.length);
    if (after === null) {
      const copy = parsed(id, before);
      if (copy?.chat !== undefined && !copy.discarded) {
        this.#know(copy.chat, copy.text);
        this.#account(copy.chat, copy.text, ({ id }) => this.#held.has(id) || this.#unkept.has(id));
      }
      if (this.#held.has(id) || !this.#copies.delete(id)) return;
      this.#changed();
      return;
    }
    const copy = parsed(id, after);
    if (copy === undefined || this.#held.has(id)) return;
    this.#copies.set(id, copy);
    this.#unkept.delete(id);
    if (copy.state !== "unsent") void this.#recover(id);
    this.#changed();
  }

  #isMinded({ id, state }: Copy): boolean {
    return state === "unsent" || this.#held.has(id) || this.#unkept.has(id);
  }

  #isAt(copy: Copy, { context, chat }: Home): boolean {
    return chat === undefined
      ? copy.chat === undefined && copy.context === context
      : copy.chat === chat;
  }

  #before(chat: string, text: string): { before?: Before } {
    const baseline = this.#baselines.get(chat);
    if (baseline === undefined) return {};
    const { reading, known } = baseline;
    return {
      before: {
        activity: reading.activity,
        turn: lastTurn(reading),
        queued: reading.queued.map(({ id }) => id),
        same: reading.queued.filter((message) => message.text === text).map(({ id }) => id),
        known: known.filter((taken) => taken === text).length,
      },
    };
  }

  #stillKnown(last: Baseline | undefined, reading: ChatReading): string[] {
    if (last === undefined) return [];
    const since = {
      activity: last.reading.activity,
      turn: lastTurn(last.reading),
      queued: last.reading.queued.map(({ id }) => id),
    };
    return [...new Set(last.known)].flatMap((text) => {
      const taken = last.known.filter((known) => known === text);
      return taken.slice(fresh({ text }, since, reading));
    });
  }

  #know(chat: string, text: string): void {
    const baseline = this.#baselines.get(chat);
    if (baseline) this.#baselines.set(chat, { ...baseline, known: [...baseline.known, text] });
  }

  #account(chat: string, text: string, isCounted: (copy: Copy) => boolean): void {
    for (const copy of [...this.#copies.values()]) {
      if (copy.chat !== chat || copy.text !== text || copy.before === undefined) continue;
      if (!isCounted(copy)) continue;
      this.#save({ ...copy, before: { ...copy.before, known: copy.before.known + 1 } });
    }
  }

  #taken(id: string): void {
    const copy = this.#copies.get(id);
    this.#clear(id);
    if (copy?.chat === undefined) return;
    this.#know(copy.chat, copy.text);
    this.#account(copy.chat, copy.text, (other) => this.#isMinded(other));
  }

  #refuse(id: string, problem: string): void {
    const copy = this.#copies.get(id);
    this.#settle(id, { refused: copy?.doubt === false, problem });
  }

  async #look(id: string, trouble?: Trouble): Promise<void> {
    const copy = this.#copies.get(id);
    const { chat, context } = copy ?? {};
    if (copy === undefined || context === undefined) return this.#release(id);
    if (chat === undefined) return this.#settle(id, { doubt: false, problem: trouble?.text });
    this.#save({ ...copy, state: "looking" });
    const wasRefused = trouble !== undefined && within(trouble, 4);
    let doubt = true;
    for (const wait of wasRefused ? LOOKS.slice(0, 1) : LOOKS) {
      await this.#given.clock.wait(wait);
      const read = await this.#given.service.read(context, chat);
      if (!read.ok && read.trouble.status === NOT_FOUND) {
        return this.#settle(id, { gone: true, problem: trouble?.text });
      }
      if (wasRefused) return this.#refuse(id, trouble.text);
      if (read.ok) this.saw(chat, read.data);
      const now = this.#copies.get(id);
      if (now === undefined) return this.#release(id);
      doubt = !read.ok || mayHaveArrived(now, read.data);
    }
    this.#settle(id, { doubt, problem: trouble?.text });
  }

  async #recover(id: string): Promise<void> {
    if (this.#awaited.has(id)) return;
    this.#awaited.add(id);
    await this.#given.clock.wait(MINDED);
    if (!this.#held.has(id)) await this.#takeUp(id);
    this.#awaited.delete(id);
  }

  async #takeUp(id: string): Promise<void> {
    await this.#hold(id);
    const copy = this.#latest(id);
    if (copy?.discarded) this.#clear(id);
    else if (copy === undefined || copy.state === "unsent") this.#release(id);
    else await this.#look(id);
  }

  #go(copy: Copy): true {
    this.leave(copy);
    const next = { ...copy, state: "sending" as const, refused: false, unread: false };
    delete next.problem;
    this.#save(next);
    return true;
  }

  #settle(id: string, outcome: Partial<Copy>): void {
    const copy = this.#copies.get(id);
    if (copy) this.#save({ ...copy, unread: false, ...outcome, state: "unsent" });
    this.#release(id);
  }

  async #hold(id: string, wait = true): Promise<boolean> {
    if (this.#held.has(id)) return true;
    const release = await this.#given.locks.take(`${COPY_LOCK}${id}`, wait).catch(() => () => {});
    if (release === undefined) return false;
    this.#held.set(id, release);
    return true;
  }

  #release(id: string): void {
    this.#held.get(id)?.();
    this.#held.delete(id);
  }

  #clear(id: string): void {
    this.#copies.delete(id);
    this.#unkept.delete(id);
    this.#drop(`${COPY_KEY}${id}`);
    this.#release(id);
    this.#changed();
  }

  #drop(key: string): void {
    try {
      this.#given.storage()?.removeItem(key);
    } catch {
      return;
    }
  }

  #save(copy: Copy): void {
    this.#copies.set(copy.id, copy);
    if (this.#keep(copy)) this.#unkept.delete(copy.id);
    else this.#unkept.add(copy.id);
    this.#changed();
  }

  #keep({ id, ...copy }: Copy): boolean {
    const key = `${COPY_KEY}${id}`;
    const entry = JSON.stringify(copy);
    const write = () => {
      const storage = this.#given.storage();
      storage?.setItem(key, entry);
      return storage !== undefined;
    };
    try {
      return write();
    } catch {
      this.#drop(key);
      try {
        return write();
      } catch {
        return false;
      }
    }
  }

  #latest(id: string): Copy | undefined {
    if (this.#unkept.has(id)) return this.#copies.get(id);
    const copy = this.#read(id);
    if (copy) this.#copies.set(id, copy);
    else this.#copies.delete(id);
    this.#changed();
    return copy;
  }

  #read(id: string): Copy | undefined {
    try {
      return parsed(id, this.#given.storage()?.getItem(`${COPY_KEY}${id}`) ?? null);
    } catch {
      return this.#copies.get(id);
    }
  }

  #stored(): string[] {
    try {
      const storage = this.#given.storage();
      const keys = Array.from({ length: storage?.length ?? 0 }, (_, at) => storage?.key(at) ?? "");
      return keys
        .filter((key) => key.startsWith(COPY_KEY))
        .map((key) => key.slice(COPY_KEY.length));
    } catch {
      return [];
    }
  }

  #changed(): void {
    this.dispatchEvent(new Event("change"));
  }
}
