// The list of all chats at its own address. T opens it from any screen, and so does "All chats" in
// a context's Chat tab, but in a text field T is a letter. Its rows are the chats of every context,
// the latest active first, each its name or "Chat of" and its time, "Waiting for you" where a
// decision waits, its context's path, and when it was last active; More chats adds a page and the
// focus goes on to the first chat added. The field finds chats by name and context as a person
// types, with what was said in them beneath (said.test.ts), a context chosen in a dialog narrows
// the list to it and those beneath it, and both are in the address, so a reload and Back keep them.
// Reading, unreadable, more unreadable, empty, and nothing found each say so in the list with the
// next step. The arrows go between the field and the rows. The list held by the side pane shows
// what it is given and tells what was pressed, going nowhere. By keyboard alone, at both widths, a
// chat is found, renamed, and deleted. At 390px and 1280px, light and dark, a hundred rows, a name
// of 200 characters, and a path six deep scroll inside the list, nothing sideways, and nothing over
// the rows moves as they arrive.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import {
  ALL_SESSIONS_PAGE,
  API,
  CHATS,
  CONTEXTS,
  DEEP_CONTEXTS,
  DEEP_FIXTURE,
  manyChats,
  problem,
} from "./support/api.ts";
import type { Answer, FixtureOptions } from "./support/api.ts";
import { click, clickAt, mounted, openWith, press, reload, route } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

interface Case {
  after(fn: () => Promise<void>): void;
}

const LIST = `document.querySelector("main sl-chat-list")`;
const FIELD = `${LIST}.querySelector("input")`;
const ROWS = `[...${LIST}.querySelectorAll('[data-half="chats"] .row-main')]`;
const FOCUSED = `document.activeElement`;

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

async function serve(t: Case, fixture: FixtureOptions): Promise<Served> {
  const served = await serveBuild({ fixture });
  t.after(() => served.stop());
  return served;
}

async function open(
  t: Case,
  path = "chats",
  {
    served = app,
    width = 1280,
    scheme = "light",
  }: { served?: Served; width?: number; scheme?: string } = {},
): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: scheme }],
    });
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  });
  t.after(() => page.close());
  await page.goto(`${served.origin}${served.base}${path}`);
  return page;
}

const type = (page: Page, text: string) => page.cdp("Input.insertText", { text });

const names = (page: Page): Promise<string[]> =>
  page.evaluate(`${ROWS}.map((row) => row.querySelector(".row-name").textContent)`);

const listed = (page: Page, expected: string[]) =>
  until(
    page,
    `JSON.stringify(${LIST} && ${ROWS}.map((row) => row.querySelector(".row-name").textContent)) ===
      ${JSON.stringify(JSON.stringify(expected))}`,
  );

const says = (page: Page, text: string) =>
  until(
    page,
    `${LIST}?.querySelector(".chat-list-region").innerText.replace(/\\s+/g, " ").includes(${JSON.stringify(text)})`,
  );

const button = (word: string) =>
  `[...${LIST}.querySelectorAll(".chat-list-region button")].find((it) => it.textContent.trim() === ${JSON.stringify(word)})`;

const TAPES = "What do the ghost tapes say?";
const SIGNALS = "Which signals moved this week?";
const BRIEF = "Brief the tapes and sweep the signals.";

const unnamed = (page: Page, at: string): Promise<string> =>
  page.evaluate(`"Chat of " + new Date(${JSON.stringify(at)}).toLocaleString(undefined,
    { dateStyle: "medium", timeStyle: "short" })`);

async function firstPage(page: Page): Promise<string[]> {
  return [
    await unnamed(page, CHATS.latest.session.created_at),
    BRIEF,
    SIGNALS,
    await unnamed(page, CHATS.quiet.session.created_at),
  ];
}

