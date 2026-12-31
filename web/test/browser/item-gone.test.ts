// An item that is deleted elsewhere, over the fixture API's delete and its event relay. The person
// stays: the content's place says that the file is gone and has the way to its context, a sound
// stops, the details close, and the actions say why they can't be used. It is told by the item's
// events as it happens, with the item-delete dialog open too, and, when they aren't heard, by the
// read as the person comes back to it, by Download, Delete, Process again, and Try again. An item
// deleted from its own view leads to its context as ever, and isn't told as gone, though its event
// comes first. A place where this page never read an item says that nothing is there. An item whose
// context was deleted stays as it is, with a line that says so and the way to the root, which is
// then an item's that is gone as well; one under a context that never was here is a place where
// nothing is.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { SETTLED, launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { API, CONTEXTS, ITEMS, PICTURE } from "./support/api.ts";
import type { FixtureOptions, Placed } from "./support/api.ts";
import { click, clickAt, mounted, press } from "./support/app.ts";
import { openIn, settled } from "./support/arranged.ts";
import type { Case } from "./support/arranged.ts";
import { serveBuild } from "./support/build.ts";

const INTELLIGENCE = CONTEXTS.intelligence.id;
const PSYOPS = CONTEXTS.psyops.id;

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const NOTE = `document.querySelector("main .view-gone")`;
const VIEWER = `document.querySelector("main .item-content")`;
const DIALOG = `document.querySelector("dialog#item-delete")`;

const action = (id: string) => `main .action-bar-actions > [data-action=${id}]`;

async function open(
  t: Case,
  context: string,
  { item }: Placed,
  fixture: FixtureOptions = {},
  { width = 1280, script = "" } = {},
): Promise<Page> {
  const app = await serveBuild({ fixture });
  t.after(() => app.stop());
  const path = `contexts/${context}/items/${item.id}`;
  const page = await openIn(t, browser, app, path, { width, script, layout: "standard" });
  await settled(page);
  await until(page, `${VIEWER}?.state === "ready"`);
  return page;
}

const deletes = (page: Page, { item }: Placed): Promise<number> =>
  page.evaluate(
    `fetch("${API}items/${item.id}", { method: "DELETE" }).then(({ status }) => status)`,
  );

const GONE = { says: "This file is gone: it was deleted.", why: "The file was deleted." };
const MISSING = {
  says: "Nothing is at this place. It may have been deleted.",
  why: "Nothing is at this place.",
};

const goes = (page: Page, context: string, id: string): Promise<unknown> =>
  page.evaluate(`navigation.navigate(
    new URL("contexts/${context}/items/${id}", document.baseURI).href)
    .finished.then(() => undefined)`);

const TO_CONTEXT = "Open its context";
const TO_ROOT = "Go to the root context";

async function isGone(
  page: Page,
  name: string,
  { says, why } = GONE,
  way = TO_CONTEXT,
): Promise<void> {
  await until(page, NOTE);
  const told: Record<string, unknown> = await page.evaluate(`({
    says: ${NOTE}.innerText.split("\\n").filter(Boolean),
    role: ${NOTE}.querySelector("p").getAttribute("role"),
    name: document.querySelector("main h2").textContent,
    rest: [".item-content", ".item-origin", ".item-reading", ".item-waiting", ".item-lost"]
      .filter((part) => document.querySelector("main " + part)),
    details: [...document.querySelectorAll("main .item-details")]
      .some((details) => details.checkVisibility()),
    dialog: ${DIALOG}.open,
    actions: [...document.querySelectorAll("main .action-bar-actions > [data-action]")]
      .map((button) => [button.ariaDisabled, button.getAttribute("aria-description")].join(" ")),
  })`);
  assert.deepEqual(told, {
    says: [says, way],
    role: "alert",
    name,
    rest: [],
    details: false,
    dialog: false,
    actions: Array(3).fill(`true ${why}`),
  });
}

const silentFirst = (context: string): string => `{
  const read = window.fetch;
  window.fetch = (...request) => {
    const url = String(request[0]?.url ?? request[0]);
    const isDrawn = document.querySelector("main > app-item") !== null;
    if (isDrawn || !url.includes("${context}/path")) return read(...request);
    const signal = request[1]?.signal ?? request[0].signal;
    return new Promise((_, refuse) =>
      signal.addEventListener("abort", () => refuse(signal.reason)));
  };
}`;

