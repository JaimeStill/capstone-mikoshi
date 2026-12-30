// The side pane's context tree, sl-context-tree over the fixture API, whose children read answers
// two contexts a page: a WAI-ARIA tree of the root, expanded at the start, its first page of
// children, and a "more" row reading the next; each row's level, position, kind, aria-expanded on a
// context that may have children, aria-selected on the selected context, and one row in the Tab
// order. The arrow keys, Home, and End move between rows and expand and collapse them, and Enter
// reads more or selects. Selecting a context, by Enter or a click, navigates to its view, whose
// path shows and whose row is marked, the focus kept on the row; a click on a chevron expands
// without navigating. A deep link and a reload expand the tree down to the selected context,
// reading further pages to reach it, and mark it. The selected row is marked by an accent tint
// and strong text, no edge drawn on any side, its fill unlike an unselected row's or a hovered
// one's.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { CONTEXTS } from "./support/api.ts";
import { clickAt, mounted, openWith, press, reload, shownPath } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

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

async function open(path: string, t: { after(fn: () => Promise<void>): void }): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, "app-context");
  return page;
}

const TREE = `document.querySelector("sl-drawer .side-tree").shadowRoot`;

const ROWS = `[...${TREE}.querySelectorAll('[role="treeitem"]')]`;

const NAME = (row: string) => `${row}.querySelector(":scope > .row .name").textContent`;

interface Shown {
  name: string;
  kind: string | null;
  level: string | null;
  position: string | null;
  size: string | null;
  expanded: string | null;
  selected: string | null;
  tabindex: string | null;
}

const rows = (page: Page): Promise<Shown[]> =>
  page.evaluate(`${ROWS}.map((row) => ({
    name: ${NAME("row")},
    kind: row.querySelector(":scope > .row .kind")?.textContent ?? null,
    level: row.getAttribute("aria-level"),
    position: row.getAttribute("aria-posinset"),
    size: row.getAttribute("aria-setsize"),
    expanded: row.getAttribute("aria-expanded"),
    selected: row.getAttribute("aria-selected"),
    tabindex: row.getAttribute("tabindex"),
  }))`);

async function showing(page: Page, names: string[]): Promise<void> {
  await until(
    page,
    `JSON.stringify(${ROWS}.map((row) => ${NAME("row")})) === ${JSON.stringify(JSON.stringify(names))}`,
  );
}

const focused = (page: Page): Promise<string | null> =>
  page.evaluate(`(() => {
    const row = ${TREE}.activeElement;
    return row ? ${NAME("row")} : null;
  })()`);

async function focusedOn(page: Page, name: string): Promise<void> {
  await until(
    page,
    `(() => { const row = ${TREE}.activeElement; return row !== null && ${NAME("row")} === ${JSON.stringify(name)}; })()`,
  );
}

const row = (name: string) => `${ROWS}.find((row) => ${NAME("row")} === ${JSON.stringify(name)})`;

const selectedRow = (page: Page): Promise<string[]> =>
  page.evaluate(
    `${ROWS}.filter((row) => row.getAttribute("aria-selected") === "true").map((row) => ${NAME("row")})`,
  );

const explicit = (
  name: string,
  level: number,
  position: number,
  size: number,
  expanded: boolean,
  selected = false,
): Shown => ({
  name,
  kind: "explicit",
  level: String(level),
  position: String(position),
  size: String(size),
  expanded: String(expanded),
  selected: String(selected),
  tabindex: selected ? "0" : "-1",
});

