// The header's search, at 390px and at 1280px: its placeholder names the selected context's path,
// or the root's name at the root. / focuses it from the page, typing nothing, while / typed in a
// text field, the composer's or its own, is text; Escape leaves it. Enter on the Context view opens
// the context's search with the query alone, Enter on the search view changes the query and keeps
// the filters, each a new history entry, so Back returns to the previous query and then to the
// Context view; a blank query does nothing. The field shows the search view's query, read again
// after Back, and nothing elsewhere.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { CONTEXTS } from "./support/api.ts";
import { mounted, openWith, press } from "./support/app.ts";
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
const QUERY = `document.querySelector("main > app-search .search-query")?.textContent`;

async function open(
  width: number,
  path: string,
  tag: string,
  t: { after(fn: () => Promise<void>): void },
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
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, tag);
  await until(page, `${FIELD}.hasAttribute("aria-keyshortcuts")`);
  return page;
}

const focused = (page: Page): Promise<boolean> =>
  page.evaluate(`document.activeElement === ${FIELD}`);

const value = (page: Page): Promise<string> => page.evaluate(`${FIELD}.value`);

async function search(page: Page, query: string): Promise<void> {
  await page.evaluate(`${FIELD}.focus(), ${FIELD}.select()`);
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
      await until(page, `${QUERY} === "Query: ghost tape"`);
      assert.equal(await value(page), "ghost tape");

      const filters = "type%5Beq%5D=file&duration%5Bgt%5D=10";
      await page.evaluate(
        `void navigation.navigate(${JSON.stringify(`${app.base}${searchPath}?q=tape&${filters}`)})`,
      );
      await at(page, searchPath, "tape");
      await until(page, `${QUERY} === "Query: tape"`);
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
      await until(page, `${QUERY} === "Query: brief"`);
      assert.equal(await value(page), "brief");

      await page.evaluate("history.back()");
      await at(page, searchPath, "tape");
      await until(page, `${QUERY} === "Query: tape" && ${FIELD}.value === "tape"`);
      await page.evaluate("history.back()");
      await at(page, searchPath, "ghost tape");
      await until(page, `${QUERY} === "Query: ghost tape" && ${FIELD}.value === "ghost tape"`);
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
