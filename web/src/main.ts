// The app's entry, the module the page loads after the render-blocking theme module (theme.ts): the
// foundation's full page stylesheet, page-full.css, whose profiles theme.ts registers, then its
// glyph-button, dialog, and layout sheets, and the app's own, app.css and arrangement.css, which
// Vite bundles as CSS; the foundation's keys.js, which binds the header's Contexts, Upload, Help,
// and Settings buttons to C, U, ?, and S, the Notices button to N, the Signals button to F, and the
// search field to /, by their data-keys, and the same keys bound for a button the header has no
// room for (header-fit.ts); the page's notices (notices.ts), bound to the header's Notices
// button, its popover, and the page's live region; the components' sl-settings and
// sl-shortcuts, which the page's dialogs hold, and sl-drawer, the side pane, whose Contexts
// button's --toggle command collapses it when docked and opens it below its dock (side-pane.ts);
// Settings' row Layout, which chooses where the page's parts stand (layout.ts), the list of all
// chats (all-chats.ts) in the side pane or in the view among them; then the config,
// read once; then the router, over the page's <main>, the main pane. The router mounts the root
// context's view at the base and, under contexts/{context}, a context's view, its search, its chat
// sessions at chat, one session at chat/{session}, and an item seen from it at items/{item}; the
// signal-flow view at signals; and the not-found view at any other path. Each path param is the
// view's attribute of the same name, and the root context's view at the base takes the root's id as
// its `context` attribute; a view changes the query in place through the router (route-query.ts).
// The router's base is the document's <base href>; links are relative to it. What stands on the
// screen is what the address names: as a navigation commits, the view before it goes, what it
// listens for with it, and the selection and the search field take what the address says. A view
// under a context is drawn once that context's path is known, at once for one the page has met
// (page-contexts.ts), and else once it is read, "Reading the context…" standing in the empty pane
// when that takes a while; Back before then draws the view that was left again. The views' modules
// load behind the first view, so they are there when a view is drawn. After each mount, the
// selected context (selection.ts) takes the view's context, the root at the base, and keeps the
// last one at a view with none; the side pane shows its path of names, read through the API, the
// client made over the config's apiBase (api.ts); and an open modal drawer closes, so following a
// link in it closes it. The side pane's context tree, the tree browser sl-context-tree over the
// app's ContextTreeModel (context-tree.ts), starts with the root context expanded, reads a
// context's children a page at a time as it is expanded or asked for more, and marks the selected
// context, expanding down to it along the path the side pane read; selecting a context in it
// navigates to that context's view, so the URL stays the one source of the selection, and a docked
// tree that held the focus keeps it. The side pane's actions (context-actions.ts) act on the
// selected context once its path is read: a context created takes its place in the tree and its
// view opens, unless the person has gone elsewhere meanwhile; one renamed or moved takes its new
// place, and the side pane's and the view's paths are read again; and once one is deleted, its
// subtree leaves the tree and its parent's view opens, unless the selected context is outside it.
// The side pane's Tool rules dialog (rules-dialog.ts) opens on the selected context once its path
// is read. The header's Signals button navigates to the signal-flow view. T, which no button in the
// header shows, opens the list of all chats, the view at chats, as the list stands; its rows are
// web-components' row.css. The one list is told where to stand as the person goes from one area
// into the other, as the layout or the side pane's state changes, and as the window crosses the
// drawer's dock, and is taken out of its view before that goes; and as the layout or the width
// changes, the focus is held where it was (held-focus.ts). The header's Upload dialog
// (upload-dialog.ts) opens on the selected context once its path is read and it is explicit, else
// on the root. The header's search (header-search.ts) names the selected context once its path is
// read, and Enter in it searches the selected context: on the search view it changes the query's
// `q` and keeps the rest, the filters, and elsewhere it opens the context's search view with `q`
// alone, each a new history entry. After each change of route, Back's too, the field shows the
// search view's `q`, and nothing elsewhere. The strip's two links (page-areas.ts) are told where
// the person is as a navigation commits, and as a view's query changes. A config the reader refuses
// shows, in place of a view, as an alert naming the element or the file. The page's unsent messages
// (unsent.ts) are taken up from localStorage once the config is read, each with its notice.
import "@standards-lab/web-foundation/page-full.css";
import "@standards-lab/web-foundation/glyph-button.css";
import "@standards-lab/web-foundation/dialog.css";
import "@standards-lab/web-foundation/layout.css";
import "@standards-lab/web-components/row.css";
import "./app.css";
import "./arrangement.css";
import { register } from "@standards-lab/web-foundation/keys.js";
import "@standards-lab/web-components/settings.js";
import "@standards-lab/web-components/shortcuts.js";
import "@standards-lab/web-components/drawer.js";
import "./components/context-tree.ts";

