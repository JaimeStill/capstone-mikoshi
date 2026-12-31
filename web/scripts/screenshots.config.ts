// mise run screenshots' capture description, which web-tooling's web-screenshots bin runs: each
// route's page, the root context's view at the base and, for the fixture API's share/psyops, a
// context's view, its search, its chat sessions, a file's item view, and an analysis's, then the
// list of all chats, session views, and the signal-flow view, each at 390px and at 1280px, text at
// 100%, served by the browser tier's shell server, which renders NewClient's shell over dist/ and
// answers /api/ from fixtures, with no service. The `search` page searches share/psyops for
// "ghost" under a filter on the items' creation, its matches named and its filter summed up, and
// adds viewport captures at each width of its Filters dialog open on that filter and whole-page
// captures at each width of share's search for ghost, which the server's fixture answers
// lexical-only. The `session` page is share/psyops's named session: its turns with their tool
// calls, the answer's citations, and its answer to save. The `chats` page is the list of all
// chats, one named by 200 characters and one in a context five deep among them, and the
// `chats-said` page the same list narrowed to share and to "tapes", what was said beneath the
// names. The `session-unsent` page is a session's view over which two messages stand that the
// service refused, the first a long one, viewport captures at each width, whose copies leave the
// storage once they show, so no later capture has them. The `session-agents` page is
// share/intelligence's session that waits on decisions: the agent select naming its paused
// sub-agents and its main agent's call to decide at the end of the main thread; the
// `session-subagent-decisions` page is the same session showing its held sub-agent's thread, that
// sub-agent's call to decide at its end; and the `notices` page is the same session with the
// header's notices popover open, listing the decision waiting. The `session-results` page is
// share/intelligence's reported session: its main thread's result lines, a finished sub-agent's
// and a failed one's, and a message redirected from the ended one. The `session` page adds
// viewport captures at each width of its Citations dialog open, its Answers dialog open, its
// Rename dialog open, and its Delete dialog open. The `rules` page is a deep context's Tool rules
// dialog, its rules overflowing, and the same dialog adding a start_subagent rule, its target's
// tree shown and a target picked, viewport captures at each width. The `signals` page is the
// signal-flow view over the server's busy relay, viewport captures at each width once its run is
// read: forty jobs in its select, the latest named past 120 characters and retried many times, and
// the same view with its Events dialog open, holding over two hundred events. The `stages` and
// `stages-failed` pages are a file's item view over the server's long ingesting runs, viewport
// captures at each width once the run has ended, the details open on Events: the Word document's
// completed on attempt 3, its replicas named past 180 characters, and the Markdown notes' failed,
// its reason past 300 characters. The `retry` page is the item view of a file in no context whose
// ingest failed, its name past 120 characters, with Process again under it, and the
// `stages-retried` page the Markdown notes' item view once that was pressed after its run failed
// and the retry run failed too, at attempt 3, its reason past 300 characters, the button shown
// again, the details open on Events; viewport captures at each width. The `delete` page is the
// same long-named file's item view, its name wrapping over its actions, and the same view with its
// Delete dialog open, and the `delete-placed` page a file's Delete dialog open, the file placed in
// five contexts; viewport captures at each width. The `layouts-*` pages are the screens that a
// layout arranges, viewport captures in each layout at 390px, 768px, and 1280px: a context five
// deep, a search, a file, a file as long as each of its parts goes, closed and with its details
// open on each tab, the list of all chats, Settings, and a new chat and a chat named by 200
// characters, each with two long messages that weren't sent over a long draft; and the calls that
// wait for a person, in a chat five deep named by 200 characters: three of them, a long one that
// acts outside the chat's context first; the last of them, which sends the choices on the others;
// two that share a call id; and those two once they were decided elsewhere, a new one after them.
// Others are the screens with nothing in them, and at their longest
// (test/browser/support/places.ts): an empty context, a query context that nothing fits, one whose
// files can't be read, one that isn't there, a search under a filter that finds nothing, and a
// context six deep named by 200 characters, with a hundred files and an upload that waits for its
// file; and the Upload and Help dialogs. Each capture waits for every context path in the side
// pane and the main pane to show, but for those in an item's details, read as Metadata shows, for
// the side pane's context tree to finish reading, expanded down to the selected context, for a
// context view's list of items to finish reading its first page, for an item view's content to
// finish reading and its origin's links to show their labels, for a search's matches to show,
// named, for a chat sessions view's first page of sessions and a session view's turns to finish
// reading, its citations' links to show their items' names, and its agent select to name each
// target. The facets are the foundation's, palette, space, and type, at zen, regular, and mono by
// default; --all takes the four palettes, compact space, and sans type. The bin's flags choose the
// profiles, pages, schemes, and output.
// See README.md

