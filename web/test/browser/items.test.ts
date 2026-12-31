// A context's view lists the items it covers in rows of its own, over the fixture API's covered
// read, which pages three items at a time by default: each row says its item's name, its size, its
// type in words, its place beneath the context shown, and its date with no time, and, unless the
// item is wholly read, how far it is, in that state's hue. The list pages forward and back and by
// a page size chosen, the old rows staying until the next are read. Its rows are one stop of Tab,
// the arrows, Home, and End go through them, and Enter and Space open the item's view under the
// context. While it is first read the list says so; a read that fails says why, and Try again
// reads it; and with nothing to list there is no pager: an explicit context offers Upload, which
// opens on it, and a query context says that nothing fits its filter, which a button shows.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { formatBytes, formatDate } from "@standards-lab/web-foundation/format.js";

import { NOTHING_FITS, NOTHING_HERE, READING } from "../../src/domains/items.ts";
import { CONTEXTS, ITEMS, ITEMS_PAGE, problem } from "./support/api.ts";
import type { Filing } from "./support/api.ts";
import { clickAt, mounted, openWith, press, route } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";
import { FILE_ROWS, ITEMS_LIST, PAGER, PAGER_PARTS, shownFiles } from "./support/files.ts";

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

type Test = { after(fn: () => Promise<void>): void };

async function open(path: string, t: Test, served = app): Promise<Page> {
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
  await page.goto(`${served.origin}${served.base}${path}`);
  await mounted(page, "app-context");
  return page;
}

const NEXT = `${PAGER_PARTS}.querySelector('[aria-label="Next page"]')`;

const summary = (page: Page): Promise<string> =>
  page.evaluate(`${PAGER_PARTS}?.querySelector(".summary")?.textContent.trim() ?? ""`);

const names = (shown: readonly { name: string }[]) => shown.map(({ name }) => name);

const ORDER = Object.values(ITEMS).map(({ item }) => item);

const date = (at: string) => formatDate(new Date(at), "en-US");

async function sizeOf(page: Page, size: number): Promise<void> {
  await page.evaluate(`(() => {
    const select = ${PAGER_PARTS}.querySelector("select");
    select.value = "${size}";
    select.dispatchEvent(new Event("change"));
  })()`);
}

test("the root's view lists the first page of its items: size, type, place, and date, and a status for one not wholly read", async (t) => {
  const page = await open("", t);
  const first = await shownFiles(page);
  assert.deepEqual(
    first,
    ORDER.slice(0, ITEMS_PAGE).map((item, at) => ({
      id: item.id,
      name: item.name,
      status: ["", "Being read", "Couldn't be read"][at],
      hue: ["", "active", "failed"][at],
      quiet: [
        formatBytes(item.size, "en-US"),
        ["Audio", "Word", "PDF"][at],
        ["in share/psyops", "in share", "in share/intelligence"][at],
        date(item.created_at),
      ],
    })),
  );
  assert.ok(await page.evaluate(`${FILE_ROWS}.every((row) => row.querySelector(".row-icon svg"))`));
  assert.equal(await summary(page), `Showing 1–${ITEMS_PAGE} of ${ORDER.length}`);
});

test("a file's place is told from the context shown, and one placed there has none", async (t) => {
  const places = async (context: string) =>
    (await shownFiles(await open(`contexts/${context}`, t))).map(({ quiet }) =>
      quiet.slice(2, -1).join(),
    );
  assert.equal((await places(CONTEXTS.psyops.id))[0], "");
  assert.deepEqual(await places(CONTEXTS.share.id), ["in psyops", "", "in intelligence"]);
  assert.deepEqual(await places(CONTEXTS.views.id), ["", ""], "what a filter selects has none");
});

