// Delete in an item's bar, over the fixture API's item DELETE. A button with a trash glyph, named
// Delete and binding no key, ends the bar, unusable until the item's read gives the item, and
// opens the item-delete dialog on its heading: it asks to delete the item by
// its name and says how many contexts lose it, nothing for an item in none, the singular for one,
// over a red Delete. Delete deletes the item and replaces the item view with the view of the
// context it was seen from, whose list reads its page again, the item gone from it. A refusal shows
// its problem in the dialog as an alert, the dialog staying open. Escape closes the dialog and
// focus returns to Delete. At 390px and at 1280px a name past 120 characters wraps over the bar's
// actions, which never move as the view fills, nothing scrolling sideways, and the open dialog
// holds the name inside its box.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { API, CONTEXTS, ITEMS, LONG_NAMED, WIDELY_PLACED } from "./support/api.ts";
import type { FixtureOptions, Placed } from "./support/api.ts";
import { click, mounted, openWith, press } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";
import { PAGER, shownFiles } from "./support/files.ts";

type Context = { after(fn: () => Promise<void>): void };

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

async function serve(t: Context, fixture: FixtureOptions = {}): Promise<Served> {
  const app = await serveBuild({ fixture });
  t.after(() => app.stop());
  return app;
}

const itemPath = (context: string, { item }: Placed) => `contexts/${context}/items/${item.id}`;

const HEAD_RECORDER = `(() => {
  window.headSeen = [];
  let last = "";
  const edges = (element) => {
    const rect = element.getBoundingClientRect();
    return [rect.top, rect.bottom, rect.left, rect.right];
  };
  const frame = () => {
    const button = document.querySelector("main .action-bar-actions > [data-action=delete]");
    if (button?.checkVisibility({ visibilityProperty: true })) {
      const main = document.querySelector("main");
      const region = document.querySelector("main .item-over");
      const sample = {
        name: document.querySelector("main .action-bar-name").textContent,
        heading: edges(document.querySelector("main .action-bar-name")),
        button: edges(button),
        disabled: button.ariaDisabled === "true",
        sideways: [
          document.documentElement.scrollWidth - innerWidth,
          main.scrollWidth - main.clientWidth,
          region.scrollWidth - region.clientWidth,
        ],
      };
      const json = JSON.stringify(sample);
      if (json !== last) {
        last = json;
        window.headSeen.push(sample);
      }
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})()`;

interface HeadSample {
  name: string;
  heading: number[];
  button: number[];
  disabled: boolean;
  sideways: number[];
}

async function open(app: Served, path: string, t: Context, width = 1280): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: HEAD_RECORDER });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, "app-item");
  await until(page, `!document.querySelector("main [data-action=delete]").ariaDisabled`);
  return page;
}

const DIALOG = `document.querySelector("dialog#item-delete")`;
const GLYPH = "main .action-bar-actions > [data-action=delete]";

async function openDialog(page: Page): Promise<void> {
  await click(page, GLYPH);
  await until(page, `${DIALOG}.matches(":modal")`);
}

interface Asked {
  heading: string;
  focused: string | null;
  question: string;
  placed: string;
  placedHidden: boolean;
  submit: string;
  red: boolean;
}

const asked = (page: Page): Promise<Asked> =>
  page.evaluate(`(() => {
    const dialog = ${DIALOG};
    const placed = dialog.querySelector(".item-delete-contexts");
    const submit = dialog.querySelector("button[type=submit]");
    return {
      heading: dialog.querySelector("h2").textContent,
      focused: document.activeElement === dialog.querySelector("h2") &&
        dialog.querySelector("h2").getAttribute("tabindex"),
      question: dialog.querySelector(".item-delete-name").parentElement.textContent,
      placed: placed.textContent,
      placedHidden: placed.hidden,
      submit: submit.textContent,
      red: submit.classList.contains("button-red"),
    };
  })()`);

const SHARE = CONTEXTS.share.id;
const INTELLIGENCE = CONTEXTS.intelligence.id;