import { createRouter } from "@standards-lab/web-app-sdk/router.js";

import type { ContextPath } from "./components/context-path.ts";
import type { TreeEventDetail } from "./components/context-tree.ts";
import { allChats } from "./all-chats.ts";
import { api } from "./api.ts";
import { areaOf } from "./areas.ts";
import { contextPaths, contextsService } from "./page-contexts.ts";
import { readConfig, useConfig } from "./config.ts";
import { headerFit } from "./header-fit.ts";
import { HeaderSearch } from "./header-search.ts";
import { holdFocus } from "./held-focus.ts";
import { showNotices } from "./notices.ts";
import { queryParam, setQuery, useQuery } from "./route-query.ts";
import { ContextActions } from "./context-actions.ts";
import type { ChatCounter } from "./context-actions.ts";
import { ContextTreeModel } from "./context-tree.ts";
import { rules } from "./domains/rules.ts";
import { sessions } from "./domains/sessions.ts";
import { RulesDialog } from "./rules-dialog.ts";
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
  renewPath,
  showContextPath,
} from "./views/context-tabs.ts";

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

const selected = side.querySelector<ContextPath>(".context-selected sl-context-path");
if (!selected) throw new Error("the side pane has no .context-selected for the selected context");

const tree = side.querySelector("sl-context-tree");
if (!tree) throw new Error("the side pane has no <sl-context-tree> for the context tree");
const service = contextsService();
const model = new ContextTreeModel(service, (nodes) => {
  tree.nodes = nodes;
});
tree.addEventListener("expand", (event) => void model.expand(event.detail.id));
tree.addEventListener("collapse", (event) => model.collapse(event.detail.id));
tree.addEventListener("more", (event) => void model.more(event.detail.id));

const counter: ChatCounter = {
  chats: (within, signal) => sessions(api()).all({ within, size: 1 }, signal),
};
const actions = new ContextActions(side, service, counter, {
  created: (context, from) => {
    model.put(context);
    if (location.pathname === from) go(contextHref(context.id, "context"));
  },
  changed: (context) => {
    model.put(context);
    name();
    const heading = outlet.querySelector<ContextPath>(".context-tabs sl-context-path");
    if (heading) void renewPath(heading, selection.context);
  },
  deleted: (context) => {
    areas.gone(context.id);
    chats.goneContext(context.id);
    model.remove(context.id);
    if (!contextPaths.isWithin(selection.context, context.id)) return;
    go(contextHref(context.parent_id ?? ROOT, "context"));
  },
});
const signals = document.querySelector<HTMLButtonElement>("body > header .signals-button");
if (!signals) throw new Error("the page has no Signals button for the signal-flow view");
signals.addEventListener("click", () => void router.navigate("signals"));
const toolRules = new RulesDialog(side, service, rules(api()));
const upload = new UploadDialog(service);
const SEARCH = "/contexts/:context/search";
const SEARCH_PATH = new URLPattern({ pathname: `*${SEARCH}` });
const search = new HeaderSearch((query) => {
  if (SEARCH_PATH.test(location.href)) setQuery({ [QUERY_PARAM]: query }, { replace: false });
  else go(searchHref(selection.context, query));
});
const name = () => {
  tree.selected = selection.context;
  actions.select(undefined);
  toolRules.select(undefined);
  upload.select(undefined);
  search.name(undefined);
  void showContextPath(selected, selection.context).then((path) => {
    actions.select(path);
    toolRules.select(path);
    upload.select(path);
    search.name(path);
    if (path) void model.reveal(path);
  });
};
selection.addEventListener("change", name);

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
  const [tag] = await Promise.all([view(), readPath(addressed() ?? ROOT)]);
  return tag;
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
  { outlet, notFound: async () => (await import("./views/not-found.ts")).notFoundTag },
);
useQuery((changes, options) => router.query(changes, options));
let drawn: string | undefined;
let left: Element | undefined;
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
  if (context !== undefined) selection.select(context);
  noteArea();
  showQuery();
  if (side.open) side.close();
});
tree.addEventListener("select", (event) => {
  const { id } = (event as CustomEvent<TreeEventDetail>).detail;
  const focused = !side.open && document.activeElement === tree;
  void arrive(contextHref(id, "context")).then((isThere) => {
    if (isThere && focused) tree.focus();
  });
});
void model.expand(ROOT);
await router.start();
for (const load of [contextView, chatView, sessionView, itemView, searchView, chatsView]) {
  void load().catch(() => undefined);
}
register("t", CHATS_LABEL, () => void router.navigate(chats.href));
name();