test("every ingest state but the whole one shows in words, in its hue", async (t) => {
  const page = await open("", t);
  await shownFiles(page);
  await sizeOf(page, 10);
  await until(page, `${FILE_ROWS}.length === ${ORDER.length}`);
  const all = await shownFiles(page);
  assert.deepEqual(names(all), names(ORDER));
  const marks = new Map(ORDER.map(({ ingest }, at) => [ingest, [all[at].status, all[at].hue]]));
  assert.deepEqual(Object.fromEntries(marks), {
    completed: ["", ""],
    running: ["Being read", "active"],
    failed: ["Couldn't be read", "failed"],
    pending: ["Waiting to be read", ""],
    incomplete: ["Read in part", "incomplete"],
    cancelled: ["Stopped", ""],
  });
  assert.equal(await summary(page), `Showing 1–${ORDER.length} of ${ORDER.length}`);
});

test("the list pages forward and back a page at a time", async (t) => {
  const page = await open("", t);
  await shownFiles(page);
  const showing = (from: number) =>
    `Showing ${from + 1}–${Math.min(from + ITEMS_PAGE, ORDER.length)} of ${ORDER.length}`;
  const last = Math.ceil(ORDER.length / ITEMS_PAGE) - 1;
  for (let at = 1; at <= last; at++) {
    const from = at * ITEMS_PAGE;
    await clickAt(page, NEXT);
    await until(
      page,
      `${FILE_ROWS}[0]?.querySelector("button").dataset.key === ${JSON.stringify(ORDER[from].id)}`,
    );
    assert.deepEqual(names(await shownFiles(page)), names(ORDER.slice(from, from + ITEMS_PAGE)));
    assert.equal(await summary(page), showing(from));
  }
  assert.equal(await page.evaluate(`${NEXT}.disabled`), true);
  const before = (last - 1) * ITEMS_PAGE;
  await clickAt(page, `${PAGER_PARTS}.querySelector('[aria-label="Previous page"]')`);
  await until(
    page,
    `${FILE_ROWS}[0]?.querySelector("button").dataset.key === ${JSON.stringify(ORDER[before].id)}`,
  );
  assert.equal(await summary(page), showing(before));
});

test("opening an item navigates to its item view under the context", async (t) => {
  const context = CONTEXTS.psyops.id;
  const page = await open(`contexts/${context}`, t);
  const [first] = await shownFiles(page);
  assert.equal(first.id, ITEMS.tape1.item.id);
  await clickAt(page, `${FILE_ROWS}[0].querySelector("button")`);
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
  const [first] = await shownFiles(page);
  await clickAt(page, `${FILE_ROWS}[0].querySelector("button")`);
  await mounted(page, "app-item");
  assert.equal((await route(page)).path, `${app.base}contexts/${ROOT}/items/${first.id}`);
});

test("a query context lists the items its filter selects", async (t) => {
  const page = await open(`contexts/${CONTEXTS.audio.id}`, t);
  assert.deepEqual(names(await shownFiles(page)), [ITEMS.tape1.item.name, ITEMS.tape2.item.name]);
  const views = await open(`contexts/${CONTEXTS.views.id}`, t);
  assert.deepEqual(names(await shownFiles(views)), [ITEMS.tape1.item.name, ITEMS.tape2.item.name]);
});

const focused = (page: Page): Promise<string> =>
  page.evaluate(`document.activeElement.dataset.key ?? document.activeElement.localName`);

test("the rows are one stop of Tab, the arrows, Home, and End go through them, and Enter and Space open one", async (t) => {
  for (const key of ["Enter", " "] as const) {
    const page = await open("", t);
    await shownFiles(page);
    const [first, second, third] = ORDER;
    await page.evaluate(`document.querySelector("main h2").focus()`);
    for (const [press_, at] of [
      ["Tab", first.id],
      ["ArrowDown", second.id],
      ["End", third.id],
      ["ArrowUp", second.id],
      ["Home", first.id],
      ["ArrowDown", second.id],
    ] as const) {
      await press(page, press_);
      assert.equal(await focused(page), at, press_);
    }
    await press(page, "Tab");
    assert.equal(await focused(page), "sl-pagination", "Tab leaves the rows for the pager");
    await page.evaluate(`${FILE_ROWS}[1].querySelector("button").focus()`);
    await press(page, key);
    await mounted(page, "app-item");
    assert.equal((await route(page)).path, `${app.base}contexts/${ROOT}/items/${second.id}`);
  }
});

