// A live read of an event sequence, kept for as long as a view shows it: each event the read
// delivers, in order, with the moment it arrived, so a view can show what it has read and how long
// each event took to reach it. The sequence is anything with an EventSequence's `read`, as
// web-app-sdk's sseSequence makes one over the relay's event stream; the feed starts one read and
// ends it when the view stops it, and a read that fails ends the feed with the failure's message.
// It holds nothing between reads: a feed started again reads from where its sequence starts it.

/** An event as a feed keeps it, a CloudEvent's attributes by their names, its extensions in
 * `extensions`, as web-app-sdk's CloudEvent carries them. */
export interface FeedEvent {
  readonly id: string;
  readonly type: string;
  readonly source: string;
  readonly subject?: string;
  readonly time?: string;
  readonly data?: unknown;
  readonly extensions?: Readonly<Record<string, string>>;
}

/** What a feed reads: one read of a sequence that delivers each event until `signal` aborts. */
export interface FeedSequence {
  read(options: { signal?: AbortSignal }): AsyncIterable<{ readonly event: FeedEvent }>;
}

/** An event the feed read, and `received`, the epoch milliseconds it arrived at. */
export interface Received {
  event: FeedEvent;
  received: number;
}

/** Where a feed's read stands: not started, reading, stopped by its view, or failed. */
export type FeedState = "idle" | "reading" | "stopped" | "failed";

/** A live read of `sequence`, timing each arrival by `now`: `start` opens the read, `stop` ends it,
 * `events` lists what it read, oldest first, `state` says where it stands, and `failure` is the
 * failed read's message. Dispatches `change` after each event it reads and each change of state. */
export class EventFeed extends EventTarget {
  readonly #sequence: FeedSequence;
  readonly #now: () => number;
  #events: Received[] = [];
  #state: FeedState = "idle";
  #failure = "";
  #abort?: AbortController;

  constructor(sequence: FeedSequence, now: () => number = Date.now) {
    super();
    this.#sequence = sequence;
    this.#now = now;
  }

  /** The events read, oldest first. */
  get events(): readonly Received[] {
    return this.#events;
  }

  /** Where the read stands. */
  get state(): FeedState {
    return this.#state;
  }

  /** The failed read's message; empty unless the read failed. */
  get failure(): string {
    return this.#failure;
  }

  /** Opens the read, ending any the feed holds, and forgets what an earlier read read. */
  start(): void {
    this.#abort?.abort();
    const abort = new AbortController();
    this.#abort = abort;
    this.#events = [];
    this.#failure = "";
    this.#state = "reading";
    this.#changed();
    void this.#read(abort.signal);
  }

  /** Ends the read, keeping what it read. */
  stop(): void {
    if (!this.#abort) return;
    this.#abort.abort();
    this.#abort = undefined;
    if (this.#state === "reading") {
      this.#state = "stopped";
      this.#changed();
    }
  }

  async #read(signal: AbortSignal): Promise<void> {
    try {
      for await (const { event } of this.#sequence.read({ signal })) {
        if (signal.aborted) return;
        this.#events = [...this.#events, { event, received: this.#now() }];
        this.#changed();
      }
      if (signal.aborted || this.#state !== "reading") return;
      this.#state = "stopped";
    } catch (error) {
      if (signal.aborted) return;
      this.#state = "failed";
      this.#failure = error instanceof Error ? error.message : String(error);
    }
    this.#changed();
  }

  #changed(): void {
    this.dispatchEvent(new Event("change"));
  }
}
