// The app's entry, the module the page loads after the render-blocking theme module (theme.ts):
// the foundation's full page stylesheet, page-full.css, whose profiles theme.ts registers, then
// its glyph-button, dialog, and layout sheets, and the app's own, app.css and arrangement.css,
// which Vite bundles as CSS; the foundation's keys.js, which binds the header's Contexts, Upload,
// Help, and Settings buttons to C, U, ?, and S, the Notices button to N, the Signals button to F,
// and the search field to /, by their data-keys, and the same keys bound for a button the header
// has no room for (header-fit.ts); the page's notices (notices.ts), bound to the header's Notices
// button, its popover, and the page's live region; the component sl-settings, which the Settings
// dialog holds; the keys that Help lists (help.ts); sl-drawer, the side pane, whose Contexts
// button's --toggle command collapses it when docked and opens it below its dock (side-pane.ts);
// Settings' row Layout, which chooses where the page's parts stand (layout.ts), the list of all
// chats (all-chats.ts) in the side pane or in the view among them; then the config, read once;
// then the router, over the page's <main>, the main pane. The router mounts the root context's
// view at the base and, under contexts/{context}, a context's view, its search, its chat sessions
// at chat, one session at chat/{session}, and an item seen from it at items/{item}; the
// signal-flow view at signals; and the not-found view at any other path. Each path param is the
// view's attribute of the same name, and the root context's view at the base takes the root's id
// as its `context` attribute; a view changes the query in place through the router
// (route-query.ts). The router's base is the document's <base href>; links are relative to it.
// What stands on the screen is what the address names: as a navigation commits, the view before it
// goes, what it listens for with it, and the selection and the search field take what the address
// says. A view under a context is drawn once that context's path is known, at once for one the
// page has met (page-contexts.ts), and else once it is read, "Reading the context…" standing in
// the empty pane when that takes a while; Back before then draws the view that was left again; one
// whose context isn't there is the not-found view, at its address. The views' modules load behind
// the first view, so they are there when a view is drawn. After each mount, the selected context
// (selection.ts) takes the view's context, the root at the base, and keeps the last one at a view
// with none; its path is read through the API, the client made over the config's apiBase (api.ts),
// and read again as the person comes back to the page; and an open modal drawer closes, so
// following a link in it closes it. The side pane's context tree, the tree browser sl-context-tree
// over the app's ContextTreeModel (context-tree.ts), starts with the root context expanded, reads
// a context's children a page at a time as it is expanded or asked for more, and marks the
// selected context, expanding down to it along the path read; on a cold load it shows once, with
// that way open, or after a second without it; selecting a context in it navigates to that
// context's view, so the URL stays the one source of the selection, and a docked tree that held
// the focus keeps it, while the drawer's gives it to the view's heading. What is done to a context
// in a dialog (context-changes.ts) shows here: a context created takes its place in the tree and
// its view opens, unless the person has gone elsewhere meanwhile; one renamed or moved takes its
// new place; and once one is deleted, its parent's view opens, unless the person has gone
// elsewhere. A context found to be gone (page-contexts.ts), here or in another tab, leaves the
// tree with its subtree, and its view says so and stays. The header's Signals button navigates to
// the signal-flow view. T, which no button in the header shows, opens the list of all chats, the
// view at chats, as the list stands; its rows are web-components' row.css. The one list is told
// where to stand as the person goes from one area into the other, as the layout or the side pane's
// state changes, and as the window crosses the drawer's dock, and is taken out of its view before
// that goes; and as the layout or the width changes, the focus is held where it was
// (held-focus.ts). The header's Upload dialog (upload-dialog.ts) opens on the selected context,
// or, before the first view is drawn, on the one the address names, and on the root for a query
// context. The header's search (header-search.ts) names the selected context once its path is
// read, and Enter in it searches the selected context: on the search view it changes the query's
// `q` and keeps the rest, the filters, and elsewhere it opens the context's search view with `q`
// alone, each a new history entry. After each change of route, Back's too, the field shows the
// search view's `q`, and nothing elsewhere. The strip's two links (page-areas.ts) are told where
// the person is as a navigation commits, and as a view's query changes. A config the reader
// refuses shows, in place of a view, as an alert naming the element or the file. The page's unsent
// messages (unsent.ts) are taken up from localStorage once the config is read, each with its
// notice.
import "@standards-lab/web-foundation/page-full.css";
import "@standards-lab/web-foundation/glyph-button.css";
import "@standards-lab/web-foundation/dialog.css";
import "@standards-lab/web-foundation/layout.css";
import "@standards-lab/web-components/row.css";
import "./app.css";
import "./arrangement.css";
import { register } from "@standards-lab/web-foundation/keys.js";
import "@standards-lab/web-components/settings.js";
import "@standards-lab/web-components/drawer.js";
import "./components/context-tree.ts";

