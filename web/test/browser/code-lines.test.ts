// Code lines: the Settings dialog's Code lines row, and the app's own two code blocks that follow
// it, an extraction's schema in its origin and a pending call's arguments in its decisions. A
// choice in the row is on the root and stored at once, with no Save, the other choices kept, and
// the schema follows it while the dialog is still open. At 1280px and at 390px, while the root's
// data-code-lines is unset, wrap, each block's over-long lines break inside its box, and while it
// is scroll they stay whole and the block scrolls sideways in its own box; under either, nothing
// else scrolls sideways: not the page, the main pane, or the session's thread. The schema is
// LONG_SCHEMA's, an extraction the fixture's `items` option adds; the arguments are LONG_ARGUMENTS,
// set on the stored asking session's sl-call-decisions in place of its waiting call's.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { CHATS, CONTEXTS, LONG_SCHEMA } from "./support/api.ts";
import { mounted, openWith, press } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

const KEY = "web-foundation.preferences";

const LONG_ARGUMENTS = JSON.stringify({
  item_ids: ["019a0001-7c3e-7a10-8b2d-4e5f6a7b8c01"],
  instruction:
    "For each tape, list every call sign the transcript names, as it spells it, with the station's suffix kept, the time of each mention, and the speaker's role where the transcript gives one.",
  path: "share/intelligence/signals-collection-cell/overnight-intercepts/annex-b/transcripts/ghost-tape-no-2/call-signs.json",
});

let browser: Browser;
let app: Served;

before(async () => {
  browser = await launch();
  app = await serveBuild({ fixture: { items: [LONG_SCHEMA] } });
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

type Context = { after(fn: () => Promise<void> | void): void };

async function open(path: string, tag: string, width: number, t: Context): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
  });
  t.after(async () => {
    await page.evaluate("localStorage.clear()").catch(() => {});
    await page.close();
  });
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, tag);
  return page;
}

const ORIGIN = `document.querySelector("main > app-item sl-analysis-origin")`;
const SCHEMA = `${ORIGIN}.shadowRoot.querySelector('[data-field="schema"] pre')`;
const SESSION_VIEW = `document.querySelector("main > app-session")`;
const DECISIONS = `${SESSION_VIEW}?.querySelector("sl-call-decisions")`;
const ARGUMENTS = `${DECISIONS}.shadowRoot.querySelector("li[data-call] pre.arguments")`;
const FRAME = `${SESSION_VIEW}.querySelector("sl-chat-thread").shadowRoot.querySelector(".frame")`;

const schemaPath = `contexts/${CONTEXTS.intelligence.id}/items/${LONG_SCHEMA.item.id}`;
const sessionPath = `contexts/${CHATS.asking.session.context_id}/chat/${CHATS.asking.session.id}`;

async function showSchema(page: Page): Promise<void> {
  await until(page, `!!${ORIGIN}?.shadowRoot?.querySelector('[data-field="schema"] pre')`);
}

async function showArguments(page: Page): Promise<void> {
  await until(page, `${DECISIONS}?.shadowRoot?.querySelectorAll("li[data-call]").length === 1`);
  await page.evaluate(`(() => {
    const decisions = ${DECISIONS};
    decisions.calls = decisions.calls.map((call) => ({
      ...call,
      arguments: ${JSON.stringify(LONG_ARGUMENTS)},
    }));
    return decisions.updateComplete;
  })()`);
}

interface Block {
  whiteSpace: string;
  scrolls: boolean;
  lines: number;
  inside: boolean;
  wide: string[];
}

/** The block `pre` as laid out: its white-space, whether it scrolls sideways, the line boxes its
 * text takes, whether its box sits inside the main pane, and which of the page, the main pane, and
 * `regions` scroll sideways. */
const measured = (page: Page, pre: string, regions: Record<string, string> = {}): Promise<Block> =>
  page.evaluate(`(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const pre = ${pre};
    const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
    let lines = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(node);
      lines += new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    }
    const main = document.querySelector("main");
    const pane = main.getBoundingClientRect();
    const box = pre.getBoundingClientRect();
    const regions = { page: document.documentElement, main, ${Object.entries(regions)
      .map(([name, region]) => `${JSON.stringify(name)}: ${region}`)
      .join(", ")} };
    return {
      whiteSpace: getComputedStyle(pre).whiteSpace,
      scrolls: pre.scrollWidth > pre.clientWidth + 1,
      lines,
      inside: box.left >= pane.left - 0.5 && box.right <= pane.right + 0.5,
      wide: Object.entries(regions)
        .filter(([, region]) => region.scrollWidth > region.clientWidth + 1)
        .map(([name]) => name),
    };
  })()`);