import { SETTLED, until } from "@standards-lab/web-tooling/browser.js";
import type { DescribedState, Description, Step } from "@standards-lab/web-tooling/screenshots.js";

import {
  ASKING_AGENTS,
  CHATS,
  CONTEXTS,
  DEEP_CONTEXTS,
  DEEP_FIXTURE,
  ITEMS,
  LONG_CHAT,
  LONG_ITEM,
  LONG_ITEM_FIXTURE,
  LONG_NAMED,
  LONG_TEXT,
  WIDELY_PLACED,
  manyChats,
  problem,
} from "../test/browser/support/api.ts";
import type { Chat } from "../test/browser/support/api.ts";
import { act, mounted, press as pressKey, reload } from "../test/browser/support/app.ts";
import { serveBuild } from "../test/browser/support/build.ts";
import { LAYOUTS } from "../src/arrangement.ts";
import type { Layout } from "../src/arrangement.ts";
import { COPY_KEY } from "../src/sdk/unsent-messages.ts";
import { PLACES, PLACES_FIXTURE, WAITING_UPLOAD } from "../test/browser/support/places.ts";
import { BUSY, BUSY_LENGTH, RUN_LENGTH } from "../test/browser/support/relay.ts";
import {
  CARD,
  DEEP_WAITING,
  entry,
  pick,
  press,
  ready,
  sight,
  takes,
  waitingCall,
  waits,
} from "../test/browser/support/waiting.ts";

const REGISTERED_PROFILES = `(() => {
  const store = globalThis[Symbol.for("web-foundation.registry")] ?? {};
  return { palette: store.color ?? [], space: store.space ?? [], type: store.type ?? [] };
})()`;

const PATHS_SHOWN = `[...document.querySelectorAll(":is(sl-drawer, main) sl-context-path:not(.item-details *)")].every((path) =>
  path.matches(":state(named)"),
) && [...document.querySelectorAll("sl-drawer .side-tree")].every((tree) =>
  tree.shadowRoot?.querySelector('[aria-selected="true"]') && !tree.matches(":state(loading)"),
) && [...document.querySelectorAll("main .context-items")].every((list) =>
  !list.ariaBusy && !list.querySelector(".list-failure"),
) && [...document.querySelectorAll("main sl-search-results")].every((results) =>
  results.getAttribute("state") === "ready" && results.items.length > 0,
) && [...document.querySelectorAll("main sl-artifact-viewer")].every((viewer) =>
  viewer.getAttribute("state") === "ready",
) && !document.querySelector("main sl-chat-thread[aria-busy]",
) && [...document.querySelectorAll("main sl-chat-list")].every((list) =>
  list.state === "ready" && list.saidState !== "reading",
) && [...document.querySelectorAll("main sl-citations")].every((citations) =>
  !citations.querySelector(".list-waiting"),
) && [...document.querySelectorAll("main select.session-agents option")].every((option) =>
  !/ · [0-9a-f]{8}-[0-9a-f]{4}-/.test(option.textContent),
) && [...document.querySelectorAll("main sl-analysis-origin")].every((origin) =>
  origin.shadowRoot && [...origin.shadowRoot.querySelectorAll("a")].every((link) =>
    !/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(link.textContent),
  ),
)`;

const shown: Step = async (page) => {
  await until(page, PATHS_SHOWN);
  await page.evaluate(SETTLED);
};

const dialogOpen =
  (dialog: string): Step =>
  async (page) => {
    await shown(page);
    const opener = `document.querySelector('main .action-bar-actions > [data-action="${dialog.replace("session-", "")}"]')`;
    await until(page, `${opener} && ${opener}.ariaDisabled !== "true"`);
    await page.evaluate(`${opener}.click()`);
    await until(page, `document.getElementById(${JSON.stringify(dialog)}).open`);
    await page.evaluate(SETTLED);
  };

const filtersOpen: Step = async (page) => {
  await shown(page);
  await page.evaluate(`document.querySelector("main .search-filters").click()`);
  await until(page, `document.getElementById("search-filters").open`);
  await page.evaluate(`document.querySelector("#search-filters sl-filter-editor").updateComplete`);
  await page.evaluate(SETTLED);
};

const lexicalShown: Step = async (page) => {
  await shown(page);
  const search = `contexts/${CONTEXTS.share.id}/search?q=ghost`;
  await page.evaluate(
    `void navigation.navigate(new URL(${JSON.stringify(search)}, document.baseURI))`,
  );
  await until(page, `(document.querySelector("main .search-lexical")?.textContent ?? "") !== ""`);
  await shown(page);
};

