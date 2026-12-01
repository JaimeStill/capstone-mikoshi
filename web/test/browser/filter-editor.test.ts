// The filter editor over a search's fields, mounted on its own in the built app's page, the
// browser's zone New York's: the operator select offers each field only its own operators; a
// closed field takes its one value from a select and in's list from checkboxes; route suggests
// docproc's routes through a datalist; created_at takes a local date and time, sends it as its UTC
// instant, and shows an instant set back in local time; a condition repeating an earlier one's
// field and operator is marked refused and says why, and leaves no mark once changed; and at 390px
// each row wraps within the editor, nothing scrolling sideways.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { DUPLICATE_REASON } from "../../src/components/filter-conditions.ts";
import { ROUTES, SEARCH_FIELDS } from "../../src/domains/search.ts";
import { mounted, openWith } from "./support/app.ts";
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

const EDITOR = `document.querySelector("#search-filter")`;
const CONDITION = (n: number) => `${EDITOR}.shadowRoot.querySelector('li[data-index="${n}"]')`;
const IN = (n: number, selector: string) =>
  `${CONDITION(n)}.querySelector(${JSON.stringify(selector)})`;

async function open(
  t: { after(fn: () => Promise<void>): void },
  width = 1280,
  editorWidth = "40rem",
): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Emulation.setTimezoneOverride", { timezoneId: "America/New_York" });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}`);
  await mounted(page, "app-context");
  await page.evaluate(`(() => {
    const frame = document.createElement("div");
    frame.style.cssText = "position: fixed; inset: 0 auto auto 0; inline-size: ${editorWidth}; z-index: 9";
    const editor = document.createElement("sl-filter-editor");
    editor.id = "search-filter";
    editor.label = "Filters";
    editor.unique = true;
    editor.fields = ${JSON.stringify(SEARCH_FIELDS)};
    frame.append(editor);
    document.body.append(frame);
  })()`);
  await until(page, `${CONDITION(0)} !== null`);
  return page;
}

