// The steps of the keys of a list's rows (row-keys.ts), apart from the rows: where a key leads from
// a row, and which row Tab stops at. It touches no DOM, so its logic runs anywhere.
// See ../../../docs/client.md

/** Which of `count` rows `key` leads to from the row `at`, by its place from 0: -1 for up from the
 * first row, `at` itself for down from the last, and undefined for a key that leads nowhere. */
export function rowStep(key: string, at: number, count: number): number | undefined {
  switch (key) {
    case "ArrowUp":
      return at - 1;
    case "ArrowDown":
      return Math.min(at + 1, count - 1);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return undefined;
  }
}

/** The place of the row that Tab stops at, among rows identified by `ids`: that of `kept`, the row
 * that last had the focus, while it is there, and else the first. */
export function rowStop(ids: readonly unknown[], kept: unknown): number {
  return Math.max(ids.indexOf(kept), 0);
}
