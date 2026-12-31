// The header's search field, as the page draws it (page.ts): a form of role search, its field bound
// to / by the foundation's keys.js. Its placeholder names the selected context, "Search" and its
// path of names, or the root's name for the root, and "Search" alone while the path is read or when
// it can't be. Escape, which keys.js answers by leaving the field, keeps what the field holds
// rather than clearing it. Enter hands the field's query, trimmed, to the entry, which searches the
// selected context; a blank query does nothing. The field shows the query the entry gives it, the
// search view's on the search view and none elsewhere, but words typed and not sent stay in it.
// Where the header has no room for the field, a button stands for it, and the field takes the row
// until it is left (header-fit.ts).
// See ../../docs/client.md

import { pathNames } from "./domains/contexts.ts";
import type { Context } from "./domains/contexts.ts";

/** The placeholder of the field over the context whose path is `path`, or of none. */
export function searchPlaceholder(path: readonly Context[] | undefined): string {
  if (!path?.length) return "Search";
  const names = path.length === 1 ? [path[0].name] : pathNames(path);
  return `Search ${names.join("/")}`;
}

/** The header's search, `form[role="search"]`, handing each query submitted to `submit`. */
export class HeaderSearch {
  #field: HTMLInputElement;
  #kept = "";
  #isTyped = false;

  constructor(submit: (query: string) => void) {
    const form = document.querySelector<HTMLFormElement>('body > header form[role="search"]');
    const field = form?.querySelector<HTMLInputElement>('input[type="search"]');
    if (!form || !field) throw new Error("the page's header has no search field");
    this.#field = field;
    field.addEventListener("input", () => {
      this.#kept = field.value;
      this.#isTyped = field.value !== "";
    });
    field.addEventListener("search", () => {
      if (document.activeElement !== field) field.value = this.#kept;
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const query = field.value.trim();
      if (query === "") return;
      this.#isTyped = false;
      submit(query);
    });
  }

  /** Names the context whose path is `path` in the placeholder, or none when it is undefined. */
  name(path: readonly Context[] | undefined): void {
    this.#field.placeholder = searchPlaceholder(path);
  }

  /** Shows `query` in the field, unless words typed there and not sent stand in it. */
  show(query: string): void {
    if (this.#isTyped) return;
    this.#field.value = query;
    this.#kept = query;
  }
}
