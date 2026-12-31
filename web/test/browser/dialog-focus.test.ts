// Where focus lands as each dialog opens, and how a long dialog lays out. Each of the sixteen
// dialogs, opened as a person opens it, focuses its first control that edits or chooses, or else
// its heading, held out of the Tab order, and never its Close: Help its heading, Settings its
// checked layout, Upload its target tree's current row, New context and Rename their Name field,
// Move its tree's current row, Delete its heading, Tool rules its Tool select, a query context's
// filter its heading, a session's Citations its heading, Answers its first unsaved answer's name
// field, Rename its Name field, Delete its heading, a search's Filters its first condition's field
// select, or Add condition with no condition, an item view's Delete its heading, and the
// signal-flow view's Events its heading. Below 48rem the modal Contexts drawer opens on the side
// tree's current row; docked, the drawer takes no focus. At 390px and at 1280px, 720px tall, text
// at 100%, Move, its tree taller than the dialog holds, scrolls the tree inside its body, and New
// context and Filters, their filters longer than the dialog holds, scroll their bodies, each
// between its header and its actions row, which stay in view, the dialog inside the viewport and
// nothing in it scrolling sideways; and Events, over a busy relay's two hundred events and more,
// holds its size as they arrive, its body's frame holding the event log to the frame's height, so
// the log follows the newest at its end and the wheel over it scrolls the log's own frame back,
// its header and actions in place.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { SETTLED, launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { API, CHATS, CONTEXTS, ITEMS } from "./support/api.ts";
import type { FixtureOptions } from "./support/api.ts";
import { act, canDo, click, clickAt, mounted, openWith, press } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import { BUSY_LENGTH, RUN_LENGTH } from "./support/relay.ts";

type Context = { after(fn: () => Promise<void>): void };

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

async function open(
  path: string,
  tag: string,
  t: Context,
  width = 1280,
  fixture: FixtureOptions = {},
): Promise<Page> {
  const app = await serveBuild({ fixture });
  t.after(() => app.stop());
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, tag);
  await page.evaluate(`Promise.all(["sl-settings", "sl-drawer",
    "sl-context-tree"].map((tag) => customElements.whenDefined(tag)))`);
  return page;
}

const ACTIVE = `(() => {
  let active = document.activeElement;
  let host = null;
  while (active?.shadowRoot?.activeElement) {
    host = active;
    active = active.shadowRoot.activeElement;
  }
  if (!active || active === document.body) return "nothing";
  if (active.getAttribute("command") === "close") return "Close";
  if (active.matches("[role=treeitem]")) {
    return "row of " + host.getAttribute("label") +
      (active.getAttribute("tabindex") === "0" ? ", current" : ", not current");
  }
  if (active.matches("input[type=radio]")) {
    return "radio " + active.name +
      (active.checked ? ", checked" : ", unchecked");
  }
  if (active.matches("input.answer-name")) return "the name of turn " + active.closest("li").dataset.seq;
  if (active.matches("select.field")) {
    return "field select of condition " + active.closest("li").dataset.index;
  }
  if (active.matches("button.add")) return "Add condition";
  if (active.matches("h1, h2, h3, h4, h5, h6")) {
    return "heading #" + active.id + (active.getAttribute("tabindex") === "-1" ? ", held" : "");
  }
  return active.localName + (active.id ? "#" + active.id : "");
})()`;

const DIALOG = (id: string) => `document.querySelector("dialog#${id}")`;

async function lands(page: Page, id: string, opens: () => Promise<void>, focus: string) {
  await opens();
  await until(page, `${DIALOG(id)}?.matches(":modal")`);
  await until(page, `${ACTIVE} === ${JSON.stringify(focus)}`).catch(() => undefined);
  assert.equal(await page.evaluate(ACTIVE), focus, `${id} opens on ${focus}`);
  await press(page, "Escape");
  await until(page, `!${DIALOG(id)}.open`);
}

const opener = (id: string) => `body > header [commandfor="${id}"][command="show-modal"]`;

const DRAWER = `document.querySelector("sl-drawer")`;
const DRAWER_DIALOG = `${DRAWER}.shadowRoot.querySelector("dialog")`;

