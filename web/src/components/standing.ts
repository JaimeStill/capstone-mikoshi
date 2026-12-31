// The rule of the half second, apart from the page: a button that can't be taken back takes a press
// only once it has stood where it is for that long, and only a press that began and ended on it. It
// touches no DOM: still-buttons.ts passes in the frames, the clock, where each button is, and the
// presses, so its logic runs anywhere.

/** How long a button has to stand before it takes a press, in milliseconds of drawn frames. */
export const STANDS = 500;

/** The most that one drawn frame counts for, in milliseconds, however long ago the last one was. */
export const LONGEST_FRAME = 100;

/** How far a button may be from where it came to stand and still stand there, in pixels. */
export const SLACK = 1;

/** How long after a press ends a click may still be that press's, in milliseconds. */
export const CLICK_FOLLOWS = 1000;

/** A distance or a point in the viewport, in pixels. */
export interface Point {
  x: number;
  y: number;
}

/** A box in the viewport, in pixels. */
export interface Place extends Point {
  width: number;
  height: number;
}

/** A button that is whole in view and uncovered, as it is now. */
export interface Seen {
  /** Where it is. */
  place: Place;
  /** How far the person's own scrolling moved it since the last look. */
  scrolled: Point;
  /** Where a pointer presses it: its own box, and its labels'. */
  areas: readonly Place[];
  /** Whether it has the focus, so that a key presses it. */
  isFocused: boolean;
}

/** What presses: a pointer, or one of the two keys that press a button. */
export type Presser = "pointer" | "Enter" | " ";

/** A press as it begins or ends. */
export interface Press<K> {
  by: Presser;
  /** The button that it is on, or undefined when it is on anything else. */
  on: K | undefined;
  /** When the person made it, on the frames' clock. */
  time: number;
  /** Where a pointer is, and how far from there a next press may land and be a second of it. */
  at?: Point & { slop: number };
  /** Whether it is one that can't press a button, such as a key with a modifier. */
  isOther?: boolean;
}

interface Stand {
  means: string;
  seen: Seen | undefined;
  place: Place | undefined;
  stood: number | undefined;
  readyAt: number | undefined;
  turn: number;
}

interface Current<K> {
  by: Presser;
  on: K | undefined;
  turn: number | undefined;
  counts: boolean;
  endedAt: number | undefined;
}

interface Recent<K> {
  on: K | undefined;
  at: (Point & { slop: number }) | undefined;
  age: number | undefined;
}

const apart = (one: Place, other: Place): number =>
  Math.max(
    Math.abs(one.x - other.x),
    Math.abs(one.y - other.y),
    Math.abs(one.x + one.width - other.x - other.width),
    Math.abs(one.y + one.height - other.y - other.height),
  );

const moved = (place: Place, by: Point): Place => ({
  ...place,
  x: place.x + by.x,
  y: place.y + by.y,
});

const isWithin = (at: Point & { slop: number }, area: Place): boolean =>
  at.x >= area.x - at.slop &&
  at.x <= area.x + area.width + at.slop &&
  at.y >= area.y - at.slop &&
  at.y <= area.y + area.height + at.slop;

/**
 * Which of the buttons `K` take a press. A button is ready once it has stood for STANDS, counted in
 * drawn frames, whole in view, uncovered, and meaning the same, no farther than SLACK from where it
 * came to stand; the person's own scrolling carries that place along. A press elsewhere, where the
 * button then comes to be, holds it as long, so the second press of a double one is never for it.
 */
export class Standing<K> {
  #all = new Map<K, Stand>();
  #last: number | undefined;
  #turns = 0;
  #ownFrames = 0;
  #current: Current<K> | undefined;
  #recent: Recent<K>[] = [];

  /** How many buttons are held. */
  get size(): number {
    return this.#all.size;
  }

  /** The held buttons. */
  keys(): K[] {
    return [...this.#all.keys()];
  }

  /** Whether the button is held. */
  has(key: K): boolean {
    return this.#all.has(key);
  }

  /** Holds a button, a press on which would do what `means` says; other words start it anew. */
  hold(key: K, means: string): void {
    const own = this.#all.get(key);
    if (own?.means === means) return;
    this.#all.set(key, {
      means,
      seen: undefined,
      place: undefined,
      stood: undefined,
      readyAt: undefined,
      turn: (this.#turns += 1),
    });
  }

  /** Lets a button go. */
  release(key: K): void {
    this.#all.delete(key);
  }

  /** Whether the button takes a press. */
  isReady(key: K): boolean {
    return this.#all.get(key)?.readyAt !== undefined;
  }