import { createRouter } from "@standards-lab/web-app-sdk/router.js";

import type { TreeEventDetail } from "./components/context-tree.ts";
import { allChats } from "./all-chats.ts";
import { areaOf } from "./areas.ts";
import { contextPaths, contextsService } from "./page-contexts.ts";
import { readConfig, useConfig } from "./config.ts";
import { headerFit } from "./header-fit.ts";
import { answerHelp } from "./help.ts";
import { HeaderSearch } from "./header-search.ts";
import { holdFocus } from "./held-focus.ts";
import { showNotices } from "./notices.ts";
import { queryParam, setQuery, useQuery } from "./route-query.ts";
import { contextChanges } from "./context-changes.ts";
import type { ContextChange } from "./context-changes.ts";
import { ContextTreeModel } from "./context-tree.ts";
import { ContextSelection, ROOT } from "./selection.ts";
import { arrive, go } from "./navigate.ts";
import { answerLayout, chatsPlace } from "./layout.ts";
import { answerStrip, areas } from "./page-areas.ts";
import { COLLAPSED_CLASS, NARROW, answerToggle } from "./side-pane.ts";
import { UploadDialog } from "./upload-dialog.ts";
import { unsent } from "./unsent.ts";
import {
  CHATS_LABEL,
  QUERY_PARAM,
  contextHref,
  searchHref,
  readPath,
} from "./views/context-tabs.ts";

/** How long the tree waits for the way to the selected context before it shows without it, in
 * milliseconds. */
const TREE_LASTS = 1000;

const CONTEXTS_AREA = "Contexts";
const CHATS_AREA = "Chats";

const outlet = document.querySelector("main");
if (!outlet) throw new Error("the page has no <main> for the router's views");

const side = document.querySelector("sl-drawer");
if (!side) throw new Error("the page has no <sl-drawer> for the side pane");
const toggle = document.querySelector<HTMLButtonElement>('body > header [commandfor="contexts"]');
if (!toggle) throw new Error("the page has no Contexts button for the side pane");
const base = new URL(document.baseURI).pathname;
const here = () => location.pathname.slice(base.length);
const isTreeAway = () => areaOf(here()) === "chats" && chatsPlace().inPane;
const selection = new ContextSelection();
let placeChats = (): void => undefined;
const showToggle = answerToggle(side, toggle, {
  isAway: isTreeAway,
  lead: () => void go(areas.way("contexts")),
  changed: () => placeChats(),
});
const rearrange = () => {
  placeChats();
  showToggle();
};
const holdsFocus = holdFocus(outlet);
const change = () => {
  holdsFocus();
  rearrange();
};
matchMedia(NARROW).addEventListener("change", change);
const layouts = document.querySelector("#settings .layout-choice");
if (!layouts) throw new Error("the page has no .layout-choice for the layouts");
answerLayout(layouts, change);
showNotices();
for (const { keys, label, press } of headerFit().keys()) register(keys, label, press);
answerHelp();

