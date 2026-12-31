// The header's search, at 390px and at 1280px: its placeholder names the selected context's path,
// or the root's name at the root. / focuses it from the page, typing nothing, while / typed in a
// text field, the composer's or its own, is text; Escape leaves it. Enter on the Context view opens
// the context's search with the query alone, Enter on the search view changes the query and keeps
// the filters, each a new history entry, so Back returns to the previous query and then to the
// Context view; a blank query does nothing. The field shows the search view's query, read again
// after Back, and nothing elsewhere, but words typed and not sent stay in it. At 390px a button
// stands for the field, which takes the header's row, by the button or by /, until it is left: by
// Escape or its Close, which lead back to the button, by Tab, which goes on from there, or by a
// press elsewhere, and nothing under the header moves meanwhile. The words stay in it, and it keeps
// the focus as the row gets room for it or loses it.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { CONTEXTS } from "./support/api.ts";
import { click, mounted, openWith, press } from "./support/app.ts";
import { resize } from "./support/arranged.ts";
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

const CONTEXT = CONTEXTS.psyops.id;
const FIELD = `document.querySelector('body > header form[role="search"] input[type="search"]')`;
const QUERY = `document.querySelector("main > app-search sl-search-results")?.query`;

async function open(
  width: number,
  path: string,
  tag: string,
  t: { after(fn: () => Promise<void>): void },
  served = app,
): Promise<Page> {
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
  await page.goto(`${served.origin}${served.base}${path}`);
  await mounted(page, tag);
  await until(page, `${FIELD}.hasAttribute("aria-keyshortcuts")`);
  return page;
}

const focused = (page: Page): Promise<boolean> =>
  page.evaluate(`document.activeElement === ${FIELD}`);

const value = (page: Page): Promise<string> => page.evaluate(`${FIELD}.value`);

async function search(page: Page, query: string): Promise<void> {
  if (!(await focused(page))) await press(page, "/");
  await until(page, `document.activeElement === ${FIELD}`);
  await page.evaluate(`${FIELD}.select()`);
  await page.cdp("Input.insertText", { text: query });
  await press(page, "Enter");
}

const at = (page: Page, path: string, q: string) =>
  until(
    page,
    `location.pathname === ${JSON.stringify(`${app.base}${path}`)} &&
      new URLSearchParams(location.search).get("q") === ${JSON.stringify(q)}`,
  );