const noting = `{
  const read = window.fetch;
  window.fetch = async (...request) => {
    const response = await read(...request);
    if (!String(request[0]?.url ?? request[0]).includes("/events?item=")) return response;
    const [body, copy] = response.body.tee();
    void (async () => {
      let heard = "";
      for await (const piece of copy.pipeThrough(new TextDecoderStream())) {
        heard += piece;
        window.isDeletionHeard = heard.includes("mikoshi.item.deleted");
      }
    })().catch(() => {});
    return new Response(body, response);
  };
}`;

describe("told by its events", () => {
  test("a sound stops, and the way leads to the context", async (t) => {
    const page = await open(t, PSYOPS, ITEMS.tape1);
    await page.evaluate(`window.sound = ${VIEWER}.shadowRoot.querySelector("audio")`);
    await page.cdp("Runtime.evaluate", {
      expression: "window.sound.loop = true; void window.sound.play()",
      userGesture: true,
    });
    await until(page, "window.sound.currentTime > 0");
    assert.equal(await deletes(page, ITEMS.tape1), 204);
    await isGone(page, ITEMS.tape1.item.name);
    assert.equal(
      await page.evaluate("document.activeElement === document.body"),
      true,
      "a page with no focus is left without one",
    );
    await until(page, "window.sound.paused");
    await press(page, "i");
    await page.evaluate(SETTLED);
    await isGone(page, ITEMS.tape1.item.name);
    await clickAt(page, `${NOTE}.querySelector("a")`);
    await mounted(page, "app-context");
    assert.equal(await page.evaluate(`location.pathname.endsWith("${PSYOPS}")`), true);
  });

  for (const width of [390, 1280]) {
    test(`at ${width}px the details close, and the focus isn't lost`, async (t) => {
      const page = await open(t, INTELLIGENCE, ITEMS.plan, {}, { width });
      await press(page, "i");
      await click(page, "#item-tab-events");
      await deletes(page, ITEMS.plan);
      await isGone(page, ITEMS.plan.item.name);
      await until(page, `document.activeElement === ${NOTE}`);
    });
  }

  test("with the item-delete dialog open, the dialog closes", async (t) => {
    const page = await open(t, INTELLIGENCE, ITEMS.plan);
    await click(page, action("delete"));
    await until(page, `${DIALOG}.matches(":modal")`);
    await deletes(page, ITEMS.plan);
    await isGone(page, ITEMS.plan.item.name);
  });

  test("deleted from its own view, it isn't told as gone, though the event comes first", async (t) => {
    const page = await open(t, INTELLIGENCE, ITEMS.plan, {}, { script: noting });
    const answered = new Promise<{ requestId: string }>((resolve) =>
      page.on("Fetch.requestPaused", resolve),
    );
    await page.cdp("Fetch.enable", {
      patterns: [{ urlPattern: `*/items/${ITEMS.plan.item.id}`, requestStage: "Response" }],
    });
    await page.evaluate(`{
      window.toldGone = false;
      new MutationObserver(() => (window.toldGone ||= ${NOTE} !== null))
        .observe(document.querySelector("main"), { childList: true, subtree: true });
    }`);
    await click(page, action("delete"));
    await click(page, "dialog#item-delete button[type=submit]");
    const { requestId } = await answered;
    await until(page, "window.isDeletionHeard");
    await page.evaluate(SETTLED);
    await page.cdp("Fetch.continueRequest", { requestId });
    await mounted(page, "app-context");
    assert.equal(await page.evaluate("window.toldGone"), false);
  });
});

