// The search view, at 390px and at 1280px, over the fixture API's search: a search of share/psyops
// for "ghost" shows only the matches of the items psyops covers, one per item each hit occurs in,
// in the hits' order, each with its item's name and media type, each distinct item read once, and
// sends no size; a filter in the URL narrows them, its count over the Filters button and its
// summary on its line. An item whose read fails, or doesn't come, is named by its id. Opening a
// match goes to its item's view under the context. With no query the results prompt and nothing is
// searched, the Filters button enabled. A lexical-only answer names its reason on a line one line
// tall whatever it says, which takes no room without one, each reason's phrase fitting it and a
// longer text cut, its whole text its title, and it moves neither the head nor the status line as
// it comes. A refused search shows its problem's detail. Back runs the previous search again.
//
// Nothing found with filters offers to clear them; without, to search all contexts, saying where
// was searched; and at the root it advises. A search that fails says what was searched for, where,
// and why, and Try again searches again. A late answer of an earlier search changes nothing of a
// later one's. Another search's matches show from the first, and the focus of what goes is the
// heading's. A context deleted meanwhile says so.
//
// The Filters dialog, the browser's zone New York's: a filter applied from it narrows the search
// to the context's matches that pass it, writes the URL, keeping q, shows its count and summary,
// and adds a history entry, so Back restores the previous filters and matches; closing it without
// Apply changes nothing and reopening reseeds it from the URL; a repeated condition, or one lacking
// its value, blocks Apply, marked; a refused search marks, as the dialog opens, the conditions its
// problem names as filter[<i>] and as field[op]; a time filter goes to the URL as its UTC instant
// and comes back to the dialog and the summary in local time; and with more filters than the
// summary holds, the summary stays one line and nothing on the page scrolls sideways.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { SETTLED, launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { INCOMPLETE_REASON } from "../../src/components/filter-conditions.ts";
import { LEXICAL_ONLY } from "../../src/domains/search.ts";
import { CONTEXTS, ITEMS } from "./support/api.ts";
import { click, clickAt, mounted, openWith, press } from "./support/app.ts";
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
    await page.cdp("Emulation.setTimezoneOverride", { timezoneId: "America/New_York" });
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
      assert.deepEqual(
        await page.evaluate(`${RESULTS}.items.map(({ content_type }) => content_type)`),
        PSYOPS_GHOST.map(({ item }) => item.media_type),
        "each match's media type its item's, which chooses its icon",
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
      await clickAt(page, `${RESULTS}.shadowRoot.querySelectorAll(".row-main")[1]`);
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
      await page.evaluate(
        `void navigation.navigate(${JSON.stringify(`${app.base}${SEARCH}?q=ghost`)})`,
      );
      await until(page, `${READY} && ${RESULTS}.items.length > 0`);
      assert.deepEqual(
        searches(requests).map((url) => new URL(url).searchParams.get("q")),
        ["ghost"],
        "no search request before the query",
      );
    });

    test("a lexical-only answer names its reason on a row one line tall whatever it says", async (t) => {
      const { page } = await open(width, `${SEARCH}?q=ghost`, t, lexical);
      await until(page, `${READY} && ${RESULTS}.items.length > 0`);
      assert.equal(await page.evaluate(`${LEXICAL}.textContent`), LEXICAL_ONLY.no_endpoint);
      assert.equal(await page.evaluate(`${LEXICAL}.title`), LEXICAL_ONLY.no_endpoint);
      const ran = await open(width, `${SEARCH}?q=ghost`, t);
      await until(ran.page, `${READY} && ${RESULTS}.items.length > 0`);
      const row = (text: string): Promise<{ height: number; line: number; cut: boolean }> =>
        ran.page.evaluate(`(() => {
          const row = ${LEXICAL};
          row.textContent = ${JSON.stringify(text)};
          return {
            height: row.getBoundingClientRect().height,
            line: parseFloat(getComputedStyle(row).lineHeight),
            cut: row.scrollWidth > row.clientWidth,
          };
        })()`);
      assert.equal(await ran.page.evaluate(`${LEXICAL}.textContent`), "");
      assert.equal((await row("")).height, 0, "no room while it says nothing");
      for (const phrase of Object.values(LEXICAL_ONLY)) {
        const shown = await row(phrase);
        assert.equal(shown.cut, false, `"${phrase}" fits its line`);
        assert.ok(Math.abs(shown.height - shown.line) <= 1, `"${phrase}" is a line tall`);
      }
      const long = await row(Object.values(LEXICAL_ONLY).join(" "));
      assert.equal(long.cut, true, "a longer text is cut");
      assert.ok(Math.abs(long.height - long.line) <= 1, `a longer text is a line tall`);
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

const NEXT = `document.querySelector("main > app-search .search-next")`;
const NEXT_WORDS = `${NEXT}.checkVisibility() && [...${NEXT}.querySelectorAll("p")]
  .map((it) => it.innerText + (it.querySelector("sl-context-path")?.text ?? "")).join(" ")`;
const FOCUSED = `document.activeElement.textContent.trim()`;

interface Paused {
  requestId: string;
  request: { url: string };
}

async function hold(page: Page): Promise<(query: string, status?: number) => Promise<void>> {
  const held: Paused[] = [];
  let came = () => {};
  page.on("Fetch.requestPaused", (paused: Paused) => {
    held.push(paused);
    came();
  });
  await page.cdp("Fetch.enable", { patterns: [{ urlPattern: "*/api/contexts/*/search?*" }] });
  return async (query, status) => {
    const isIt = ({ request }: Paused) => new URL(request.url).searchParams.get("q") === query;
    while (!held.some(isIt)) await new Promise<void>((resolve) => (came = resolve));
    const [{ requestId }] = held.splice(held.findIndex(isIt), 1);
    await (
      status === undefined
        ? page.cdp("Fetch.continueRequest", { requestId })
        : page.cdp("Fetch.fulfillRequest", { requestId, responseCode: status })
    ).catch(() => {});
  };
}

const UNABORTED = `window.answered = [];
  const ask = window.fetch;
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (!url.pathname.endsWith("/search")) return ask(input, init);
    const response = await ask(url);
    const body = await response.text();
    answered.push(url.searchParams.get("q"));
    return new Response(body, response);
  };`;

const goes = (page: Page, served: Served, path: string): Promise<unknown> =>
  page.evaluate(`void navigation.navigate(${JSON.stringify(`${served.base}${path}`)})`);

for (const width of [390, 1280]) {
  describe(`what a search finds, or doesn't, at ${width}px`, () => {
    test("the head and the status line stay where they are as the answer comes, whatever it says", async (t) => {
      for (const filters of ["", "&type%5Beq%5D=file"]) {
        let release: Awaited<ReturnType<typeof hold>> = async () => {};
        const { page } = await open(
          width,
          `${SEARCH}?q=ghost${filters}`,
          t,
          lexical,
          async (page) => {
            release = await hold(page);
          },
        );
        await until(page, `${RESULTS}?.getAttribute("state") === "loading"`);
        const tops = `[${FILTERS}, ${SUMMARY}, ${RESULTS}.shadowRoot.querySelector(".status")]
          .map((it) => it.getBoundingClientRect().top)`;
        const before = await page.evaluate(tops);
        assert.equal(await page.evaluate(`${SUMMARY}.checkVisibility()`), filters !== "");
        await release("ghost");
        await until(page, `${READY} && ${LEXICAL}.textContent !== ""`);
        assert.deepEqual(await page.evaluate(tops), before);
        assert.equal(
          await page.evaluate(`${LEXICAL}.getBoundingClientRect().bottom <=
            document.querySelector("main").getBoundingClientRect().bottom`),
          true,
          "the lexical-only line in sight",
        );
      }
    });

    test("nothing found with filters offers to clear them, which searches again for the same", async (t) => {
      const { page } = await open(width, `${SEARCH}?q=ghost&type%5Beq%5D=record`, t);
      await until(page, NEXT_WORDS);
      assert.equal(await page.evaluate(NEXT_WORDS), "The filters may leave out what you look for.");
      await page.evaluate(`${FILTERS}.focus()`);
      await press(page, "Tab");
      assert.equal(await page.evaluate(FOCUSED), "Clear the filters", "the next stop");
      await press(page, "Enter");
      await until(page, `${READY} && ${RESULTS}.items.length === 4`);
      assert.deepEqual(await params(page), [["q", "ghost"]]);
      assert.equal(await page.evaluate(`${NEXT}.checkVisibility()`), false);
      assert.equal(await page.evaluate(FOCUSED), "Search", "the view's heading has the focus");
      await page.evaluate("history.back()");
      await until(page, NEXT_WORDS);
      assert.equal(await page.evaluate(`${SUMMARY}.textContent`), "type eq record");
    });

    test("nothing found beneath the root says where was searched and leads to all contexts, where it advises", async (t) => {
      const { page } = await open(width, `${SEARCH}?q=umbrella`, t);
      await until(page, NEXT_WORDS);
      assert.match(
        await page.evaluate(NEXT_WORDS),
        /^Only .*and what is beneath it was searched\..*share\/psyops$/s,
      );
      await clickAt(page, `${NEXT}.querySelector("button")`);
      const root = `${app.base}contexts/${CONTEXTS.root.id}/search`;
      await until(page, `location.pathname === ${JSON.stringify(root)}`);
      assert.deepEqual(await params(page), [["q", "umbrella"]]);
      await mounted(page, "app-search");
      await until(page, NEXT_WORDS);
      assert.equal(await page.evaluate(NEXT_WORDS), "Try fewer words, or others.");
      assert.equal(await page.evaluate(`${NEXT}.querySelector("button")`), null);
    });

    test("a search that fails says what was searched for, where, and why, and is tried again", async (t) => {
      let release: Awaited<ReturnType<typeof hold>> = async () => {};
      const { page } = await open(width, `${SEARCH}?q=ghost`, t, app, async (page) => {
        release = await hold(page);
      });
      await release("ghost", 503);
      await until(page, NEXT_WORDS);
      assert.match(
        await page.evaluate(NEXT_WORDS),
        /^The search was for “ghost” in .*share\/psyops$/s,
      );
      assert.match(
        await page.evaluate(`${RESULTS}.shadowRoot.querySelector(".status").textContent`),
        /^\s*Couldn't search\.\s+\S/,
      );
      await page.evaluate(`${NEXT}.querySelector("button").focus()`);
      assert.equal(await page.evaluate(FOCUSED), "Try again");
      await press(page, "Enter");
      await until(page, `${RESULTS}.getAttribute("state") === "loading"`);
      assert.equal(await page.evaluate(FOCUSED), "Search");
      await release("ghost");
      await until(page, `${READY} && ${RESULTS}.items.length === 4`);
      assert.equal(await page.evaluate(`${NEXT}.checkVisibility()`), false);
    });

    test("a late answer of an earlier search replaces nothing of a later one's", async (t) => {
      let release: Awaited<ReturnType<typeof hold>> = async () => {};
      const { page } = await open(
        width,
        `${SEARCH}?q=ghost&type%5Beq%5D=file`,
        t,
        app,
        async (page) => {
          release = await hold(page);
          await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: UNABORTED });
        },
      );
      await until(page, `${RESULTS}?.getAttribute("state") === "loading"`);
      await goes(page, app, `${SEARCH}?q=tapes`);
      await release("tapes");
      await until(page, `${READY} && ${RESULTS}.items.length === 2`);
      const later = await shown(page);
      await release("ghost");
      await until(page, `answered.includes("ghost")`);
      await page.evaluate(SETTLED);
      assert.deepEqual(await shown(page), later);
      assert.equal(await page.evaluate(`${RESULTS}.query`), "tapes");
      assert.equal(await page.evaluate(`${SUMMARY}.checkVisibility()`), false);
      assert.equal(await page.evaluate(`${COUNT}.hidden`), true);
    });

    test("another search's matches show from the first, and the focus of a row that goes is the heading's", async (t) => {
      const { page } = await open(width, `${SEARCH}?q=ghost`, t);
      await until(page, `${READY} && ${RESULTS}.items.length === 4`);
      await page.cdp("Emulation.setDeviceMetricsOverride", {
        width,
        height: 340,
        deviceScaleFactor: 1,
        mobile: false,
      });
      const list = `${RESULTS}.shadowRoot.querySelector(".matches")`;
      await page.evaluate(`${RESULTS}.shadowRoot.querySelector(".row-main").focus()`);
      await press(page, "End");
      await until(page, `${list}.scrollTop > 0`);
      await goes(page, app, `${SEARCH}?q=ghost&type%5Beq%5D=analysis`);
      await until(page, `${READY} && ${RESULTS}.items.length === 2`);
      await page.evaluate(SETTLED);
      assert.equal(await page.evaluate(`${list}.scrollTop`), 0);
      assert.equal(await page.evaluate(FOCUSED), "Search");
    });

    test("an item whose name doesn't come is named by its id, the others shown", async (t) => {
      const slow = ITEMS.tape2.item.id;
      const { page } = await open(width, `${SEARCH}?q=ghost`, t, app, async (page) => {
        await page.cdp("Fetch.enable", { patterns: [{ urlPattern: `*/api/items/${slow}` }] });
        await page.cdp("Page.addScriptToEvaluateOnNewDocument", {
          source: `{ const lasts = AbortSignal.timeout.bind(AbortSignal);
            AbortSignal.timeout = (ms) => lasts(ms / 20); }`,
        });
      });
      await until(page, `${READY} && ${RESULTS}.items.length === 4`);
      const names = (await shown(page)).map(({ name }) => name);
      assert.deepEqual(
        names.slice(0, 3),
        PSYOPS_GHOST.slice(0, 3).map(({ item }) => item.name),
      );
      assert.equal(names[3], slow);
    });

    test("a context deleted meanwhile says so, though its path's read never answers, and its filters can't be used", async (t) => {
      let isGone = false;
      const own = await serveBuild({
        fixture: {
          filing: (_, path) =>
            isGone && path === "contexts/:id/path"
              ? { hold: new Promise(() => undefined) }
              : undefined,
        },
      });
      t.after(() => own.stop());
      const { page } = await open(width, `${SEARCH}?q=ghost`, t, own);
      await until(page, `${READY} && ${RESULTS}.items.length === 4`);
      const status = await page.evaluate(`fetch("/api/contexts/${CONTEXT}?confirm=0", {
        method: "DELETE",
      }).then(({ status }) => status)`);
      assert.equal(status, 204);
      isGone = true;
      await goes(page, own, `${SEARCH}?q=tapes`);
      await until(page, NEXT_WORDS);
      assert.match(await page.evaluate(NEXT_WORDS), /^This context is gone: it was deleted\./);
      assert.equal(await page.evaluate(`${RESULTS}.checkVisibility()`), false);
      assert.equal(await page.evaluate(`${FILTERS}.ariaDisabled`), "true");
    });
  });
}

