// What stands on the screen is what the address names, in the built client over the fixture API.
// While the path of the context a navigation goes to is read, the pane is empty: the view before it
// is gone with what it listens for, a line says the context is being read once that takes a while,
// and the side pane's actions and the header's search are the new context's. Then the view is drawn
// whole; Back before that draws the view that was left again. A context whose path the page has
// met, in its tree, in the list of all chats, or as it was renamed, is drawn with no empty frame.
// A dialog left open over Back acts on the context it named, leaves the view under it alone, and
// says so when its context is gone; an item's closes. A chat made once the person has gone
// elsewhere doesn't take them back to it, nor does a context.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import {
  API,
  CHATS,
  CONTEXTS,
  DEEP_CONTEXTS,
  DEEP_FIXTURE,
  ITEMS,
  LONG_TALK,
  manyChats,
} from "./support/api.ts";
import type { FixtureOptions, Sending } from "./support/api.ts";
import { clickAt, mounted, openWith, press } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

const HERE = CONTEXTS.psyops;
const THERE = DEEP_CONTEXTS.findings;
const THERE_PATH = Object.values(DEEP_CONTEXTS).reduce(
  (path, { name }) => `${path}/${name}`,
  "tour",
);
const TALK = LONG_TALK.session.id;
const TALK_THERE = "e0000000-0000-4000-8000-00000000000b";
const ASKING = CHATS.asking;

const FIXTURE: FixtureOptions = {
  ...DEEP_FIXTURE,
  chats: [
    ...(manyChats(THERE).chats ?? []),
    ASKING,
    LONG_TALK,
    {
      ...structuredClone(LONG_TALK),
      session: { ...LONG_TALK.session, id: TALK_THERE, context_id: THERE.id },
    },
  ],
};

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

interface Case {
  after(fn: () => Promise<void>): void;
}

interface Opened {
  page: Page;
  app: Served;
}

const WATCH = `{
  const read = window.fetch;
  const named = new Promise((resolve) => (window.nameIt = resolve));
  window.changes = [];
  window.fetch = async (...request) => {
    const { pathname } = new URL(request[0]?.url ?? request[0], location.href);
    const method = request[1]?.method ?? request[0]?.method ?? "GET";
    if (method !== "GET") changes.push(method + " " + pathname.split("/api/")[1]);
    if (window.isHeld && pathname.endsWith("${THERE.id}/path")) await named;
    return read(...request);
  };
}`;

async function open(t: Case, path: string, more: FixtureOptions = {}): Promise<Opened> {
  const app = await serveBuild({ fixture: { ...FIXTURE, ...more } });
  t.after(() => app.stop());
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.cdp("Page.enable");
    await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: WATCH });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await until(page, `document.querySelector("main .context-tabs, main .chats-title")`);
  await until(page, `!${ACTION("create")}.disabled`);
  return { page, app };
}

const goes = (page: Page, path: string): Promise<unknown> =>
  page.evaluate(`navigation.navigate(new URL(${JSON.stringify(path)}, document.baseURI).href)
    .committed.then(() => undefined)`);

const leaves = async (page: Page, path: string): Promise<void> => {
  await page.evaluate("window.isHeld = true");
  await goes(page, path);
};

const changes = (page: Page): Promise<string[]> => page.evaluate("window.changes");

const ACTION = (action: string) => `document.querySelector('sl-drawer [data-action="${action}"]')`;
const VIEW = `document.querySelector("main").firstElementChild`;
const PATH = `document.querySelector("main sl-context-path")`;
const SIDE = `document.querySelector("sl-drawer .context-selected sl-context-path")`;
const COMPOSER = `document.querySelector("main sl-composer")`;
const DIALOG = (action: string) => `document.querySelector("dialog#context-${action}")`;
const SUBMIT = (action: string) => `${DIALOG(action)}.querySelector("[type=submit]")`;

async function types(page: Page, text: string): Promise<void> {
  await until(page, `${COMPOSER} && !${COMPOSER}.disabled`);
  await page.evaluate(`${COMPOSER}.updateComplete.then(() => ${COMPOSER}.focus())`);
  await page.cdp("Input.insertText", { text });
  await until(page, `${COMPOSER}.value === ${JSON.stringify(text)}`);
}

async function drawnThere(page: Page, tag: string): Promise<void> {
  await page.evaluate("nameIt()");
  await mounted(page, tag);
  await until(page, `!${ACTION("rename")}.disabled`);
  assert.deepEqual(await page.evaluate(`[${PATH}.text, ${SIDE}.text]`), [THERE_PATH, THERE_PATH]);
}