  /** Starts every button anew, as when the page goes out of sight. */
  restart(): void {
    this.#last = undefined;
    for (const own of this.#all.values()) this.#start(own, undefined);
  }

  /** Says that where the buttons are in the next two frames is the person's own doing. */
  movedByPerson(): void {
    this.#ownFrames = 2;
  }

  /** Takes in where the buttons are between two frames: it may start one anew, and readies none. */
  look(seen: ReadonlyMap<K, Seen>): void {
    for (const [key, own] of this.#all) {
      this.#follow(own, seen.get(key));
      this.#holdBack(key, own);
    }
  }

  /** Takes in a drawn frame: when it is, and the buttons that are whole in view and uncovered. */
  frame(now: number, seen: ReadonlyMap<K, Seen>): void {
    const last = this.#last ?? now;
    const counts = Math.min(Math.max(now - last, 0), LONGEST_FRAME);
    this.#last = Math.max(now, last);
    for (const recent of this.#recent) {
      recent.age = recent.age === undefined ? 0 : recent.age + counts;
    }
    this.#recent = this.#recent.filter(({ age }) => age === undefined || age < STANDS);
    for (const [key, own] of this.#all) {
      this.#follow(own, seen.get(key));
      if (own.place) own.stood = own.stood === undefined ? 0 : own.stood + counts;
      this.#holdBack(key, own);
      if (own.stood !== undefined && own.stood >= STANDS) own.readyAt ??= this.#last;
    }
    if (this.#ownFrames > 0) this.#ownFrames -= 1;
  }

  /** Takes in a press as it begins, right after a look. */
  begin(press: Press<K>): void {
    const { by, on, time, at, isOther = false } = press;
    this.#current = {
      by,
      on,
      turn: on === undefined ? undefined : this.#all.get(on)?.turn,
      counts: !isOther && this.#takes(on, time),
      endedAt: undefined,
    };
    this.#remember({ on, at, age: undefined });
  }

  /** Takes in that a key is held down: its press counts no more, wherever it began. */
  repeat(by: Presser): void {
    const on = this.#current?.by === by ? this.#current.on : undefined;
    this.#current = { by, on, turn: undefined, counts: false, endedAt: undefined };
    this.#remember({ on, at: undefined, age: undefined });
  }

  /** Takes in a press as it ends, right after a look, and says whether it counts. */
  end(press: Press<K>): boolean {
    const own = this.#current;
    if (own?.by !== press.by || own.endedAt !== undefined) return false;
    own.endedAt = press.time;
    own.counts &&= own.on === press.on && this.#isAsBegun(own) && this.#takes(own.on, press.time);
    return own.counts;
  }

  /** Forgets the press under way, as when the browser takes it for a scroll. */
  cancel(): void {
    this.#current = undefined;
  }

  /** Takes in that the person moves the focus, so the next key is no second press of the last. */
  movesFocus(): void {
    this.#recent = this.#recent.filter(({ at }) => at !== undefined);
  }

  /** Whether a click on the button counts, right after a look: once for a press that did, and with
   * no press before it, as from a script or a screen reader, when the button is ready. */
  takesClick(key: K, time: number): boolean {
    const own = this.#current;
    const isOfPress =
      own !== undefined && !(own.endedAt !== undefined && time - own.endedAt > CLICK_FOLLOWS);
    if (!isOfPress) return this.#takes(key, time);
    const counts =
      own.counts && own.endedAt !== undefined && own.on === key && this.#isAsBegun(own);
    own.counts = false;
    return counts && this.#takes(key, time);
  }

  #takes(key: K | undefined, time: number): boolean {
    const readyAt = key === undefined ? undefined : this.#all.get(key)?.readyAt;
    return readyAt !== undefined && time >= readyAt;
  }

  #isAsBegun({ on, turn }: Current<K>): boolean {
    return on !== undefined && this.#all.get(on)?.turn === turn;
  }

  #start(own: Stand, seen: Seen | undefined): void {
    own.seen = seen;
    own.place = seen?.place;
    own.stood = undefined;
    own.readyAt = undefined;
    own.turn = this.#turns += 1;
  }

  #follow(own: Stand, seen: Seen | undefined): void {
    if (!seen || !own.place) {
      this.#start(own, seen);
      return;
    }
    own.seen = seen;
    const carried = moved(own.place, seen.scrolled);
    const isCarried = apart(carried, seen.place) < apart(own.place, seen.place);
    const stands = isCarried ? carried : own.place;
    if (apart(stands, seen.place) <= SLACK) own.place = stands;
    else if (this.#ownFrames > 0 && this.#isSameSize(own.place, seen.place)) own.place = seen.place;
    else this.#start(own, seen);
  }

  #isSameSize(one: Place, other: Place): boolean {
    return (
      Math.abs(one.width - other.width) <= SLACK && Math.abs(one.height - other.height) <= SLACK
    );
  }

  #holdBack(key: K, own: Stand): void {
    const { seen } = own;
    if (!seen || own.stood === undefined) return;
    for (const { on, at, age = 0 } of this.#recent) {
      const isThere = at ? seen.areas.some((area) => isWithin(at, area)) : seen.isFocused;
      if (on === key || !isThere || age >= own.stood) continue;
      own.stood = age;
      own.readyAt = undefined;
      own.turn = this.#turns += 1;
    }
  }

  #remember(recent: Recent<K>): void {
    this.#recent.push(recent);
  }
}