const NOW = `document.querySelector("main .context-items > :last-child").innerText.replace(/\\s+/g, " ").trim()`;

function gate(): { hold: Promise<void>; go: () => void } {
  let go = () => {};
  const hold = new Promise<void>((resolve) => (go = resolve));
  return { hold, go };
}

async function troubled(t: Test, filing: Filing, path = ""): Promise<Page> {
  const served = await serveBuild({ fixture: { filing } });
  t.after(() => served.stop());
  return open(path, t, served);
}

const LISTING = "contexts/:id/items";

test("a list first read says so, another page leaves the old rows until it is read, and neither moves a row", async (t) => {
  const gates = [gate(), gate()];
  let reads = 0;
  const page = await troubled(t, (method, path) =>
    method === "GET" && path === LISTING ? { hold: gates[reads++]?.hold } : undefined,
  );
  await until(page, `${ITEMS_LIST} !== null`);
  assert.equal(await page.evaluate(NOW), READING);
  assert.equal(await page.evaluate(`${ITEMS_LIST}.ariaBusy`), "true");
  gates[0].go();
  const first = await shownFiles(page);
  const tops = `JSON.stringify(${FILE_ROWS}.map((row) => row.getBoundingClientRect().top))`;
  const before = await page.evaluate(tops);
  await clickAt(page, NEXT);
  await until(
    page,
    `document.querySelector("main .context-items-note")?.textContent === ${JSON.stringify(READING)}`,
  );
  assert.equal(await page.evaluate(tops), before);
  assert.deepEqual(
    names(
      await page.evaluate(`${FILE_ROWS}.map((row) => ({
    name: row.querySelector(".row-name").textContent }))`),
    ),
    names(first),
  );
  gates[1].go();
  await until(
    page,
    `${FILE_ROWS}[0].querySelector("button").dataset.key === ${JSON.stringify(ORDER[ITEMS_PAGE].id)}`,
  );
  assert.equal(await page.evaluate(`document.querySelector("main .context-items-note")`), null);
});

test("a read that fails says what and why, and Try again reads it, the focus on the view's heading", async (t) => {
  let isDown = true;
  const page = await troubled(t, (method, path) =>
    method === "GET" && path === LISTING && isDown
      ? { refused: problem(503, "the store doesn't answer") }
      : undefined,
  );
  const again = `document.querySelector("main .list-failure button")`;
  await until(page, `${again} !== null`);
  assert.equal(
    await page.evaluate(NOW),
    "Couldn't read the files. Service Unavailable: the store doesn't answer Try again",
  );
  assert.equal(await page.evaluate(`document.querySelector("main .list-failure").role`), "alert");
  assert.equal(await page.evaluate(PAGER), null);
  isDown = false;
  await page.evaluate(`${again}.focus()`);
  await press(page, "Enter");
  assert.equal((await shownFiles(page)).length, ITEMS_PAGE);
  assert.equal(await focused(page), "h2");
});

test("Next on the last page gives the focus to the first row, as it can't be pressed again", async (t) => {
  const page = await open(`contexts/${CONTEXTS.share.id}`, t);
  await shownFiles(page);
  await page.evaluate(`${NEXT}.focus()`);
  for (;;) {
    const [{ id }] = await shownFiles(page);
    await press(page, "Enter");
    await until(
      page,
      `${FILE_ROWS}[0].querySelector("button").dataset.key !== ${JSON.stringify(id)}`,
    );
    if (await page.evaluate(`${NEXT}.disabled`)) break;
  }
  await until(page, `document.activeElement === ${FILE_ROWS}[0].querySelector("button")`);
});