try {
  useConfig(await readConfig(document));
} catch (error) {
  const alert = document.createElement("p");
  alert.setAttribute("role", "alert");
  alert.textContent = `The app couldn't start: ${(error as Error).message}`;
  outlet.replaceChildren(alert);
  throw error;
}

unsent();
const chats = allChats();
placeChats = () => {
  side.label = isTreeAway() ? CHATS_AREA : CONTEXTS_AREA;
  chats.stand({
    isBeside: isTreeAway() && !document.body.classList.contains(COLLAPSED_CLASS),
    isKept: chatsPlace().isKept,
    selected: selection.context,
  });
};
placeChats();

const tree = side.querySelector("sl-context-tree");
if (!tree) throw new Error("the side pane has no <sl-context-tree> for the context tree");
const service = contextsService();
let isTreeShown = false;
const model = new ContextTreeModel(service, (nodes) => {
  if (isTreeShown) tree.nodes = nodes;
});
const showTree = () => {
  isTreeShown = true;
  tree.nodes = model.nodes();
  const { activeElement } = side.shadowRoot ?? {};
  if (side.open && activeElement?.matches("h2")) {
    void tree.updateComplete.then(() => tree.focus());
  }
};
setTimeout(showTree, TREE_LASTS);
tree.addEventListener("expand", (event) => void model.expand(event.detail.id));
tree.addEventListener("collapse", (event) => model.collapse(event.detail.id));
tree.addEventListener("more", (event) => void model.more(event.detail.id));

contextChanges.addEventListener("change", (event) => {
  const { detail } = event as CustomEvent<ContextChange>;
  if (detail.change === "made") {
    model.put(detail.context);
    if (location.pathname === detail.from) go(contextHref(detail.context.id, "context"));
  } else if (detail.change === "changed") {
    model.put(detail.context);
    void name();
  } else {
    chats.goneContext(detail.deleted);
    const isUnder = contextPaths.isWithin(selection.context, detail.deleted);
    if (!isUnder) return;
    if (location.pathname === detail.from) go(contextHref(detail.parent, "context"));
    else if (addressed() === undefined) selection.select(detail.parent);
  }
});
contextPaths.addEventListener("gone", (event) => {
  const { detail: id } = event as CustomEvent<string>;
  areas.gone(id);
  model.remove(id);
});
const signals = document.querySelector<HTMLButtonElement>("body > header .signals-button");
if (!signals) throw new Error("the page has no Signals button for the signal-flow view");
signals.addEventListener("click", () => void router.navigate("signals"));
const SEARCH = "/contexts/:context/search";
const SEARCH_PATH = new URLPattern({ pathname: `*${SEARCH}` });
const search = new HeaderSearch((query) => {
  if (SEARCH_PATH.test(location.href)) setQuery({ [QUERY_PARAM]: query }, { replace: false });
  else go(searchHref(selection.context, query));
});
let named = 0;
const name = async () => {
  const id = selection.context;
  const turn = (named += 1);
  tree.selected = id;
  search.name(undefined);
  const result = await service.path(id);
  if (turn !== named || !result.ok) return;
  search.name(result.data);
  await model.reveal(result.data);
};
const renew = async () => {
  const id = selection.context;
  const known = contextPaths.names(id)?.join("/");
  const result = await service.path(id);
  const context = result.ok ? result.data.at(-1) : undefined;
  if (id !== selection.context || !context) return;
  if (contextPaths.names(id)?.join("/") === known) return;
  model.put(context);
  void name();
};
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void renew();
});
selection.addEventListener("change", () => void name());

const once = (load: () => Promise<string>) => {
  let tag: string | undefined;
  return async () => (tag ??= await load());
};
const contextView = once(async () => (await import("./views/context.ts")).contextTag);
const searchView = once(async () => (await import("./views/search.ts")).searchTag);
const chatView = once(async () => (await import("./views/chat.ts")).chatTag);
const sessionView = once(async () => (await import("./views/chat.ts")).sessionTag);
const itemView = once(async () => (await import("./views/item.ts")).itemTag);
const chatsView = once(async () => (await import("./views/chats.ts")).chatsTag);

