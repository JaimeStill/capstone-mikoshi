// The keys of a list whose rows open something: the rows are one stop of Tab, the arrows, Home, and
// End go through them, and Enter and Space open the one that has the focus. A row that opens is
// web-components' row whose .row-main is a button or a link; a row that only holds buttons or a
// field has none, so the arrows pass over it and Tab goes to what it holds. It works on the rows as
// they stand under a root, whoever draws them, so it serves a page's own rows, an element's, and
// those in the open shadow root of an element that knows nothing of it.
// See ../../../docs/client.md

import { rowStep, rowStop } from "./row-steps.ts";

const ROWS = ":is(button, a).row-main";

/** What a list may say of its keys: `before`, what the up arrow does from the first row, as going
 * back to a field over the list. Without it the focus stays. */
export interface RowKeysOptions {
  before?: () => void;
}

/**
 * Binds the keys of the rows under `root`, for as long as `root` lives: the element that holds
 * them, or the shadow root they are drawn in, one for each list, however many parts it has. It sets
 * each row's tabindex, as rows come and go too, so what draws a row leaves that attribute out. The
 * row that last had the focus is the stop of Tab. A row drawn anew is the same row by its
 * data-key; one without a data-key is the same only while its element stays.
 */
export class RowKeys {
  readonly #root: HTMLElement | ShadowRoot;
  readonly #before: (() => void) | undefined;
  #kept: unknown;

  constructor(root: HTMLElement | ShadowRoot, { before }: RowKeysOptions = {}) {
    this.#root = root;
    this.#before = before;
    root.addEventListener("keydown", (event) => this.#pressed(event as KeyboardEvent));
    root.addEventListener("focusin", (event) => this.#focused(event));
    new MutationObserver(() => this.#mark()).observe(root, { childList: true, subtree: true });
    this.#mark();
  }

  /** The rows that open something, in the order they stand. */
  get rows(): HTMLElement[] {
    return [...this.#root.querySelectorAll<HTMLElement>(ROWS)];
  }

  #mark(): void {
    const { rows } = this;
    const stop = rowStop(rows.map(idOf), this.#kept);
    rows.forEach((row, at) => {
      const tabIndex = at === stop ? "0" : "-1";
      if (row.getAttribute("tabindex") !== tabIndex) row.setAttribute("tabindex", tabIndex);
    });
  }

  #focused(event: Event): void {
    const row = rowOf(event);
    if (!row) return;
    this.#kept = idOf(row);
    this.#mark();
  }

  #pressed(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const row = rowOf(event);
    if (!row) return;
    if (event.key === " " && row instanceof HTMLAnchorElement) {
      event.preventDefault();
      if (!event.repeat) row.click();
      return;
    }
    const { rows } = this;
    const to = rowStep(event.key, rows.indexOf(row), rows.length);
    if (to === undefined) return;
    event.preventDefault();
    if (to < 0) this.#before?.();
    else rows[to].focus();
  }
}

const idOf = (row: HTMLElement): unknown => row.dataset.key ?? row;

const rowOf = ({ target }: Event): HTMLElement | null =>
  (target as Element).closest<HTMLElement>(ROWS);
