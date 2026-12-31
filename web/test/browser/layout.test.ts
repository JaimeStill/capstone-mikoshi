// Each view's layout at 390px and at 1280px, 720px tall, text at 100%: the page is the viewport, so
// neither the document nor the main pane scrolls, and nothing in the view is wider than its box,
// but a line cut with an ellipsis, or reaches past the main pane's sides. The view fills the main
// pane, its fixed rows inside it, and its one region, a frame that scrolls inside, takes the height
// they leave it. A region given more than it shows scrolls inside, while the page and the main pane
// don't and the rows around it stay in view, in place: the root context's list at a page size of
// 100, its summary and page controls around it; a context's sessions list, with sessions created
// through the fixture API and every page read, its path and tabs and its composer around it; and a
// session's thread, with messages sent through the fixture API, its agent row, status line, and
// composer around it; and a context's search, its answer and item reads replaced with many matches
// of long names and long snippets under long filters, its path and tabs, toolbar, filters' summary,
// lexical-only row, and the results' status line around it, nothing scrolling sideways. A context's
// items and a search's matches reach the main pane's edges, what their rows hold in line with the
// view's heading. A long
// thread that ends in calls waiting on decisions, at 390px and 1280px and in a tall viewport,
// leaves the page the viewport, its header at the top and its panes at the foot, whether the thread
// follows to its end or is scrolled back to its start. The header holds the search field, at 390px
// a row of its own under the title and the buttons, the header's width, the first button starting
// where the field starts, at 1280px between the title and the actions, taking the width they leave,
// the actions ending at the header's end, its key hint inside its box; the page scrolls neither
// down nor sideways, and a long placeholder moves nothing. The signal-flow view over a busy relay,
// forty jobs, one named past 120 characters and retried many times, moves none of its rows or its
// region as the events arrive, and nothing in it scrolls sideways. A session's queued strip, given
// more messages than it holds, stays at most a quarter of the view tall and scrolls on its own.
// A running file's details, open on Events over its ingesting run, move none of the steps, the
// details, or the content as the steps advance and end, and nothing in them scrolls sideways.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { API, ASKING_MESSAGE, CHATS, CONTEXTS, ITEMS } from "./support/api.ts";
import { mounted, openWith } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";
import { BUSY, BUSY_LENGTH, RUN_LENGTH } from "./support/relay.ts";
import { recordStages, stagesSeen } from "./support/stages.ts";

let browser: Browser;
let app: Served;

