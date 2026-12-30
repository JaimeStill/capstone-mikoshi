// Finds rows by words and by a context, a page at a time, through a service and by a clock that are
// both passed in: the chats, by their names and contexts. Words are looked for once the person has
// stopped typing for FIND_DELAY, and a context at once. Each look drops the one before it, so the
// newest alone is ever shown. The rows found stay while newer words are looked for, so that a quick
// answer moves nothing, and go once it has taken SLOW, or at once when the context is another.

/** The milliseconds after the last change of the words before they are looked for. */
export const FIND_DELAY = 150;

/** The milliseconds after which the rows of older words go while newer ones are looked for. */
export const SLOW = 600;

/** What is looked for: words, blank for any, in a context and those beneath it, undefined for
 * all. */
export interface Sought {
  readonly words: string;
  readonly within?: string;
}

/** What a page of rows is asked for by: what is looked for, and the cursor the page before it
 * returned, absent for the first page. */
export interface FinderQuery extends Sought {
  readonly cursor?: string;
}

/** A page of rows: the rows, how many there are in all when the page says, and the cursor of the
 * page after it, absent on the last. */
export interface FinderPage<T> {
  readonly items: readonly T[];
  readonly total?: number;
  readonly next?: string;
}

/** A page, or the problem that refused it. */
export type FinderAnswer<T, P> =
  { readonly ok: true; readonly data: FinderPage<T> } | { readonly ok: false; readonly problem: P };

/** What a finder reads through: a page of rows, abandoned once `signal` aborts. */
export type FinderService<T, P> = (
  query: FinderQuery,
  signal: AbortSignal,
) => Promise<FinderAnswer<T, P>>;

/** What a finder waits by: does `work` after `ms` milliseconds, unless the function it returns is
 * called first. */
export type FinderClock = (ms: number, work: () => void) => () => void;

/** Where a finder's first page stands. */
export type FinderState = "reading" | "ready" | "failed";

/** Where the page after those read stands: there is none, it can be read, it is being read, or its
 * read failed and can be tried again. */
export type FinderRest = "none" | "more" | "reading" | "failed";

const sameWords = (words: string): string => words.trim().split(/\s+/).join(" ");

/** The rows of `service` that are looked for, waiting by `clock`: `look` looks for something else,
 * `more` reads the next page, `again` looks for the same anew, and `stop` drops what is being read.
 * Dispatches `change` after each change of what it holds. */
export class ChatFinder<T, P> extends EventTarget {
  readonly #service: FinderService<T, P>;
  readonly #clock: FinderClock;
  #sought: Sought | undefined;
  #found: Sought = { words: "" };
  #items: readonly T[] = [];
  #total: number | undefined;
  #next: string | undefined;
  #state: FinderState = "reading";
  #rest: FinderRest = "none";
  #problem: P | undefined;
  #read: AbortController | undefined;
  #waits: (() => void)[] = [];

  constructor(service: FinderService<T, P>, clock: FinderClock) {
    super();
    this.#service = service;
    this.#clock = clock;
  }

  /** The rows read so far, in the service's order. */
  get items(): readonly T[] {
    return this.#items;
  }

  /** How many rows there are in all; undefined when the service didn't say. */
  get total(): number | undefined {
    return this.#total;
  }

  /** What `items` answers, which older words are while newer ones are looked for. */
  get found(): Sought {
    return this.#found;
  }

  /** Where the first page stands. */
  get state(): FinderState {
    return this.#state;
  }

  /** Where the page after those read stands. */
  get rest(): FinderRest {
    return this.#rest;
  }

  /** The problem that the last read failed with; undefined unless it failed. */
  get problem(): P | undefined {
    return this.#problem;
  }

  /** Looks for `words` in `within`, unless that is what is looked for already. */
  look({ words, within }: Sought): void {
    const before = this.#sought;
    const next = { words: sameWords(words), within };
    if (before && before.words === next.words && before.within === within) return;
    this.#sought = next;
    this.#drop();
    if (this.#state !== "ready" || before?.within !== within) this.#clear();
    else {
      this.#rest = "none";
      this.#waits.push(this.#clock(SLOW, () => this.#emptied()));
    }
    if (!before || before.within !== within || next.words === "") void this.#first(next);
    else this.#waits.push(this.#clock(FIND_DELAY, () => void this.#first(next)));
    this.#changed();
  }

  /** Reads the page after those read, when there is one and it isn't being read. */
  async more(): Promise<void> {
    const cursor = this.#next;
    if (cursor === undefined || (this.#rest !== "more" && this.#rest !== "failed")) return;
    this.#rest = "reading";
    this.#problem = undefined;
    this.#changed();
    const answer = await this.#page({ ...this.#found, cursor });
    if (!answer) return;
    if (answer.ok) {
      this.#items = [...this.#items, ...answer.data.items];
      this.#follow(answer.data.next);
    } else {
      this.#rest = "failed";
      this.#problem = answer.problem;
    }
    this.#changed();
  }

  /** Looks for the same again from its first page, as after a failure. */
  again(): void {
    if (!this.#sought) return;
    this.#drop();
    this.#clear();
    void this.#first(this.#sought);
    this.#changed();
  }

  /** Drops what is being read or waited for. */
  stop(): void {
    this.#drop();
  }

  async #first(sought: Sought): Promise<void> {
    const answer = await this.#page(sought);
    if (!answer) return;
    this.#drop();
    this.#clear();
    this.#found = sought;
    if (answer.ok) {
      this.#state = "ready";
      this.#items = answer.data.items;
      this.#total = answer.data.total;
      this.#follow(answer.data.next);
    } else {
      this.#state = "failed";
      this.#problem = answer.problem;
    }
    this.#changed();
  }

  async #page(query: FinderQuery): Promise<FinderAnswer<T, P> | undefined> {
    const read = new AbortController();
    this.#read = read;
    const answer = await this.#service(query, read.signal);
    return read.signal.aborted ? undefined : answer;
  }

  #follow(next: string | undefined): void {
    this.#next = next;
    this.#rest = next === undefined ? "none" : "more";
  }

  #emptied(): void {
    this.#clear();
    this.#changed();
  }

  #clear(): void {
    this.#state = "reading";
    this.#items = [];
    this.#total = undefined;
    this.#problem = undefined;
    this.#follow(undefined);
  }

  #drop(): void {
    this.#read?.abort();
    this.#read = undefined;
    for (const cancel of this.#waits.splice(0)) cancel();
  }

  #changed(): void {
    this.dispatchEvent(new Event("change"));
  }
}
