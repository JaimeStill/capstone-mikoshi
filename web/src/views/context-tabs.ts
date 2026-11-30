// The heading every context view opens with: the selected context's path, then a tab row linking
// its views, context, search, and chat, the current view's link marked aria-current="page", and
// none marked on a view that isn't one of the three, as an item's. The skeleton reads no names, so the path is a placeholder: "root" for the root context, the id for
// any other. Each link is relative to the document's base, which the router takes.

/** The root context's id, the nil UUID, whose context view is at the base. */
export const ROOT = "00000000-0000-0000-0000-000000000000";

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

/** The path the view shows for context `id`: "root" for the root, the id for any other. */
export function contextPath(id: string): string {
  return id === ROOT ? "root" : id;
}

/** The `.context-tabs` block for context `id` with `current` the view shown, if it is one of the
 * three: the path, then a navigation landmark of the views' links. */
export function contextTabs(id: string, current?: ContextView): HTMLElement {
  const block = document.createElement("div");
  block.className = "context-tabs";
  const path = document.createElement("p");
  path.className = "context-path";
  path.textContent = contextPath(id);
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