before(async () => {
  browser = await launch();
  app = await serveBuild();
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

const CONTEXT = CONTEXTS.psyops.id;

const LIST = `document.querySelector("main > app-context sl-document-list")`;
const PAGINATION = `${LIST}.shadowRoot.querySelector("sl-pagination").shadowRoot`;
const THREAD_FRAME = `document.querySelector("main sl-chat-thread").shadowRoot.querySelector(".frame")`;
const CONTENT = `document.querySelector("main .item-content")`;
const REGION = `document.querySelector("main .view-region")`;
const RESULTS = `document.querySelector("main > app-search sl-search-results")`;

const SEARCH_FIELD = `document.querySelector('body > header form[role="search"] input')`;

interface Header {
  content: [number, number];
  header: Edges;
  wide: boolean;
  toggle: Edges;
  title: Edges;
  actions: Edges;
  first: Edges;
  form: Edges;
  field: Edges;
  hint: Edges;
  document: [number, number];
}

const LONG_LIST = 30;
const LONG_THREAD = 8;

const LONG_WORD = "ghost-tape-transcript-without-any-break-in-it-at-all-".repeat(4);

const longName = (id: string): string => `${"an-item-with-a-very-long-name-".repeat(6)}${id}.ogg`;

const LONG_HITS = {
  hits: Array.from({ length: LONG_LIST }, (_, index) => ({
    text_sha256: index.toString(16).padStart(64, "0"),
    text: `${"A long passage of the ghost tape's transcript, ".repeat(8)}${LONG_WORD} ghost`,
    score: 1 / (61 + index),
    ranks: { lexical: index + 1, semantic: null },
    occurrences: [
      {
        item_id: `long-item-${index}`,
        source: "transcript",
        chunk: { source_text_sha256: "0".repeat(64), chunker: 1, index },
        span: { start: 0, end: 512 },
      },
    ],
  })),
  semantic: { ran: true },
};

const LONG_FILTERS = [
  "route%5Bin%5D=audio,video,vision,vision-converted,document,office,archive",
  "created_at%5Bge%5D=2026-01-01T00:00:00Z",
  "created_at%5Ble%5D=2026-12-31T23:59:00Z",
  "kind%5Bnotnull%5D=",
].join("&");

interface View {
  name: string;
  path: string;
  tag: string;
  ready: string;
  fixed: string[];
  region: string;
}

const VIEWS: View[] = [
  {
    name: "a context's view",
    path: `contexts/${CONTEXT}`,
    tag: "app-context",
    ready: `${LIST}?.getAttribute("state") === "ready"`,
    fixed: [".context-tabs", "app-context > h2"],
    region: `${PAGINATION}.querySelector(".page")`,
  },
  {
    name: "a context's search",
    path: `contexts/${CONTEXT}/search?q=ghost`,
    tag: "app-search",
    ready: `${RESULTS}?.getAttribute("state") === "ready" && ${RESULTS}.items.length > 0`,
    fixed: [".context-tabs", ".search-toolbar", ".search-summary", ".search-lexical"],
    region: RESULTS,
  },
  {
    name: "a context's chat sessions",
    path: `contexts/${CONTEXT}/chat`,
    tag: "app-chat",
    ready: `document.querySelector("main .chat-list-region .row") !== null`,
    fixed: [".context-tabs", ".context-chats", "app-chat > sl-composer"],
    region: `document.querySelector("main .chat-list-region")`,
  },
  {
    name: "a chat session",
    path: `contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`,
    tag: "app-session",
    ready: `document.querySelector("main sl-composer")?.disabled === false`,
    fixed: [
      ".context-tabs",
      ".action-bar",
      ".session-toolbar",
      ".session-bar",
      "app-session > sl-composer",
    ],
    region: THREAD_FRAME,
  },
  {
    name: "a file that couldn't all be read, seen from a context",
    path: `contexts/${CONTEXTS.intelligence.id}/items/${ITEMS.plan.item.id}`,
    tag: "app-item",
    ready: `document.querySelector("main sl-artifact-viewer")?.getAttribute("state") === "ready"`,
    fixed: [".context-tabs", ".action-bar", ".item-reading"],
    region: CONTENT,
  },
  {
    name: "an analysis seen from a context",
    path: `contexts/${CONTEXT}/items/${ITEMS.brief.item.id}`,
    tag: "app-item",
    ready: `document.querySelector("main sl-artifact-viewer")?.getAttribute("state") === "ready"`,
    fixed: [".context-tabs", ".action-bar"],
    region: CONTENT,
  },
  {
    name: "the list of all chats",
    path: "chats",
    tag: "app-chats",
    ready: `document.querySelector("main .chat-list-region .row") !== null`,
    fixed: ["app-chats > h2", ".chat-list-head"],
    region: `document.querySelector("main .chat-list-region")`,
  },
  {
    name: "the signal-flow view",
    path: "signals",
    tag: "app-signals",
    ready: `document.querySelector("main .signals-jobs")?.options.length >= 3`,
    fixed: [".signals-head", ".signals-choice", ".signals-pressure"],
    region: REGION,
  },
  {
    name: "the not-found view",
    path: "nowhere/at/all",
    tag: "app-not-found",
    ready: "true",
    fixed: ["app-not-found > h2"],
    region: REGION,
  },
];

async function open(
  width: number,
  path: string,
  tag: string,
  t: { after(fn: () => Promise<void>): void },
  height = 720,
): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, tag);
  return page;
}