test("while the next context's path is read, the pane is empty, then says so, and the side pane acts on neither", async (t) => {
  const { page } = await open(t, `contexts/${HERE.id}`);
  await page.evaluate(`{
    let since;
    window.isEmptyAtOnce = undefined;
    navigation.addEventListener("currententrychange", () => {
      since = performance.now();
      isEmptyAtOnce = ${VIEW} === null;
    });
    new MutationObserver(() => {
      if (${VIEW}?.getAttribute("role") === "status") window.saidAfter ??= performance.now() - since;
    }).observe(document.querySelector("main"), { childList: true });
  }`);
  await leaves(page, `contexts/${THERE.id}`);
  assert.equal(await page.evaluate("isEmptyAtOnce"), true);
  assert.deepEqual(
    await page.evaluate(
      `[${ACTION("create")}, ${ACTION("rename")}, ${ACTION("move")}, ${ACTION("delete")}, ${ACTION("rules")}].map(({ disabled }) => disabled)`,
    ),
    [true, true, true, true, true],
  );
  assert.equal(
    await page.evaluate(`document.querySelector("sl-drawer sl-context-tree").selected`),
    THERE.id,
  );
  await until(page, "window.saidAfter !== undefined");
  assert.ok(Number(await page.evaluate("saidAfter")) >= 290);
  assert.equal(await page.evaluate(`${VIEW}.textContent`), "Reading the context…");
  assert.deepEqual(await changes(page), []);
  await drawnThere(page, "app-context");
});

test("a message to a sub-agent, sent as its chat is left, goes to no one", async (t) => {
  const [agent] = ASKING.children ?? [];
  const { page } = await open(
    t,
    `contexts/${ASKING.session.context_id}/chat/${ASKING.session.id}?agent=${agent.id}`,
  );
  await types(page, "For the sub-agent");
  await leaves(page, `contexts/${THERE.id}`);
  await press(page, "Enter");
  await page.evaluate("new Promise((resolve) => setTimeout(resolve, 200))");
  assert.deepEqual(await changes(page), []);
  await drawnThere(page, "app-context");
});

test("a chat left for a turn of another neither scrolls to it nor takes it from the address", async (t) => {
  const { page } = await open(t, `contexts/${HERE.id}/chat/${TALK}`);
  await types(page, "To the chat left");
  const turn = `contexts/${THERE.id}/chat/${TALK_THERE}?turn=5`;
  await page.evaluate(`void (window.old = document.querySelector("main sl-chat-thread"))`);
  await leaves(page, turn);
  assert.equal(await page.evaluate("old.isConnected"), false);
  await press(page, "Enter");
  await page.evaluate("new Promise((resolve) => setTimeout(resolve, 200))");
  assert.deepEqual(await changes(page), []);
  assert.equal(await page.evaluate("location.search"), "?turn=5");
  await drawnThere(page, "app-session");
  assert.equal(await page.evaluate("location.search"), "?turn=5");
});

test("a search sent from the header as a search is left looks in the context gone to", async (t) => {
  const { page } = await open(t, `contexts/${HERE.id}/search?q=ghost`);
  await leaves(page, `contexts/${THERE.id}`);
  assert.equal(
    await page.evaluate(`document.querySelector("body > header [type=search]").value`),
    "",
  );
  await page.evaluate(`document.querySelector("body > header [type=search]").focus()`);
  await page.cdp("Input.insertText", { text: "tapes" });
  await press(page, "Enter");
  await until(page, `location.pathname.endsWith("contexts/${THERE.id}/search")`);
  assert.equal(await page.evaluate("location.search"), "?q=tapes");
  await drawnThere(page, "app-search");
});

test("Back before the next view is drawn draws the view that was left again", async (t) => {
  const { page } = await open(t, `contexts/${HERE.id}/chat/${TALK}`);
  await until(page, `${COMPOSER} && !${COMPOSER}.disabled`);
  await leaves(page, `contexts/${THERE.id}`);
  assert.equal(await page.evaluate(`document.querySelector("main app-session")`), null);
  await page.evaluate("void history.back()");
  await until(page, `location.pathname.endsWith("${TALK}")`);
  await mounted(page, "app-session");
  await until(page, `!${ACTION("rename")}.disabled && ${COMPOSER} && !${COMPOSER}.disabled`);
  assert.deepEqual(await page.evaluate(`[${PATH}.text, ${SIDE}.text]`), [
    "share/psyops",
    "share/psyops",
  ]);
  await page.evaluate("nameIt()");
  await page.evaluate("new Promise((resolve) => setTimeout(resolve, 200))");
  await mounted(page, "app-session");
});

const FRAMES = `{
  window.empty = 0;
  const look = () => {
    if (!document.querySelector("main .context-tabs, main .chats-title")) empty += 1;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}`;