async function choose(page: Page, select: string, value: string): Promise<void> {
  await page.evaluate(`(() => {
    const select = ${select};
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
}

async function settled(page: Page): Promise<void> {
  await page.evaluate(`${EDITOR}.updateComplete`);
}

const options = (page: Page, select: string): Promise<string[]> =>
  page.evaluate(`[...${select}.querySelectorAll("option")].map((o) => o.value)`);

test("the operator select offers each search field only its own operators", async (t) => {
  const page = await open(t);
  assert.deepEqual(await options(page, IN(0, "select.field")), [
    "type",
    "source",
    "route",
    "kind",
    "duration",
    "created_at",
  ]);
  const offered: Record<string, string[]> = {};
  for (const { name } of SEARCH_FIELDS) {
    await choose(page, IN(0, "select.field"), name);
    await settled(page);
    offered[name] = await options(page, IN(0, "select.op"));
  }
  assert.deepEqual(offered, {
    type: ["eq", "ne", "in"],
    source: ["eq", "ne", "in"],
    route: ["eq", "ne", "like", "in"],
    kind: ["eq", "ne", "like", "in", "null", "notnull"],
    duration: ["eq", "ne", "gt", "ge", "lt", "le", "in", "null", "notnull"],
    created_at: ["gt", "ge", "lt", "le"],
  });
});

test("a closed field takes one value from a select and in's list from checkboxes", async (t) => {
  const page = await open(t);
  assert.equal(await page.evaluate(`${IN(0, ".value")}.localName`), "select");
  assert.deepEqual(await options(page, IN(0, "select.value")), ["file", "record", "analysis"]);
  await choose(page, IN(0, "select.value"), "record");
  await settled(page);
  assert.deepEqual(await page.evaluate(`${EDITOR}.filter`), [
    { field: "type", op: "eq", value: "record" },
  ]);

  await choose(page, IN(0, "select.op"), "in");
  await settled(page);
  const boxes = `[...${CONDITION(0)}.querySelectorAll(".values input[type=checkbox]")]`;
  assert.deepEqual(await page.evaluate(`${boxes}.map((box) => [box.value, box.checked])`), [
    ["file", false],
    ["record", true],
    ["analysis", false],
  ]);
  await page.evaluate(`${boxes}.find((box) => box.value === "analysis").click()`);
  await settled(page);
  await page.evaluate(`${boxes}.find((box) => box.value === "file").click()`);
  await settled(page);
  assert.deepEqual(await page.evaluate(`${EDITOR}.filter`), [
    { field: "type", op: "in", value: ["file", "record", "analysis"] },
  ]);

  await choose(page, IN(0, "select.field"), "source");
  await settled(page);
  assert.deepEqual(await page.evaluate(`${boxes}.map((box) => box.value)`), [
    "output",
    "metadata",
    "vision",
    "transcript",
  ]);
});

test("route is free text suggesting docproc's routes through a datalist", async (t) => {
  const page = await open(t);
  await choose(page, IN(0, "select.field"), "route");
  await settled(page);
  const input = IN(0, "input.value");
  assert.equal(await page.evaluate(`${input}.type`), "text");
  assert.equal(await page.evaluate(`${input}.list?.localName`), "datalist");
  assert.deepEqual(await page.evaluate(`[...${input}.list.options].map((o) => o.value)`), [
    ...ROUTES,
  ]);
  await page.evaluate(`(() => {
    const input = ${input};
    input.value = "aud%";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await choose(page, IN(0, "select.op"), "like");
  await settled(page);
  assert.deepEqual(await page.evaluate(`${EDITOR}.filter`), [
    { field: "route", op: "like", value: "aud%" },
  ]);
});

test("created_at takes a local date and time, sends its UTC instant, and shows one back locally", async (t) => {
  const page = await open(t);
  await choose(page, IN(0, "select.field"), "created_at");
  await settled(page);
  const input = IN(0, "input.value");
  assert.equal(await page.evaluate(`${input}.type`), "datetime-local");
  await page.evaluate(`(() => {
    const input = ${input};
    input.value = "2026-01-01T00:00";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await settled(page);
  assert.deepEqual(await page.evaluate(`${EDITOR}.filter`), [
    { field: "created_at", op: "gt", value: "2026-01-01T05:00:00Z" },
  ]);

  await page.evaluate(
    `${EDITOR}.drafts = [{ field: "created_at", op: "le", value: "2026-07-01T16:30:00Z" }]`,
  );
  await settled(page);
  assert.equal(await page.evaluate(`${input}.value`), "2026-07-01T12:30");
});

test("a condition repeating an earlier one's field and operator is refused and says why", async (t) => {
  const page = await open(t);
  await page.evaluate(`${EDITOR}.drafts = [
    { field: "route", op: "eq", value: "audio" },
    { field: "route", op: "eq", value: "video" },
    { field: "type", op: "in", value: "file" },
    { field: "type", op: "in", value: "record" },
  ]`);
  await settled(page);
  const invalid = (n: number) => page.evaluate(`${CONDITION(n)}.getAttribute("aria-invalid")`);
  assert.deepEqual(
    [await invalid(0), await invalid(1), await invalid(2), await invalid(3)],
    [null, "true", null, null],
  );
  assert.equal(await page.evaluate(`${IN(1, ".refused")}.textContent`), "Refused");
  assert.equal(await page.evaluate(`${IN(1, ".reason")}.textContent`), DUPLICATE_REASON);
  assert.deepEqual(await page.evaluate(`${EDITOR}.duplicates`), [1]);

  await choose(page, IN(1, "select.op"), "ne");
  await settled(page);
  assert.equal(await invalid(1), null);
  assert.equal(await page.evaluate(`${IN(1, ".reason")}`), null);
  assert.deepEqual(await page.evaluate(`${EDITOR}.duplicates`), []);
});

test("at 390px each condition wraps within the editor, nothing scrolling sideways", async (t) => {
  const page = await open(t, 390, "358px");
  await page.evaluate(`${EDITOR}.drafts = [
    { field: "created_at", op: "ge", value: "2026-01-01T05:00:00Z" },
    { field: "source", op: "in", value: "output,transcript" },
    { field: "route", op: "eq", value: "vision-converted" },
    { field: "route", op: "eq", value: "audio" },
  ]`);
  await settled(page);
  const overflow: string[] = await page.evaluate(`(() => {
    const editor = ${EDITOR};
    const right = editor.getBoundingClientRect().right;
    return [...editor.shadowRoot.querySelectorAll("li, li *")]
      .filter((element) => element.getBoundingClientRect().right > right + 0.5)
      .map((element) => element.localName + "." + element.className);
  })()`);
  assert.deepEqual(overflow, []);
  assert.equal(await page.evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
});