describe("each dialog opens on its first control that edits or chooses, or else its heading, never on Close", () => {
  test("the header's dialogs and the context's actions", async (t) => {
    const page = await open(`contexts/${CONTEXTS.intelligence.id}`, "app-context", t);
    for (const [id, focus] of [
      ["help", "heading #help-title, held"],
      ["settings", "radio layout, checked"],
      ["upload", "row of Target context, current"],
    ]) {
      await lands(page, id, () => click(page, opener(id)), focus);
    }
    for (const [name, focus] of [
      ["create", "input#context-create-name"],
      ["rename", "input#context-rename-name"],
      ["move", "row of New parent, current"],
      ["delete", "heading #context-delete-title, held"],
      ["rules", "select#context-rules-tool"],
    ]) {
      await lands(page, `context-${name}`, () => act(page, name), focus);
    }
  });

  test("a query context's filter", async (t) => {
    const none = {
      ...CONTEXTS.audio,
      id: "5c2e1d3f-5e4c-4a9b-8d2f-3c8e6f9a1b99",
      name: "video",
      filter: [{ field: "route", op: "eq", value: "video" }],
    };
    const page = await open(`contexts/${none.id}`, "app-context", t, 1280, { contexts: [none] });
    await lands(
      page,
      "context-filter",
      () => click(page, "main .list-empty button"),
      "heading #context-filter-title, held",
    );
    assert.equal(
      await page.evaluate("document.activeElement.textContent.trim()"),
      "See its filter",
    );
  });

  test("a session's Citations, Answers, Rename, and Delete", async (t) => {
    const page = await open(
      `contexts/${CONTEXTS.psyops.id}/chat/${CHATS.psyops.session.id}`,
      "app-session",
      t,
    );
    for (const [id, focus] of [
      ["session-citations", "heading #session-citations-title, held"],
      ["session-answers", "the name of turn 3"],
      ["chat-rename", "input#chat-rename-name"],
      ["chat-delete", "heading #chat-delete-title, held"],
    ]) {
      const button = `main .action-bar-actions > [data-action="${id.replace(/^\w+-/, "")}"]`;
      await until(page, `document.querySelector('${button}:not([aria-disabled])') !== null`);
      await lands(page, id, () => click(page, button), focus);
    }
  });

  test("a search's Filters", async (t) => {
    const search = `contexts/${CONTEXTS.psyops.id}/search?q=ghost`;
    for (const [path, focus] of [
      [`${search}&route%5Beq%5D=audio&type%5Beq%5D=file`, "field select of condition 0"],
      [search, "Add condition"],
    ]) {
      const page = await open(path, "app-search", t);
      await lands(page, "search-filters", () => click(page, "main .search-filters"), focus);
    }
  });

  test("an item view's Delete", async (t) => {
    const page = await open(
      `contexts/${CONTEXTS.intelligence.id}/items/${ITEMS.plan.item.id}`,
      "app-item",
      t,
    );
    await until(
      page,
      `!document.querySelector("main .action-bar-actions > [data-action=delete]").ariaDisabled`,
    );
    await lands(
      page,
      "item-delete",
      () => click(page, "main .action-bar-actions > [data-action=delete]"),
      "heading #item-delete-title, held",
    );
  });

  test("the signal-flow view's Events", async (t) => {
    const page = await open("signals", "app-signals", t);
    await lands(
      page,
      "signals-events",
      () => click(page, "main .signals-open-events"),
      "heading #signals-events-title, held",
    );
  });

  test("below 48rem the modal Contexts drawer opens on the side tree's current row", async (t) => {
    const page = await open(`contexts/${CONTEXTS.intelligence.id}`, "app-context", t, 390);
    await until(page, `${DRAWER}.matches(":state(drawer)")`);
    await click(page, `body > header [commandfor="contexts"]`);
    await until(page, `${DRAWER_DIALOG}?.matches(":modal")`);
    await until(page, `${ACTIVE} === "row of Context tree, current"`).catch(() => undefined);
    assert.equal(await page.evaluate(ACTIVE), "row of Context tree, current");
  });

  test("docked, the drawer takes no focus from the view's heading", async (t) => {
    const page = await open(`contexts/${CONTEXTS.intelligence.id}`, "app-context", t);
    await until(page, `${DRAWER}.matches(":state(docked)")`);
    await until(page, canDo("move"));
    assert.equal(await page.evaluate(`document.activeElement.textContent`), "Files");
  });
});

interface Layout {
  viewport: { width: number; height: number };
  wide: string[];
  dialog: { top: number; bottom: number; left: number; right: number; scrolls: boolean };
  header: { top: number; bottom: number };
  body: { top: number; bottom: number; overflows: boolean; scrolled: number };
  frame: { overflows: boolean; scrolled: number } | null;
  actions: { top: number; bottom: number };
}