test("a context met in the list of all chats, and its views, are drawn with no empty frame while its path is read", async (t) => {
  const { page } = await open(t, "chats");
  const row = `[...document.querySelector("main sl-chat-list").querySelectorAll(".row-main")]
    .find((row) => row.textContent.includes("Many 1"))`;
  await until(page, `${row} !== undefined`);
  await page.evaluate("new Promise((resolve) => setTimeout(resolve, 500))");
  await page.evaluate(`window.isHeld = true; ${FRAMES}`);
  await clickAt(page, row);
  await mounted(page, "app-session");
  assert.equal(await page.evaluate(`${PATH}.text`), THERE_PATH);
  for (const [at, tag] of [
    [2, "app-chat"],
    [1, "app-context"],
    [2, "app-chat"],
  ] as const) {
    await clickAt(page, `document.querySelector("main .context-tabs li:nth-child(${at}) a")`);
    await mounted(page, tag);
  }
  assert.equal(await page.evaluate("empty"), 0);
});

test("a context met in the tree, renamed there, is drawn at once under its new path, and those beneath it", async (t) => {
  const { page } = await open(t, `contexts/${DEEP_CONTEXTS.summary.id}`);
  const dialog = DIALOG("rename");
  await until(page, `document.querySelector("sl-drawer sl-context-tree").nodes.length > 0`);
  await clickAt(page, ACTION("rename"));
  await until(page, `${dialog}.open`);
  await page.evaluate(`${dialog}.querySelector("input").value = "renamed"`);
  await clickAt(page, SUBMIT("rename"));
  const path = THERE_PATH.split("/").toSpliced(-2, 1, "renamed").join("/");
  await until(
    page,
    `!${dialog}.open && ${PATH}.text === ${JSON.stringify(path.replace(/\/[^/]+$/, ""))}`,
  );
  const expand = `document.querySelector("sl-drawer sl-context-tree")`;
  await page.evaluate(
    `${expand}.dispatchEvent(new CustomEvent("expand", { detail: { id: "${DEEP_CONTEXTS.summary.id}" } }))`,
  );
  await until(page, `JSON.stringify(${expand}.nodes).includes("${THERE.id}")`);
  await page.evaluate("window.isHeld = true");
  await goes(page, `contexts/${THERE.id}`);
  await mounted(page, "app-context");
  assert.equal(await page.evaluate(`${PATH}.text`), path);
});

async function leftOpen(t: Case, action: string): Promise<Opened> {
  const opened = await open(t, `contexts/${THERE.id}`);
  const { page } = opened;
  await goes(page, `contexts/${HERE.id}`);
  await until(page, `${SIDE}.text === "share/psyops" && !${ACTION(action)}.disabled`);
  await clickAt(page, ACTION(action));
  await until(page, `${DIALOG(action)}.open`);
  await page.evaluate("void history.back()");
  await until(page, `location.pathname.endsWith("${THERE.id}")`);
  await mounted(page, "app-context");
  await until(
    page,
    `${SIDE}.text === ${JSON.stringify(THERE_PATH)} && !${ACTION(action)}.disabled`,
  );
  assert.equal(
    await page.evaluate(`${DIALOG(action)}.querySelector(".context-subject sl-context-path").text`),
    "share/psyops",
  );
  if (action === "create" || action === "rename") {
    await page.evaluate(`${DIALOG(action)}.querySelector("input[name=name]").value = "named-now"`);
  } else if (action === "move") {
    await page.evaluate(`${DIALOG(action)}.querySelector("sl-context-tree")
      .dispatchEvent(new CustomEvent("select", { detail: { id: "${CONTEXTS.tour.id}" } }))`);
  }
  await until(page, `!${SUBMIT(action)}.disabled`);
  return opened;
}

const SENDS: [string, string][] = [
  ["create", "POST contexts"],
  ["rename", `PUT contexts/${HERE.id}`],
  ["move", `POST contexts/${HERE.id}/move`],
  ["delete", `DELETE contexts/${HERE.id}`],
];

for (const [action, sends] of SENDS) {
  test(`${action}, left open over Back, acts on the context it names`, async (t) => {
    const { page, app } = await leftOpen(t, action);
    await clickAt(page, SUBMIT(action));
    await until(page, `!${DIALOG(action)}.open`);
    assert.deepEqual(await changes(page), [sends]);
    if (action === "create") {
      await until(page, `${PATH}?.text === "share/psyops/named-now"`);
      return;
    }
    await page.evaluate("new Promise((resolve) => setTimeout(resolve, 200))");
    assert.equal(await page.evaluate("location.pathname"), `${app.base}contexts/${THERE.id}`);
    await until(page, `!${ACTION("rename")}.disabled`);
    assert.deepEqual(await page.evaluate(`[${PATH}.text, ${SIDE}.text]`), [THERE_PATH, THERE_PATH]);
  });

  test(`${action}, left open over Back, says when the context it names is gone`, async (t) => {
    const { page, app } = await leftOpen(t, action);
    const gone = await fetch(`${app.origin}${API}contexts/${HERE.id}`, { method: "DELETE" });
    assert.equal(gone.status, 204);
    await clickAt(page, SUBMIT(action));
    await until(
      page,
      `${DIALOG(action)}.querySelector("form").textContent.includes("This context is gone")`,
    );
    assert.equal(await page.evaluate(`${DIALOG(action)}.open`), true);
    assert.equal(await page.evaluate(`${PATH}.text`), THERE_PATH);
  });
}