async function sessionWith(texts: string[]): Promise<string> {
  const sessions = `${app.origin}${API}contexts/${CONTEXT}/sessions`;
  const created = await fetch(sessions, { method: "POST" });
  assert.equal(created.status, 201, "the fixture API creates a session");
  const { id } = (await created.json()) as { id: string };
  for (const text of texts) {
    const sent = await fetch(`${sessions}/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    assert.equal(sent.status, 200, "the fixture API answers the message");
    await sent.text();
  }
  return id;
}

const messages = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => `A message ${index}`);

type Edges = [number, number, number, number];

interface Measured {
  document: { scrollHeight: number; height: number; scrollWidth: number; width: number };
  main: { scrolls: boolean; wide: boolean; box: Edges };
  view: Edges;
  foot: { main: number; rows: number };
  region: Edges;
  fixed: [string, Edges][];
  wide: string[];
}

const measure = (page: Page, fixed: string[], region: string): Promise<Measured> =>
  page.evaluate(`(() => {
    const edges = (element) => {
      const rect = element.getBoundingClientRect();
      return [rect.top, rect.bottom, rect.left, rect.right];
    };
    const main = document.querySelector("main");
    const inner = edges(main);
    const left = inner[2] + main.clientLeft;
    const top = inner[0] + main.clientTop;
    const view = main.firstElementChild;
    const rows = [...view.children].filter((row) => row.checkVisibility());
    return {
      document: {
        scrollHeight: document.documentElement.scrollHeight,
        height: innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        width: innerWidth,
      },
      main: {
        scrolls: main.scrollHeight > main.clientHeight,
        wide: main.scrollWidth > main.clientWidth,
        box: [top, top + main.clientHeight, left, left + main.clientWidth],
      },
      view: edges(view),
      foot: {
        main: top + main.clientHeight - parseFloat(getComputedStyle(main).paddingBottom),
        rows: Math.max(...rows.map((row) =>
          row.getBoundingClientRect().bottom + parseFloat(getComputedStyle(row).marginBottom))),
      },
      region: edges(${region}),
      fixed: ${JSON.stringify(fixed)}.map((selector) => [
        selector,
        edges(main.querySelector(selector)),
      ]),
      wide: [view, ...view.querySelectorAll("*")]
        .filter((part) => {
          if (!part.checkVisibility() || part.closest("svg, dialog, .visually-hidden")) return false;
          const box = part.getBoundingClientRect();
          const cut = getComputedStyle(part).textOverflow === "ellipsis";
          const quiet = part.closest(".row-quiet");
          const seen = quiet
            ? quiet.getBoundingClientRect().left - parseFloat(getComputedStyle(quiet).marginLeft)
            : box.left;
          return Math.max(box.left, seen) < left - 0.5 || box.right > left + main.clientWidth + 0.5 ||
            (part.scrollWidth > part.clientWidth + 1 && !cut);
        })
        .map((part) => part.localName + (part.className ? "." + part.className : "")),
    };
  })()`);

function inside(inner: Edges, outer: Edges): boolean {
  return (
    inner[0] >= outer[0] - 0.5 &&
    inner[1] <= outer[1] + 0.5 &&
    inner[2] >= outer[2] - 0.5 &&
    inner[3] <= outer[3] + 0.5
  );
}

interface Placed {
  main: Edges;
  overflows: boolean;
  scrolled: number;
  parts: Edges[];
  document: number;
  mainScrolls: boolean;
}

async function scrollsInside(
  page: Page,
  region: string,
  parts: Record<string, string>,
): Promise<void> {
  const names = Object.keys(parts);
  const place = `(() => {
    const main = document.querySelector("main");
    const region = ${region};
    const edges = (element) => {
      const rect = element.getBoundingClientRect();
      return [rect.top, rect.bottom, rect.left, rect.right];
    };
    return {
      main: edges(main),
      overflows: region.scrollHeight > region.clientHeight,
      scrolled: region.scrollTop,
      parts: [${Object.values(parts).join(", ")}].map(edges),
      document: document.documentElement.scrollHeight - innerHeight,
      mainScrolls: main.scrollHeight > main.clientHeight,
    };
  })()`;
  await page.evaluate(`${region}.scrollTop = 0`);
  const before: Placed = await page.evaluate(place);
  assert.equal(before.overflows, true, "the region holds more than it shows");
  assert.equal(before.scrolled, 0, "the region starts at its top");
  assert.equal(before.document, 0, "the page doesn't scroll");
  assert.equal(before.mainScrolls, false, "the main pane doesn't scroll");
  before.parts.forEach((box, index) => {
    assert.ok(inside(box, before.main), `${names[index]} ${box} in view`);
  });
  await page.evaluate(`${region}.scrollTop = 100000`);
  const after: Placed = await page.evaluate(place);
  assert.ok(after.scrolled > 0, "the content scrolls inside the region");
  assert.equal(after.document, 0, "the page still doesn't scroll");
  assert.equal(after.mainScrolls, false, "the main pane still doesn't scroll");
  assert.deepEqual(after.parts, before.parts, `${names.join(", ")} stay in place`);
}

for (const width of [390, 1280]) {
  describe(`at ${width}px`, () => {
    for (const { name, path, tag, ready, fixed, region } of VIEWS) {
      test(`${name}: the page doesn't scroll, its fixed rows in the main pane, its one region between them`, async (t) => {
        const page = await open(width, path, tag, t);
        await until(page, ready);
        const shown = await measure(page, fixed, region);
        assert.equal(
          shown.document.scrollHeight,
          shown.document.height,
          "the page is the viewport tall",
        );
        assert.ok(
          shown.document.scrollWidth <= shown.document.width,
          "the page is no wider than the viewport",
        );
        assert.equal(shown.main.scrolls, false, "the main pane doesn't scroll");
        assert.equal(shown.main.wide, false, "the main pane doesn't scroll sideways");
        assert.deepEqual(
          shown.wide,
          [],
          "nothing in the view is wider than its box or the main pane",
        );
        assert.ok(
          inside(shown.view, shown.main.box),
          `the view ${shown.view} in ${shown.main.box}`,
        );
        assert.ok(
          Math.abs(shown.view[1] - shown.foot.main) <= 0.5,
          `the view's foot ${shown.view[1]} at the main pane's ${shown.foot.main}`,
        );
        assert.ok(
          Math.abs(shown.foot.rows - shown.view[1]) <= 0.5,
          `the region takes the height the fixed rows leave: its rows end at ${shown.foot.rows}, the view at ${shown.view[1]}`,
        );
        assert.ok(shown.region[1] > shown.region[0], "the region has height");
        assert.ok(inside(shown.region, shown.main.box), "the region lies inside the main pane");
        for (const [part, box] of shown.fixed) {
          assert.ok(inside(box, shown.main.box), `${part} ${box} in ${shown.main.box}`);
        }
        await page.evaluate(`(() => {
          window.scrollTo(0, 10000);
          document.querySelector("main").scrollTop = 10000;
        })()`);
        assert.deepEqual(
          await page.evaluate(`[scrollY, document.querySelector("main").scrollTop]`),
          [0, 0],
          "neither the window nor the main pane scrolls",
        );
      });
    }

    test("the header holds the search field, its key hint inside its box, and a long placeholder moves nothing", async (t) => {
      const page = await open(width, `contexts/${CONTEXT}`, "app-context", t);
      await until(page, `${SEARCH_FIELD}.placeholder === "Search share/psyops"`);
      const placed = (): Promise<Header> =>
        page.evaluate(`(() => {
          const edges = (element) => {
            const rect = element.getBoundingClientRect();
            return [rect.top, rect.bottom, rect.left, rect.right];
          };
          const header = document.querySelector("body > header");
          const style = getComputedStyle(header);
          const box = edges(header);
          const form = header.querySelector('form[role="search"]');
          return {
            content: [
              box[2] + parseFloat(style.paddingLeft),
              box[3] - parseFloat(style.paddingRight),
            ],
            header: box,
            wide: header.scrollWidth > header.clientWidth,
            toggle: edges(header.querySelector('[commandfor="contexts"]')),
            title: edges(header.querySelector("h1")),
            actions: edges(header.querySelector(".header-actions")),
            first: edges(header.querySelector(".header-actions > button")),
            form: edges(form),
            field: edges(form.querySelector("input")),
            hint: edges(form.querySelector("kbd")),
            document: [
              document.documentElement.scrollHeight - innerHeight,
              document.documentElement.scrollWidth - innerWidth,
            ],
          };
        })()`);
      const shown = await placed();
      assert.deepEqual(shown.document, [0, 0], "the page scrolls neither down nor sideways");
      assert.equal(shown.wide, false, "the header doesn't scroll sideways");
      assert.ok(inside(shown.hint, shown.field), `the key hint ${shown.hint} in ${shown.field}`);
      if (width < 768) {
        const above = Math.max(shown.toggle[1], shown.title[1], shown.actions[1]);
        assert.ok(shown.form[0] >= above - 0.5, `the field ${shown.form} below the rest`);
        assert.ok(
          Math.abs(shown.form[2] - shown.content[0]) <= 0.5 &&
            Math.abs(shown.form[3] - shown.content[1]) <= 0.5,
          `the field ${shown.form} the header's width ${shown.content}`,
        );
        assert.ok(
          Math.abs(shown.first[2] - shown.field[2]) <= 0.5,
          `the first action ${shown.first} starts where the field ${shown.field} starts`,
        );
      } else {
        assert.ok(
          shown.form[0] < shown.title[1] && shown.form[1] > shown.title[0],
          `the field ${shown.form} on the title's row ${shown.title}`,
        );
        assert.ok(
          shown.form[2] >= shown.title[3] && shown.form[2] - shown.title[3] <= 32,
          `the field ${shown.form} just after the title ${shown.title}`,
        );
        assert.ok(
          shown.form[3] <= shown.actions[2] && shown.actions[2] - shown.form[3] <= 32,
          `the field ${shown.form} just before the actions ${shown.actions}`,
        );
        assert.ok(
          Math.abs(shown.actions[3] - shown.content[1]) <= 0.5,
          `the actions ${shown.actions} end at the header's end ${shown.content}`,
        );
      }
      await page.evaluate(
        `${SEARCH_FIELD}.placeholder = "Search " + "a-long-context-name/".repeat(20)`,
      );
      const long = await placed();
      assert.deepEqual(long, shown, "a long placeholder moves nothing");
    });

    test("an item's steps move nothing as they advance, nothing sideways", async (t) => {
      const ingesting = await serveBuild();
      t.after(() => ingesting.stop());
      const page = await openWith(browser, "about:blank", async (page) => {
        await page.cdp("Emulation.setDeviceMetricsOverride", {
          width,
          height: 720,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await recordStages(page, { opens: true });
      });
      t.after(() => page.close());
      await page.goto(
        `${ingesting.origin}${ingesting.base}contexts/${CONTEXTS.share.id}/items/${ITEMS.opord.item.id}`,
      );
      await mounted(page, "app-item");
      await until(
        page,
        `window.stagesSeen?.at(-1)?.stages.every((stage) => stage.state === "complete")`,
        10000,
      );
      const open = (await stagesSeen(page)).filter((sample) => sample.open);
      const states = new Set(open.map(({ stages }) => JSON.stringify(stages)));
      assert.ok(states.size >= 5, `the steps advance while they show, ${states.size} times`);
      const [first] = open;
      for (const sample of open) {
        assert.deepEqual(sample.steps, first.steps, "each step stays in place");
        assert.deepEqual(sample.details, first.details, "the details hold their box");
        assert.equal(sample.viewer?.[0], first.viewer?.[0], "the content stays in place");
        assert.ok(
          sample.sideways.every((by) => by <= 0),
          `nothing scrolls sideways: ${sample.sideways}`,
        );
      }
    });

    test("the signal-flow view over a busy relay moves nothing as events arrive, nothing sideways", async (t) => {
      const busy = await serveBuild({ fixture: { busyRelay: true } });
      t.after(() => busy.stop());
      const page = await openWith(browser, "about:blank", async (page) => {
        await page.cdp("Emulation.setDeviceMetricsOverride", {
          width,
          height: 720,
          deviceScaleFactor: 1,
          mobile: false,
        });
      });
      t.after(() => page.close());
      await page.goto(`${busy.origin}${busy.base}signals`);
      await mounted(page, "app-signals");
      const count = `parseInt(document.querySelector("main .signals-status").textContent, 10)`;
      const place = `(() => {
        const edges = (element) => {
          const rect = element.getBoundingClientRect();
          return [rect.top, rect.bottom, rect.left, rect.right];
        };
        const view = document.querySelector("main > app-signals");
        return {
          rows: [".signals-head", ".signals-choice", ".signals-jobs", ".signals-pressure",
            ".view-region"].map((selector) => edges(view.querySelector(selector))),
          sideways: [
            document.documentElement.scrollWidth - innerWidth,
            document.querySelector("main").scrollWidth - document.querySelector("main").clientWidth,
            view.querySelector(".view-region").scrollWidth -
              view.querySelector(".view-region").clientWidth,
          ],
        };
      })()`;
      await until(page, `${count} >= 1`);
      const early = await page.evaluate(place);
      await until(page, `${count} >= ${RUN_LENGTH + BUSY_LENGTH}`, 20000);
      await until(
        page,
        `document.querySelector("main .signals-jobs").selectedOptions[0].text.startsWith(${JSON.stringify(BUSY.name)})`,
      );
      const late = await page.evaluate(place);
      assert.deepEqual(late.rows, early.rows, "the rows and the region stay in place");
      assert.ok(
        late.sideways.every((by: number) => by <= 0),
        `nothing scrolls sideways: ${late.sideways}`,
      );
      assert.ok(
        (await page.evaluate(`document.querySelector("main .signals-jobs").options.length`)) >= 40,
        "forty jobs in the select",
      );
    });

    test("a long list scrolls inside its region, its summary and page controls in view and in place", async (t) => {
      const page = await open(width, "", "app-context", t);
      await until(page, `${LIST}?.getAttribute("state") === "ready"`);
      await page.evaluate(`(() => {
        const select = ${PAGINATION}.querySelector("select");
        select.value = "100";
        select.dispatchEvent(new Event("change"));
      })()`);
      await until(
        page,
        `${LIST}.getAttribute("state") === "ready" && ${LIST}.size === 100 &&
          ${LIST}.shadowRoot.querySelectorAll("sl-entry").length > 3`,
      );
      await scrollsInside(page, `${PAGINATION}.querySelector(".page")`, {
        "the summary": `${PAGINATION}.querySelector(".summary")`,
        "the page controls": `${PAGINATION}.querySelector(".pagination")`,
      });
    });

    for (const { name, path, tag, ready, list, row, heading } of [
      {
        name: "a context's items",
        path: `contexts/${CONTEXT}`,
        tag: "app-context",
        ready: `${LIST}?.getAttribute("state") === "ready"`,
        list: LIST,
        row: `${LIST}.shadowRoot.querySelector("sl-entry").shadowRoot.querySelector(".row")`,
        heading: `document.querySelector("main > app-context > h2")`,
      },
      {
        name: "a search's matches",
        path: `contexts/${CONTEXT}/search?q=ghost`,
        tag: "app-search",
        ready: `${RESULTS}?.getAttribute("state") === "ready" && ${RESULTS}.items.length > 0`,
        list: RESULTS,
        row: `${RESULTS}.shadowRoot.querySelector(".row")`,
        heading: `document.querySelector("main .search-toolbar > h2")`,
      },
    ]) {
      test(`the list of ${name} reaches the main pane's edges, what its rows hold in line with the heading`, async (t) => {
        const page = await open(width, path, tag, t);
        await until(page, `${ready} && ${row} != null`);
        const { sides, pane, rowStart, icon, headingStart } = await page.evaluate(`(() => {
          const row = ${row};
          const main = document.querySelector("main");
          const start = main.getBoundingClientRect().left + main.clientLeft;
          return {
            rowStart: row.getBoundingClientRect().left,
            sides: [${list}.getBoundingClientRect().left, ${list}.getBoundingClientRect().right],
            icon: row.querySelector(".row-icon").getBoundingClientRect().left,
            pane: [start, start + main.clientWidth],
            headingStart: ${heading}.getBoundingClientRect().left,
          };
        })()`);
        assert.deepEqual(sides, pane);
        assert.equal(rowStart, pane[0]);
        assert.equal(icon, headingStart);
      });
    }

    test("many long search matches scroll inside the results, the toolbar and rows in view and in place, nothing sideways", async (t) => {
      const page = await openWith(browser, "about:blank", async (page) => {
        await page.cdp("Emulation.setDeviceMetricsOverride", {
          width,
          height: 720,
          deviceScaleFactor: 1,
          mobile: false,
        });
        page.on(
          "Fetch.requestPaused",
          ({ requestId, request }: { requestId: string; request: { url: string } }) => {
            const path = new URL(request.url).pathname;
            const item = /\/api\/items\/([^/]+)$/.exec(path)?.[1];
            const body = item ? { ...ITEMS.tape1.item, id: item, name: longName(item) } : LONG_HITS;
            void page
              .cdp("Fetch.fulfillRequest", {
                requestId,
                responseCode: 200,
                responseHeaders: [{ name: "content-type", value: "application/json" }],
                body: Buffer.from(JSON.stringify(body)).toString("base64"),
              })
              .catch(() => {});
          },
        );
        await page.cdp("Fetch.enable", {
          patterns: [{ urlPattern: "*/api/contexts/*/search?*" }, { urlPattern: "*/api/items/*" }],
        });
      });
      t.after(() => page.close());
      await page.goto(`${app.origin}${app.base}contexts/${CONTEXT}/search?q=ghost&${LONG_FILTERS}`);
      await mounted(page, "app-search");
      await until(
        page,
        `${RESULTS}?.getAttribute("state") === "ready" && ${RESULTS}.items.length === ${LONG_LIST}`,
      );
      await page.evaluate(`${RESULTS}.updateComplete`);
      const matches = `${RESULTS}.shadowRoot.querySelector(".matches")`;
      await scrollsInside(page, matches, {
        "the path and tabs": `document.querySelector("main .context-tabs")`,
        "the toolbar": `document.querySelector("main .search-toolbar")`,
        "the filters' summary": `document.querySelector("main .search-summary")`,
        "the lexical-only row": `document.querySelector("main .search-lexical")`,
        "the status line": `${RESULTS}.shadowRoot.querySelector(".status")`,
      });
      const sideways: Record<string, number> = await page.evaluate(`(() => {
        const main = document.querySelector("main");
        const matches = ${matches};
        const summary = document.querySelector("main .search-summary");
        return {
          document: document.documentElement.scrollWidth - innerWidth,
          main: main.scrollWidth - main.clientWidth,
          matches: matches.scrollWidth - matches.clientWidth,
          summary: summary.getBoundingClientRect().right - main.getBoundingClientRect().right,
        };
      })()`);
      assert.ok(sideways.document <= 0, `the page doesn't scroll sideways: ${sideways.document}`);
      assert.ok(sideways.main <= 0, `the main pane doesn't scroll sideways: ${sideways.main}`);
      assert.ok(sideways.matches <= 0, `the matches don't scroll sideways: ${sideways.matches}`);
      assert.ok(sideways.summary <= 0, `the summary stays in the pane: ${sideways.summary}`);
      assert.equal(
        await page.evaluate(
          `getComputedStyle(document.querySelector("main .search-summary")).textOverflow`,
        ),
        "ellipsis",
      );
    });

    test("a long sessions list scrolls inside its region, the composer in view and in place", async (t) => {
      for (let index = 0; index < LONG_LIST; index += 1) {
        await sessionWith([]);
      }
      const page = await open(width, `contexts/${CONTEXT}/chat`, "app-chat", t);
      const region = `document.querySelector("main .chat-list-region")`;
      await until(
        page,
        `(() => {
          const more = ${region}?.querySelector(".chat-list-more");
          more?.click();
          return !more && ${region}?.querySelectorAll(".row").length >= ${LONG_LIST};
        })()`,
      );
      await scrollsInside(page, region, {
        "the path and tabs": `document.querySelector("main .context-tabs")`,
        "the way to all chats": `document.querySelector("main .context-chats")`,
        "the composer": `document.querySelector("main > app-chat > sl-composer")`,
      });
    });

    test("a long thread scrolls inside its region, the agent row, status line, and composer in view and in place", async (t) => {
      const id = await sessionWith(messages(LONG_THREAD));
      const page = await open(width, `contexts/${CONTEXT}/chat/${id}`, "app-session", t);
      const thread = `document.querySelector("main sl-chat-thread")`;
      await until(
        page,
        `document.querySelector("main sl-composer")?.disabled === false &&
          !${thread}.hasAttribute("aria-busy") && ${thread}.items.length > 0`,
      );
      await page.evaluate(`${thread}.updateComplete`);
      await scrollsInside(page, THREAD_FRAME, {
        "the agent row": `document.querySelector("main .session-toolbar")`,
        "the status line": `document.querySelector("main .session-bar")`,
        "the composer": `document.querySelector("main > app-session > sl-composer")`,
      });
    });
  });
}

