// A context's view lists the items it covers in sl-document-list, over the fixture API's covered
// read, which pages three items at a time by default: each entry is the item mapped, its media type
// the content type and its ingest state the status, in its state's tone, and the list pages forward
// and back and by a page size chosen. An item covered from below is marked, after its media type,
// with its placement's path, and its own context's list doesn't mark it. Opening an item navigates
// to its item view under the context. A query context lists the items its filter selects, a context
// that covers none shows the list's empty state, and a context the API doesn't know shows the
// list's error.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { CONTEXTS, ITEMS, ITEMS_PAGE } from "./support/api.ts";
import { clickAt, mounted, openWith, route } from "./support/app.ts";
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

const ROOT = CONTEXTS.root.id;

async function open(path: string, t: { after(fn: () => Promise<void>): void }): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, "app-context");
  return page;
}

const LIST = `document.querySelector("main > app-context sl-document-list")`;
const PAGINATION = `${LIST}.shadowRoot.querySelector("sl-pagination").shadowRoot`;
const ENTRIES = `[...${LIST}.shadowRoot.querySelectorAll("sl-entry")]`;

interface Shown {
  id: string;
  name: string;
  content_type: string;
  status: string;
  tone: string | null;
  text: string;
}

async function ready(page: Page): Promise<void> {
  await until(page, `${LIST}?.getAttribute("state") === "ready"`);
  await page.evaluate(
    `${LIST}.updateComplete.then(() => Promise.all(${ENTRIES}.map((e) => e.updateComplete)))`,
  );
}

async function shown(page: Page): Promise<Shown[]> {
  await ready(page);
  return page.evaluate(`${ENTRIES}.map((entry) => ({
    id: entry.item.id,
    name: entry.item.name,
    content_type: entry.item.content_type,
    status: entry.item.status,
    tone: entry.getAttribute("status-tone"),
    text: entry.shadowRoot.textContent.replace(/\\s+/g, " ").trim(),
  }))`);
}

const summary = (page: Page): Promise<string> =>
  page.evaluate(`${PAGINATION}.querySelector(".summary")?.textContent.trim() ?? ""`);

const names = (shown: readonly { name: string }[]) => shown.map(({ name }) => name);

const ORDER = Object.values(ITEMS).map(({ item }) => item);

const MARKS = ["in share/psyops", "in share", "in share/intelligence"];

test("the root context's view lists the first page of its items, each mapped and toned by its ingest state", async (t) => {
  const page = await open("", t);
  const first = await shown(page);
  assert.equal(first.length, ITEMS_PAGE);
  assert.deepEqual(
    first.map(({ text, ...rest }) => (void text, rest)),
    ORDER.slice(0, ITEMS_PAGE).map((item, index) => ({
      id: item.id,
      name: item.name,
      content_type: `${item.media_type} · ${MARKS[index]}`,
      status: item.ingest,
      tone: ["complete", "active", "failed"][index],
    })),
  );
  for (const { text, status, content_type } of first) {
    assert.ok(text.includes(status), `the entry shows its status, ${status}: ${text}`);
    assert.ok(text.includes(content_type), `the entry shows its type, ${content_type}: ${text}`);
  }
  assert.equal(await summary(page), `Showing 1–${ITEMS_PAGE} of ${ORDER.length}`);
});

test("the root's list marks a nested item with its placement's path, and its own context's list doesn't", async (t) => {
  const page = await open("", t);
  const [tape] = await shown(page);
  assert.equal(tape.id, ITEMS.tape1.item.id);
  assert.ok(tape.text.includes("in share/psyops"), `the entry shows its placement: ${tape.text}`);
  const psyops = await open(`contexts/${CONTEXTS.psyops.id}`, t);
  const [own] = await shown(psyops);
  assert.equal(own.id, ITEMS.tape1.item.id);
  assert.equal(own.content_type, ITEMS.tape1.item.media_type);
  assert.ok(!own.text.includes(" in "), `the entry shows no placement: ${own.text}`);
  const share = await open(`contexts/${CONTEXTS.share.id}`, t);
  assert.deepEqual(
    (await shown(share)).map(({ content_type }) => content_type),
    [
      `${ITEMS.tape1.item.media_type} · in share/psyops`,
      ITEMS.opord.item.media_type,
      `${ITEMS.plan.item.media_type} · in share/intelligence`,
    ],
  );
});

test("a query context's match outside the context's placements is not marked", async (t) => {
  const page = await open(`contexts/${CONTEXTS.views.id}`, t);
  assert.deepEqual(
    (await shown(page)).map(({ content_type }) => content_type),
    [ITEMS.tape1.item.media_type, ITEMS.tape2.item.media_type],
  );
});