test("Tool rules, left open over Back, adds to the context it names", async (t) => {
  const { page } = await leftOpen(t, "rules");
  await clickAt(page, SUBMIT("rules"));
  await until(page, "window.changes.length > 0");
  assert.deepEqual(await changes(page), [`POST contexts/${HERE.id}/rules`]);
});

test("a rename left open while the next context's path is read leaves that context its path", async (t) => {
  const { page } = await open(t, `contexts/${HERE.id}`);
  await clickAt(page, ACTION("rename"));
  await until(page, `${DIALOG("rename")}.open`);
  await page.evaluate(`${DIALOG("rename")}.querySelector("input").value = "named-now"`);
  await leaves(page, `contexts/${THERE.id}`);
  await clickAt(page, SUBMIT("rename"));
  await until(page, `!${DIALOG("rename")}.open`);
  assert.deepEqual(await changes(page), [`PUT contexts/${HERE.id}`]);
  await drawnThere(page, "app-context");
});

test("a context made after the person has gone elsewhere doesn't take them to it", async (t) => {
  const { page, app } = await open(t, `contexts/${HERE.id}`);
  await clickAt(page, ACTION("create"));
  await until(page, `${DIALOG("create")}.open`);
  await page.evaluate(`${DIALOG("create")}.querySelector("input[name=name]").value = "named-now"`);
  await page.evaluate(`{
    const send = window.fetch;
    const made = new Promise((resolve) => (window.makeIt = resolve));
    window.fetch = async (...request) => {
      const answer = await send(...request);
      if ((request[1]?.method ?? request[0]?.method) === "POST") await made;
      return answer;
    };
  }`);
  await clickAt(page, SUBMIT("create"));
  await until(page, "window.changes.length === 1");
  await goes(page, `contexts/${CONTEXTS.tour.id}`);
  await mounted(page, "app-context");
  await page.evaluate("makeIt()");
  await until(page, `!${DIALOG("create")}.open`);
  await page.evaluate("new Promise((resolve) => setTimeout(resolve, 200))");
  assert.equal(await page.evaluate("location.pathname"), `${app.base}contexts/${CONTEXTS.tour.id}`);
});

test("an item's Delete closes as its view goes, so it never deletes another", async (t) => {
  const { page } = await open(t, `contexts/${CONTEXTS.share.id}/items/${ITEMS.plan.item.id}`);
  const button = `document.querySelector("main .action-bar-actions > [data-action=delete]")`;
  await until(page, `${button} && !${button}.ariaDisabled`);
  await goes(page, `contexts/${CONTEXTS.share.id}/items/${ITEMS.tape1.item.id}`);
  await until(
    page,
    `document.querySelector("main h2")?.textContent === "${ITEMS.tape1.item.name}"`,
  );
  await until(page, `${button} && !${button}.ariaDisabled`);
  await clickAt(page, button);
  const dialog = `document.querySelector("dialog#item-delete")`;
  await until(page, `${dialog}.open`);
  await page.evaluate("void history.back()");
  await until(page, `document.querySelector("main h2")?.textContent === "${ITEMS.plan.item.name}"`);
  assert.equal(await page.evaluate(`${dialog}.open`), false);
});

test("a chat made after the person has gone elsewhere doesn't take them back, and is in the list", async (t) => {
  let make = () => {};
  const hold = new Promise<void>((resolve) => (make = resolve));
  const sending: Sending = (request) => (request === "create" ? { hold } : undefined);
  const { page, app } = await open(t, `contexts/${HERE.id}/chat`, { sending });
  await types(page, "Said and left");
  await press(page, "Enter");
  await until(page, "window.changes.length === 1");
  const elsewhere = `contexts/${CONTEXTS.tour.id}`;
  await goes(page, elsewhere);
  await mounted(page, "app-context");
  make();
  await until(page, "window.changes.length === 2");
  assert.deepEqual((await changes(page))[0], `POST contexts/${HERE.id}/sessions`);
  await page.evaluate("new Promise((resolve) => setTimeout(resolve, 300))");
  assert.equal(await page.evaluate("location.pathname"), `${app.base}${elsewhere}`);
  await mounted(page, "app-context");
  await goes(page, "chats");
  await until(
    page,
    `document.querySelector("main sl-chat-list")?.textContent.includes("Said and left")`,
  );
});