const headingOpen =
  (action: "rename" | "delete"): Step =>
  async (page) => {
    await shown(page);
    const dialog = `document.querySelector("dialog#chat-${action}")`;
    await page.evaluate(`(() => {
      const own = document.querySelector('main .action-bar-actions > [data-action="${action}"]');
      if (own.checkVisibility()) return own.click();
      document.querySelector("main .action-more").click();
      document.querySelector('main .action-menu [data-action="${action}"]').click();
    })()`);
    await until(page, `${dialog}.open && !${dialog}.querySelector("[type=submit]").disabled`);
    await page.evaluate(SETTLED);
  };

const TOO_LONG = problem(400, "the message is too long");

const UNSENT = new Map([
  [
    `Write me a table of every record we keep, and who keeps it now. ${"Say where each one lies. ".repeat(20)}`,
    TOO_LONG,
  ],
  ["And which of them came in this week?", problem(409, "another answer holds the session")],
]);

const COMPOSER = `document.querySelector("main sl-composer")`;

const writes = (text: string, then = "") => `(async () => {
  const composer = ${COMPOSER};
  composer.value = ${JSON.stringify(text)};
  await composer.updateComplete;
  ${then}
})()`;

const unsentOver = async (page: Parameters<Step>[0], texts: string[]): Promise<void> => {
  const strip = `document.querySelector("main sl-unsent-messages")`;
  for (const [at, text] of texts.entries()) {
    await until(page, `!${COMPOSER}.disabled && !${COMPOSER}.busy`);
    await page.evaluate(writes(text, "composer.send();"));
    await until(page, `${strip}.shadowRoot?.querySelectorAll("li").length === ${at + 1}`);
  }
  await page.evaluate(`(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(${JSON.stringify(COPY_KEY)})) localStorage.removeItem(key);
    }
  })()`);
};

const unsentShown: Step = async (page) => {
  await shown(page);
  await unsentOver(page, [...UNSENT.keys()]);
  await page.evaluate(SETTLED);
};

const NOTHING =
  "main :is(.list-empty, .list-failure, .search-next:not([hidden]), app-not-found a, .view-region a)";

const nothingShown: Step = async (page) => {
  await until(
    page,
    `document.querySelector(${JSON.stringify(NOTHING)}) &&
      !document.querySelector("main :is(.list-waiting, [aria-busy=true])") &&
      [...document.querySelectorAll("sl-drawer .side-tree")].every((tree) =>
        tree.shadowRoot?.querySelector('[role="treeitem"]') && !tree.matches(":state(loading)"))`,
  );
  await page.evaluate(SETTLED);
};

const inLayout =
  (layout: Layout, then: Step = async () => {}, isShown: Step = shown): Step =>
  async (page) => {
    await isShown(page);
    await page.evaluate(`(() => {
      document.querySelector('.layout-choice input[value="${layout}"]').click();
      localStorage.removeItem("mikoshi.layout");
    })()`);
    await until(page, `document.documentElement.dataset.layout === "${layout}"`);
    await until(
      page,
      `[...document.querySelectorAll("sl-drawer sl-chat-list")].every((list) =>
        !list.checkVisibility() || list.state === "ready")`,
    );
    await isShown(page);
    await then(page);
    await page.evaluate(SETTLED);
  };

const overflowing: Step = async (page) => {
  await unsentOver(page, [LONG_TEXT, LONG_TEXT]);
  await until(page, `!${COMPOSER}.disabled`);
  await page.evaluate(writes(LONG_TEXT));
};

const [OUTSIDE, UNKNOWN, INSIDE, OTHER] = DEEP_WAITING.three.pending ?? [];
const PAIR = DEEP_WAITING.pair.pending ?? [];
const NEXT = waitingCall("read", { item: "berths.csv" });

const callsShown: Step = async (page) => {
  await until(
    page,
    `(() => {
      const calls = [...(${CARD}?.shadowRoot?.querySelectorAll("li") ?? [])];
      return calls.length > 0 && calls.every((call) =>
        !call.querySelector(".place > span")?.textContent.includes("being read"));
    })()`,
  );
  await page.evaluate("new Promise((resolve) => setTimeout(resolve, 700))");
};

const lastCall: Step = async (page) => {
  await callsShown(page);
  await pick(page, OTHER.agent ?? "");
  await waits(page, [OTHER.id]);
  await press(page, OTHER.id, "approve");
  await pick(page, "");
  await waits(page, [OUTSIDE.id, UNKNOWN.id, INSIDE.id]);
  await press(page, OUTSIDE.id, "approve");
  await press(page, UNKNOWN.id, "deny");
  await ready(page, INSIDE.id, "approve");
  await until(page, takes(INSIDE.id, "deny"));
};

