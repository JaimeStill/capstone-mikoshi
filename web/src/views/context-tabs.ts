// The heading every context view opens with: the context's path of names, read through the
// contexts service's path route, then a tab row linking its views, context, search, and chat, the
// current view's link marked aria-current="page", and none marked on a view that isn't one of the
// three, as an item's. A path that can't be read shows the context's id. Each link is relative to
// the document's base, which the router takes.

import "../components/context-path.ts";
import type { ContextPath } from "../components/context-path.ts";
import { api } from "../api.ts";
import { contexts, pathNames } from "../domains/contexts.ts";
import type { Context } from "../domains/contexts.ts";
import { ROOT } from "../selection.ts";

/** A context's views, in the tab row's order. */
export const CONTEXT_VIEWS = ["context", "search", "chat"] as const;

/** One of a context's views. */
export type ContextView = (typeof CONTEXT_VIEWS)[number];

const LABELS: Record<ContextView, string> = { context: "Context", search: "Search", chat: "Chat" };

/** The href of context `id`'s `view`, relative to the base: the base itself for the root's
 * context view, `contexts/{id}` for any other's, and `contexts/{id}/{view}` for search and chat. */
export function contextHref(id: string, view: ContextView): string {
  if (view !== "context") return `contexts/${id}/${view}`;
  return id === ROOT ? "." : `contexts/${id}`;
}

/** The href of item `item`'s view under context `context`, relative to the base:
 * `contexts/{context}/items/{item}`. */
export function itemHref(context: string, item: string): string {
  return `contexts/${context}/items/${item}`;
}

/** The href of session `session`'s view under context `context`, relative to the base:
 * `contexts/{context}/chat/{session}`. */
export function sessionHref(context: string, session: string): string {
  return `${contextHref(context, "chat")}/${session}`;
}

const reads = new WeakMap<ContextPath, AbortController>();

/** Shows context `id`'s path of names in `element`: clears it, then reads the path and shows its
 * names, or the id when the read fails. A later call on the same element abandons an earlier read.
 * Resolves to the path read, or undefined when the read fails or is abandoned. */
export function showContextPath(element: ContextPath, id: string): Promise<Context[] | undefined> {
  reads.get(element)?.abort();
  const read = new AbortController();
  reads.set(element, read);
  element.names = undefined;
  element.fallback = "";
  return contexts(api())
    .path(id, read.signal)
    .then((result) => {
      if (read.signal.aborted) return undefined;
      if (!result.ok) {
        element.fallback = id;
        return undefined;
      }
      element.names = pathNames(result.data);
      return result.data;
    });
}

/** The `.context-tabs` block for context `id` with `current` the view shown, if it is one of the
 * three: the path, then a navigation landmark of the views' links. `read`, when given, is called
 * with the path once its read settles, undefined when it fails or is abandoned. */
export function contextTabs(
  id: string,
  current?: ContextView,
  read?: (path: Context[] | undefined) => void,
): HTMLElement {
  const block = document.createElement("div");
  block.className = "context-tabs";
  const path = document.createElement("p");
  path.className = "context-path";
  const names = document.createElement("sl-context-path");
  void showContextPath(names, id).then((path) => read?.(path));
  path.append(names);
  const nav = document.createElement("nav");
  nav.setAttribute("aria-label", "Context views");
  const list = document.createElement("ul");
  list.append(
    ...CONTEXT_VIEWS.map((view) => {
      const link = document.createElement("a");
      link.href = contextHref(id, view);
      link.textContent = LABELS[view];
      if (view === current) link.setAttribute("aria-current", "page");
      const item = document.createElement("li");
      item.append(link);
      return item;
    }),
  );
  nav.append(list);
  block.append(path, nav);
  return block;
}