test("at the base, the tree shows the root expanded and selected, its first page of children, and a more row", async (t) => {
  const page = await open("", t);
  await showing(page, ["root", "share", "tour", "More"]);
  const tree: { role: string | null; label: string | null; groups: number } =
    await page.evaluate(`({
    role: ${TREE}.querySelector("ul").getAttribute("role"),
    label: ${TREE}.querySelector("ul").getAttribute("aria-label"),
    groups: ${TREE}.querySelectorAll('[role="treeitem"] > [role="group"]').length,
  })`);
  assert.deepEqual(tree, { role: "tree", label: "Context tree", groups: 1 });
  assert.deepEqual(await rows(page), [
    explicit("root", 1, 1, 1, true, true),
    explicit("share", 2, 1, 3, false),
    explicit("tour", 2, 2, 3, false),
    {
      name: "More",
      kind: null,
      level: "2",
      position: "3",
      size: "3",
      expanded: null,
      selected: null,
      tabindex: "-1",
    },
  ]);
});

test("the keys move between rows, expand and collapse them, and read more, one row in the Tab order", async (t) => {
  const page = await open("", t);
  await showing(page, ["root", "share", "tour", "More"]);
  await page.evaluate(`${TREE}.querySelector('[tabindex="0"]').focus()`);
  await focusedOn(page, "root");

  await press(page, "ArrowDown");
  await focusedOn(page, "share");
  assert.deepEqual(
    await page.evaluate(`${ROWS}.filter((row) => row.tabIndex === 0).map((row) => ${NAME("row")})`),
    ["share"],
    "the focused row alone is in the Tab order",
  );

  await press(page, "ArrowRight");
  await showing(page, ["root", "share", "intelligence", "psyops", "tour", "More"]);
  assert.equal(await page.evaluate(`${row("share")}.getAttribute("aria-expanded")`), "true");
  assert.equal(await focused(page), "share", "expanding keeps the focus");

  await press(page, "ArrowRight");
  await focusedOn(page, "intelligence");
  await press(page, "ArrowLeft");
  await focusedOn(page, "share");
  await press(page, "ArrowLeft");
  await showing(page, ["root", "share", "tour", "More"]);
  assert.equal(await page.evaluate(`${row("share")}.getAttribute("aria-expanded")`), "false");

  await press(page, "End");
  await focusedOn(page, "More");
  await press(page, "Enter");
  await showing(page, ["root", "share", "tour", "views"]);
  await focusedOn(page, "views");

  await press(page, "ArrowRight");
  await showing(page, ["root", "share", "tour", "views", "audio"]);
  await press(page, "ArrowDown");
  await focusedOn(page, "audio");
  const audio: Shown[] = await rows(page);
  assert.deepEqual(audio.at(-1), {
    name: "audio",
    kind: "query",
    level: "3",
    position: "1",
    size: "1",
    expanded: null,
    selected: "false",
    tabindex: "0",
  });
  await press(page, "ArrowRight");
  assert.equal(await focused(page), "audio", "a query context doesn't expand");
  await press(page, "ArrowDown");
  assert.equal(await focused(page), "audio", "Down stops at the last row");

  await press(page, "Home");
  await focusedOn(page, "root");
  await press(page, "ArrowUp");
  assert.equal(await focused(page), "root", "Up stops at the first row");
  await press(page, "ArrowLeft");
  await showing(page, ["root"]);
  await press(page, "ArrowRight");
  await showing(page, ["root", "share", "tour", "views", "audio"]);
  assert.equal(
    await page.evaluate(`location.pathname`),
    app.base,
    "moving, expanding, and collapsing navigate nowhere",
  );
});