for (const width of [390, 1280]) {
  describe(`at ${width}px`, () => {
    test("the placeholder names the selected context's path, and the root's name at the root", async (t) => {
      const page = await open(width, `contexts/${CONTEXT}`, "app-context", t);
      await until(page, `${FIELD}.placeholder === "Search share/psyops"`);
      const root = await open(width, "", "app-context", t);
      await until(root, `${FIELD}.placeholder === "Search root"`);
    });

    test("/ focuses the field, typing nothing, and Escape leaves it", async (t) => {
      const page = await open(width, `contexts/${CONTEXT}`, "app-context", t);
      assert.equal(await page.evaluate(`${FIELD}.getAttribute("aria-keyshortcuts")`), "/");
      await press(page, "/");
      await until(page, `document.activeElement === ${FIELD}`);
      assert.equal(await value(page), "", "the / isn't typed");
      await press(page, "/");
      assert.equal(await value(page), "/", "a / in the field is text");
      await press(page, "Escape");
      await until(page, `document.activeElement !== ${FIELD}`);
      assert.equal(await value(page), "/", "Escape keeps what the field holds");
    });

    test("/ typed in the composer is text", async (t) => {
      const page = await open(width, `contexts/${CONTEXT}/chat`, "app-chat", t);
      const composer = `document.querySelector("main sl-composer")`;
      await until(page, `${composer} && !${composer}.disabled`);
      await page.evaluate(`${composer}.updateComplete.then(() =>
        ${composer}.shadowRoot.querySelector("textarea").focus())`);
      await press(page, "/");
      await until(page, `${composer}.value === "/"`);
      assert.equal(await focused(page), false, "the search field isn't focused");
    });

    test("Enter searches: from the Context view with the query alone, on the search view keeping the filters, and Back returns to each", async (t) => {
      const page = await open(width, `contexts/${CONTEXT}`, "app-context", t);
      const searchPath = `contexts/${CONTEXT}/search`;
      await search(page, "   ");
      await search(page, "ghost tape");
      await at(page, searchPath, "ghost tape");
      await mounted(page, "app-search");
      assert.equal(
        await page.evaluate("location.search"),
        "?q=ghost+tape",
        "the query alone, no filters",
      );
      await until(page, `${QUERY} === "ghost tape"`);
      assert.equal(await value(page), "ghost tape");

      const filters = "type%5Beq%5D=file&duration%5Bgt%5D=10";
      await page.evaluate(
        `void navigation.navigate(${JSON.stringify(`${app.base}${searchPath}?q=tape&${filters}`)})`,
      );
      await at(page, searchPath, "tape");
      await until(page, `${QUERY} === "tape"`);
      assert.equal(await value(page), "tape");
      await search(page, "brief");
      await at(page, searchPath, "brief");
      assert.deepEqual(
        await page.evaluate(`[...new URLSearchParams(location.search)]`),
        [
          ["q", "brief"],
          ["type[eq]", "file"],
          ["duration[gt]", "10"],
        ],
        "the filters kept",
      );
      await until(page, `${QUERY} === "brief"`);
      assert.equal(await value(page), "brief");

      await page.evaluate("history.back()");
      await at(page, searchPath, "tape");
      await until(page, `${QUERY} === "tape" && ${FIELD}.value === "tape"`);
      await page.evaluate("history.back()");
      await at(page, searchPath, "ghost tape");
      await until(page, `${QUERY} === "ghost tape" && ${FIELD}.value === "ghost tape"`);
      await page.evaluate("history.back()");
      await until(
        page,
        `location.pathname === ${JSON.stringify(`${app.base}contexts/${CONTEXT}`)}`,
      );
      await mounted(page, "app-context");
      await until(page, `${FIELD}.value === ""`);
      assert.equal(
        await page.evaluate("location.search"),
        "",
        "the blank query added no history entry",
      );
    });
  });
}

test("words typed while a slow view is coming stay as it arrives, and go once they are sent", async (t) => {
  const held = Promise.withResolvers<void>();
  const served = await serveBuild({
    fixture: {
      filing: (_, path, { id }) =>
        path === "contexts/:id/path" && id === CONTEXT ? { hold: held.promise } : undefined,
    },
  });
  t.after(() => served.stop());
  const page = await open(1280, "", "app-context", t, served);
  await page.evaluate(`void navigation.navigate("${served.base}contexts/${CONTEXT}")`);
  await until(page, `document.querySelector("main .context-reading") !== null`);
  await press(page, "/");
  await until(page, `document.activeElement === ${FIELD}`);
  await page.cdp("Input.insertText", { text: "ghost tape" });
  held.resolve();
  await mounted(page, "app-context");
  await until(page, `${FIELD}.placeholder === "Search share/psyops"`);
  assert.equal(await value(page), "ghost tape");
  await page.evaluate(`${FIELD}.focus()`);
  await press(page, "Enter");
  await mounted(page, "app-search");
  await page.evaluate("history.back()");
  await mounted(page, "app-context");
  await until(page, `${FIELD}.value === ""`);
});

const OPENER = `document.querySelector("body > header .header-search-open")`;

const active = (page: Page): Promise<string> =>
  page.evaluate(`document.activeElement.ariaLabel ?? document.activeElement.localName`);

const inSight = (page: Page): Promise<string[]> =>
  page.evaluate(`[...document.querySelectorAll("body > header :is(a, button, input)")]
    .filter((control) => control.checkVisibility())
    .map((control) => control.ariaLabel ?? control.textContent)`);