for (const [width, height] of [
  [390, 720],
  [1280, 720],
  [1700, 1390],
]) {
  test(`at ${width}×${height}px, a long thread ending in calls waiting on decisions leaves the page the viewport`, async (t) => {
    const id = await sessionWith([...messages(LONG_THREAD), ASKING_MESSAGE]);
    const page = await open(width, `contexts/${CONTEXT}/chat/${id}`, "app-session", t, height);
    const thread = `document.querySelector("main sl-chat-thread")`;
    await until(
      page,
      `!${thread}.hasAttribute("aria-busy") && ${thread}.items.length > 0 &&
        !document.querySelector("main .session-decisions").hidden`,
    );
    await page.evaluate(`${thread}.updateComplete`);
    const place = `(() => {
      window.scrollTo(0, 100000);
      const panes = [document.querySelector("main")];
      const side = document.querySelector("#contexts");
      if (side.checkVisibility()) panes.push(side);
      return {
        document: document.documentElement.scrollHeight - innerHeight,
        scrolled: scrollY,
        header: document.querySelector("body > header").getBoundingClientRect().top,
        feet: panes.map((pane) => pane.getBoundingClientRect().bottom - innerHeight),
      };
    })()`;
    const atEnd: { document: number; scrolled: number; header: number; feet: number[] } =
      await page.evaluate(place);
    assert.ok(
      await page.evaluate(`${THREAD_FRAME}.scrollTop > 0`),
      "the thread follows to its end",
    );
    await page.evaluate(`${THREAD_FRAME}.scrollTop = 0`);
    const atStart: typeof atEnd = await page.evaluate(place);
    for (const [where, shown] of [
      ["at the thread's end", atEnd],
      ["at the thread's start", atStart],
    ] as const) {
      assert.equal(shown.document, 0, `${where}, the page is the viewport tall`);
      assert.equal(shown.scrolled, 0, `${where}, the window doesn't scroll`);
      assert.equal(shown.header, 0, `${where}, the header is at the top`);
      for (const foot of shown.feet) {
        assert.ok(
          Math.abs(foot) <= 0.5,
          `${where}, a pane ends ${foot}px from the viewport's foot`,
        );
      }
    }
  });
}