test("Delete ends the bar, named Delete, binding no key, and opens item-delete on its heading", async (t) => {
  const app = await serve(t);
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  const glyph: {
    label: string | null;
    hint: string;
    last: boolean;
    keys: string[];
    svg: boolean;
  } = await page.evaluate(`(() => {
    const button = document.querySelector("${GLYPH}");
    const head = button.closest(".action-bar-actions");
    return {
      label: button.getAttribute("aria-label"),
      hint: document.getElementById(button.getAttribute("interestfor")).textContent,
      last: [...head.children].filter((child) => !child.matches("[popover]")).at(-1) === button,
      keys: button.getAttributeNames().filter((name) => /key/.test(name)),
      svg: button.querySelector("svg") !== null,
    };
  })()`);
  assert.deepEqual(glyph, { label: "Delete", hint: "Delete", last: true, keys: [], svg: true });
  assert.equal(
    await page.evaluate(`[...document.querySelectorAll("[data-keys]")]
      .filter((element) => element.checkVisibility()).length`),
    7,
    "the page still has seven elements in sight that bind a key",
  );
  await openDialog(page);
  await until(page, `document.activeElement === ${DIALOG}.querySelector("h2")`);
  const shown = await asked(page);
  assert.equal(shown.heading, "Delete file");
  assert.equal(shown.focused, "-1", "focus on the heading, held out of the Tab order");
  assert.equal(shown.question, `Delete ${ITEMS.plan.item.name}?`);
  assert.equal(shown.submit, "Delete");
  assert.ok(shown.red, "a red Delete");
});

for (const [name, placed, fixture, text] of [
  ["no context", LONG_NAMED, { items: [LONG_NAMED] }, ""],
  ["one context", ITEMS.plan, {}, "It is placed in 1 context, which loses it."],
  [
    "five contexts",
    WIDELY_PLACED,
    { items: [WIDELY_PLACED] },
    "It is placed in 5 contexts, which lose it.",
  ],
] as const) {
  test(`the dialog says how many contexts lose an item in ${name}`, async (t) => {
    const app = await serve(t, fixture);
    const page = await open(app, itemPath(SHARE, placed), t);
    await openDialog(page);
    const shown = await asked(page);
    assert.equal(shown.question, `Delete ${placed.item.name}?`);
    assert.equal(shown.placed, text);
    assert.equal(shown.placedHidden, text === "");
  });
}

test("Delete deletes the item and opens the context's view in its place, the item gone from the list", async (t) => {
  const app = await serve(t);
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  const entries: number = await page.evaluate("navigation.entries().length");
  await openDialog(page);
  await click(page, "dialog#item-delete button[type=submit]");
  await mounted(page, "app-context");
  const listed = await shownFiles(page);
  const landed: { path: string; open: boolean; entries: number; total: number } =
    await page.evaluate(`({
      path: location.pathname,
      open: ${DIALOG}.open,
      entries: navigation.entries().length,
      total: ${PAGER}.total,
    })`);
  assert.equal(landed.path, `${app.base}contexts/${INTELLIGENCE}`);
  assert.equal(landed.open, false, "the dialog closes");
  assert.equal(landed.entries, entries, "the context's view replaces the deleted item's");
  assert.equal(landed.total, 3, "the context covers one item fewer");
  assert.ok(!listed.some(({ id }) => id === ITEMS.plan.item.id), "the item is gone from the list");
  const gone: number = await page.evaluate(
    `fetch("${API}items/${ITEMS.plan.item.id}").then((response) => response.status)`,
  );
  assert.equal(gone, 404);
});

async function answers(
  page: Page,
  status: number,
  title: string,
): Promise<{ asked: () => number; answer: () => void }> {
  let asked = 0;
  const held = Promise.withResolvers<void>();
  page.on(
    "Fetch.requestPaused",
    ({ requestId, request }: { requestId: string; request: { method: string } }) => {
      if (request.method !== "DELETE") {
        void page.cdp("Fetch.continueRequest", { requestId });
        return;
      }
      asked += 1;
      const body = JSON.stringify({ type: "about:blank", title, status });
      void held.promise.then(() =>
        page.cdp("Fetch.fulfillRequest", {
          requestId,
          responseCode: status,
          responseHeaders: [{ name: "content-type", value: "application/problem+json" }],
          body: Buffer.from(body).toString("base64"),
        }),
      );
    },
  );
  await page.cdp("Fetch.enable", { patterns: [{ urlPattern: "*/api/items/*" }] });
  return { asked: () => asked, answer: () => held.resolve() };
}

