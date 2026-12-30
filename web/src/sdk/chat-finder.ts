// Finds rows by words and by a context, a page at a time, through a service and by a clock that are
// both passed in: the chats, by their names and contexts, and the turns, by what was said in them.
// Words are looked for once the person has stopped typing for FIND_DELAY, and a context at once.
// Each look drops the one before it, so the newest alone is ever shown. The rows found stay while
// newer words are looked for, so that a quick answer moves nothing, and go once it has taken SLOW,
// or at once when the context is another. A ChatSearch looks for the same in both: what was said is
// asked for after a longer pause, SAID_DELAY, only by words that its service takes, and shown once
// the names are, so that nothing found late moves what stands over it, and either half can fail
// while the other holds. Rows shown can be read again, as many as there are, and stay until the
// answer is there; and a row that is known to have changed is edited where it stands. No search
// here asks a model.

/** The milliseconds after the last change of the words before they are looked for. */
export const FIND_DELAY = 150;

/** The milliseconds after which the rows of older words go while newer ones are looked for. */
export const SLOW = 600;

/** The milliseconds after the last change of the words before what was said is searched for them,
 * which costs the service more than the names do. */
export const SAID_DELAY = 300;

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

/** How a finder looks: `delay` in place of FIND_DELAY, `slow` in place of SLOW, 0 for rows that go
 * at once, and `takes`, whether its service is asked for what is looked for, always by default. */
export interface FinderManner {
  delay?: number;
  slow?: number;
  takes?: (sought: Sought) => boolean;
}

/** Where a finder's first page stands: `idle` while its service isn't asked for what is looked
 * for. */
export type FinderState = "idle" | "reading" | "ready" | "failed";

/** Where the page after those read stands: there is none, it can be read, it is being read, or its
 * read failed and can be tried again. */
export type FinderRest = "none" | "more" | "reading" | "failed";

const sameWords = (words: string): string => words.trim().split(/\s+/).join(" ");

/** The rows of `service` that are looked for, waiting by `clock`: `look` looks for something else,
 * `more` reads the next page, `again` looks for the same anew, `refresh` reads the rows shown
 * again, `edit` changes them where they stand, and `stop` drops what is being read. Dispatches
 * `change` after each change of what it holds. */
export class ChatFinder<T, P> extends EventTarget {
  readonly #service: FinderService<T, P>;
  readonly #clock: FinderClock;
  readonly #manner: Required<FinderManner>;
  #sought: Sought | undefined;
  #found: Sought = { words: "" };
  #items: readonly T[] = [];
  #total: number | undefined;
  #next: string | undefined;
  #state: FinderState = "reading";
  #rest: FinderRest = "none";
  #problem: P | undefined;
  #read: AbortController | undefined;
  #isRefreshing = false;
  #waits: (() => void)[] = [];