test("a session's queued strip stays at most a quarter of the view tall and scrolls on its own", async (t) => {
  const page = await open(
    1280,
    `contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`,
    "app-session",
    t,
  );
  await until(page, `document.querySelector("main sl-composer")?.disabled === false`);
  const shown: { strip: number; view: number; scrolls: boolean; document: number; main: boolean } =
    await page.evaluate(`(() => {
      const view = document.querySelector("main > app-session");
      const strip = view.querySelector(".session-queued");
      const list = strip.querySelector("ol");
      for (let index = 0; index < 40; index += 1) {
        const entry = document.createElement("li");
        entry.textContent = "A queued message " + index;
        list.append(entry);
      }
      strip.hidden = false;
      const main = document.querySelector("main");
      return {
        strip: strip.getBoundingClientRect().height,
        view: view.getBoundingClientRect().height,
        scrolls: strip.scrollHeight > strip.clientHeight,
        document: document.documentElement.scrollHeight - innerHeight,
        main: main.scrollHeight > main.clientHeight,
      };
    })()`);
  assert.ok(
    shown.strip <= shown.view / 4 + 0.5,
    `the strip ${shown.strip}px, the view ${shown.view}px`,
  );
  assert.equal(shown.scrolls, true, "the strip scrolls on its own");
  assert.equal(shown.document, 0, "the page doesn't scroll");
  assert.equal(shown.main, false, "the main pane doesn't scroll");
});