test("a refusal shows its problem in the dialog, which stays open, and one press asks once", async (t) => {
  const app = await serve(t);
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  const { asked, answer } = await answers(page, 503, "Service Unavailable");
  await openDialog(page);
  await click(page, "dialog#item-delete button[type=submit]");
  await until(page, `${DIALOG}.querySelector("button[type=submit]").disabled`);
  await press(page, "Escape");
  await until(page, `!${DIALOG}.open`);
  await openDialog(page);
  assert.ok(
    await page.evaluate(`${DIALOG}.querySelector("button[type=submit]").disabled`),
    "opened again while it is asked, it can't be pressed",
  );
  answer();
  const problem = `${DIALOG}.querySelector(".context-problem")`;
  await until(page, `${problem}.textContent !== ""`);
  const shown: {
    text: string;
    role: string | null;
    open: boolean;
    disabled: boolean;
    tag: string;
  } = await page.evaluate(`({
      text: ${problem}.textContent,
      role: ${problem}.getAttribute("role"),
      open: ${DIALOG}.open,
      disabled: ${DIALOG}.querySelector("button[type=submit]").disabled,
      tag: document.querySelector("main").firstElementChild.localName,
    })`);
  assert.deepEqual(shown, {
    text: "Service Unavailable",
    role: "alert",
    open: true,
    disabled: false,
    tag: "app-item",
  });
  assert.equal(asked(), 1);
});

test("Escape closes the dialog and focus returns to the glyph", async (t) => {
  const app = await serve(t);
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  await openDialog(page);
  await press(page, "Escape");
  await until(page, `!${DIALOG}.open`);
  await until(page, `document.activeElement === document.querySelector("${GLYPH}")`).catch(
    () => undefined,
  );
  assert.ok(await page.evaluate(`document.activeElement === document.querySelector("${GLYPH}")`));
  assert.equal(
    await page.evaluate(`document.querySelector("main").firstElementChild.localName`),
    "app-item",
  );
});

for (const width of [390, 1280]) {
  test(`at ${width}px a name past 120 characters wraps over Delete, which never moves, and fits the open dialog`, async (t) => {
    const app = await serve(t, { items: [LONG_NAMED] });
    const page = await open(app, itemPath(SHARE, LONG_NAMED), t, width);
    await until(page, `window.headSeen.at(-1)?.name === ${JSON.stringify(LONG_NAMED.item.name)}`);
    const seen: HeadSample[] = await page.evaluate("window.headSeen");
    for (const sample of seen) {
      assert.deepEqual(sample.button, seen[0].button, "the glyph never moves");
      assert.ok(sample.heading[1] <= sample.button[0], "the name over the action");
      assert.ok(
        sample.sideways.every((by) => by <= 0),
        `nothing sideways: ${sample.sideways}`,
      );
    }
    const last = seen.at(-1)!;
    assert.ok(
      last.heading[1] - last.heading[0] > (last.button[1] - last.button[0]) * 2,
      "the name wraps",
    );
    assert.ok(LONG_NAMED.item.name.length > 120);

    await openDialog(page);
    const fits: { wide: string[]; inside: boolean } = await page.evaluate(`(() => {
      const dialog = ${DIALOG};
      const box = dialog.getBoundingClientRect();
      return {
        wide: [dialog, ...dialog.querySelectorAll("*")]
          .filter((element) => {
            const rect = element.getBoundingClientRect();
            return rect.width > 0 && (rect.left < box.left - 1 || rect.right > box.right + 1);
          })
          .map((element) => element.localName + (element.className ? "." + element.className : "")),
        inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
      };
    })()`);
    assert.deepEqual(fits.wide, [], "nothing in the dialog is wider than its box");
    assert.ok(fits.inside, "the dialog inside the viewport");
  });
}

test("a delete answered after the person has gone to Signals leaves them there", async (t) => {
  const held = Promise.withResolvers<void>();
  let deletes = 0;
  const app = await serve(t, {
    filing: (method) => {
      if (method !== "DELETE") return undefined;
      deletes += 1;
      return { hold: held.promise };
    },
  });
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  await openDialog(page);
  await click(page, "dialog#item-delete button[type=submit]");
  while (deletes === 0) await new Promise((resolve) => setTimeout(resolve, 10));
  await press(page, "Escape");
  await until(page, `!${DIALOG}.open`);
  await press(page, "f");
  await mounted(page, "app-signals");
  const answered = `performance.getEntriesByType("resource")
    .filter(({ name }) => name.endsWith("/items/${ITEMS.plan.item.id}")).length`;
  const before: number = await page.evaluate(answered);
  held.resolve();
  await until(page, `${answered} > ${before}`);
  await page.evaluate("new Promise((done) => requestAnimationFrame(() => setTimeout(done)))");
  await mounted(page, "app-signals");
  assert.equal(await page.evaluate("location.pathname"), `${app.base}signals`);
});