const decidedElsewhere: Step = async (page) => {
  await callsShown(page);
  await page.evaluate(`(() => {
    const { fetch } = window;
    window.fetch = async (...request) => {
      const answer = await fetch(...request);
      const { method, url } = new Request(...request);
      if (method !== "GET" || !url.endsWith("/${DEEP_WAITING.pair.session.id}")) return answer;
      return Response.json({ ...(await answer.json()), pending: [${JSON.stringify(NEXT)}] });
    };
  })()`);
  await sight(page, "visible");
  await until(page, `${entry(PAIR[1].id)}?.matches("[data-gone]")`);
  await page.evaluate(`${entry(PAIR[1].id)}.scrollIntoView({ block: "start" })`);
  await callsShown(page);
};

const settingsOpen: Step = async (page) => {
  await page.evaluate(`document.querySelector("#settings").showModal()`);
};

const noticesOpen: Step = async (page) => {
  await shown(page);
  const button = `document.querySelector("body > header .notices-button")`;
  await until(page, `!${button}.querySelector(".notices-count").hidden`);
  await page.evaluate(`${button}.click()`);
  await until(page, `document.querySelector("#notices").matches(":popover-open")`);
  await page.evaluate(SETTLED);
};

const failedUpload: Step = async (page) => {
  const layout = await page.evaluate("document.documentElement.dataset.layout");
  await page.evaluate(`localStorage.setItem("mikoshi.layout", ${JSON.stringify(layout)});
    ${WAITING_UPLOAD}`);
  await reload(page);
  await mounted(page, "app-context");
  await until(
    page,
    `document.querySelector("main .context-items").innerText.includes("Couldn't be uploaded")`,
  );
  await shown(page);
  await page.evaluate(`sessionStorage.clear(), localStorage.removeItem("mikoshi.layout")`);
};

const dialogShown =
  (id: "upload" | "help", key: "u" | "?"): Step =>
  async (page) => {
    await pressKey(page, key);
    const dialog = `document.querySelector("dialog#${id}")`;
    await until(
      page,
      `${dialog}.matches(":modal") && [...${dialog}.querySelectorAll("sl-context-tree")].every(
        (tree) => tree.shadowRoot?.querySelector('[role="treeitem"]') &&
          !tree.matches(":state(loading)"))`,
    );
  };

const rulesOpen: Step = async (page) => {
  await shown(page);
  await act(page, "rules");
  await until(page, `document.getElementById("context-rules").open`);
  const rules = `document.querySelector("#context-rules sl-tool-rules")`;
  await until(page, `${rules}.rules !== undefined`);
  await page.evaluate(`${rules}.updateComplete`);
  await page.evaluate(SETTLED);
};

const signalsShown: Step = async (page) => {
  await shown(page);
  const status = `document.querySelector("main .signals-status")`;
  await until(
    page,
    `parseInt(${status}?.textContent ?? "", 10) >= ${RUN_LENGTH + BUSY_LENGTH}`,
    30000,
  );
  await until(
    page,
    `document.querySelector("main .signals-jobs").selectedOptions[0].text.startsWith(${JSON.stringify(BUSY.name)})`,
  );
  await page.evaluate(`document.querySelector("main sl-waterfall").updateComplete`);
  await page.evaluate(SETTLED);
};

const eventsOpen: Step = async (page) => {
  await signalsShown(page);
  await page.evaluate(`document.querySelector("main .signals-open-events").click()`);
  await until(page, `document.getElementById("signals-events").open`);
  await page.evaluate(`document.querySelector("#signals-events sl-event-log").updateComplete`);
  await page.evaluate(SETTLED);
};

const OPEN_DETAILS = (tab: "metadata" | "events") => `(() => {
  document.querySelector('main .action-bar-actions > [data-action="details"]').click();
  document.getElementById("item-tab-${tab}").click();
})()`;

const stagesShown: Step = async (page) => {
  await shown(page);
  const timeline = `document.querySelector("main .item-details sl-stage-timeline")`;
  await until(
    page,
    `${timeline}?.stages.at(-1)?.state !== undefined &&
    ${timeline}.stages.at(-1).state !== "pending"`,
    15000,
  );
  await page.evaluate(OPEN_DETAILS("events"));
  await page.evaluate(`${timeline}.updateComplete`);
  await page.evaluate(SETTLED);
};

const detailsShown =
  (tab: "metadata" | "events"): Step =>
  async (page) => {
    await page.evaluate(OPEN_DETAILS(tab));
    await until(
      page,
      tab === "metadata"
        ? `[...document.querySelectorAll("main .item-details sl-context-path")].every((path) =>
            path.matches(":state(named)"))`
        : `document.querySelector("main .item-run-why").checkVisibility()`,
    );
    await page.evaluate(SETTLED);
  };