test("every ingest state shows in its tone", async (t) => {
  const page = await open("", t);
  await ready(page);
  await page.evaluate(`(() => {
    const select = ${PAGINATION}.querySelector("select");
    select.value = "10";
    select.dispatchEvent(new Event("change"));
  })()`);
  await until(page, `${ENTRIES}.length === ${ORDER.length}`);
  const all = await shown(page);
  assert.deepEqual(
    names(all),
    ORDER.map(({ name }) => name),
  );
  assert.deepEqual(Object.fromEntries(all.map(({ status, tone }) => [status, tone])), {
    completed: "complete",
    running: "active",
    failed: "failed",
    pending: null,
    incomplete: "incomplete",
    cancelled: null,
  });
  assert.equal(await summary(page), `Showing 1–${ORDER.length} of ${ORDER.length}`);
});

test("the list pages forward and back a page at a time", async (t) => {
  const page = await open("", t);
  await ready(page);
  const NEXT = `${PAGINATION}.querySelector('[aria-label="Next page"]')`;
  const showing = (from: number) =>
    `Showing ${from + 1}–${Math.min(from + ITEMS_PAGE, ORDER.length)} of ${ORDER.length}`;
  const last = Math.ceil(ORDER.length / ITEMS_PAGE) - 1;
  for (let at = 1; at <= last; at++) {
    const from = at * ITEMS_PAGE;
    await clickAt(page, NEXT);
    await until(page, `${ENTRIES}[0]?.item.id === ${JSON.stringify(ORDER[from].id)}`);
    assert.deepEqual(names(await shown(page)), names(ORDER.slice(from, from + ITEMS_PAGE)));
    assert.equal(await summary(page), showing(from));
  }
  assert.equal(await page.evaluate(`${NEXT}.disabled`), true);
  const before = (last - 1) * ITEMS_PAGE;
  await clickAt(page, `${PAGINATION}.querySelector('[aria-label="Previous page"]')`);
  await until(page, `${ENTRIES}[0]?.item.id === ${JSON.stringify(ORDER[before].id)}`);
  assert.equal(await summary(page), showing(before));
});

test("opening an item navigates to its item view under the context", async (t) => {
  const context = CONTEXTS.psyops.id;
  const page = await open(`contexts/${context}`, t);
  const [first] = await shown(page);
  assert.equal(first.id, ITEMS.tape1.item.id);
  await clickAt(page, `${ENTRIES}[0].shadowRoot.querySelector("button")`);
  await mounted(page, "app-item");
  assert.deepEqual(await route(page), {
    path: `${app.base}contexts/${context}/items/${first.id}`,
    tag: "app-item",
  });
  const attributes: { context: string; item: string } = await page.evaluate(`(() => {
    const view = document.querySelector("main > app-item");
    return { context: view.getAttribute("context"), item: view.getAttribute("item") };
  })()`);
  assert.deepEqual(attributes, { context, item: first.id });
});

test("opening an item from the root context's view keeps the root as its context", async (t) => {
  const page = await open("", t);
  const [first] = await shown(page);
  await clickAt(page, `${ENTRIES}[0].shadowRoot.querySelector("button")`);
  await mounted(page, "app-item");
  assert.equal((await route(page)).path, `${app.base}contexts/${ROOT}/items/${first.id}`);
});

test("a query context lists the items its filter selects", async (t) => {
  const page = await open(`contexts/${CONTEXTS.audio.id}`, t);
  assert.deepEqual(names(await shown(page)), [ITEMS.tape1.item.name, ITEMS.tape2.item.name]);
  const views = await open(`contexts/${CONTEXTS.views.id}`, t);
  assert.deepEqual(names(await shown(views)), [ITEMS.tape1.item.name, ITEMS.tape2.item.name]);
});

test("a context that covers no items shows the list's empty state", async (t) => {
  const page = await open(`contexts/${CONTEXTS.tour.id}`, t);
  assert.deepEqual(await shown(page), []);
  const status: string = await page.evaluate(
    `${LIST}.shadowRoot.querySelector('[role="status"]').textContent.trim()`,
  );
  assert.equal(status, "No documents.");
});

test("a context the API doesn't know shows the list's error", async (t) => {
  const page = await open("contexts/9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a", t);
  await until(page, `${LIST}?.getAttribute("state") === "error"`);
  const status: string = await page.evaluate(
    `${LIST}.shadowRoot.querySelector('[role="status"]').textContent.replace(/\\s+/g, " ").trim()`,
  );
  assert.match(status, /Couldn't load the documents\. Not Found/);
});
