// Locks that every page of one origin shares, so that a thing one page is doing is done by no other
// meanwhile. `webLocks` takes them from the browser's LockManager, navigator.locks, which gives
// each to one page and frees it when that page closes. A browser has no LockManager for a page
// served over plain HTTP from another host, so `storedLocks` stands in for it: a lock is a claim
// written under a key of its own in a Storage the pages share, read back after a moment, since of
// two pages that write at one time the last to write has it, and written again while it is held, so
// the claim of a page that closed goes stale and is free. Where that storage is refused, or no
// claim can be written, each page has the lock for itself alone.

import type { PageClock, PageStorage } from "./page-storage.ts";

/** Frees a lock that was taken. */
export type Release = () => void;

/** The locks the pages share: `take` takes the lock named `name` and resolves to what frees it;
 * while another holder has it, it waits for it when `wait`, and otherwise resolves to undefined. */
export interface PageLocks {
  take(name: string, wait: boolean): Promise<Release | undefined>;
}

/** The part of the browser's LockManager the locks use; navigator.locks is one. */
export interface LockSource {
  request(
    name: string,
    options: { ifAvailable: boolean },
    held: (lock: unknown) => Promise<void> | void,
  ): Promise<unknown>;
}

/** The locks of `manager`, navigator.locks in a browser. */
export const webLocks = (manager: LockSource): PageLocks => ({
  take: (name, wait) =>
    new Promise((resolve, reject) => {
      manager
        .request(name, { ifAvailable: !wait }, (lock) =>
          lock === null
            ? resolve(undefined)
            : new Promise<void>((release) => resolve(() => release())),
        )
        .catch(reject);
    }),
});

/** How long after it is written a claim is read back, in milliseconds. */
export const CLAIM_SETTLES = 100;

/** How often a held claim is written again, in milliseconds. */
export const CLAIM_RENEWS = 2000;

/** How old a claim is when it is taken for a closed page's, in milliseconds. */
export const CLAIM_STALE = 10_000;

/** The locks `storage` keeps as claims, each this page's under a token of its own, timed by
 * `clock`. */
export function storedLocks(
  storage: () => PageStorage | undefined,
  clock: PageClock,
  token: () => string,
): PageLocks {
  const claimOf = (name: string): { by: string; at: number } | undefined => {
    try {
      const claim: unknown = JSON.parse(storage()?.getItem(name) ?? "null");
      const { by, at } = (claim ?? {}) as { by?: unknown; at?: unknown };
      return typeof by === "string" && typeof at === "number" ? { by, at } : undefined;
    } catch {
      return undefined;
    }
  };
  const write = (name: string, by: string): boolean => {
    try {
      const kept = storage();
      kept?.setItem(name, JSON.stringify({ by, at: clock.now() }));
      return kept !== undefined;
    } catch {
      return false;
    }
  };
  const isHeld = (name: string) => {
    const claim = claimOf(name);
    return claim !== undefined && Math.abs(clock.now() - claim.at) < CLAIM_STALE;
  };
  const hold = (name: string, by: string): Release => {
    let held = true;
    void (async () => {
      for (;;) {
        await clock.wait(CLAIM_RENEWS);
        if (!held || claimOf(name)?.by !== by) return;
        write(name, by);
      }
    })();
    return () => {
      held = false;
      if (claimOf(name)?.by !== by) return;
      try {
        storage()?.removeItem(name);
      } catch {
        return;
      }
    };
  };
  return {
    async take(name, wait) {
      const by = token();
      for (;;) {
        if (!isHeld(name)) {
          if (!write(name, by)) return () => {};
          await clock.wait(CLAIM_SETTLES);
          if (claimOf(name)?.by === by) return hold(name, by);
        }
        if (!wait) return undefined;
        await clock.wait(CLAIM_RENEWS);
      }
    },
  };
}
