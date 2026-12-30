// What the services that outlast a page are given to work with, so that a test can give its own:
// the storage the pages of one origin share, and the time.

/** The part of the Web Storage interface the services use; localStorage is one. */
export interface PageStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The time, in milliseconds: `now`, and `wait`, which resolves once `ms` have passed. */
export interface PageClock {
  now(): number;
  wait(ms: number): Promise<void>;
}

/** The browser's own time. */
export const pageClock: PageClock = {
  now: () => Date.now(),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};
