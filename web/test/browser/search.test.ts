// The search view, at 390px and at 1280px, over the fixture API's search: a search of share/psyops
// for "ghost" shows only the matches of the items psyops covers, one per item each hit occurs in,
// in the hits' order, each named by its item's name, each distinct item read once, and sends no
// size; a filter in the URL narrows them, its count over the Filters button and its summary on its
// row. An item whose read fails is named by its id. Opening a match goes to its item's view under
// the context. With no query the results prompt and nothing is searched, the Filters button
// enabled. A lexical-only answer names its reason on its row, which is otherwise empty and a line
// tall. A refused search shows its problem's detail. Back runs the previous search again.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { CONTEXTS, ITEMS } from "./support/api.ts";
import { clickAt, mounted, openWith } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

let browser: Browser;
let app: Served;
let lexical: Served;

before(async () => {
  browser = await launch();
  app = await serveBuild();
  lexical = await serveBuild({ fixture: { lexicalOnly: "no_endpoint" } });
});
after(async () => {
  await browser?.close();
  await app?.stop();
  await lexical?.stop();
});

const CONTEXT = CONTEXTS.psyops.id;
const SEARCH = `contexts/${CONTEXT}/search`;
const RESULTS = `document.querySelector("main > app-search sl-search-results")`;
const READY = `${RESULTS}?.getAttribute("state") === "ready"`;
const FILTERS = `document.querySelector("main > app-search .search-filters")`;
const COUNT = `document.querySelector("main > app-search .search-filters-count")`;
const SUMMARY = `document.querySelector("main > app-search .search-summary")`;
const LEXICAL = `document.querySelector("main > app-search .search-lexical")`;

interface Opened {
  page: Page;
  requests: string[];
}

async function open(
  width: number,
  path: string,
  t: { after(fn: () => Promise<void>): void },
  served: Served = app,
  prepare: (page: Page) => Promise<void> = async () => {},
): Promise<Opened> {
  const requests: string[] = [];
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    page.on("Network.requestWillBeSent", ({ request }: { request: { url: string } }) =>
      requests.push(request.url),
    );
    await page.cdp("Network.enable");
    await prepare(page);
  });
  t.after(() => page.close());
  await page.goto(`${served.origin}${served.base}${path}`);
  await mounted(page, "app-search");
  return { page, requests };
}

const shown = (page: Page): Promise<{ id: string; name: string }[]> =>
  page.evaluate(`${RESULTS}.items.map(({ id, name }) => ({ id, name }))`);

const items = (matches: { id: string }[]) => matches.map(({ id }) => id.split("/")[1]);

const searches = (requests: string[]) =>
  requests.filter((url) => /^\/api\/contexts\/[^/]+\/search$/.test(new URL(url).pathname));

const reads = (requests: string[]) =>
  requests.filter((url) => /\/api\/items\/[^/]+$/.test(new URL(url).pathname));

const PSYOPS_GHOST = [ITEMS.tape1, ITEMS.brief, ITEMS.summary, ITEMS.tape2];