describe("the way to it", () => {
  for (const [name, path, tag] of [
    ["the root context", "", "app-context"],
    ["a chat", `contexts/${CONTEXTS.psyops.id}/chat/${CHATS.quiet.session.id}`, "app-session"],
    ["the signals", "signals", "app-signals"],
  ]) {
    test(`T opens it from ${name}`, async (t) => {
      const page = await open(t, path);
      await mounted(page, tag);
      await until(page, `document.querySelector("body > header [aria-keyshortcuts]")`);
      await until(
        page,
        `document.querySelector("sl-drawer .context-selected sl-context-path").matches(":state(named)")`,
      );
      await press(page, "t");
      await mounted(page, "app-chats");
      assert.deepEqual(await route(page), { path: `${app.base}chats`, tag: "app-chats" });
      await listed(page, await firstPage(page));
      assert.equal(await page.evaluate(`${FOCUSED}.textContent`), "All chats");
    });
  }

  test("All chats in a context's Chat tab opens it, and the Context tab has no such link", async (t) => {
    const page = await open(t, `contexts/${CONTEXTS.psyops.id}`);
    await mounted(page, "app-context");
    assert.equal(await page.evaluate(`document.querySelector("main .context-chats")`), null);
    await click(page, "main .context-tabs li:last-child a");
    await mounted(page, "app-chat");
    await click(page, "main .context-chats a");
    await mounted(page, "app-chats");
    await listed(page, await firstPage(page));
  });

  test("in a text field T is a letter", async (t) => {
    const page = await open(t, `contexts/${CONTEXTS.psyops.id}/chat`);
    await mounted(page, "app-chat");
    await until(
      page,
      `document.querySelector("main sl-composer").shadowRoot?.querySelector("textarea")`,
    );
    const stays = async () => {
      await page.evaluate(`new Promise((done) => setTimeout(done, 150))`);
      assert.equal((await route(page)).tag, "app-chat");
    };
    for (const field of [".header-search input", "main sl-composer"]) {
      await page.evaluate(`document.querySelector(${JSON.stringify(field)}).focus()`);
      await press(page, "t");
      await stays();
      assert.equal(
        await page.evaluate(`document.querySelector(${JSON.stringify(field)}).value`),
        "t",
      );
    }
    const list = await open(t);
    await listed(list, await firstPage(list));
    await list.evaluate(`${FIELD}.focus()`);
    await press(list, "t");
    assert.equal(await list.evaluate(`${FIELD}.value`), "t");
    await until(list, `location.search === "?q=t"`);
  });
});

describe("its rows", () => {
  test("each has its name, whether it waits, its context's path, and the date", async (t) => {
    const page = await open(t);
    await listed(page, await firstPage(page));
    const rows: { status: string | null; path: string; when: string; at: string }[] =
      await page.evaluate(`${ROWS}.map((row) => ({
        status: row.querySelector(".row-status")?.textContent ?? null,
        path: row.querySelector("sl-context-path").shadowRoot.textContent,
        when: row.querySelector("time").textContent,
        at: row.querySelector("time").dateTime,
      }))`);
    assert.deepEqual(
      rows.map(({ status, path }) => [status, path]),
      [
        [null, "share/psyops"],
        [null, "share/intelligence"],
        ["Waiting for you", "share/intelligence"],
        [null, "share/psyops"],
      ],
    );
    assert.match(rows[1].when, /^Nov 2\d, 2026$/);
    assert.equal(rows[1].at, CHATS.reported.session.active_at);
  });

  test("a chat active today comes first and shows the time", async (t) => {
    const served = await serve(t, {});
    const sessions = `${served.origin}${API}contexts/${CONTEXTS.root.id}/sessions`;
    assert.equal((await fetch(sessions, { method: "POST" })).status, 201);
    const page = await open(t, "chats", { served });
    await until(page, `${LIST} && ${ROWS}.length === ${ALL_SESSIONS_PAGE}`);
    const [path, when]: string[] = await page.evaluate(`[
      ${ROWS}[0].querySelector("sl-context-path").shadowRoot.textContent,
      ${ROWS}[0].querySelector("time").textContent,
    ]`);
    assert.equal(path, "root");
    assert.match(when, /^\d{1,2}:\d\d\s[AP]M$/);
  });

  test("More chats adds a page, and the focus goes on to the first chat added", async (t) => {
    const page = await open(t);
    await listed(page, await firstPage(page));
    await page.evaluate(`${button("More chats")}.focus()`);
    await press(page, "Enter");
    await listed(page, [
      ...(await firstPage(page)),
      TAPES,
      await unnamed(page, CHATS.share.session.created_at),
    ]);
    assert.equal(await page.evaluate(`${FOCUSED} === ${ROWS}[${ALL_SESSIONS_PAGE}]`), true);
    assert.equal(await page.evaluate(`${button("More chats")} === undefined`), true);
  });

  test("a press opens the chat, in its own context", async (t) => {
    const page = await open(t);
    await listed(page, await firstPage(page));
    await clickAt(page, `${ROWS}[2]`);
    await mounted(page, "app-session");
    const { id, context_id } = CHATS.asking.session;
    assert.equal((await route(page)).path, `${app.base}contexts/${context_id}/chat/${id}`);
  });
});