const layout = (page: Page, id: string): Promise<Layout> =>
  page.evaluate(`(() => {
    const dialog = ${DIALOG(id)};
    const edges = (element) => {
      const { top, bottom, left, right } = element.getBoundingClientRect();
      return { top, bottom, left, right };
    };
    const body = dialog.querySelector(".dialog-body");
    const frame = body.querySelector(":scope > .scroll-frame");
    const header = edges(dialog.querySelector(".dialog-header"));
    const actions = edges(dialog.querySelector(".dialog-actions"));
    return {
      viewport: { width: innerWidth, height: innerHeight },
      wide: [dialog, ...dialog.querySelectorAll("*")]
        .filter((element) => {
          const { overflowX } = getComputedStyle(element);
          const box = element.getBoundingClientRect();
          const scrolls = overflowX !== "visible" && overflowX !== "clip" &&
            element.scrollWidth > element.clientWidth + 1;
          const past = box.width > 0 && (box.left < edges(dialog).left - 1 ||
            box.right > edges(dialog).right + 1);
          return scrolls || past;
        })
        .map((element) => element.localName + (element.className ? "." + element.className : "")),
      dialog: { ...edges(dialog), scrolls: dialog.scrollHeight > dialog.clientHeight },
      header: { top: header.top, bottom: header.bottom },
      body: {
        top: edges(body).top,
        bottom: edges(body).bottom,
        overflows: body.scrollHeight > body.clientHeight,
        scrolled: body.scrollTop,
      },
      frame: frame && {
        overflows: frame.scrollHeight > frame.clientHeight,
        scrolled: frame.scrollTop,
      },
      actions: { top: actions.top, bottom: actions.bottom },
    };
  })()`);

function inPlace(before: Layout, after: Layout, id: string): void {
  assert.deepEqual(after.wide, [], `nothing in ${id} is wider than its box`);
  assert.ok(
    after.dialog.left >= 0 &&
      after.dialog.right <= after.viewport.width &&
      after.dialog.top >= 0 &&
      after.dialog.bottom <= after.viewport.height,
    `${id} lies inside the viewport`,
  );
  assert.equal(after.dialog.scrolls, false, `${id} itself doesn't scroll`);
  assert.deepEqual(after.header, before.header, `${id}'s header stays`);
  assert.deepEqual(after.actions, before.actions, `${id}'s actions stay`);
  assert.ok(after.header.bottom <= after.body.top, `${id}'s header lies above its body`);
  assert.ok(after.body.bottom <= after.actions.top, `${id}'s actions lie below its body`);
  assert.ok(after.actions.bottom <= after.dialog.bottom, `${id}'s actions lie inside it`);
}

const MOVE_TREE = `document.querySelector("#context-move sl-context-tree")`;
const MORE = `${MOVE_TREE}.shadowRoot.querySelector('[role="treeitem"].more')`;
const ROW_COUNT = `${MOVE_TREE}.shadowRoot.querySelectorAll('[role="treeitem"]').length`;

const FILTER = `document.querySelector("#context-create sl-filter-editor")`;
const CONDITIONS = `${FILTER}.shadowRoot.querySelectorAll("li[data-index]").length`;

for (const width of [390, 1280]) {
  test(`at ${width}px, Move's tall tree scrolls inside its body, between its header and its actions, which stay`, async (t) => {
    const page = await open(`contexts/${CONTEXTS.intelligence.id}`, "app-context", t, width);
    await page.evaluate(`(async () => {
      for (let n = 0; n < 24; n++) {
        await fetch(${JSON.stringify(`${API}contexts`)}, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            parent_id: ${JSON.stringify(CONTEXTS.root.id)},
            name: "extra-" + n,
            kind: "explicit",
            filter: null,
          }),
        });
      }
    })()`);
    await act(page, "move");
    await until(page, `${DIALOG("context-move")}?.matches(":modal") && ${MORE} != null`);
    while (await page.evaluate(`${MORE} != null`)) {
      const rows: number = await page.evaluate(ROW_COUNT);
      await page.evaluate(`${MOVE_TREE}.focus()`);
      await press(page, "End");
      await press(page, "Enter");
      await until(page, `${ROW_COUNT} !== ${rows} || ${MORE} == null`);
    }
    await page.evaluate(`${MOVE_TREE}.updateComplete`);
    const before = await layout(page, "context-move");
    assert.equal(before.frame?.overflows, true, "the tree holds more than its frame shows");
    assert.equal(before.body.overflows, false, "the body holds the frame");
    await page.evaluate(`${DIALOG("context-move")}.querySelector(".scroll-frame").scrollTop = 1e6`);
    const after = await layout(page, "context-move");
    assert.ok((after.frame?.scrolled ?? 0) > 0, "the tree scrolls inside its frame");
    inPlace(before, after, "Move");
  });

  test(`at ${width}px, New context's long filter scrolls its body, between its header and its actions, which stay`, async (t) => {
    const page = await open(`contexts/${CONTEXTS.intelligence.id}`, "app-context", t, width);
    await act(page, "create");
    await until(page, `${DIALOG("context-create")}?.matches(":modal")`);
    await clickAt(page, `${DIALOG("context-create")}.querySelector('input[value="query"]')`);
    await until(page, `!${FILTER}.hidden`);
    for (let n = 1; n < 16; n++) {
      await page.evaluate(`${FILTER}.shadowRoot.querySelector("button.add").click()`);
      await until(page, `${CONDITIONS} === ${n + 1}`);
    }
    const before = await layout(page, "context-create");
    assert.equal(before.body.overflows, true, "the filter overflows the body");
    await page.evaluate(
      `${DIALOG("context-create")}.querySelector(".dialog-body").scrollTop = 1e6`,
    );
    const after = await layout(page, "context-create");
    assert.ok(after.body.scrolled > 0, "the body scrolls");
    inPlace(before, after, "New context");
  });
}