test("an empty context says so with no pager, and its Upload opens on that context", async (t) => {
  const page = await open(`contexts/${CONTEXTS.tour.id}`, t);
  assert.deepEqual(await shownFiles(page), []);
  assert.equal(await page.evaluate(NOW), `${NOTHING_HERE} Upload`);
  assert.equal(await page.evaluate(PAGER), null);
  await clickAt(page, `document.querySelector("main .list-empty button")`);
  const target = `document.querySelector("dialog#upload .upload-target sl-context-path")`;
  await until(page, `document.querySelector("dialog#upload").open && ${target}.text === "tour"`);
  assert.equal(
    await page.evaluate(`document.querySelector("dialog#upload sl-context-tree").selected`),
    CONTEXTS.tour.id,
  );
});

test("Upload in an empty context opens on it where the page couldn't read which one is selected", async (t) => {
  let reads = 0;
  const { id } = CONTEXTS.tour;
  const page = await troubled(t, (method, path, params) =>
    method === "GET" && path === "contexts/:id/path" && params.id === id && ++reads === 1
      ? { refused: problem(503) }
      : undefined,
  );
  await shownFiles(page);
  await page.evaluate(`void navigation.navigate("${app.base}contexts/${id}")`);
  await clickAt(page, `document.querySelector("main .list-empty button")`);
  const dialog = `document.querySelector("dialog#upload")`;
  await until(
    page,
    `${dialog}.querySelector("sl-context-tree").selected === ${JSON.stringify(id)} &&
      ${dialog}.querySelector(".upload-target sl-context-path").text === "tour" &&
      !${dialog}.querySelector("sl-upload-dropzone").disabled`,
  );
});

test("a query context that selects nothing says that no file fits its filter, and shows the filter", async (t) => {
  const none = {
    ...CONTEXTS.audio,
    id: "5c2e1d3f-5e4c-4a9b-8d2f-3c8e6f9a1b99",
    name: "video",
    filter: [
      { field: "route", op: "eq", value: "video" },
      { field: "kind", op: "in", value: ["tape", "film"] },
      { field: "duration", op: "gt", value: 10 },
      { field: "kind", op: "notnull" },
    ],
  };
  const served = await serveBuild({ fixture: { contexts: [none] } });
  t.after(() => served.stop());
  const page = await open(`contexts/${none.id}`, t, served);
  assert.deepEqual(await shownFiles(page), []);
  assert.equal(await page.evaluate(NOW), `${NOTHING_FITS} See its filter`);
  assert.equal(await page.evaluate(PAGER), null);
  await clickAt(page, `document.querySelector("main .list-empty button")`);
  const dialog = `document.querySelector("dialog#context-filter")`;
  await until(page, `${dialog}.matches(":modal")`);
  assert.deepEqual(
    await page.evaluate(`({
      path: ${dialog}.querySelector("sl-context-path").text,
      conditions: [...${dialog}.querySelectorAll("li")].map((it) => it.textContent),
    })`),
    {
      path: "views/video",
      conditions: ["route eq video", "kind in tape, film", "duration gt 10", "kind notnull"],
    },
  );
});

test("a list answered with a 404 says at once that the context is gone, though its path's read never answers", async (t) => {
  const { id } = CONTEXTS.tour;
  let isGone = false;
  const page = await troubled(t, (method, path, params) => {
    if (method !== "GET" || params.id !== id || !isGone) return undefined;
    if (path === LISTING) return { refused: problem(404, "context not found") };
    return path === "contexts/:id/path" ? { hold: new Promise(() => undefined) } : undefined;
  });
  await until(page, `document.querySelector("sl-drawer sl-context-tree")?.nodes?.length > 0`);
  await shownFiles(page);
  await page.evaluate(`void navigation.navigate("${app.base}contexts/${id}")`);
  await shownFiles(page);
  await page.evaluate(`void navigation.navigate("${app.base}")`);
  await until(page, `document.querySelector("main .file-row") !== null`);
  isGone = true;
  await page.evaluate(`void navigation.navigate("${app.base}contexts/${id}")`);
  await until(
    page,
    `document.querySelector("main .list-empty")?.innerText.startsWith("This context is gone")`,
    5000,
  );
});