describe("when its events aren't heard", () => {
  const down = new AbortController();
  down.abort();
  const deaf: FixtureOptions = { hearing: () => down.signal };
  const silent = `{
    const read = window.fetch;
    window.fetch = (...request) =>
      String(request[0]?.url ?? request[0]).includes("/events?item=")
        ? new Promise(() => {})
        : read(...request);
  }`;
  const AGAIN = `document.querySelectorAll("main .item-reading button")[1]`;
  const { name } = ITEMS.plan.item;

  for (const [how, act] of [
    ["Download", (page: Page) => click(page, action("download"))],
    [
      "Delete",
      async (page: Page) => {
        await click(page, action("delete"));
        await click(page, "dialog#item-delete button[type=submit]");
      },
    ],
    ["Process again", (page: Page) => clickAt(page, AGAIN)],
  ] as const) {
    test(`${how} tells`, async (t) => {
      const page = await open(t, INTELLIGENCE, ITEMS.plan, {}, { script: silent });
      await deletes(page, ITEMS.plan);
      assert.equal(await page.evaluate(NOTE), null);
      await act(page);
      await isGone(page, name);
    });
  }

  test("their loss tells", async (t) => {
    const page = await open(t, INTELLIGENCE, ITEMS.plan, deaf);
    await deletes(page, ITEMS.plan);
    await until(page, NOTE, 15000);
    await isGone(page, name);
  });

  test("Try again tells", async (t) => {
    const page = await open(t, INTELLIGENCE, ITEMS.plan, deaf);
    await press(page, "i");
    await click(page, "#item-tab-events");
    const again = `document.querySelector("main .item-trouble button")`;
    await until(page, `${again}.checkVisibility()`, 15000);
    await deletes(page, ITEMS.plan);
    await clickAt(page, again);
    await isGone(page, name);
  });

  test("come back to after it was deleted, its read tells", async (t) => {
    const page = await open(t, INTELLIGENCE, ITEMS.plan, deaf);
    await goes(page, INTELLIGENCE, ITEMS.contact.item.id);
    await until(page, `${VIEWER}?.state === "ready"`);
    await deletes(page, ITEMS.plan);
    await page.evaluate("history.back()");
    await isGone(page, "Item");
  });
});

test("a place where nothing is, as it is opened, says that alone, with the way to its context", async (t) => {
  const page = await open(t, INTELLIGENCE, ITEMS.contact);
  await deletes(page, ITEMS.plan);
  for (const id of [ITEMS.plan.item.id, "019adf00-0000-7000-8000-00000000ffff"]) {
    await goes(page, PSYOPS, id);
    await isGone(page, "Item", MISSING);
  }
  await clickAt(page, `${NOTE}.querySelector("a")`);
  await mounted(page, "app-context");
  assert.equal(await page.evaluate(`location.pathname.endsWith("${PSYOPS}")`), true);
});

describe("its context deleted elsewhere", () => {
  const LOST = `document.querySelector("main .item-lost")`;

  test("the item stays, and a line says so, with the way to the root", async (t) => {
    const page = await open(t, PSYOPS, ITEMS.tape1);
    const name = ITEMS.tape1.item.name;
    await page.evaluate(`void (window.drawn = ${VIEWER})`);
    await page.evaluate(`fetch("${API}contexts/${PSYOPS}", { method: "DELETE" }).then(() => {})`);
    await press(page, "i");
    await until(page, `${LOST} !== null`);
    assert.deepEqual(
      await page.evaluate(`({
        says: ${LOST}.innerText.split("\\n").filter(Boolean),
        role: ${LOST}.role,
        name: document.querySelector("main h2").textContent,
        isDrawn: window.drawn === ${VIEWER} && ${VIEWER}.state,
        refused: document.querySelectorAll("main .action-bar [aria-disabled=true]").length,
      })`),
      {
        says: ["This context is gone: it was deleted.", TO_ROOT],
        role: "alert",
        name,
        isDrawn: "ready",
        refused: 0,
      },
    );
    await deletes(page, ITEMS.tape1);
    await isGone(page, name, GONE, TO_ROOT);
    await clickAt(page, `${NOTE}.querySelector("a")`);
    await mounted(page, "app-context");
    assert.equal(await page.evaluate("document.baseURI === location.href"), true);
  });

  test("a context that never was, told late, makes it a place where nothing is", async (t) => {
    const ghost = "019adf00-0000-7000-8000-00000000fffe";
    const placed: Placed = { ...PICTURE, contexts: [ghost] };
    const app = await serveBuild({ fixture: { items: [placed] } });
    t.after(() => app.stop());
    const path = `contexts/${ghost}/items/${placed.item.id}`;
    const page = await openIn(t, browser, app, path, { script: silentFirst(ghost) });
    await mounted(page, "app-item");
    await isGone(page, "Item", MISSING, TO_ROOT);
  });
});
