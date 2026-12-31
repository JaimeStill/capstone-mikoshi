// One random walk: a seed, from which come the person's choices and, apart from them, the server's
// troubles, so that a person takes the same steps whatever order the page asks in; the steps
// taken; and the means every kind of walk shares: a press where a person can, a wait for the
// screen to be right, and an address gone to.

import { setTimeout as sleep } from "node:timers/promises";

import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { problem } from "../browser/support/api.ts";
import type { SendTrouble } from "../browser/support/api.ts";
import { pointer, pressPoint } from "../browser/support/app.ts";
import type { Point } from "../browser/support/app.ts";
import { resize } from "../browser/support/arranged.ts";
import type { Served } from "../browser/support/build.ts";
import type { Fault } from "./rules.ts";

/** Chance, the same for the same seed. */
export class Chance {
  #state: number;

  constructor(seed: number) {
    this.#state = Math.imul(seed + 1, 0x9e3779b1);
  }

  /** A number from 0 up to 1. */
  next(): number {
    this.#state = (this.#state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(this.#state ^ (this.#state >>> 15), this.#state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  }

  /** Whether something that happens `share` of the time happens. */
  is(share: number): boolean {
    return this.next() < share;
  }

  /** One of `these`. */
  pick<T>(these: readonly T[]): T {
    return these[Math.floor(this.next() * these.length)];
  }

  /** A whole number from 0 up to `most`. */
  below(most: number): number {
    return Math.floor(this.next() * most);
  }
}

/** What ends a walk that found the client at fault. */
export class Broken extends Error {
  readonly fault: Fault;

  constructor(fault: Fault) {
    super(fault.how);
    this.fault = fault;
  }
}

/** The header that marks a request as the walk's own, which no trouble meets. */
export const OWN = "x-walk";

const SETTLES_MS = 12_000;
const POLL_MS = 100;
const TRIES = 4;

/** A walk with `seed`, in a page of `browser`. */
export class Walk {
  readonly browser: Browser;
  /** The person's choices. */
  readonly person: Chance;
  /** The server's troubles. */
  readonly server: Chance;
  /** The steps taken, in words. */
  readonly steps: string[] = [];
  /** How often each step that the walk can take was taken, by its name. */
  readonly taken = new Map<string, number>();
  /** Whether the server gives no more trouble. */
  isCalm = false;
  readonly #ends: (() => Promise<void> | void)[] = [];

  constructor(browser: Browser, seed: number) {
    this.browser = browser;
    this.person = new Chance(seed);
    this.server = new Chance(seed ^ 0x5bd1e995);
  }

  /** Has `end` run once the walk ends. */
  after(end: () => Promise<void> | void): void {
    this.#ends.push(end);
  }

  /** Ends the walk: its page and its server. */
  async end(): Promise<void> {
    for (const end of this.#ends.reverse()) {
      await Promise.resolve(end()).catch(() => undefined);
    }
  }

  /** What goes wrong with a request: most wait a moment, some a while, and some find the store
   * away; and one that `sends` what a person made is also refused for good, or cut off, before its
   * work or after it. */
  trouble(sends = false): SendTrouble {
    const at = this.server.next();
    const wait = this.server.next();
    if (this.isCalm || at < 0.65) return { hold: sleep(wait * 60) };
    if (at < 0.82) return { hold: sleep(200 + wait * 900) };
    if (at < 0.92 || !sends) {
      const status = sends && at < 0.87 ? 422 : 503;
      return { hold: sleep(50 + wait * 300), refused: problem(status, "It isn't taken now.") };
    }
    return { hold: sleep(wait * 60), dropped: at < 0.96 ? "before" : "after" };
  }

  /** Takes `count` steps of those in `each`, by chance, the `often` ones as often again as they
   * stand there, a step that can't be taken where the person is passed over; `look` runs after
   * each try. A step that tells no more of itself goes by its name. */
  async take(
    count: number,
    each: Readonly<Record<string, () => Promise<boolean>>>,
    often: readonly string[],
    look: () => Promise<void>,
  ): Promise<void> {
    const names = [...Object.keys(each), ...often];
    for (const name of names) this.taken.set(name, 0);
    let taken = 0;
    for (let tries = 0; taken < count && tries < TRIES * count; tries += 1) {
      const name = this.person.pick(names);
      const told = this.steps.length;
      if (await each[name]()) {
        if (this.steps.length === told) this.steps.push(name);
        this.taken.set(name, (this.taken.get(name) ?? 0) + 1);
        taken += 1;
      }
      await look();
    }
  }

  /** Waits a while that a person might. */
  pause(most: number): Promise<void> {
    return sleep(this.person.next() * most);
  }

  /** Ends the walk if `look` still finds a fault once the screen had time to be right. */
  async settles(look: () => Promise<Fault | undefined>, within = SETTLES_MS): Promise<void> {
    const deadline = Date.now() + within;
    for (;;) {
      const fault = await look();
      if (!fault) return;
      if (Date.now() > deadline) throw new Broken(fault);
      await sleep(POLL_MS);
    }
  }
}

/** Reads `path` of `served`'s API as the walk, not the page, does; undefined for what isn't
 * there. */
export async function truth<T>(served: Served, path: string): Promise<T | undefined> {
  const answer = await fetch(`${served.origin}/api/${path}`, { headers: { [OWN]: "yes" } });
  return answer.ok ? ((await answer.json()) as T) : undefined;
}

/** Goes to `path` as a link does. */
export const goTo = (page: Page, path: string): Promise<unknown> =>
  page.evaluate(
    `void navigation.navigate(document.baseURI + ${JSON.stringify(path)}).finished.catch(() => {})`,
  );

/** Presses what the page expression `element` gives, `times` over, as a mouse does, and says
 * whether a person could: it is in sight, or scrolls there, and nothing lies over it. */
export async function hit(page: Page, element: string, times = 1): Promise<boolean> {
  const at: Point | null = await page.evaluate(`(() => {
    const it = ${element};
    if (!it || it.ariaDisabled === "true") return null;
    it.scrollIntoView({ block: "nearest" });
    return ${pressPoint("it")};
  })()`);
  if (at) await pointer(page, at, times);
  return at !== null;
}

/** Deletes `context` and what is in it as someone else does, and says whether it was there. */
export async function deleteElsewhere(served: Served, context: string): Promise<boolean> {
  const remove = (confirm: number) =>
    fetch(`${served.origin}/api/contexts/${context}?confirm=${String(confirm)}`, {
      method: "DELETE",
      headers: { [OWN]: "yes" },
    });
  const answer = await remove(0);
  if (answer.status !== 409) return answer.ok;
  return (await remove(((await answer.json()) as { descendants: number }).descendants)).ok;
}

/** Gives the window a new width, or the page its other layout, as Settings in another tab does. */
export async function rearrange(walk: Walk, page: Page): Promise<boolean> {
  if (walk.person.is(0.5)) {
    const width = walk.person.pick([390, 768, 1280]);
    await resize(page, width);
    walk.steps.push(`${String(width)}px`);
    return true;
  }
  const layout: string = await page.evaluate(`(() => {
    const key = "mikoshi.layout";
    const newValue = localStorage.getItem(key) === "places" ? "standard" : "places";
    localStorage.setItem(key, newValue);
    dispatchEvent(new StorageEvent("storage", { key, newValue, storageArea: localStorage }));
    return newValue;
  })()`);
  walk.steps.push(layout);
  return true;
}
