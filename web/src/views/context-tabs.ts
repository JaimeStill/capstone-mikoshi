// The heading every context view opens with: the context's path of names, read through the contexts
// service's path route, then a tab row linking its views, context and chat, the current view's link
// marked aria-current="page", and none marked on a view that isn't one of the two, as an item's or
// its search. The way to the list of all chats, which the entry binds to T, is a row of its own,
// which a context's Chat tab has under the tabs. The path is known before the view is drawn, from
// what the page has read (page-contexts.ts) or by a read the entry waits for (readPath), so a view
// opens with its path and nothing moves for it. A path that can't be read, or not within
// PATH_LASTS, shows the context's id. Each link is relative to the document's base, which the
// router takes.

import "../components/context-path.ts";
import type { ContextPath } from "../components/context-path.ts";
import { contextPaths, contextsService } from "../page-contexts.ts";
import { pathNames } from "../domains/contexts.ts";
import type { Context } from "../domains/contexts.ts";
import { TURN_PARAM } from "../domains/chat.ts";
import { ROOT } from "../selection.ts";

/** A context's views, in the tab row's order. */
export const CONTEXT_VIEWS = ["context", "chat"] as const;

/** One of a context's views. */
export type ContextView = (typeof CONTEXT_VIEWS)[number];

const LABELS: Record<ContextView, string> = { context: "Context", chat: "Chat" };

/** The href of context `id`'s `view`, relative to the base: the base itself for the root's
 * context view, `contexts/{id}` for any other's, and `contexts/{id}/chat` for its chat. */
export function contextHref(id: string, view: ContextView): string {
  if (view !== "context") return `contexts/${id}/${view}`;
  return id === ROOT ? "." : `contexts/${id}`;
}

/** The query parameter of the search view and of the list of all chats that holds what they look
 * for. */
export const QUERY_PARAM = "q";

/** The query parameter of the list of all chats that holds the id of the context it is narrowed
 * to, absent for all. */
export const CONTEXT_PARAM = "context";

/** The href of the list of all chats, relative to the base. */
export const CHATS_HREF = "chats";

/** What the way to the list of all chats is called. */
export const CHATS_LABEL = "All chats";

/** The href of a search of context `id` for `query`, relative to the base, with no filters:
 * `contexts/{id}/search?q={query}`. */
export function searchHref(id: string, query: string): string {
  return `contexts/${id}/search?${new URLSearchParams({ [QUERY_PARAM]: query }).toString()}`;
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

/** The href of session `session`'s view under context `context`, opened at its turn `turn`,
 * relative to the base: `contexts/{context}/chat/{session}?turn={turn}`. */
export function turnHref(context: string, session: string, turn: number): string {
  const query = new URLSearchParams({ [TURN_PARAM]: String(turn) });
  return `${sessionHref(context, session)}?${query.toString()}`;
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
  return contextsService()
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

/** How long a view waits for its context's path before it is drawn without it, in milliseconds. */
export const PATH_LASTS = 1000;

const knowsPath = (id: string): boolean => contextPaths.names(id) !== undefined;

/** Reads context `id`'s path for the views under it, which show it as they are drawn (contextTabs).
 * Resolves once the page knows it, or once it can't be read, or not within PATH_LASTS; one known
 * before is read again for the next view, waiting for nothing. */
export async function readPath(id: string): Promise<void> {
  const read = contextsService().path(id, AbortSignal.timeout(PATH_LASTS));
  if (!knowsPath(id)) await read;
}

/** Shows context `id`'s path anew in `element`, a view's, after a context was renamed or moved: at
 * once when the page knows it, else once it is read. */
export async function renewPath(element: ContextPath, id: string): Promise<void> {
  if (knowsPath(id)) showPath(element, id);
  await contextsService().path(id, AbortSignal.timeout(PATH_LASTS));
  showPath(element, id);
}

function showPath(element: ContextPath, id: string): void {
  element.names = contextPaths.names(id);
  element.fallback = id;
}

/** The way to the list of all chats, `.context-chats`: its link, then its key. */
export function wayToChats(): HTMLElement {
  const way = document.createElement("p");
  way.className = "context-chats";
  const link = document.createElement("a");
  link.href = CHATS_HREF;
  link.textContent = CHATS_LABEL;
  const key = document.createElement("kbd");
  key.setAttribute("aria-hidden", "true");
  key.textContent = "T";
  way.append(link, " ", key);
  return way;
}

/** The `.context-tabs` block for context `id` with `current` the view shown, if it is one of the
 * two: the path, then a navigation landmark of the views' links. */
export function contextTabs(id: string, current?: ContextView): HTMLElement {
  const block = document.createElement("div");
  block.className = "context-tabs";
  const path = document.createElement("p");
  path.className = "context-path";
  const names = document.createElement("sl-context-path");
  showPath(names, id);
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