const FILTERS_EDITOR = `document.querySelector("#search-filters sl-filter-editor")`;

for (const width of [390, 1280]) {
  test(`at ${width}px, Filters' long filter scrolls its body, between its header and its actions, which stay`, async (t) => {
    const many = [
      "type[eq]=file",
      "type[ne]=record",
      "source[eq]=output",
      "source[ne]=vision",
      "route[eq]=audio",
      "route[ne]=video",
      "route[like]=au%25",
      "kind[eq]=tape",
      "kind[notnull]=",
      "duration[gt]=10",
      "duration[le]=5000",
      "created_at[ge]=2026-01-01T05:00:00Z",
      "created_at[lt]=2026-12-01T05:00:00Z",
    ].join("&");
    const page = await open(
      `contexts/${CONTEXTS.psyops.id}/search?${many}`,
      "app-search",
      t,
      width,
    );
    await click(page, "main .search-filters");
    await until(page, `${DIALOG("search-filters")}?.matches(":modal")`);
    await page.evaluate(`${FILTERS_EDITOR}.updateComplete`);
    const before = await layout(page, "search-filters");
    assert.equal(before.body.overflows, true, "the filter overflows the body");
    await page.evaluate(
      `${DIALOG("search-filters")}.querySelector(".dialog-body").scrollTop = 1e6`,
    );
    const after = await layout(page, "search-filters");
    assert.ok(after.body.scrolled > 0, "the body scrolls");
    inPlace(before, after, "Filters");
  });
}

for (const width of [390, 1280]) {
  test(`at ${width}px, Events' two hundred events scroll by the wheel inside the log, between its header and its actions, which stay as events arrive`, async (t) => {
    const page = await open("signals", "app-signals", t, width, { busyRelay: true });
    await click(page, "main .signals-open-events");
    await until(page, `${DIALOG("signals-events")}?.matches(":modal")`);
    const log = `${DIALOG("signals-events")}.querySelector("sl-event-log")`;
    const logFrame = `${log}.shadowRoot.querySelector(".frame")`;
    await until(page, `${log}.events.length >= 20`);
    const early = await layout(page, "signals-events");
    await until(page, `${log}.events.length >= ${RUN_LENGTH + BUSY_LENGTH}`, 20000);
    assert.ok(RUN_LENGTH + BUSY_LENGTH >= 200, "the relay holds two hundred events");
    await page.evaluate(`${log}.updateComplete`);
    const before = await layout(page, "signals-events");
    assert.deepEqual(before.dialog, early.dialog, "the dialog holds its size as events arrive");
    assert.equal(before.frame?.overflows, false, "the body's frame holds the log to its height");
    assert.equal(before.body.overflows, false, "the body holds the frame");
    const end = `${logFrame}.scrollHeight - ${logFrame}.clientHeight`;
    assert.equal(
      await page.evaluate(`${logFrame}.scrollHeight > ${logFrame}.clientHeight`),
      true,
      "the log holds more than its frame shows",
    );
    await page.evaluate(`${logFrame}.scrollTop = ${logFrame}.scrollHeight`);
    await until(page, `${logFrame}.scrollTop >= ${end} - 2`);
    const { x, y }: { x: number; y: number } = await page.evaluate(`(() => {
      const box = ${logFrame}.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    })()`);
    await page.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await page.cdp("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x,
      y,
      deltaX: 0,
      deltaY: -600,
    });
    await page.evaluate(SETTLED);
    await until(page, `${logFrame}.scrollTop < ${end} - 300`);
    const after = await layout(page, "signals-events");
    assert.equal(after.frame?.scrolled, 0, "the wheel scrolls the log, not the frame around it");
    inPlace(before, after, "Events");
  });
}