describe("finding", () => {
  test("the field finds by name and context, and a reload and Back keep the words", async (t) => {
    const page = await open(t);
    await listed(page, await firstPage(page));
    await page.evaluate(`${FIELD}.focus()`);
    await type(page, "TAPES");
    await listed(page, [BRIEF, TAPES]);
    await type(page, " psyops");
    await listed(page, [TAPES]);
    await until(
      page,
      `${LIST}.querySelector('[role="status"]').textContent === "1 chat found by name or context"`,
    );
    assert.equal(
      await page.evaluate(`new URLSearchParams(location.search).get("q")`),
      "TAPES psyops",
    );
    await reload(page);
    await listed(page, [TAPES]);
    assert.equal(await page.evaluate(`${FIELD}.value`), "TAPES psyops");
    await page.evaluate(`${FIELD}.focus()`);
    await press(page, "Enter");
    await mounted(page, "app-session");
    await page.evaluate(`history.back()`);
    await mounted(page, "app-chats");
    await listed(page, [TAPES]);
    assert.equal(await page.evaluate(`${FIELD}.value`), "TAPES psyops");
  });

  test("Escape and the button in the field clear the words, the focus in the field", async (t) => {
    const page = await open(t, "chats?q=signals");
    await listed(page, [BRIEF, SIGNALS]);
    await page.evaluate(`${FIELD}.focus()`);
    await press(page, "Escape");
    await listed(page, await firstPage(page));
    assert.equal(await page.evaluate(`${FOCUSED} === ${FIELD}`), true);
    assert.equal(await page.evaluate(`location.search`), "");
    await type(page, "signals");
    await listed(page, [BRIEF, SIGNALS]);
    await click(page, "main .chat-list-clear");
    await listed(page, await firstPage(page));
    assert.equal(await page.evaluate(`${FOCUSED} === ${FIELD}`), true);
  });

  test("a context chosen narrows the list to it and those beneath it, and Back undoes it", async (t) => {
    const page = await open(t);
    const all = await firstPage(page);
    await listed(page, all);
    await click(page, "main .chat-list-context");
    await until(page, `document.querySelector("#chats-context").matches(":modal")`);
    const row = `[...document.querySelector("#chats-context sl-context-tree").shadowRoot
      .querySelectorAll('[role="treeitem"]')].find((it) =>
        it.querySelector(":scope > .row .name").textContent === "share")`;
    await until(page, `${row} !== undefined`);
    await until(
      page,
      `document.querySelector("#chats-context").contains(${FOCUSED}) &&
      ${FOCUSED}.localName === "sl-context-tree"`,
    );
    await press(page, "Escape");
    await until(page, `!document.querySelector("#chats-context").open`);
    assert.equal(await page.evaluate(`${FOCUSED}.className`), "chat-list-context");
    await click(page, "main .chat-list-context");
    await until(page, `${row} !== undefined && ${FOCUSED}.localName === "sl-context-tree"`);
    await clickAt(page, `${row}.querySelector(":scope > .row .name")`);
    await click(page, '#chats-context [type="submit"]');
    await until(
      page,
      `new URLSearchParams(location.search).get("context") === "${CONTEXTS.share.id}"`,
    );
    await listed(page, all);
    const within = `${LIST}.querySelector(".chat-list-context sl-context-path")?.shadowRoot.textContent`;
    assert.equal(await page.evaluate(within), "share");
    assert.equal(
      await page.evaluate(`${LIST}.querySelector('[role="status"]').textContent`),
      "6 chats found",
    );
    await page.evaluate(`history.back()`);
    await until(page, `${within} === undefined && ${ROWS}.length > 0`);
    await page.evaluate(`history.forward()`);
    await until(page, `${within} === "share" && ${ROWS}.length > 0`);
    await click(page, "main .chat-list-everywhere");
    await until(page, `${within} === undefined && location.search === ""`);
    assert.equal(await page.evaluate(`${FOCUSED} === ${FIELD}`), true);
  });

  test("the words and the context of an address narrow it together", async (t) => {
    const page = await open(t, `chats?q=tapes&context=${CONTEXTS.intelligence.id}`);
    await listed(page, [BRIEF]);
  });

  test("New chat opens the chat tab of the context that narrows the list, the cursor in its field", async (t) => {
    const page = await open(t, `chats?context=${CONTEXTS.intelligence.id}`);
    await listed(page, [BRIEF, SIGNALS]);
    await click(page, "main .chat-list-new");
    await mounted(page, "app-chat");
    assert.equal((await route(page)).path, `${app.base}contexts/${CONTEXTS.intelligence.id}/chat`);
    await until(page, `${FOCUSED}.localName === "sl-composer"`);
  });

  test("New chat from all contexts opens the selected context's chat tab", async (t) => {
    const page = await open(t, `contexts/${CONTEXTS.psyops.id}/chat`);
    await mounted(page, "app-chat");
    await click(page, "main .context-chats a");
    await listed(page, await firstPage(page));
    await click(page, "main .chat-list-new");
    await mounted(page, "app-chat");
    assert.equal((await route(page)).path, `${app.base}contexts/${CONTEXTS.psyops.id}/chat`);
  });
});