async function choose(page: Page, value: "wrap" | "scroll" | null): Promise<void> {
  await page.evaluate(`(() => {
    const root = document.documentElement;
    if (${JSON.stringify(value)} === null) root.removeAttribute("data-code-lines");
    else root.setAttribute("data-code-lines", ${JSON.stringify(value)});
  })()`);
}

async function eachChoice(
  page: Page,
  host: string,
  pre: string,
  regions: Record<string, string> = {},
): Promise<Record<string, Block>> {
  const shown: Record<string, Block> = {};
  for (const value of [null, "scroll", "wrap"] as const) {
    await choose(page, value);
    await until(page, `${host}.getAttribute("data-code-lines") === ${JSON.stringify(value)}`);
    shown[value ?? "unset"] = await measured(page, pre, regions);
  }
  return shown;
}

function followsTheChoice(shown: Record<string, Block>, at: string): void {
  for (const [choice, block] of Object.entries(shown)) {
    assert.deepEqual(block.wide, [], `${at}, ${choice}: nothing else scrolls sideways`);
    assert.equal(block.inside, true, `${at}, ${choice}: the block sits inside the main pane`);
  }
  for (const choice of ["unset", "wrap"]) {
    assert.equal(shown[choice].whiteSpace, "pre-wrap", `${at}, ${choice}: lines wrap`);
    assert.equal(shown[choice].scrolls, false, `${at}, ${choice}: the block doesn't scroll`);
  }
  assert.equal(shown.scroll.whiteSpace, "pre", `${at}, scroll: lines stay whole`);
  assert.equal(shown.scroll.scrolls, true, `${at}, scroll: the block scrolls in its own box`);
  assert.ok(
    shown.wrap.lines > shown.scroll.lines,
    `${at}: wrapped, the over-long lines break (${shown.wrap.lines} lines, ${shown.scroll.lines} whole)`,
  );
  assert.equal(shown.unset.lines, shown.wrap.lines, `${at}: unset is wrap`);
}

for (const width of [1280, 390]) {
  test(`at ${width}px, an extraction's schema wraps, or scrolls in its own box, as the code lines choice says`, async (t) => {
    const page = await open(schemaPath, "app-item", width, t);
    await showSchema(page);
    assert.deepEqual(
      JSON.parse(await page.evaluate(`${SCHEMA}.textContent`)),
      LONG_SCHEMA.origin!.schema,
    );
    followsTheChoice(await eachChoice(page, ORIGIN, SCHEMA), `${width}px`);
  });

  test(`at ${width}px, a pending call's arguments wrap, or scroll in their own box, as the code lines choice says`, async (t) => {
    const page = await open(sessionPath, "app-session", width, t);
    await showArguments(page);
    followsTheChoice(await eachChoice(page, DECISIONS, ARGUMENTS, { thread: FRAME }), `${width}px`);
  });
}

test("a code lines choice in Settings is on the root and stored at once, the others kept, and the schema follows it", async (t) => {
  const page = await open(schemaPath, "app-item", 1280, t);
  await showSchema(page);
  await page.evaluate(
    `localStorage.setItem(${JSON.stringify(KEY)}, JSON.stringify({ color: "everforest" }))`,
  );
  await until(
    page,
    "document.querySelector('[data-keys=\"s\"]')?.hasAttribute('aria-keyshortcuts')",
  );
  await press(page, "s");
  await until(page, `document.querySelector("#settings").open`);
  const radio = (value: string) =>
    `document.querySelector("sl-settings").shadowRoot.querySelector('input[name="codeLines"][value="${value}"]')`;
  const stored = () => page.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(KEY)}))`);

  await page.evaluate(`${radio("scroll")}.click()`);
  assert.equal(
    await page.evaluate("document.documentElement.getAttribute('data-code-lines')"),
    "scroll",
  );
  assert.equal((await stored()).codeLines, "scroll");
  assert.equal((await stored()).color, "everforest", "the stored color is kept");
  await until(page, `${ORIGIN}.getAttribute("data-code-lines") === "scroll"`);
  assert.equal((await measured(page, SCHEMA)).scrolls, true, "the schema scrolls at once");

  await page.evaluate(`${radio("wrap")}.click()`);
  assert.equal(
    await page.evaluate("document.documentElement.hasAttribute('data-code-lines')"),
    false,
    "wrap, the default, leaves the root's attribute off",
  );
  assert.equal((await stored()).codeLines, "wrap");
  await until(page, `!${ORIGIN}.hasAttribute("data-code-lines")`);
  assert.equal((await measured(page, SCHEMA)).scrolls, false, "the schema wraps at once");

  await press(page, "Escape");
  await until(page, `!document.querySelector("#settings").open`);
});