const notFoundView = once(async () => (await import("./views/not-found.ts")).notFoundTag);

const CONTEXT_PATH = new URLPattern({ pathname: "*/contexts/:context{/*}?" });
const addressed = () => CONTEXT_PATH.exec(location.href)?.pathname.groups.context;

const SAYS_READING = 300;
let late: ReturnType<typeof setTimeout> | undefined;
const under = (view: () => Promise<string>) => async () => {
  clearTimeout(late);
  late = setTimeout(() => {
    const reading = document.createElement("p");
    reading.className = "context-reading";
    reading.setAttribute("role", "status");
    reading.textContent = "Reading the context…";
    outlet.replaceChildren(reading);
  }, SAYS_READING);
  const [tag, isThere] = await Promise.all([view(), readPath(addressed() ?? ROOT)]);
  return isThere ? tag : notFoundView();
};

const router = createRouter(
  {
    "/": under(contextView),
    "/contexts/:context": under(contextView),
    [SEARCH]: under(searchView),
    "/contexts/:context/chat": under(chatView),
    "/contexts/:context/chat/:session": under(sessionView),
    "/contexts/:context/items/:item": under(itemView),
    "/chats": chatsView,
    "/signals": async () => (await import("./views/signals.ts")).signalsTag,
  },
  { outlet, notFound: notFoundView },
);
useQuery((changes, options) => router.query(changes, options));
let drawn: string | undefined;
let left: Element | undefined;
new UploadDialog(service, () => (drawn === undefined ? (addressed() ?? ROOT) : selection.context));
const showQuery = () =>
  search.show(SEARCH_PATH.test(location.href) ? (queryParam(QUERY_PARAM) ?? "") : "");
navigation.addEventListener("currententrychange", () => {
  clearTimeout(late);
  if (location.pathname === drawn) return;
  chats.leave();
  left ??= outlet.firstElementChild ?? undefined;
  outlet.replaceChildren();
  const context = addressed() ?? (location.pathname === base ? ROOT : undefined);
  if (context !== undefined) selection.select(context);
  showQuery();
});
const strip = document.querySelector("body > .strip");
if (!strip) throw new Error("the page has no .strip for the ways to the areas");
answerStrip(strip);
const noteArea = () => {
  areas.at(here() + location.search, selection.context);
  rearrange();
};
navigation.addEventListener("currententrychange", noteArea);
router.addEventListener("change", () => {
  clearTimeout(late);
  if (left && location.pathname === drawn) outlet.replaceChildren(left.cloneNode());
  drawn = location.pathname;
  left = undefined;
  const match = router.current;
  if (match?.pattern === "/") outlet.firstElementChild?.setAttribute("context", ROOT);
  const context = match?.params.context ?? (match?.pattern === "/" ? ROOT : undefined);
  if (context !== undefined) selection.select(contextPaths.isGone(context) ? ROOT : context);
  noteArea();
  showQuery();
  if (side.open) side.close();
});
tree.addEventListener("select", (event) => {
  const { id } = (event as CustomEvent<TreeEventDetail>).detail;
  const wasOpen = side.open;
  const focused = document.activeElement === tree;
  void arrive(contextHref(id, "context")).then((isThere) => {
    if (!isThere || !focused) return;
    if (wasOpen) outlet.querySelector<HTMLElement>("h2[autofocus]")?.focus();
    else tree.focus();
  });
});
const grown = model.expand(ROOT);
await router.start();
for (const load of [contextView, chatView, sessionView, itemView, searchView, chatsView]) {
  void load().catch(() => undefined);
}
register("t", CHATS_LABEL, () => void router.navigate(chats.href));
void Promise.all([grown, name()]).then(showTree);
