// The dialog that says what a query context's filter asks, as the page draws it (page.ts): the
// context's path over the filter's conditions, in the words of a search's filters, which nothing
// can change once the context is made.
// See ../../docs/client.md

import "./components/context-path.ts";

import type { ContextPath } from "./components/context-path.ts";
import { pathNames } from "./domains/contexts.ts";
import type { Context } from "./domains/contexts.ts";
import { filterSummary } from "./domains/search.ts";
import { find } from "./find.ts";

/** Opens the dialog on the query context whose path from the root is `path`. */
export function openFilter(path: readonly Context[]): void {
  const dialog = find<HTMLDialogElement>(document, "dialog#context-filter");
  find<ContextPath>(dialog, "sl-context-path").names = pathNames(path);
  const conditions = path.at(-1)?.filter ?? [];
  find(dialog, "ul").replaceChildren(
    ...conditions.map(({ field, op, value }) => {
      const item = document.createElement("li");
      item.textContent = filterSummary([{ field, op, value: String(value ?? "") }]);
      return item;
    }),
  );
  dialog.showModal();
}
