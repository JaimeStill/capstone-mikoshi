// The keys of a list's rows, by real keys, on rows added to the built client. In a list of links,
// buttons, and rows that only hold a field or a button, the rows that open are one stop of Tab and
// the arrows, Home, and End go between them, passing over the others, whose controls keep Tab and
// their own keys; Enter and Space open a link and a button, once each; up from the first row does
// what the list says; and rows that come, go, or are drawn anew leave one stop, the row that had
// the focus while it is there. The rows of web-components' search results, in their open shadow
// root, take the same keys.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { CONTEXTS } from "./support/api.ts";
import { mounted, openWith, press } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

const RESULTS = `document.querySelector("main > app-search sl-search-results")`;
const FOUND = `[...${RESULTS}.shadowRoot.querySelectorAll(".row-main")]`;

const LIST = `<div id="list">
  <input id="over" />
  <ul>
    <li class="row"><a class="row-main" data-key="a" id="a" href="#a">A</a></li>
    <li class="row"><div class="row-main">Failed</div><button id="again">Try again</button></li>
    <li class="row"><button class="row-main" data-key="b" id="b">B</button></li>
  </ul>
  <ul>
    <li class="row"><div class="row-main"><input id="field" value="words" /></div></li>
    <li class="row"><a class="row-main" data-key="c" id="c" href="#c">C</a></li>
  </ul>
</div>`;

let browser: Browser;
let app: Served;
let keys: string;

before(async () => {
  browser = await launch();
  app = await serveBuild();
  const steps = await moduleOf("row-steps.ts");
  keys = await moduleOf("row-keys.ts", (code) => code.replace("./row-steps.ts", steps));
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

async function moduleOf(name: string, link = (code: string) => code): Promise<string> {
  const source = await readFile(`src/components/${name}`, "utf8");
  const code = link(stripTypeScriptTypes(source, { mode: "strip" }));
  return `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
}

interface Case {
  after(fn: () => Promise<void>): void;
}

async function open(t: Case): Promise<Page> {
  const page = await openWith(
    browser,
    `${app.origin}${app.base}contexts/${CONTEXTS.psyops.id}/search?q=ghost`,
    async () => {},
  );
  t.after(() => page.close());
  await mounted(page, "app-search");
  await until(page, `${RESULTS}?.getAttribute("state") === "ready" && ${FOUND}.length === 4`);
  return page;
}

async function openList(t: Case): Promise<Page> {
  const page = await open(t);
  await page.evaluate(`(async () => {
    const { RowKeys } = await import(${JSON.stringify(keys)});
    document.querySelector("main").innerHTML = ${JSON.stringify(LIST)};
    const list = document.getElementById("list");
    new RowKeys(list, { before: () => document.getElementById("over").focus() });
    globalThis.opened = [];
    list.addEventListener("click", (event) => {
      event.preventDefault();
      globalThis.opened.push(event.target.id);
    });
    document.getElementById("over").focus();
  })()`);
  return page;
}

const focused = (page: Page): Promise<string> => page.evaluate("document.activeElement.id");

const stops = (page: Page): Promise<string[]> =>
  page.evaluate(
    `[...document.querySelectorAll("#list :is(a, button).row-main")]
      .filter(({ tabIndex }) => tabIndex === 0).map(({ id }) => id)`,
  );

async function walk(page: Page, steps: [key: Parameters<typeof press>[1], id: string][]) {
  for (const [index, [key, id]] of steps.entries()) {
    await press(page, key);
    assert.equal(await focused(page), id, `step ${index}, ${key}`);
  }
}

test("the arrows, Home, and End go between the rows that open, and up from the first before them", async (t) => {
  const page = await openList(t);
  await walk(page, [
    ["Tab", "a"],
    ["ArrowDown", "b"],
    ["ArrowDown", "c"],
    ["ArrowDown", "c"],
    ["Home", "a"],
    ["End", "c"],
    ["ArrowUp", "b"],
    ["ArrowUp", "a"],
    ["ArrowUp", "over"],
  ]);
});

test("the rows that open are one stop of Tab, and what the other rows hold keeps Tab and its keys", async (t) => {
  const page = await openList(t);
  await walk(page, [
    ["Tab", "a"],
    ["Tab", "again"],
    ["ArrowDown", "again"],
    ["Tab", "field"],
    ["Home", "field"],
    ["ArrowDown", "field"],
  ]);
  assert.deepEqual(await stops(page), ["a"]);
});

test("Enter and Space open a link and a button, once each", async (t) => {
  const page = await openList(t);
  await press(page, "Tab");
  await press(page, "Enter");
  await press(page, " ");
  await press(page, "ArrowDown");
  await press(page, "Enter");
  await press(page, " ");
  assert.deepEqual(await page.evaluate("globalThis.opened"), ["a", "a", "b", "b"]);
});

test("rows that come, go, or are drawn anew leave one stop, the row that had the focus while it is there", async (t) => {
  const page = await openList(t);
  await page.evaluate(`document.getElementById("b").focus()`);
  assert.deepEqual(await stops(page), ["b"]);
  await page.evaluate(`document.querySelector("#list ul").insertAdjacentHTML("afterbegin",
    '<li class="row"><button class="row-main" data-key="new" id="new">New</button></li>')`);
  assert.deepEqual(await stops(page), ["b"]);
  await page.evaluate(`(() => {
    const row = document.getElementById("b");
    row.replaceWith(Object.assign(row.cloneNode(true), { tabIndex: -1 }));
  })()`);
  assert.deepEqual(await stops(page), ["b"]);
  await page.evaluate(`document.getElementById("b").remove()`);
  assert.deepEqual(await stops(page), ["new"]);
});

test("the search results' rows take the keys through their open shadow root", async (t) => {
  const page = await open(t);
  const tabs = () => page.evaluate(`${FOUND}.map(({ tabIndex }) => tabIndex)`);
  const at = () => page.evaluate(`${FOUND}.indexOf(${RESULTS}.shadowRoot.activeElement)`);
  await page.evaluate(`(async () => {
    const { RowKeys } = await import(${JSON.stringify(keys)});
    new RowKeys(${RESULTS}.shadowRoot);
    ${FOUND}[0].focus();
  })()`);
  assert.deepEqual(await tabs(), [0, -1, -1, -1]);
  await press(page, "ArrowDown");
  assert.equal(await at(), 1);
  await press(page, "End");
  assert.equal(await at(), 3);
  await page.evaluate(`(async () => {
    const results = ${RESULTS};
    results.items = results.items.slice(1).toReversed();
    await results.updateComplete;
  })()`);
  assert.deepEqual(await tabs(), [0, -1, -1], "the row that had the focus, now the first");
  await page.evaluate(`(async () => {
    const results = ${RESULTS};
    results.items = results.items.slice(1);
    await results.updateComplete;
  })()`);
  assert.deepEqual(await tabs(), [0, -1], "the first, the other gone");
  await page.evaluate(`${FOUND}[0].focus()`);
  await press(page, "Enter");
  await mounted(page, "app-item");
});
