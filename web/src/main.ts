// The app's entry, the module the page loads after the render-blocking theme module (theme.ts):
// the foundation's full page stylesheet, page-full.css, whose profiles theme.ts registers, then its
// glyph-button, dialog, and layout sheets, and the app's own, app.css, which Vite bundles as CSS;
// the foundation's keys.js, which binds the header's Help and Settings buttons to ? and S by their
// data-keys; the components' sl-settings and sl-shortcuts, which the page's dialogs hold, and
// sl-drawer, the side pane, which the side pane's button opens below its dock by the --show
// command; then the config, read once; then the router, over the page's <main>, the main pane.
// The router mounts the root context's view at the base and, under contexts/{context}, a
// context's view, its search, its chat sessions at chat, one session at chat/{session}, and an
// item seen from it at items/{item}; the signal-flow view at signals; and the not-found view at
// any other path. Each path param is the view's attribute of the same name, and the root context's
// view at the base takes the root's id as its `context` attribute. The router's base is
// the document's <base href>; links are relative to it. Each view loads on its first visit. After
// each mount, the selected context (selection.ts) takes the view's context, the root at the base,
// and keeps the last one at a view with none; the side pane shows its path of names, read through
// the API, the client made over the config's apiBase (api.ts); and an open modal drawer
// closes, so following a link in it closes it. A config the reader refuses shows, in place of a
// view, as an alert naming the element or the file.

import "@standards-lab/web-foundation/page-full.css";
import "@standards-lab/web-foundation/glyph-button.css";
import "@standards-lab/web-foundation/dialog.css";
import "@standards-lab/web-foundation/layout.css";
import "./app.css";
import "@standards-lab/web-foundation/keys.js";
import "@standards-lab/web-components/settings.js";
import "@standards-lab/web-components/shortcuts.js";
import "@standards-lab/web-components/drawer.js";

import { createRouter } from "@standards-lab/web-app-sdk/router.js";

import type { ContextPath } from "./components/context-path.ts";
import { readConfig, useConfig } from "./config.ts";
import { ContextSelection, ROOT } from "./selection.ts";
import { showContextPath } from "./views/context-tabs.ts";

const outlet = document.querySelector("main");
if (!outlet) throw new Error("the page has no <main> for the router's views");

const side = document.querySelector("sl-drawer");
if (!side) throw new Error("the page has no <sl-drawer> for the side pane");
side.addEventListener("command", (event) => {
  if ((event as CommandEvent).command === "--show") side.show();
});

try {
  useConfig(await readConfig(document));
} catch (error) {
  const alert = document.createElement("p");
  alert.setAttribute("role", "alert");
  alert.textContent = `The app couldn't start: ${(error as Error).message}`;
  outlet.replaceChildren(alert);
  throw error;
}

const selected = side.querySelector<ContextPath>(".context-selected sl-context-path");
if (!selected) throw new Error("the side pane has no .context-selected for the selected context");

const selection = new ContextSelection();
const name = () => showContextPath(selected, selection.context);
selection.addEventListener("change", name);

const router = createRouter(
  {
    "/": async () => (await import("./views/context.ts")).contextTag,
    "/contexts/:context": async () => (await import("./views/context.ts")).contextTag,
    "/contexts/:context/search": async () => (await import("./views/search.ts")).searchTag,
    "/contexts/:context/chat": async () => (await import("./views/chat.ts")).chatTag,
    "/contexts/:context/chat/:session": async () => (await import("./views/chat.ts")).sessionTag,
    "/contexts/:context/items/:item": async () => (await import("./views/item.ts")).itemTag,
    "/signals": async () => (await import("./views/signals.ts")).signalsTag,
  },
  { outlet, notFound: async () => (await import("./views/not-found.ts")).notFoundTag },
);
router.addEventListener("change", () => {
  const match = router.current;
  if (match?.pattern === "/") outlet.firstElementChild?.setAttribute("context", ROOT);
  const context = match?.params.context ?? (match?.pattern === "/" ? ROOT : undefined);
  if (context !== undefined) selection.select(context);
  if (side.open) side.close();
});
await router.start();
name();