for (const width of [390, 1280]) {
  describe(`at ${width}px`, () => {
    test("a search shows only the context's matches, named, and a URL filter narrows them", async (t) => {
      const { page, requests } = await open(width, `${SEARCH}?q=ghost`, t);
      await until(page, `${READY} && ${RESULTS}.items.length > 0`);
      const matches = await shown(page);
      assert.deepEqual(
        items(matches),
        PSYOPS_GHOST.map(({ item }) => item.id),
        "one match per item each hit occurs in, in the hits' order, psyops's alone",
      );
      assert.deepEqual(
        matches.map(({ name }) => name),
        PSYOPS_GHOST.map(({ item }) => item.name),
      );
      assert.equal(await page.evaluate(`${RESULTS}.total`), 4);
      const [sent] = searches(requests);
      assert.deepEqual([...new URL(sent).searchParams], [["q", "ghost"]], "no size, no filter");
      assert.equal(reads(requests).length, 4, "each distinct item read once");
      assert.equal(await page.evaluate(`${COUNT}.hidden`), true, "no count with no filters");
      assert.equal(await page.evaluate(`${SUMMARY}.textContent`), "");

      await page.evaluate(
        `void navigation.navigate(${JSON.stringify(`${app.base}${SEARCH}?q=ghost&type%5Beq%5D=file`)})`,
      );
      await until(page, `${READY} && ${RESULTS}.items.length === 2`);
      assert.deepEqual(items(await shown(page)), [ITEMS.tape1.item.id, ITEMS.tape2.item.id]);
      assert.deepEqual(
        [...new URL(searches(requests)[1]).searchParams],
        [
          ["q", "ghost"],
          ["type[eq]", "file"],
        ],
        "the URL's filter sent as field[op]=value",
      );
      assert.equal(await page.evaluate(`${COUNT}.hidden`), false);
      assert.equal(await page.evaluate(`${COUNT}.textContent`), "1");
      assert.equal(await page.evaluate(`${SUMMARY}.textContent`), "type eq file");
    });

    test("an item whose read fails is named by its id", async (t) => {
      const failing = ITEMS.tape2.item.id;
      const { page } = await open(width, `${SEARCH}?q=ghost`, t, app, async (page) => {
        page.on("Fetch.requestPaused", ({ requestId }: { requestId: string }) => {
          void page.cdp("Fetch.failRequest", { requestId, errorReason: "Failed" }).catch(() => {});
        });
        await page.cdp("Fetch.enable", { patterns: [{ urlPattern: `*/api/items/${failing}` }] });
      });
      await until(page, `${READY} && ${RESULTS}.items.length > 0`);
      const names = Object.fromEntries(
        (await shown(page)).map(({ id, name }) => [id.split("/")[1], name]),
      );
      assert.equal(names[failing], failing);
      assert.equal(names[ITEMS.tape1.item.id], ITEMS.tape1.item.name);
    });

    test("opening a match goes to its item's view under the context", async (t) => {
      const { page } = await open(width, `${SEARCH}?q=ghost`, t);
      await until(page, `${READY} && ${RESULTS}.items.length > 0`);
      await clickAt(page, `${RESULTS}.shadowRoot.querySelectorAll("button.match")[1]`);
      await until(
        page,
        `location.pathname === ${JSON.stringify(`${app.base}contexts/${CONTEXT}/items/${ITEMS.brief.item.id}`)}`,
      );
      await mounted(page, "app-item");
    });

    test("with no query the results prompt, nothing is searched, and Filters stays enabled", async (t) => {
      const { page, requests } = await open(width, SEARCH, t);
      await until(page, `${RESULTS}?.shadowRoot?.querySelector(".status .prompt") != null`);
      assert.equal(await page.evaluate(`${FILTERS}.disabled`), false);
      await page.evaluate(`new Promise((resolve) => setTimeout(resolve, 300))`);
      assert.deepEqual(searches(requests), [], "no search request");
    });

    test("a lexical-only answer names its reason; otherwise the row is empty and a line tall", async (t) => {
      const { page } = await open(width, `${SEARCH}?q=ghost`, t, lexical);
      await until(page, `${READY} && ${RESULTS}.items.length > 0`);
      assert.equal(
        await page.evaluate(`${LEXICAL}.textContent`),
        "Lexical matches only: no embedding endpoint is configured",
      );
      const ran = await open(width, `${SEARCH}?q=ghost`, t);
      await until(ran.page, `${READY} && ${RESULTS}.items.length > 0`);
      const row: { text: string; height: number; line: number } = await ran.page.evaluate(`(() => {
        const row = ${LEXICAL};
        return {
          text: row.textContent,
          height: row.getBoundingClientRect().height,
          line: parseFloat(getComputedStyle(row).lineHeight),
        };
      })()`);
      assert.equal(row.text, "");
      assert.ok(Math.abs(row.height - row.line) <= 1, `a line tall: ${row.height}, ${row.line}`);
    });

    test("a refused search shows its problem's detail", async (t) => {
      const { page } = await open(width, `${SEARCH}?q=ghost&colour%5Beq%5D=red`, t);
      await until(page, `${RESULTS}?.getAttribute("state") === "error"`);
      const message: string = await page.evaluate(`${RESULTS}.message`);
      assert.match(message, /filter\[0\]: field "colour" is not one of/);
      assert.match(
        await page.evaluate(`${RESULTS}.shadowRoot.querySelector(".status").textContent`),
        /colour/,
      );
    });

    test("Back runs the previous search again", async (t) => {
      const { page, requests } = await open(width, `${SEARCH}?q=ghost`, t);
      await until(page, `${READY} && ${RESULTS}.items.length === 4`);
      await page.evaluate(
        `void navigation.navigate(${JSON.stringify(`${app.base}${SEARCH}?q=tapes`)})`,
      );
      await until(page, `${READY} && ${RESULTS}.query === "tapes"`);
      await until(page, `${READY} && ${RESULTS}.items.length === 2`);
      await page.evaluate("history.back()");
      await until(
        page,
        `${READY} && ${RESULTS}.query === "ghost" && ${RESULTS}.items.length === 4`,
      );
      const queries = searches(requests).map((url) => new URL(url).searchParams.get("q"));
      assert.deepEqual(queries, ["ghost", "tapes", "ghost"]);
    });
  });
}
