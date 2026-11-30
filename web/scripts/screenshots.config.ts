// mise run screenshots' capture description, which web-tooling's web-screenshots bin runs: each
// route's page, the root context's view at the base and, for the fixture API's share/psyops, a
// fixed example session, and two of its items, a context's view, its search, its chat sessions,
// one session, a file's item view, and an analysis's, then the signal-flow view, each at 390px
// with 200% text and at 1280px, served by the browser tier's shell server, which renders
// NewClient's shell over dist/ and answers /api/ from fixtures, with no service. Each capture
// waits for every context path in the side pane and the main pane to show, for the side pane's
// context tree to finish reading, expanded down to the selected context, for a context view's
// list of items to finish reading its first page, for an item view's content to finish
// reading and its origin's links to show their labels, and for a chat sessions view's first page
// of sessions and a session view's turns to finish reading and its citations' links to show their
// items' names.
// The facets are the foundation's, palette, space, and type, at zen, regular, and mono by default;
// --all takes the four palettes, compact space, and sans type. The bin's flags choose the
// profiles, pages, schemes, and output.
// See README.md

import { SETTLED, until } from "@standards-lab/web-tooling/browser.js";
import type { DescribedState, Description, Step } from "@standards-lab/web-tooling/screenshots.js";

import { CONTEXTS, ITEMS } from "../test/browser/support/api.ts";
import { serveBuild } from "../test/browser/support/build.ts";

const REGISTERED_PROFILES = `(() => {
  const store = globalThis[Symbol.for("web-foundation.registry")] ?? {};
  return { palette: store.color ?? [], space: store.space ?? [], type: store.type ?? [] };
})()`;

const PATHS_SHOWN = `[...document.querySelectorAll(":is(sl-drawer, main) sl-context-path")].every((path) =>
  path.matches(":state(named)"),
) && [...document.querySelectorAll("sl-drawer .side-tree")].every((tree) =>
  tree.shadowRoot?.querySelector('[aria-selected="true"]') && !tree.matches(":state(loading)"),
) && [...document.querySelectorAll("main sl-document-list")].every((list) =>
  list.getAttribute("state") === "ready",
) && [...document.querySelectorAll("main sl-artifact-viewer")].every((viewer) =>
  viewer.getAttribute("state") === "ready",
) && !document.querySelector("main :is(.session-list, sl-chat-thread)[aria-busy]",
) && [...document.querySelectorAll("main sl-citations")].every((citations) =>
  citations.shadowRoot && [...citations.shadowRoot.querySelectorAll("a")].every((link) =>
    !/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(link.textContent),
  ),
) && [...document.querySelectorAll("main sl-analysis-origin")].every((origin) =>
  origin.shadowRoot && [...origin.shadowRoot.querySelectorAll("a")].every((link) =>
    !/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(link.textContent),
  ),
)`;

const textScale =
  (scale: number): Step =>
  async (page) => {
    await until(page, PATHS_SHOWN);
    await page.cdp("Page.setFontSizes", {
      fontSizes: { standard: 16 * scale, fixed: 13 * scale },
    });
    await page.evaluate(SETTLED);
  };

const layoutStates = (name: string, caption: string): DescribedState[] => [
  {
    name: `${name}-390px`,
    caption: `${caption}, 390px, text at 200%`,
    viewport: { width: 390, height: 720 },
    full: true,
    open: textScale(2),
  },
  {
    name: `${name}-wide`,
    caption: `${caption}, 1280px`,
    viewport: { width: 1280, height: 720 },
    full: true,
    open: textScale(1),
  },
];

const CONTEXT = CONTEXTS.psyops.id;
const SESSION = "7d4e9b2a-1c3f-4a5b-9d8e-6f7a8b9c0d1e";
const ITEM = ITEMS.tape1.item.id;
const ANALYSIS = ITEMS.brief.item.id;

const pages: [name: string, caption: string, path: string][] = [
  ["root", "the root context's view", "."],
  ["context", "a context's view", `contexts/${CONTEXT}`],
  ["search", "a context's search", `contexts/${CONTEXT}/search`],
  ["chat", "a context's chat sessions", `contexts/${CONTEXT}/chat`],
  ["session", "a chat session", `contexts/${CONTEXT}/chat/${SESSION}`],
  ["item", "a file seen from a context", `contexts/${CONTEXT}/items/${ITEM}`],
  ["analysis", "an analysis seen from a context", `contexts/${CONTEXT}/items/${ANALYSIS}`],
  ["signals", "the signal-flow view", "signals"],
];

const description: Description = {
  pages: pages.map(([name, caption, path]) => ({
    name,
    caption,
    path,
    states: layoutStates(name, caption),
  })),
  facets: [
    { flag: "palette", attribute: "data-palette", default: "zen" },
    { flag: "space", attribute: "data-space", default: "regular" },
    { flag: "type", attribute: "data-type", default: "mono" },
  ],
  all: [
    ...["zen", "github", "catppuccin", "everforest"].map((palette) => ({ palette })),
    { space: "compact" },
    { type: "sans" },
  ],
  profiles: (page) => page.evaluate(REGISTERED_PROFILES),
  server: async () => {
    const served = await serveBuild();
    return { origin: `${served.origin}${served.base}`, stop: served.stop };
  },
};

export default description;