const DIALOG = `document.querySelector("dialog#search-filters")`;
const EDITOR = `${DIALOG}.querySelector("sl-filter-editor")`;
const ROWS = `${EDITOR}.shadowRoot.querySelectorAll("li[data-index]").length`;
const ROW = (n: number) => `${EDITOR}.shadowRoot.querySelector('li[data-index="${n}"]')`;
const IN = (n: number, selector: string) => `${ROW(n)}.querySelector(${JSON.stringify(selector)})`;

async function openFilters(page: Page): Promise<void> {
  await click(page, "main > app-search .search-filters");
  await until(page, `${DIALOG}?.matches(":modal")`);
  await page.evaluate(`${EDITOR}.updateComplete`);
}

async function addCondition(page: Page): Promise<void> {
  const rows: number = await page.evaluate(ROWS);
  await clickAt(page, `${EDITOR}.shadowRoot.querySelector("button.add")`);
  await until(page, `${ROWS} === ${rows + 1}`);
}

async function choose(page: Page, select: string, value: string): Promise<void> {
  await page.evaluate(`(() => {
    const select = ${select};
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await page.evaluate(`${EDITOR}.updateComplete`);
}

async function type(page: Page, input: string, value: string): Promise<void> {
  await page.evaluate(`(() => {
    const input = ${input};
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await page.evaluate(`${EDITOR}.updateComplete`);
}

const apply = (page: Page) => click(page, "dialog#search-filters button[type=submit]");

const params = (page: Page): Promise<[string, string][]> =>
  page.evaluate(`[...new URLSearchParams(location.search)]`);

const marked = (page: Page): Promise<(string | null)[]> =>
  page.evaluate(`[...${EDITOR}.shadowRoot.querySelectorAll("li[data-index]")]
    .map((row) => row.getAttribute("aria-invalid"))`);

for (const width of [390, 1280]) {
  describe(`the Filters dialog at ${width}px`, () => {
    test("a filter applied from it narrows the search, and Back restores the previous filters", async (t) => {
      const { page, requests } = await open(width, `${SEARCH}?q=ghost`, t);
      await until(page, `${READY} && ${RESULTS}.items.length === 4`);
      await openFilters(page);
      assert.equal(await page.evaluate(ROWS), 0, "no condition with no filter applied");
      await addCondition(page);
      assert.equal(await page.evaluate(`${IN(0, "select.value")}.value`), "file");
      const entries: number = await page.evaluate("navigation.entries().length");
      await apply(page);
      await until(page, `!${DIALOG}.open`);
      await until(page, `${READY} && ${RESULTS}.items.length === 2`);
      assert.deepEqual(items(await shown(page)), [ITEMS.tape1.item.id, ITEMS.tape2.item.id]);
      assert.deepEqual(await params(page), [
        ["q", "ghost"],
        ["type[eq]", "file"],
      ]);
      assert.deepEqual(
        [...new URL(searches(requests).at(-1) ?? "").searchParams],
        [
          ["q", "ghost"],
          ["type[eq]", "file"],
        ],
      );
      assert.equal(await page.evaluate(`${COUNT}.textContent`), "1");
      assert.equal(await page.evaluate(`${COUNT}.hidden`), false);
      assert.equal(await page.evaluate(`${SUMMARY}.textContent`), "type eq file");
      assert.equal(await page.evaluate("navigation.entries().length"), entries + 1);

      await openFilters(page);
      await clickAt(page, `${IN(0, "button.remove")}`);
      await until(page, `${ROWS} === 0`);
      await apply(page);
      await until(page, `${READY} && ${RESULTS}.items.length === 4`);
      assert.deepEqual(
        await params(page),
        [["q", "ghost"]],
        "the filter no longer present dropped",
      );

      await page.evaluate("history.back()");
      await until(page, `${READY} && ${RESULTS}.items.length === 2`);
      assert.equal(await page.evaluate(`${SUMMARY}.textContent`), "type eq file");
      await page.evaluate("history.back()");
      await until(page, `${READY} && ${RESULTS}.items.length === 4`);
      assert.equal(await page.evaluate(`${COUNT}.hidden`), true);
      assert.equal(await page.evaluate(`${SUMMARY}.textContent`), "");
    });

    test("closing it without Apply changes nothing, and reopening reseeds it", async (t) => {
      const { page, requests } = await open(width, `${SEARCH}?q=ghost&type%5Beq%5D=file`, t);
      await until(page, `${READY} && ${RESULTS}.items.length === 2`);
      for (const close of [
        () => press(page, "Escape"),
        () => click(page, 'dialog#search-filters [command="close"]'),
      ]) {
        await openFilters(page);
        assert.equal(await page.evaluate(ROWS), 1);
        assert.equal(await page.evaluate(`${IN(0, "select.value")}.value`), "file");
        await choose(page, IN(0, "select.value"), "record");
        await addCondition(page);
        await close();
        await until(page, `!${DIALOG}.open`);
        assert.deepEqual(await params(page), [
          ["q", "ghost"],
          ["type[eq]", "file"],
        ]);
      }
      assert.equal(searches(requests).length, 1, "nothing searched again");
      assert.equal(await page.evaluate(`${SUMMARY}.textContent`), "type eq file");
    });

    test("a repeated condition, or one lacking its value, blocks Apply, marked", async (t) => {
      const { page } = await open(width, `${SEARCH}?q=ghost`, t);
      await until(page, `${READY} && ${RESULTS}.items.length === 4`);
      await openFilters(page);
      await addCondition(page);
      await addCondition(page);
      assert.deepEqual(await page.evaluate(`${EDITOR}.duplicates`), [1]);
      await apply(page);
      assert.equal(await page.evaluate(`${DIALOG}.open`), true, "a repeated condition blocks it");
      assert.deepEqual(await marked(page), [null, "true"]);
      assert.deepEqual(await params(page), [["q", "ghost"]]);

      await choose(page, IN(1, "select.field"), "route");
      await type(page, IN(1, "input.value"), "");
      assert.deepEqual(await marked(page), [null, "true"], "route eq with no value");
      assert.equal(await page.evaluate(`${IN(1, ".reason")}.textContent`), INCOMPLETE_REASON);
      await apply(page);
      assert.equal(
        await page.evaluate(`${DIALOG}.open`),
        true,
        "an incomplete condition blocks it",
      );
      assert.deepEqual(await params(page), [["q", "ghost"]]);

      await type(page, IN(1, "input.value"), "audio");
      assert.deepEqual(await marked(page), [null, null]);
      await apply(page);
      await until(page, `!${DIALOG}.open`);
      assert.deepEqual(await params(page), [
        ["q", "ghost"],
        ["type[eq]", "file"],
        ["route[eq]", "audio"],
      ]);
    });

    test("a refused search marks the conditions it names, as filter[<i>] and as field[op]", async (t) => {
      const { page } = await open(width, `${SEARCH}?q=ghost`, t);
      await until(page, `${READY} && ${RESULTS}.items.length === 4`);
      await openFilters(page);
      await addCondition(page);
      await addCondition(page);
      await choose(page, IN(1, "select.field"), "duration");
      await choose(page, IN(1, "select.op"), "in");
      await type(page, IN(1, "input.value"), "1, x");
      await apply(page);
      await until(page, `${RESULTS}?.getAttribute("state") === "error"`);
      assert.match(await page.evaluate(`${RESULTS}.message`), /filter\[1\]/);
      await openFilters(page);
      assert.deepEqual(await marked(page), [null, "true"]);
      assert.equal(await page.evaluate(`${IN(1, ".refused")}.textContent`), "Refused");
      await press(page, "Escape");
      await until(page, `!${DIALOG}.open`);

      const named = `${SEARCH}?q=ghost&route%5Beq%5D=audio&type%5Beq%5D=file&type%5Beq%5D=record`;
      await page.evaluate(`void navigation.navigate(${JSON.stringify(`${app.base}${named}`)})`);
      await until(
        page,
        `${RESULTS}?.getAttribute("state") === "error" && ${RESULTS}.message.includes("type[eq]")`,
      );
      await openFilters(page);
      assert.deepEqual(await marked(page), [null, "true", "true"]);
      assert.equal(await page.evaluate(`${IN(1, ".refused")}.textContent`), "Refused");
    });

    test("a time filter goes to the URL in UTC and comes back in local time", async (t) => {
      const { page } = await open(width, `${SEARCH}?q=ghost`, t);
      await until(page, `${READY} && ${RESULTS}.items.length === 4`);
      await openFilters(page);
      await addCondition(page);
      await choose(page, IN(0, "select.field"), "created_at");
      await choose(page, IN(0, "select.op"), "ge");
      await type(page, IN(0, "input.value"), "2026-07-01T12:30");
      await apply(page);
      await until(page, `!${DIALOG}.open`);
      assert.deepEqual(await params(page), [
        ["q", "ghost"],
        ["created_at[ge]", "2026-07-01T16:30:00Z"],
      ]);
      await until(page, `${SUMMARY}.textContent === "created_at ge 2026-07-01 12:30"`);
      await openFilters(page);
      assert.equal(await page.evaluate(`${IN(0, "input.value")}.value`), "2026-07-01T12:30");
    });

    test("with more filters than the summary holds, it stays one line, nothing scrolling sideways", async (t) => {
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
      const { page } = await open(width, `${SEARCH}?${many}`, t);
      await until(page, `${COUNT}.textContent === "13"`);
      const summary: { height: number; line: number; cut: boolean; wide: boolean } =
        await page.evaluate(`(() => {
          const row = ${SUMMARY};
          return {
            height: row.getBoundingClientRect().height,
            line: parseFloat(getComputedStyle(row).lineHeight),
            cut: row.scrollWidth > row.clientWidth,
            wide: document.documentElement.scrollWidth > innerWidth,
          };
        })()`);
      assert.equal(summary.cut, true, "the summary is longer than its line");
      assert.ok(Math.abs(summary.height - summary.line) <= 1, `one line: ${summary.height}`);
      assert.equal(summary.wide, false, "nothing scrolls sideways");
      await openFilters(page);
      assert.equal(await page.evaluate(ROWS), 13);
    });
  });
}
