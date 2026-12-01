// mise run screenshots' capture description, which web-tooling's web-screenshots bin runs: each
// route's page, the root context's view at the base and, for the fixture API's share/psyops, a
// context's view, its search, its chat sessions, a file's item view, and an analysis's, then two
// session views and the signal-flow view, each at 390px with 200% text and at 1280px, served by the
// browser tier's shell server, which renders NewClient's shell over dist/ and answers /api/ from
// fixtures, with no service. The `session` page is share/psyops's saved session: its turns with
// their tool calls, the answer's citations, and its answer to save. The `session-agents` page is
// share/intelligence's session that waits on decisions: the agent select naming its paused
// sub-agents and its main agent's call to decide at the end of the main thread; the
// `session-subagent-decisions` page is the same session showing its held sub-agent's thread, that
// sub-agent's call to decide at its end; and the `notices` page is the same session with the
// header's notices popover open, listing the decision waiting. The `session-results` page is
// share/intelligence's reported session: its main thread's result lines, a finished sub-agent's and
// a failed one's, and a message redirected from the ended one. The `session` page adds viewport
// captures at each width of its Citations dialog open, its Answers dialog open, and its toolbar
// with the save toggle's hint shown. Each capture waits for every context path in the side pane and
// the main pane to show, for the side pane's context tree to finish reading, expanded down to the
// selected context, for a context view's list of items to finish reading its first page, for an
// item view's content to finish reading and its origin's links to show their labels, for a chat
// sessions view's first page of sessions and a session view's turns to finish reading, its
// citations' links to show their items' names, and its agent select to name each target. The facets
// are the foundation's, palette, space, and type, at zen, regular, and mono by default; --all takes
// the four palettes, compact space, and sans type. The bin's flags choose the profiles, pages,
// schemes, and output.
// See README.md

import { SETTLED, until } from "@standards-lab/web-tooling/browser.js";
import type { DescribedState, Description, Step } from "@standards-lab/web-tooling/screenshots.js";

import { ASKING_AGENTS, CHATS, CONTEXTS, ITEMS } from "../test/browser/support/api.ts";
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
) && [...document.querySelectorAll("main select.session-agents option")].every((option) =>
  !/ · [0-9a-f]{8}-[0-9a-f]{4}-/.test(option.textContent),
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

const dialogOpen =
  (scale: number, dialog: string): Step =>
  async (page) => {
    await textScale(scale)(page);
    const opener = `document.querySelector('main .session-toolbar-actions [commandfor="${dialog}"]')`;
    await until(page, `${opener} && !${opener}.hidden`);
    await page.evaluate(`${opener}.click()`);
    await until(page, `document.getElementById(${JSON.stringify(dialog)}).open`);
    await page.evaluate(SETTLED);
  };

const toolbarHint =
  (scale: number): Step =>
  async (page) => {
    await textScale(scale)(page);
    const keep = `document.querySelector("main .session-toolbar-actions .session-keep")`;
    await until(page, `${keep} && !${keep}.hidden`);
    await page.evaluate(`document.getElementById(${keep}.getAttribute("interestfor"))
      .showPopover({ source: ${keep} })`);
    await page.evaluate(SETTLED);
  };

const noticesOpen =
  (scale: number): Step =>
  async (page) => {
    await textScale(scale)(page);
    const button = `document.querySelector("body > header .notices-button")`;
    await until(page, `!${button}.querySelector(".notices-count").hidden`);
    await page.evaluate(`${button}.click()`);
    await until(page, `document.querySelector("#notices").matches(":popover-open")`);
    await page.evaluate(SETTLED);
  };

const narrow = { width: 390, height: 720 };
const wide = { width: 1280, height: 720 };

const sessionStates = (name: string, caption: string): DescribedState[] => [
  ...(
    [
      ["citations", "its Citations dialog open", "session-citations"],
      ["answers", "its Answers dialog open", "session-answers"],
    ] as const
  ).flatMap(([part, shows, dialog]) => [
    {
      name: `${name}-${part}-390px`,
      caption: `${caption}, ${shows}, 390px, text at 200%`,
      viewport: narrow,
      full: false,
      open: dialogOpen(2, dialog),
    },
    {
      name: `${name}-${part}-wide`,
      caption: `${caption}, ${shows}, 1280px`,
      viewport: wide,
      full: false,
      open: dialogOpen(1, dialog),
    },
  ]),
  {
    name: `${name}-toolbar-390px`,
    caption: `${caption}, its save toggle's hint shown, 390px, text at 200%`,
    viewport: narrow,
    full: false,
    open: toolbarHint(2),
  },
  {
    name: `${name}-toolbar-wide`,
    caption: `${caption}, its save toggle's hint shown, 1280px`,
    viewport: wide,
    full: false,
    open: toolbarHint(1),
  },
];

const noticesStates = (name: string, caption: string): DescribedState[] => [
  {
    name: `${name}-390px`,
    caption: `${caption}, 390px, text at 200%`,
    viewport: narrow,
    full: false,
    open: noticesOpen(2),
  },
  {
    name: `${name}-wide`,
    caption: `${caption}, 1280px`,
    viewport: wide,
    full: false,
    open: noticesOpen(1),
  },
];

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
const SESSION = CHATS.psyops.session.id;
const ASKING = CHATS.asking.session;
const REPORTED = CHATS.reported.session;
const ITEM = ITEMS.tape1.item.id;
const ANALYSIS = ITEMS.brief.item.id;

type Kind = "session" | "notices";

const pages: [name: string, caption: string, path: string, kind?: Kind][] = [
  ["root", "the root context's view", "."],
  ["context", "a context's view", `contexts/${CONTEXT}`],
  ["search", "a context's search", `contexts/${CONTEXT}/search`],
  ["chat", "a context's chat sessions", `contexts/${CONTEXT}/chat`],
  ["session", "a chat session", `contexts/${CONTEXT}/chat/${SESSION}`, "session"],
  [
    "session-agents",
    "a chat session with sub-agents, its main agent's call waiting on a decision",
    `contexts/${ASKING.context_id}/chat/${ASKING.id}`,
  ],
  [
    "session-subagent-decisions",
    "a chat session's sub-agent thread, its call waiting on a decision",
    `contexts/${ASKING.context_id}/chat/${ASKING.id}?agent=${ASKING_AGENTS.held.id}`,
  ],
  [
    "session-results",
    "a chat session with its sub-agents' results",
    `contexts/${REPORTED.context_id}/chat/${REPORTED.id}`,
  ],
  [
    "notices",
    "the notices popover open, a decision waiting",
    `contexts/${ASKING.context_id}/chat/${ASKING.id}`,
    "notices",
  ],
  ["item", "a file seen from a context", `contexts/${CONTEXT}/items/${ITEM}`],
  ["analysis", "an analysis seen from a context", `contexts/${CONTEXT}/items/${ANALYSIS}`],
  ["signals", "the signal-flow view", "signals"],
];

const description: Description = {
  pages: pages.map(([name, caption, path, kind]) => ({
    name,
    caption,
    path,
    states:
      kind === "notices"
        ? noticesStates(name, caption)
        : [
            ...layoutStates(name, caption),
            ...(kind === "session" ? sessionStates(name, caption) : []),
          ],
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