const RETRY = `document.querySelector("main .item-reading-actions > :last-child")`;
const INGEST_STATE = `document.querySelector("main .item-reading")`;

const retryShown: Step = async (page) => {
  await shown(page);
  await until(page, `${RETRY} && !${RETRY}.parentElement.hidden`, 15000);
  await page.evaluate(SETTLED);
};

const retriedShown: Step = async (page) => {
  await retryShown(page);
  await page.evaluate(`${RETRY}.click()`);
  await until(page, `${INGEST_STATE}.dataset.state === "pending"`);
  const timeline = `document.querySelector("main .item-details sl-stage-timeline")`;
  const processing = `${timeline}.stages.find((stage) => stage.name === "Processing")`;
  await until(
    page,
    `!${RETRY}.parentElement.hidden && ${processing}.attempt === 3 && ${processing}.state === "failed"`,
    15000,
  );
  await page.evaluate(OPEN_DETAILS("events"));
  await page.evaluate(`${timeline}.updateComplete`);
  await page.evaluate(SETTLED);
};

const DELETE = `document.querySelector('main .action-bar-actions > [data-action="delete"]')`;

const deleteShown: Step = async (page) => {
  await shown(page);
  await until(page, `${DELETE} && !${DELETE}.ariaDisabled`);
  await page.evaluate(SETTLED);
};

const deleteOpen: Step = async (page) => {
  await deleteShown(page);
  await page.evaluate(`${DELETE}.click()`);
  await until(page, `document.getElementById("item-delete").matches(":modal")`);
  await page.evaluate(SETTLED);
};

const RULES_TARGET = ["tour", "exercise-quiet-harbor", "signals-collection-cell"];