  constructor(service: FinderService<T, P>, clock: FinderClock, manner: FinderManner = {}) {
    super();
    this.#service = service;
    this.#clock = clock;
    this.#manner = { delay: FIND_DELAY, slow: SLOW, takes: () => true, ...manner };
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
    const { delay, slow, takes } = this.#manner;
    if (!takes(next)) {
      this.#clear();
      this.#state = "idle";
      this.#found = next;
      this.#changed();
      return;
    }
    if (this.#state !== "ready" || before?.within !== within || slow === 0) this.#clear();
    else {
      this.#rest = "none";
      this.#waits.push(this.#clock(slow, () => this.#emptied()));
    }
    if (!before || before.within !== within || next.words === "") void this.#first(next);
    else this.#waits.push(this.#clock(delay, () => void this.#first(next)));
    this.#changed();
  }

  /** Reads the page after those read, when there is one and it isn't being read. */
  async more(): Promise<void> {
    const cursor = this.#next;
    if (cursor === undefined || (this.#rest !== "more" && this.#rest !== "failed")) return;
    this.#rest = "reading";
    this.#problem = undefined;
    this.#changed();
    if (this.#isRefreshing) return;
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
    if (!this.#sought || this.#state === "idle") return;
    this.#drop();
    this.#clear();
    void this.#first(this.#sought);
    this.#changed();
  }

  /** Reads the rows shown again, from the first on until there are as many, and shows them in one
   * change. Until then those shown stay, and a refusal leaves them. A page more asked for
   * meanwhile is read with them. While there are no rows of what is looked for, it is looked for
   * anew. */
  async refresh(): Promise<void> {
    const sought = this.#sought;
    if (!sought || this.#state === "idle") return;
    if (this.#state !== "ready") return this.again();
    if (this.#found !== sought) return this.#first(sought);
    const items: T[] = [];
    let first: FinderPage<T> | undefined;
    let next: string | undefined;
    do {
      const reading = this.#page({ ...sought, cursor: next });
      this.#isRefreshing = true;
      const answer = await reading;
      if (!answer) return;
      if (!answer.ok) {
        this.#isRefreshing = false;
        if (this.#rest !== "reading") return;
        this.#rest = "failed";
        this.#problem = answer.problem;
        return this.#changed();
      }
      first ??= answer.data;
      items.push(...answer.data.items);
      next = answer.data.next;
    } while (
      next !== undefined &&
      items.length < this.#items.length + (this.#rest === "reading" ? 1 : 0)
    );
    this.#isRefreshing = false;
    this.#problem = undefined;
    this.#items = items;
    this.#total = first.total;
    this.#follow(next);
    this.#changed();
  }

  /** Puts what `change` makes of each row in its place, and takes away one it makes undefined of.
   * What is being read meanwhile, which may not know of the change, is read again. */
  edit(change: (item: T) => T | undefined): void {
    const items = this.#items.map(change).filter((item) => item !== undefined);
    const gone = this.#items.length - items.length;
    if (gone === 0 && items.every((item, at) => item === this.#items[at])) return;
    this.#items = items;
    if (this.#total !== undefined) this.#total -= gone;
    this.#changed();
    if (this.#read) void this.refresh();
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
    this.#read?.abort();
    this.#isRefreshing = false;
    const read = new AbortController();
    this.#read = read;
    const answer = await this.#service(query, read.signal);
    if (read.signal.aborted) return undefined;
    this.#read = undefined;
    return answer;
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
    this.#isRefreshing = false;
    for (const cancel of this.#waits.splice(0)) cancel();
  }

  #changed(): void {
    this.dispatchEvent(new Event("change"));
  }
}

/** Where the search of what was said stands: `none` while no words are looked for, `short` for
 * words too short for it, `reading`, `ready`, or `failed`. */
export type SaidState = "none" | "short" | "reading" | "ready" | "failed";

const isLongEnough = ({ words }: Sought): boolean =>
  words.split(" ").some((word) => [...word].length > 1);

/** The search of the chats: `names`, a finder of the chats by their names and contexts through
 * `names`, and `said`, one of the turns by what was said in them through `said`, both waiting by
 * `clock`. `look` has both look for the same, `refresh` reads the rows of both again, and `stop`
 * stops both. Dispatches `change` after each change of either. */
export class ChatSearch<T, S, P> extends EventTarget {
  /** The chats found by name and context. */
  readonly names: ChatFinder<T, P>;
  /** The turns found by what was said, read only while words of two characters are looked for. */
  readonly said: ChatFinder<S, P>;
  #words = "";

  constructor(names: FinderService<T, P>, said: FinderService<S, P>, clock: FinderClock) {
    super();
    this.names = new ChatFinder(names, clock);
    this.said = new ChatFinder(said, clock, { delay: SAID_DELAY, slow: 0, takes: isLongEnough });
    for (const half of [this.names, this.said]) {
      half.addEventListener("change", () => this.dispatchEvent(new Event("change")));
    }
  }

  /** Where the search of what was said stands, `reading` until the names answer the same words. */
  get saidState(): SaidState {
    if (this.#words === "") return "none";
    if (this.said.state === "idle") return "short";
    const isBehind = this.names.state === "reading" || this.names.found.words !== this.#words;
    return isBehind ? "reading" : this.said.state;
  }

  /** Looks for `words` in `within` in both. */
  look(sought: Sought): void {
    this.#words = sameWords(sought.words);
    this.names.look(sought);
    this.said.look(sought);
  }

  /** Reads the rows of both again, those shown staying until each is answered. */
  refresh(): void {
    void this.names.refresh();
    void this.said.refresh();
  }

  /** Drops what either reads or waits for. */
  stop(): void {
    this.names.stop();
    this.said.stop();
  }
}