test("the arrows go from the field through the rows and back, one stop of Tab", async (t) => {
  const page = await open(t);
  await listed(page, await firstPage(page));
  const at = () => page.evaluate(`${ROWS}.indexOf(${FOCUSED})`);
  await page.evaluate(`${FIELD}.focus()`);
  await press(page, "ArrowDown");
  assert.equal(await at(), 0);
  await press(page, "ArrowDown");
  assert.equal(await at(), 1);
  assert.deepEqual(await page.evaluate(`${ROWS}.map((row) => row.tabIndex)`), [-1, 0, -1, -1]);
  await press(page, "End");
  assert.equal(await at(), 3);
  await press(page, "Home");
  assert.equal(await at(), 0);
  await press(page, "ArrowUp");
  assert.equal(await page.evaluate(`${FOCUSED} === ${FIELD}`), true);
});

test("held by the side pane, it shows what it is given and tells what was pressed, going nowhere", async (t) => {
  const page = await open(t);
  await listed(page, await firstPage(page));
  const held = `document.querySelector("sl-drawer > sl-chat-list")`;
  await page.evaluate(`(() => {
    globalThis.told = [];
    const list = document.createElement("sl-chat-list");
    for (const type of ["find", "open", "choose-context", "new-chat", "more"]) {
      list.addEventListener(type, (event) => globalThis.told.push([type, event.detail]));
    }
    Object.assign(list, {
      chats: [{ id: "one", name: "Held", waits: false, path: ["share"],
        active: "2026-12-01T08:00:00Z", when: "Dec 1, 2026" }],
      state: "ready",
      rest: "more",
    });
    document.querySelector("sl-drawer").append(list);
  })()`);
  await until(page, `${held}.querySelector(".row-main") !== null`);
  assert.equal(await page.evaluate(`${held}.querySelector(".row-name").textContent`), "Held");
  const before = await page.evaluate("[location.href, history.length]");
  await page.evaluate(`(() => {
    for (const part of [".row-main", ".chat-list-context", ".chat-list-new", ".chat-list-more"]) {
      ${held}.querySelector(part).click();
    }
    const field = ${held}.querySelector("input");
    field.value = "tapes";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  assert.deepEqual(await page.evaluate("globalThis.told"), [
    ["open", { id: "one" }],
    ["choose-context", null],
    ["new-chat", null],
    ["more", null],
    ["find", { words: "tapes" }],
  ]);
  assert.deepEqual(await page.evaluate("[location.href, history.length]"), before);
  assert.equal((await route(page)).tag, "app-chats");
  assert.deepEqual(await names(page), await firstPage(page), "the view's own list is as it was");
});

async function tabTo(page: Page, element: string): Promise<void> {
  for (let presses = 0; presses < 40; presses += 1) {
    if (await page.evaluate(`${FOCUSED} === (${element})`)) return;
    await press(page, "Tab");
  }
  throw new Error(`Tab never came to ${element}`);
}

for (const width of [390, 1280]) {
  test(`at ${width}px, by keyboard alone, a chat is found, renamed, and deleted`, async (t) => {
    const served = await serve(t, {});
    const page = await open(t, "", { served, width });
    await mounted(page, "app-context");
    await until(page, `document.querySelector("body > header [aria-keyshortcuts]")`);
    await press(page, "t");
    await mounted(page, "app-chats");
    await listed(page, await firstPage(page));
    await tabTo(page, FIELD);
    await type(page, "tapes psyops");
    await listed(page, [TAPES]);
    await press(page, "ArrowDown");
    assert.equal(await page.evaluate(`${FOCUSED} === ${ROWS}[0]`), true);
    await press(page, "Enter");
    await mounted(page, "app-session");
    const head = `document.querySelector("main .action-bar")`;
    await until(page, `document.querySelector("main sl-composer")?.disabled === false`);
    const act = async (name: string) => {
      const own = `${head}.querySelector('.action-bar-actions > [data-action="${name}"]')`;
      const inMenu = !(await page.evaluate(`${own}.checkVisibility()`));
      await tabTo(page, inMenu ? `${head}.querySelector(".action-more")` : own);
      await press(page, "Enter");
      if (inMenu) {
        await until(page, `${head}.querySelector(".action-menu").contains(${FOCUSED})`);
        await press(page, name === "delete" ? "End" : "Home");
        await press(page, "Enter");
      }
      await until(page, `document.querySelector("#chat-${name}").open`);
    };
    await act("rename");
    await until(page, `${FOCUSED}.matches("#chat-rename input")`);
    await type(page, "Both tapes");
    await press(page, "Enter");
    await until(page, `!document.querySelector("#chat-rename").open`);
    const heading = await page.evaluate(`${head}.querySelector("h2").textContent`);
    assert.match(String(heading), /Both tapes/);
    await act("delete");
    const sure = `document.querySelector("#chat-delete [type=submit]")`;
    await until(page, `!${sure}.disabled`);
    await tabTo(page, sure);
    await press(page, "Enter");
    await mounted(page, "app-chat");
    const { id, context_id } = CHATS.psyops.session;
    const gone = await fetch(`${served.origin}${API}contexts/${context_id}/sessions/${id}`);
    assert.equal(gone.status, 404);
  });
}

describe("in place of rows", () => {
  test("it says that it reads, then why it couldn't, and tries again", async (t) => {
    let refuse: (answer: Answer) => void = () => {};
    const held = new Promise<Answer>((resolve) => (refuse = resolve));
    let asked = 0;
    const served = await serve(t, { listing: () => (asked++ === 0 ? held : undefined) });
    const page = await open(t, "chats", { served });
    await says(page, "Reading the chats…");
    refuse(problem(503, "the database is unreachable"));
    await says(page, "Couldn't read the chats. Service Unavailable: the database is unreachable");
    await clickAt(page, button("Try again"));
    await listed(page, await firstPage(page));
    assert.equal(await page.evaluate(`${FOCUSED} === ${FIELD}`), true);
  });

  test("a page more that can't be read keeps the rows and the focus, and can be asked for again", async (t) => {
    let refusals = 1;
    const served = await serve(t, {
      listing: (query) =>
        query.has("cursor") && refusals-- > 0 ? problem(503, "unreachable") : undefined,
    });
    const page = await open(t, "chats", { served });
    const first = await firstPage(page);
    await listed(page, first);
    await page.evaluate(`${button("More chats")}.focus()`);
    await press(page, "Enter");
    await says(page, "Couldn't read more chats. Service Unavailable: unreachable");
    assert.deepEqual(await names(page), first);
    assert.equal(await page.evaluate(`${FOCUSED} === ${button("More chats")}`), true);
    await press(page, "Enter");
    await until(page, `${ROWS}.length === 6 && ${FOCUSED} === ${ROWS}[4]`);
  });

  test("nothing found says what was looked for and where, with the ways on", async (t) => {
    const page = await open(t, `chats?q=crane&context=${CONTEXTS.psyops.id}`);
    await says(page, "No chats found for “crane” in");
    await clickAt(page, button("Look in all contexts"));
    await until(page, `${button("Look in all contexts")} === undefined`);
    await says(page, "No chats found for “crane”.");
    await clickAt(page, button("Clear the words"));
    await listed(page, await firstPage(page));
  });

  test("a context without chats says so, and no chats at all says how to begin", async (t) => {
    const page = await open(t, `chats?context=${CONTEXTS.tour.id}`);
    await says(page, "nor beneath it.");
    await clickAt(page, button("Look in all contexts"));
    await listed(page, await firstPage(page));
    const served = await serve(t, {
      listing: () => ({ status: 200, body: { items: [], size: 4, more: false, total: 0 } }),
    });
    await says(
      await open(t, "chats", { served }),
      "No chats yet. Start a new chat to ask about what a context holds.",
    );
  });

  test("a context that no longer is says so and leads back to all", async (t) => {
    const gone = "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3cff";
    const page = await open(t, `chats?context=${gone}`);
    await says(page, "Couldn't read the chats. Not Found");
    await clickAt(page, button("Look in all contexts"));
    await listed(page, await firstPage(page));
  });
});

for (const width of [390, 1280]) {
  test(`at ${width}px nothing in sight moves as a deep context's path and its chats arrive`, async (t) => {
    let release: (answer: undefined) => void = () => {};
    const held = new Promise<undefined>((resolve) => (release = resolve));
    const served = await serve(t, {
      ...DEEP_FIXTURE,
      ...manyChats(DEEP_CONTEXTS.findings),
      listing: () => held,
    });
    const page = await open(t, "", { served, width });
    await page.cdp("Page.enable");
    await page.cdp("Page.addScriptToEvaluateOnNewDocument", {
      source: `{
        const read = window.fetch;
        const named = new Promise((resolve) => (window.nameIt = resolve));
        window.fetch = async (...request) => {
          if (String(request[0]?.url ?? request[0]).includes("${DEEP_CONTEXTS.findings.id}")) await named;
          return read(...request);
        };
      }`,
    });
    await page.goto(`${served.origin}${served.base}chats?context=${DEEP_CONTEXTS.findings.id}`);
    const inSight = (parts: string[]): Promise<Record<string, number[]>> =>
      page.evaluate(`Object.fromEntries(${JSON.stringify(parts)}.flatMap((part) => {
        const it = document.querySelector("main app-chats " + part);
        if (!it?.checkVisibility({ visibilityProperty: true })) return [];
        const { x, y } = it.getBoundingClientRect();
        return [[part, [x, y]]];
      }))`);
    const parts = [
      "h2",
      ".chat-list-find",
      ".chat-list-context",
      ".chat-list-everywhere",
      ".chat-list-region",
    ];
    await until(
      page,
      `${LIST}?.querySelector(".chat-list-context").textContent.includes("Reading the context…")`,
    );
    const unread = await inSight(parts);
    assert.deepEqual(Object.keys(unread), parts.slice(0, 4));
    await page.evaluate(`window.nameIt()`);
    await says(page, "Reading the chats…");
    const named = await inSight(parts);
    assert.deepEqual({ ...named, ...unread }, named);
    release(undefined);
    await listed(page, ["Many 1"]);
    assert.deepEqual(await inSight(parts), named);
  });

  for (const scheme of ["light", "dark"])
    test(`at ${width}px, ${scheme}, a hundred rows, a long name, and a deep path scroll inside, and nothing moves as they arrive`, async (t) => {
      let release: (answer: undefined) => void = () => {};
      const held = new Promise<undefined>((resolve) => (release = resolve));
      const served = await serve(t, {
        ...DEEP_FIXTURE,
        ...manyChats(DEEP_CONTEXTS.findings),
        listing: () => held,
      });
      const page = await open(t, `chats?context=${CONTEXTS.root.id}`, { served, width, scheme });
      await says(page, "Reading the chats…");
      const boxes = (): Promise<number[][]> =>
        page.evaluate(`["h2", ".chat-list-find", ".chat-list-within", ".chat-list-region"].map((it) => {
        const { x, y, width, height } = document.querySelector("main app-chats " + it).getBoundingClientRect();
        return [x, y, width, height];
      })`);
      const before = await boxes();
      release(undefined);
      await until(page, `${ROWS}.length === ${ALL_SESSIONS_PAGE}`);
      assert.deepEqual(await boxes(), before);
      await until(
        page,
        `(() => {
        const more = ${button("More chats")};
        more?.click();
        return more === undefined && ${ROWS}.length >= 106;
      })()`,
        20000,
      );
      assert.deepEqual(await boxes(), before);
      const wide: string[] = await page.evaluate(`[
      document.documentElement,
      ...document.querySelectorAll("main, main *:not(.visually-hidden, [popover], svg, svg *)"),
    ].filter((it) => it.checkVisibility() && it.scrollWidth > it.clientWidth + 1 &&
      getComputedStyle(it).display !== "inline").map((it) => it.className || it.localName)`);
      assert.deepEqual(wide, []);
      const scrolled: { page: number; region: boolean } = await page.evaluate(`({
      page: document.documentElement.scrollHeight - innerHeight,
      region: (({ scrollHeight, clientHeight }) => scrollHeight > clientHeight)(
        ${LIST}.querySelector(".chat-list-region")),
    })`);
      assert.deepEqual(scrolled, { page: 0, region: true });
    });
}