const rulesTarget: Step = async (page) => {
  await rulesOpen(page);
  const dialog = `document.getElementById("context-rules")`;
  await page.evaluate(`(() => {
    const select = ${dialog}.querySelector("select[name=tool]");
    select.value = "start_subagent";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  const tree = `${dialog}.querySelector("sl-context-tree")`;
  for (const [at, name] of RULES_TARGET.entries()) {
    const row = `[...(${tree}.shadowRoot?.querySelectorAll('[role="treeitem"]') ?? [])].find((row) =>
      row.querySelector(":scope > .row .name").textContent === ${JSON.stringify(name)})`;
    await until(page, `${row} != null`);
    const part = at === RULES_TARGET.length - 1 ? ".name" : ".toggle";
    await page.evaluate(`(() => {
      const part = ${row}.querySelector(":scope > .row ${part}");
      part.closest(".row").scrollIntoView({ block: "center" });
      part.click();
    })()`);
  }
  await until(
    page,
    `${dialog}.querySelector(".rules-target sl-context-path").text === ${JSON.stringify(RULES_TARGET.join("/"))}`,
  );
  await page.evaluate(`${tree}.updateComplete`);
  await page.evaluate(SETTLED);
};

const narrow = { width: 390, height: 720 };
const docked = { width: 768, height: 720 };
const wide = { width: 1280, height: 720 };

const sessionStates = (name: string, caption: string): DescribedState[] => [
  ...(
    [
      ["citations", "its Citations dialog open", dialogOpen("session-citations")],
      ["answers", "its Answers dialog open", dialogOpen("session-answers")],
      ["rename", "its Rename dialog open", headingOpen("rename")],
      ["delete", "its Delete dialog open", headingOpen("delete")],
    ] as const
  ).flatMap(([part, shows, open]) => [
    {
      name: `${name}-${part}-390px`,
      caption: `${caption}, ${shows}, 390px`,
      viewport: narrow,
      full: false,
      open,
    },
    {
      name: `${name}-${part}-wide`,
      caption: `${caption}, ${shows}, 1280px`,
      viewport: wide,
      full: false,
      open,
    },
  ]),
];

const searchStates = (name: string, caption: string): DescribedState[] => [
  {
    name: `${name}-filters-390px`,
    caption: `${caption}, its Filters dialog open, 390px`,
    viewport: narrow,
    full: false,
    open: filtersOpen,
  },
  {
    name: `${name}-filters-wide`,
    caption: `${caption}, its Filters dialog open, 1280px`,
    viewport: wide,
    full: false,
    open: filtersOpen,
  },
  {
    name: `${name}-lexical-390px`,
    caption: "share's search for ghost, answered lexical-only, 390px",
    viewport: narrow,
    full: true,
    open: lexicalShown,
  },
  {
    name: `${name}-lexical-wide`,
    caption: "share's search for ghost, answered lexical-only, 1280px",
    viewport: wide,
    full: true,
    open: lexicalShown,
  },
];

const noticesStates = (name: string, caption: string): DescribedState[] => [
  {
    name: `${name}-390px`,
    caption: `${caption}, 390px`,
    viewport: narrow,
    full: false,
    open: noticesOpen,
  },
  {
    name: `${name}-wide`,
    caption: `${caption}, 1280px`,
    viewport: wide,
    full: false,
    open: noticesOpen,
  },
];

const rulesStates = (name: string, caption: string): DescribedState[] => [
  {
    name: `${name}-390px`,
    caption: `${caption}, 390px`,
    viewport: narrow,
    full: false,
    open: rulesOpen,
  },
  {
    name: `${name}-wide`,
    caption: `${caption}, 1280px`,
    viewport: wide,
    full: false,
    open: rulesOpen,
  },
  {
    name: `${name}-target-390px`,
    caption: `${caption}, adding a start_subagent rule, its target picked, 390px`,
    viewport: narrow,
    full: false,
    open: rulesTarget,
  },
  {
    name: `${name}-target-wide`,
    caption: `${caption}, adding a start_subagent rule, its target picked, 1280px`,
    viewport: wide,
    full: false,
    open: rulesTarget,
  },
];

const signalsStates = (name: string, caption: string): DescribedState[] => [
  ...(
    [
      ["390px", narrow, "390px"],
      ["wide", wide, "1280px"],
    ] as const
  ).flatMap(([suffix, viewport, width]) => [
    {
      name: `${name}-${suffix}`,
      caption: `${caption}, ${width}`,
      viewport,
      full: false,
      open: signalsShown,
    },
    {
      name: `${name}-events-${suffix}`,
      caption: `${caption}, its Events dialog open, ${width}`,
      viewport,
      full: false,
      open: eventsOpen,
    },
  ]),
];

const stagesStates = (name: string, caption: string): DescribedState[] => [
  {
    name: `${name}-390px`,
    caption: `${caption}, 390px`,
    viewport: narrow,
    full: false,
    open: stagesShown,
  },
  {
    name: `${name}-wide`,
    caption: `${caption}, 1280px`,
    viewport: wide,
    full: false,
    open: stagesShown,
  },
];

const viewportStates = (name: string, caption: string, open: Step): DescribedState[] => [
  {
    name: `${name}-390px`,
    caption: `${caption}, 390px`,
    viewport: narrow,
    full: false,
    open,
  },
  {
    name: `${name}-wide`,
    caption: `${caption}, 1280px`,
    viewport: wide,
    full: false,
    open,
  },
];

const arrangedStates = (
  name: string,
  caption: string,
  then?: Step,
  isShown?: Step,
): DescribedState[] =>
  LAYOUTS.flatMap((layout) =>
    [narrow, docked, wide].map((viewport) => ({
      name: `${name}-${layout}-${viewport.width}px`,
      caption: `${caption}, the layout ${layout}, ${viewport.width}px`,
      viewport,
      full: false,
      open: inLayout(layout, then, isShown),
    })),
  );

const layoutStates = (name: string, caption: string): DescribedState[] => [
  {
    name: `${name}-390px`,
    caption: `${caption}, 390px`,
    viewport: { width: 390, height: 720 },
    full: true,
    open: shown,
  },
  {
    name: `${name}-wide`,
    caption: `${caption}, 1280px`,
    viewport: { width: 1280, height: 720 },
    full: true,
    open: shown,
  },
];

const pathOf = ({ session: { id, context_id } }: Chat): string =>
  `contexts/${context_id}/chat/${id}`;

const CONTEXT = CONTEXTS.psyops.id;
const SESSION = CHATS.psyops.session.id;
const QUIET = CHATS.quiet.session;
const ASKING = CHATS.asking.session;
const REPORTED = CHATS.reported.session;
const ITEM = ITEMS.tape1.item.id;
const LONG_ITEM_PATH = `contexts/${DEEP_CONTEXTS.relays.id}/items/${LONG_ITEM.item.id}`;
const ANALYSIS = ITEMS.brief.item.id;

type Kind =
  | "search"
  | "session"
  | "unsent"
  | "notices"
  | "rules"
  | "signals"
  | "stages"
  | "retry"
  | "retried"
  | "delete"
  | "delete-placed"
  | "arranged"
  | "arranged-metadata"
  | "arranged-events"
  | "arranged-overflowing"
  | "arranged-calls"
  | "arranged-calls-last"
  | "arranged-calls-gone"
  | "arranged-settings"
  | "arranged-help"
  | "arranged-upload"
  | "arranged-failed-upload"
  | "arranged-nothing";

const pages: [name: string, caption: string, path: string, kind?: Kind][] = [
  ["root", "the root context's view", "."],
  ["context", "a context's view", `contexts/${CONTEXT}`],
  [
    "search",
    "a context's search for ghost, narrowed to the items created since November",
    `contexts/${CONTEXT}/search?q=ghost&created_at%5Bge%5D=2026-11-01T00:00:00Z`,
    "search",
  ],
  ["chat", "a context's chat sessions", `contexts/${CONTEXT}/chat`],
  ["session", "a chat session", `contexts/${CONTEXT}/chat/${SESSION}`, "session"],
  ["chats", "the list of all chats", "chats"],
  [
    "chats-said",
    "the chats of a context found by a word, what was said beneath their names",
    `chats?q=tapes&context=${CONTEXTS.share.id}`,
  ],
  [
    "session-unsent",
    "a chat session with two messages that weren't sent",
    `contexts/${QUIET.context_id}/chat/${QUIET.id}`,
    "unsent",
  ],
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
  [
    "stages",
    "a file's Events once its ingest completed on attempt 3, its replicas named past 180 characters",
    `contexts/${CONTEXTS.share.id}/items/${ITEMS.opord.item.id}`,
    "stages",
  ],
  [
    "stages-failed",
    "a file's Events once its ingest failed, its reason past 300 characters",
    `contexts/${CONTEXTS.intelligence.id}/items/${ITEMS.notes.item.id}`,
    "stages",
  ],
  [
    "retry",
    "a file's item view, its name past 120 characters, its ingest failed, Process again shown",
    `contexts/${CONTEXTS.share.id}/items/${LONG_NAMED.item.id}`,
    "retry",
  ],
  [
    "stages-retried",
    "a file's Events once its retried ingest failed at attempt 3, its reason past 300 characters",
    `contexts/${CONTEXTS.intelligence.id}/items/${ITEMS.notes.item.id}`,
    "retried",
  ],
  [
    "delete",
    "a file's item view, its name past 120 characters over its actions",
    `contexts/${CONTEXTS.share.id}/items/${LONG_NAMED.item.id}`,
    "delete",
  ],
  [
    "delete-placed",
    "a file's Delete dialog open, the file placed in five contexts",
    `contexts/${CONTEXTS.share.id}/items/${WIDELY_PLACED.item.id}`,
    "delete-placed",
  ],
  [
    "signals",
    "the signal-flow view over a busy relay: forty jobs, the latest named past 120 characters and retried many times",
    "signals",
    "signals",
  ],
  [
    "rules",
    "a deep context's Tool rules dialog, its rules overflowing",
    `contexts/${DEEP_CONTEXTS.shift.id}`,
    "rules",
  ],
  [
    "layouts-context",
    "a context five deep",
    `contexts/${LONG_CHAT.session.context_id}`,
    "arranged",
  ],
  ["layouts-search", "a search", `contexts/${CONTEXT}/search?q=ghost`, "arranged"],
  ["layouts-item", "a file", `contexts/${CONTEXT}/items/${ITEM}`, "arranged"],
  [
    "layouts-item-failed",
    "a file five deep whose ingest failed, its name 200 characters",
    LONG_ITEM_PATH,
    "arranged",
  ],
  [
    "layouts-item-metadata",
    "that file's details open on Metadata, its contexts 25",
    LONG_ITEM_PATH,
    "arranged-metadata",
  ],
  [
    "layouts-item-events",
    "that file's details open on Events, its reason 2,000 characters",
    LONG_ITEM_PATH,
    "arranged-events",
  ],
  ["layouts-chats", "the list of all chats", "chats", "arranged"],
  [
    "layouts-new-chat",
    "a new chat, long messages that weren't sent over a long draft",
    `contexts/${LONG_CHAT.session.context_id}/chat`,
    "arranged-overflowing",
  ],
  [
    "layouts-chat",
    "a chat named by 200 characters, long messages that weren't sent over a long draft",
    `contexts/${LONG_CHAT.session.context_id}/chat/${LONG_CHAT.session.id}`,
    "arranged-overflowing",
  ],
  [
    "layouts-calls",
    "a chat whose three calls wait, a long one that acts outside its context first",
    pathOf(DEEP_WAITING.three),
    "arranged-calls",
  ],
  [
    "layouts-calls-last",
    "the last of a chat's calls, which sends the choices on the others",
    pathOf(DEEP_WAITING.three),
    "arranged-calls-last",
  ],
  [
    "layouts-calls-pair",
    "a chat whose two calls share a call id, so they can only be denied",
    pathOf(DEEP_WAITING.pair),
    "arranged-calls",
  ],
  [
    "layouts-calls-gone",
    "a chat whose calls were decided elsewhere, a new one after them",
    pathOf(DEEP_WAITING.pair),
    "arranged-calls-gone",
  ],
  ["layouts-settings", "Settings, its row Layout first", ".", "arranged-settings"],
  ["layouts-help", "Help, the keys that work here", ".", "arranged-help"],
  [
    "layouts-upload",
    "the Upload dialog over a context five deep",
    `contexts/${LONG_CHAT.session.context_id}`,
    "arranged-upload",
  ],
  [
    "layouts-long",
    "a context six deep named by 200 characters, a hundred files, an upload waiting for its file",
    `contexts/${PLACES.long.id}`,
    "arranged-failed-upload",
  ],
  ["layouts-empty", "an empty context", `contexts/${PLACES.empty.id}`, "arranged-nothing"],
  [
    "layouts-unfit",
    "a query context that nothing fits",
    `contexts/${PLACES.unfit.id}`,
    "arranged-nothing",
  ],
  [
    "layouts-unread",
    "a context whose files can't be read",
    `contexts/${PLACES.unread.id}`,
    "arranged-nothing",
  ],
  [
    "layouts-missing",
    "a context that isn't there",
    "contexts/00000000-0000-4000-8000-0000000000ff",
    "arranged-nothing",
  ],
  [
    "layouts-unfound",
    "a search under a filter that finds nothing",
    `contexts/${PLACES.long.id}/search?q=heron&route%5Beq%5D=audio`,
    "arranged-nothing",
  ],
];

const ARRANGED: Partial<Record<Kind, Step | undefined>> = {
  arranged: undefined,
  "arranged-metadata": detailsShown("metadata"),
  "arranged-events": detailsShown("events"),
  "arranged-overflowing": overflowing,
  "arranged-calls": callsShown,
  "arranged-calls-last": lastCall,
  "arranged-calls-gone": decidedElsewhere,
  "arranged-settings": settingsOpen,
  "arranged-help": dialogShown("help", "?"),
  "arranged-upload": dialogShown("upload", "u"),
  "arranged-failed-upload": failedUpload,
  "arranged-nothing": undefined,
};

const description: Description = {
  pages: pages.map(([name, caption, path, kind]) => ({
    name,
    caption,
    path,
    states:
      kind !== undefined && kind in ARRANGED
        ? arrangedStates(
            name,
            caption,
            ARRANGED[kind],
            kind === "arranged-nothing" ? nothingShown : shown,
          )
        : kind === "notices"
          ? noticesStates(name, caption)
          : kind === "rules"
            ? rulesStates(name, caption)
            : kind === "signals"
              ? signalsStates(name, caption)
              : kind === "stages"
                ? stagesStates(name, caption)
                : kind === "retry" || kind === "unsent"
                  ? viewportStates(name, caption, kind === "retry" ? retryShown : unsentShown)
                  : kind === "retried"
                    ? viewportStates(name, caption, retriedShown)
                    : kind === "delete"
                      ? [
                          ...viewportStates(name, caption, deleteShown),
                          ...viewportStates(
                            `${name}-dialog`,
                            `${caption}, its Delete dialog open`,
                            deleteOpen,
                          ),
                        ]
                      : kind === "delete-placed"
                        ? viewportStates(name, caption, deleteOpen)
                        : [
                            ...layoutStates(name, caption),
                            ...(kind === "session" ? sessionStates(name, caption) : []),
                            ...(kind === "search" ? searchStates(name, caption) : []),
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
    const served = await serveBuild({
      fixture: {
        lexicalIn: { [CONTEXTS.share.id]: "no_endpoint" },
        ...DEEP_FIXTURE,
        ...LONG_ITEM_FIXTURE,
        busyRelay: true,
        longIngest: true,
        retryOutcome: "failed",
        contexts: PLACES_FIXTURE.contexts,
        rules: PLACES_FIXTURE.rules,
        filing: PLACES_FIXTURE.filing,
        items: [LONG_NAMED, WIDELY_PLACED, LONG_ITEM, ...PLACES_FIXTURE.items],
        chats: [
          LONG_CHAT,
          ...Object.values(DEEP_WAITING),
          ...(manyChats(DEEP_CONTEXTS.findings).chats?.slice(0, 2) ?? []),
        ],
        sending: (request, text) => ({
          refused:
            UNSENT.get(text) ?? (request === "create" || text === LONG_TEXT ? TOO_LONG : undefined),
        }),
      },
    });
    return { origin: `${served.origin}${served.base}`, stop: served.stop };
  },
};

export default description;