test("the selected row is tinted in the accent, its text strong, with no edge, unlike a hovered row", async (t) => {
  const page = await open("", t);
  await showing(page, ["root", "share", "tour", "More"]);
  const { x, y }: { x: number; y: number } = await page.evaluate(`(() => {
    const box = ${row("tour")}.querySelector(":scope > .row").getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  })()`);
  await page.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await until(page, `${row("tour")}.querySelector(":scope > .row").matches(":hover")`);
  const styles: Record<string, { background: string; edge: string; weight: string }> =
    await page.evaluate(`Object.fromEntries(["root", "share", "tour"].map((name) => {
      const style = getComputedStyle(${ROWS}.find((row) => ${NAME("row")} === name).querySelector(":scope > .row"));
      return [name, {
        background: style.backgroundColor,
        edge: [style.boxShadow, style.borderInlineStartWidth, style.borderInlineEndWidth,
          style.borderTopLeftRadius, style.borderTopRightRadius].join(" "),
        weight: style.fontWeight,
      }];
    }))`);
  const { root: selected, share: unselected, tour: hovered } = styles;
  assert.deepEqual(await selectedRow(page), ["root"]);
  assert.equal(selected.edge, "none 0px 0px 0px 0px", "no shadow, border, or rounding");
  assert.notEqual(selected.background, unselected.background, "unlike an unselected row");
  assert.notEqual(selected.background, hovered.background, "unlike a hovered row");
  assert.notEqual(hovered.background, unselected.background, "the hovered row is filled");
  assert.ok(Number(selected.weight) > Number(unselected.weight), "its text is strong");
});

describe("selecting a context", () => {
  test("by Enter navigates to its view, whose path shows, and marks its row", async (t) => {
    const page = await open("", t);
    await showing(page, ["root", "share", "tour", "More"]);
    await page.evaluate(`${TREE}.querySelector('[tabindex="0"]').focus()`);
    await press(page, "ArrowDown");
    await focusedOn(page, "share");
    await press(page, "Enter");
    await until(
      page,
      `location.pathname === ${JSON.stringify(`${app.base}contexts/${CONTEXTS.share.id}`)}`,
    );
    await mounted(page, "app-context");
    assert.equal(
      await shownPath(page, "main > app-context .context-tabs .context-path sl-context-path"),
      "share",
    );
    assert.equal(await shownPath(page, "sl-drawer .context-selected sl-context-path"), "share");
    await until(page, `${row("share")}.getAttribute("aria-selected") === "true"`);
    assert.deepEqual(await selectedRow(page), ["share"]);
    await focusedOn(page, "share");
  });

  test("by a click navigates to its view, and a click on a chevron expands it alone", async (t) => {
    const page = await open("", t);
    await showing(page, ["root", "share", "tour", "More"]);
    await clickAt(page, `${row("share")}.querySelector(".toggle")`);
    await showing(page, ["root", "share", "intelligence", "psyops", "tour", "More"]);
    assert.equal(await page.evaluate(`location.pathname`), app.base);
    await clickAt(page, `${row("psyops")}.querySelector(".name")`);
    await until(
      page,
      `location.pathname === ${JSON.stringify(`${app.base}contexts/${CONTEXTS.psyops.id}`)}`,
    );
    await mounted(page, "app-context");
    assert.equal(
      await shownPath(page, "sl-drawer .context-selected sl-context-path"),
      "share/psyops",
    );
    await until(page, `${row("psyops")}.getAttribute("aria-selected") === "true"`);
    assert.deepEqual(await selectedRow(page), ["psyops"]);
    await focusedOn(page, "psyops");
  });
});

describe("a deep link and a reload expand the tree down to the selected context and mark it", () => {
  for (const [name, id, shown] of [
    [
      "a nested explicit context",
      CONTEXTS.psyops.id,
      ["root", "share", "intelligence", "psyops", "tour", "More"],
    ],
    [
      "a query context on its parent's second page",
      CONTEXTS.audio.id,
      ["root", "share", "tour", "views", "audio"],
    ],
  ] as const) {
    test(name, async (t) => {
      const page = await open(`contexts/${id}`, t);
      for (const attempt of ["deep link", "reload"]) {
        if (attempt === "reload") {
          await reload(page);
          await mounted(page, "app-context");
        }
        await showing(page, [...shown]);
        const selected = shown.at(name.startsWith("a query") ? -1 : 3) as string;
        assert.deepEqual(await selectedRow(page), [selected], attempt);
        assert.equal(
          await page.evaluate(`${row(selected)}.getAttribute("tabindex")`),
          "0",
          `${attempt}: the selected row is in the Tab order`,
        );
      }
    });
  }
});