const row = (page: Page): Promise<{ height: number; field: number; main: number }> =>
  page.evaluate(`({
    height: document.querySelector("body > header").offsetHeight,
    field: ${FIELD}.getBoundingClientRect().width,
    main: document.querySelector("main").getBoundingClientRect().top,
  })`);

const ROW = ["Contexts", "Mikoshi", "Search", "Upload", "Notices", "Settings", "More of the app"];

describe("the field that takes the row", () => {
  test("stands for a button, by a press or by /, and Escape and Close lead back to the button", async (t) => {
    const page = await open(390, "", "app-context", t);
    assert.deepEqual(await inSight(page), ROW);
    const before = await row(page);
    for (const [take, leave] of [
      [() => click(page, ".header-search-open"), () => press(page, "Escape")],
      [() => press(page, "/"), () => click(page, ".header-search-close")],
    ]) {
      await take();
      await until(page, `document.activeElement === ${FIELD}`);
      assert.deepEqual(await inSight(page), ["Search", "Close the search"]);
      const during = await row(page);
      assert.ok(during.field > 300, `the field takes the row: ${during.field}px`);
      assert.deepEqual([during.height, during.main], [before.height, before.main]);
      await page.cdp("Input.insertText", { text: "a" });
      await leave();
      await until(page, `document.activeElement === ${OPENER}`);
      assert.deepEqual(await inSight(page), ROW);
      assert.deepEqual(await row(page), before);
    }
    assert.equal(await value(page), "aa", "what was typed stays");
  });

  test("goes as Tab leaves it, on from the button's place, and as a press elsewhere does", async (t) => {
    const page = await open(390, "", "app-context", t);
    await press(page, "/");
    await until(page, `document.activeElement === ${FIELD}`);
    await press(page, "Tab");
    assert.equal(await active(page), "Close the search");
    assert.equal((await inSight(page)).length, 2, "the row holds while its button has the focus");
    await press(page, "Tab");
    await until(page, `document.activeElement.ariaLabel === "Upload"`);
    assert.deepEqual(await inSight(page), ROW);
    await press(page, "/");
    await until(page, `document.activeElement === ${FIELD}`);
    await press(page, "Shift+Tab");
    await until(page, `document.activeElement.className === "header-home"`);
    assert.deepEqual(await inSight(page), ROW);
    await press(page, "/");
    await until(page, `document.activeElement === ${FIELD}`);
    await click(page, "main .context-path");
    await until(page, `${OPENER}.checkVisibility()`);
    assert.deepEqual(await inSight(page), ROW);
  });

  test("gives the row back once a search leads to its view, whose heading takes the focus", async (t) => {
    const page = await open(390, "", "app-context", t);
    await search(page, "ghost tape");
    await mounted(page, "app-search");
    await until(page, `document.activeElement.matches("main h2")`);
    assert.equal(await page.evaluate("document.activeElement.textContent"), "Search");
    await until(page, `${OPENER}.checkVisibility()`);
    assert.deepEqual(await inSight(page), ROW);
  });

  test("keeps the focus and its words as the row gets room for it and loses it", async (t) => {
    const page = await open(1280, "", "app-context", t);
    await press(page, "/");
    await until(page, `document.activeElement === ${FIELD}`);
    await page.cdp("Input.insertText", { text: "ghost" });
    await page.evaluate(
      `void (window.left = 0, ${FIELD}.addEventListener("blur", () => left += 1))`,
    );
    for (const [width, isAlone] of [
      [390, true],
      [1280, false],
      [600, false],
      [320, true],
    ] as const) {
      await resize(page, width);
      await until(
        page,
        `(${FIELD}.checkVisibility() && !document.querySelector(".header-home")
        .checkVisibility()) === ${isAlone}`,
      );
      assert.equal(await focused(page), true, `at ${width}px`);
    }
    await page.cdp("Input.insertText", { text: " tape" });
    assert.equal(await value(page), "ghost tape");
    assert.equal(await page.evaluate("left"), 0, "the field never lost the focus");
  });
});
