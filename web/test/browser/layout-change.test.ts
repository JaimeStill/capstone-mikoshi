// The layout, or the width across 48rem, changed while something is open, in the built client over
// the fixture API: by a choice in Settings, by one made in another tab, and by the window. No view
// is drawn anew, and the address and the history stay: what is typed is there, a message on its way
// arrives once, one that wasn't sent stands over the field once, a running answer runs on and ends,
// and the decisions chosen and the agent shown are as they were. A thread stays at its end, or at
// the line that was being read, and there again once the change is taken back; the list of all
// chats keeps its words, its rows, and its place, and the tree its place. The focus stays where it
// was; where that no longer stands it is on the view's heading, with no outline, and while a dialog
// is open it stays in the dialog. Escape closes Settings and doesn't stop the answer.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import type { Layout } from "../../src/arrangement.ts";
import {
  API,
  ASKING_AGENTS,
  CHATS,
  CONTEXTS,
  DEEP_CONTEXTS,
  DEEP_FIXTURE,
  LONG_TALK,
  manyChats,
  problem,
} from "./support/api.ts";
import type { Chat, FixtureOptions } from "./support/api.ts";
import { clickAt, mounted, openWith, press } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

interface Case {
  after(fn: () => Promise<void>): void;
}

const KEY = "mikoshi.layout";
const HERE = CONTEXTS.psyops.id;
const NEW = `contexts/${HERE}/chat`;

const said = (role: "user" | "assistant", text: string) => ({
  type: "message",
  role,
  content: [{ type: role === "user" ? "input_text" : "output_text", text }],
});

const WORDS: Chat = {
  session: { ...LONG_TALK.session, id: "e0000000-0000-4000-8000-0000000000aa", name: "Words" },
  turns: Array.from({ length: 24 }, (_, turn) => ({
    seq: turn + 1,
    items: [
      said("user", `Question ${turn + 1}`),
      said("assistant", Array.from({ length: 160 }, (_, word) => `t${turn + 1}w${word}`).join(" ")),
    ],
    created_at: "2026-12-01T08:00:00Z",
    citations: [],
  })),
};

const CHAT = `${NEW}/${WORDS.session.id}`;
const QUIET = `${NEW}/${CHATS.quiet.session.id}`;
const ASKING = `contexts/${CHATS.asking.session.context_id}/chat/${CHATS.asking.session.id}`;

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

async function serve(t: Case, fixture: FixtureOptions = {}): Promise<Served> {
  const chats = [WORDS, ...(manyChats(DEEP_CONTEXTS.findings).chats ?? [])];
  const served = await serveBuild({ fixture: { ...DEEP_FIXTURE, chats, ...fixture } });
  t.after(() => served.stop());
  return served;
}

interface Opening {
  width?: number;
  height?: number;
  layout?: Layout;
}

const resize = (page: Page, width: number, height = 720): Promise<unknown> =>
  page.cdp("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });

async function open(
  t: Case,
  served: Served,
  path: string,
  { width = 1280, height = 720, layout = "places" }: Opening = {},
): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await resize(page, width, height);
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.cdp("Page.enable");
    await page.cdp("Page.addScriptToEvaluateOnNewDocument", {
      source: `if (!sessionStorage.getItem("opened")) {
        sessionStorage.setItem("opened", "yes");
        localStorage.clear();
        localStorage.setItem("${KEY}", "${layout}");
      }`,
    });
  });
  t.after(() => page.close());
  await page.goto(`${served.origin}${served.base}${path}`);
  await until(
    page,
    `!navigation.transition &&
      document.querySelector("main").firstElementChild?.localName.startsWith("app-") &&
      document.querySelector('body > header [data-keys="s"]').hasAttribute("aria-keyshortcuts") &&
      document.querySelector("sl-drawer").matches(":state(docked), :state(drawer)")`,
  );
  return page;
}

const COMPOSER = `document.querySelector("main sl-composer")`;
const THREAD = `document.querySelector("main sl-chat-thread")`;
const FRAME = `${THREAD}.shadowRoot.querySelector(".frame")`;
const STATUS = `document.querySelector("main .session-status").textContent`;
const LIST = `[...document.querySelectorAll("sl-chat-list")].find((it) => !it.own)`;
const ROWS = `[...${LIST}.querySelectorAll('[data-half="chats"] .row-main')]`;
const REGION = `${LIST}.querySelector(".chat-list-region")`;
const FOCUSED = "document.activeElement";
const ROOTED = `document.documentElement.dataset.layout`;
const SETTINGS = `document.querySelector("#settings").open`;

const ready = (page: Page): Promise<unknown> =>
  until(
    page,
    `${COMPOSER}?.disabled === false && !document.querySelector("main [aria-busy=true]")`,
  );

const quiet = (page: Page): Promise<unknown> =>
  page.evaluate("new Promise((done) => setTimeout(done, 200))");

const type = async (page: Page, text: string): Promise<void> => {
  await page.evaluate(`${COMPOSER}.focus()`);
  await page.cdp("Input.insertText", { text });
  await until(page, `${COMPOSER}.value.endsWith(${JSON.stringify(text)})`);
};

const send = async (page: Page, text: string): Promise<void> => {
  await type(page, text);
  await press(page, "Enter");
};

const elsewhere = async (page: Page, layout: Layout): Promise<void> => {
  const { origin, pathname } = new URL(await page.evaluate("document.baseURI"));
  const other = await browser.open("about:blank");
  await other.goto(`${origin}${pathname}nowhere.txt`).catch(() => undefined);
  await other.evaluate(`localStorage.setItem("${KEY}", "${layout}")`);
  await until(page, `${ROOTED} === "${layout}"`);
  await other.close();
};

const crosses = async (page: Page, width: number, height = 720): Promise<void> => {
  await resize(page, width, height);
  await until(
    page,
    `document.querySelector("sl-drawer").matches(":state(${width < 768 ? "drawer" : "docked"})")`,
  );
};

const chooses = async (page: Page, layout: Layout): Promise<void> => {
  await page.evaluate(`document.querySelector('body > header [data-keys="s"]').click()`);
  await until(page, SETTINGS);
  await press(page, layout === "places" ? "ArrowRight" : "ArrowLeft");
  await until(page, `${ROOTED} === "${layout}"`);
  await press(page, "Escape");
  await until(page, `!${SETTINGS}`);
};

type Change = (page: Page, isBack: boolean) => Promise<void>;

const CHANGES: [string, Opening, Change][] = [
  [
    "places chosen in Settings",
    { layout: "standard" },
    (page, isBack) => chooses(page, isBack ? "standard" : "places"),
  ],
  [
    "standard chosen in another tab",
    { layout: "places" },
    (page, isBack) => elsewhere(page, isBack ? "places" : "standard"),
  ],
  [
    "at 390px, places chosen in another tab",
    { layout: "standard", width: 390 },
    (page, isBack) => elsewhere(page, isBack ? "standard" : "places"),
  ],
  [
    "in places, a window made narrow",
    { layout: "places" },
    (page, isBack) => crosses(page, isBack ? 1280 : 390),
  ],
  [
    "in standard, a window made narrow",
    { layout: "standard" },
    (page, isBack) => crosses(page, isBack ? 1280 : 390),
  ],
];

const hold = (page: Page): Promise<unknown> =>
  page.evaluate(`void (window.view = document.querySelector("main").firstElementChild,
    window.stood = [location.href, history.length, navigation.currentEntry.key].join(" "))`);

const isHeld = async (page: Page, why: string): Promise<void> =>
  assert.deepEqual(
    await page.evaluate(`[window.view === document.querySelector("main").firstElementChild,
      window.stood === [location.href, history.length, navigation.currentEntry.key].join(" ")]`),
    [true, true],
    `${why}: the view, the address, and the history`,
  );

for (const [name, opening, change] of CHANGES) {
  describe(name, () => {
    test("leaves what is typed, and a message on its way arrives once", async (t) => {
      const sent: string[] = [];
      let go = () => {};
      const held = new Promise<void>((resolve) => (go = resolve));
      const served = await serve(t, {
        sending: (request, text) => {
          if (request === "message") sent.push(text);
          return { hold: held };
        },
      });
      const page = await open(t, served, QUIET, opening);
      await ready(page);
      await hold(page);
      await send(page, "On its way");
      await until(page, `${STATUS} === "Answering…"`);
      await type(page, "Not sent yet");
      await change(page, false);
      await isHeld(page, "changed");
      assert.equal(await page.evaluate(`${COMPOSER}.value`), "Not sent yet");
      go();
      await until(page, `${THREAD}.shadowRoot.textContent.includes("On its way")`);
      await change(page, true);
      await until(page, `${STATUS} === ""`);
      await isHeld(page, "changed back");
      assert.equal(await page.evaluate(`${COMPOSER}.value`), "Not sent yet");
      assert.deepEqual(sent, ["On its way"]);
      assert.equal(
        await page.evaluate(`${THREAD}.items.filter((item) =>
          JSON.stringify(item).includes("On its way")).length`),
        1,
      );
    });

    test("leaves a first message on its way to its chat, made once", async (t) => {
      const asked: string[] = [];
      let go = () => {};
      const held = new Promise<void>((resolve) => (go = resolve));
      const served = await serve(t, {
        sending: (request) => {
          asked.push(request);
          return request === "create" ? { hold: held } : undefined;
        },
      });
      const page = await open(t, served, NEW, opening);
      await ready(page);
      await send(page, "A first message");
      await until(page, `${COMPOSER}.disabled`);
      await change(page, false);
      go();
      await mounted(page, "app-session");
      await until(page, `${THREAD}?.shadowRoot.textContent.includes("A first message")`);
      assert.deepEqual(asked, ["create", "message"]);
    });

    test("leaves a message that wasn't sent over the field, once, and sends it on a press alone", async (t) => {
      const sent: string[] = [];
      const served = await serve(t, {
        sending: (request, text) => {
          if (request === "message") sent.push(text);
          return { refused: problem(503, "unreachable") };
        },
      });
      const page = await open(t, served, QUIET, opening);
      await ready(page);
      await hold(page);
      await send(page, "Refused");
      const strip = `document.querySelector("main sl-unsent-messages")`;
      await until(page, `${strip}.messages.length === 1 && ${STATUS} !== "Answering…"`);
      for (const isBack of [false, true]) {
        await change(page, isBack);
        await quiet(page);
        await isHeld(page, String(isBack));
        assert.deepEqual(
          await page.evaluate(`[${strip}.messages.map(({ text }) => text),
            ${strip}.checkVisibility({ visibilityProperty: true })]`),
          [["Refused"], true],
        );
      }
      assert.deepEqual(sent, ["Refused"]);
    });

    test("leaves an answer running, what is queued behind it too, to its end", async (t) => {
      let go = () => {};
      const answerHold = new Promise<void>((resolve) => (go = resolve));
      const page = await open(t, await serve(t, { answerHold }), QUIET, opening);
      await ready(page);
      await hold(page);
      await send(page, "What do the tapes say?");
      await until(page, `${STATUS} === "Answering…" && ${THREAD}.items.length > 1`);
      await send(page, "And then?");
      const queued = `document.querySelectorAll("main .queued-message").length`;
      await until(page, `${queued} === 1`);
      await change(page, false);
      await quiet(page);
      assert.deepEqual(await page.evaluate(`[${STATUS}, ${queued}]`), ["Answering…", 1]);
      await change(page, true);
      await quiet(page);
      assert.deepEqual(await page.evaluate(`[${STATUS}, ${queued}]`), ["Answering…", 1]);
      go();
      await until(page, `${STATUS} === "" && ${queued} === 0`);
      await isHeld(page, "ended");
      assert.equal(
        await page.evaluate(`${THREAD}.items.filter((item) =>
          JSON.stringify(item).includes("And then?")).length`),
        1,
      );
    });

    test("leaves the decisions chosen, and the agent shown", async (t) => {
      const page = await open(t, await serve(t), ASKING, opening);
      await ready(page);
      const decisions = `document.querySelector("main sl-waiting-calls")`;
      const decided = `${decisions}.shadowRoot.querySelector(".progress").textContent`;
      await quiet(page);
      const approve = `${decisions}.shadowRoot.querySelector(".approve")`;
      await until(
        page,
        `(${approve}.scrollIntoView({ block: "center" }), ${approve}.ariaDisabled === "false")`,
      );
      await clickAt(page, approve);
      await until(page, `${decided} === "1 of 2 calls decided"`);
      await page.evaluate(`(() => {
        const agents = document.querySelector("main .session-agents");
        agents.value = "${ASKING_AGENTS.held.id}";
        agents.dispatchEvent(new Event("change"));
      })()`);
      await until(page, `location.search.includes("agent=")`);
      await hold(page);
      for (const isBack of [false, true]) {
        await change(page, isBack);
        await quiet(page);
        await isHeld(page, String(isBack));
        assert.deepEqual(
          await page.evaluate(`[document.querySelector("main .session-agents").value, ${decided}]`),
          [ASKING_AGENTS.held.id, "1 of 2 calls decided"],
        );
      }
    });

    test("leaves a thread at its end, and at the line being read", async (t) => {
      const page = await open(t, await serve(t), CHAT, opening);
      await ready(page);
      await quiet(page);
      const left = `${FRAME}.scrollHeight - ${FRAME}.clientHeight - ${FRAME}.scrollTop`;
      const sizes = `[${FRAME}.clientWidth, ${FRAME}.clientHeight].join()`;
      const before = await page.evaluate(sizes);
      for (const isBack of [false, true]) {
        await change(page, isBack);
        await quiet(page);
        assert.ok(Number(await page.evaluate(left)) <= 2, `at its end, back: ${isBack}`);
        assert.equal((await page.evaluate(sizes)) === before, isBack, "the room changes");
      }
      await page.evaluate(`void (${FRAME}.scrollTop = ${FRAME}.scrollHeight / 2)`);
      await quiet(page);
      const words = `(() => {
        const walker = document.createTreeWalker(${FRAME}, NodeFilter.SHOW_TEXT);
        const from = ${FRAME}.getBoundingClientRect().top;
        const words = [];
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (const { 0: word, index } of node.data.matchAll(/t\\d+w\\d+/g)) {
            const range = document.createRange();
            range.setStart(node, index);
            range.setEnd(node, index + word.length);
            const { top, bottom } = range.getBoundingClientRect();
            words.push({ word, top: top - from, bottom: bottom - from });
          }
        }
        return words;
      })()`;
      const first: { word: string; top: number } = await page.evaluate(
        `${words}.find(({ bottom }) => bottom > 1)`,
      );
      const top: number = await page.evaluate(`${FRAME}.scrollTop`);
      for (const isBack of [false, true, false, true]) {
        await change(page, isBack);
        await quiet(page);
        const now: number = await page.evaluate(
          `${words}.find(({ word }) => word === "${first.word}").top`,
        );
        assert.ok(
          Math.abs(now - first.top) < 2,
          `${first.word} stood at ${first.top}px and stands at ${now}px, back: ${isBack}`,
        );
      }
      assert.ok(Math.abs(Number(await page.evaluate(`${FRAME}.scrollTop`)) - top) < 2);
    });
  });
}

describe("the list of all chats", () => {
  const look = `(() => {
    const from = ${REGION}.getBoundingClientRect().top;
    const row = ${ROWS}.find((row) => row.getBoundingClientRect().bottom > from + 1);
    return {
      words: ${LIST}.querySelector("input").value,
      rows: ${ROWS}.length,
      same: ${ROWS}.every((row, at) => row === window.rows[at]),
      first: row.dataset.key,
    };
  })()`;

  const scrolled = async (page: Page): Promise<{ first: string }> => {
    await until(page, `${ROWS}.length === 4`);
    for (const count of [8, 12]) {
      await clickAt(
        page,
        `(() => {
        const more = ${LIST}.querySelector(".chat-list-more");
        more?.scrollIntoView();
        return more;
      })()`,
      );
      await until(page, `${ROWS}.length === ${count}`);
    }
    await page.evaluate(`void (window.rows = ${ROWS}, ${FOCUSED}.blur(),
      ${ROWS}[6].scrollIntoView({ block: "start" }))`);
    await quiet(page);
    return page.evaluate(look);
  };

  for (const [name, path, change] of [
    [
      "beside a chat, over a narrow window",
      CHAT,
      async (page: Page) => {
        await crosses(page, 390, 420);
        await quiet(page);
        assert.equal(await page.evaluate(`${LIST}.checkVisibility()`), false);
        await crosses(page, 1280, 420);
      },
    ],
    [
      "beside a chat, over a while in standard",
      CHAT,
      async (page: Page) => {
        await elsewhere(page, "standard");
        await quiet(page);
        assert.equal(await page.evaluate(`${LIST}.checkVisibility()`), false);
        await elsewhere(page, "places");
      },
    ],
    [
      "at its address, in the pane and in the view",
      "chats",
      async (page: Page) => {
        const before = await page.evaluate(look);
        await crosses(page, 390, 420);
        await until(page, `${LIST}.closest("main") !== null`);
        await quiet(page);
        assert.deepEqual(await page.evaluate(look), before, "in the view");
        await elsewhere(page, "standard");
        await crosses(page, 1280, 420);
        await quiet(page);
        assert.deepEqual(await page.evaluate(look), before, "in standard");
        await elsewhere(page, "places");
        await until(page, `${LIST}.closest(".side-pane") !== null`);
      },
    ],
  ] as const) {
    test(`keeps its words, its rows, and its place ${name}`, async (t) => {
      const page = await open(t, await serve(t), path, { height: 420 });
      await until(page, `${ROWS}.length > 0`);
      await page.evaluate(`${LIST}.querySelector("input").focus()`);
      await page.cdp("Input.insertText", { text: "an" });
      await until(page, `${LIST}.found === "an" && ${ROWS}.length === 4`);
      const before = await scrolled(page);
      await change(page);
      await until(page, `${LIST}.checkVisibility()`);
      await quiet(page);
      assert.deepEqual(await page.evaluate(look), before);
    });
  }
});

test("the tree keeps its place over a narrow window, and over the other layout", async (t) => {
  const page = await open(t, await serve(t), `contexts/${DEEP_CONTEXTS.findings.id}`, {
    height: 320,
  });
  const tree = `document.querySelector(".side-tree")`;
  await until(
    page,
    `${tree}.shadowRoot.querySelector('[aria-selected="true"]') &&
      ${tree}.scrollHeight > ${tree}.clientHeight + 60`,
  );
  await page.evaluate(`void (${tree}.scrollTop = 40)`);
  await quiet(page);
  await crosses(page, 390, 320);
  await quiet(page);
  await crosses(page, 1280, 320);
  await quiet(page);
  assert.equal(await page.evaluate(`${tree}.scrollTop`), 40, "over a narrow window");
  await elsewhere(page, "standard");
  await elsewhere(page, "places");
  await quiet(page);
  assert.equal(await page.evaluate(`${tree}.scrollTop`), 40, "over the other layout");
});

describe("the focus", () => {
  const heading = (name: string) =>
    `${FOCUSED}.localName === "h2" && ${FOCUSED}.closest("main") !== null &&
      ${FOCUSED}.checkVisibility({ visibilityProperty: true }) &&
      ${FOCUSED}.textContent === ${JSON.stringify(name)}`;

  const isBare = async (page: Page): Promise<void> =>
    assert.equal(
      await page.evaluate(`getComputedStyle(${FOCUSED}).outlineStyle`),
      "none",
      "no outline shows it",
    );

  for (const [name, path, element, opening, change, to] of [
    [
      "a tab, in places",
      NEW,
      `document.querySelector("main .context-tabs a")`,
      { layout: "standard" },
      (page: Page) => elsewhere(page, "places"),
      "New chat",
    ],
    [
      "one of a context's own chats, in places",
      NEW,
      `document.querySelector("main .own-chats .row-main")`,
      { layout: "standard" },
      (page: Page) => elsewhere(page, "places"),
      "New chat",
    ],
    [
      "New chat's heading, in standard",
      NEW,
      `document.querySelector("main .chat-name")`,
      { layout: "places" },
      (page: Page) => elsewhere(page, "standard"),
      "Chat",
    ],
    [
      "a way of the strip, in standard",
      CHAT,
      `document.querySelector(".strip a")`,
      { layout: "places" },
      (page: Page) => elsewhere(page, "standard"),
      "Words",
    ],
    [
      "a row of the list beside a chat, in standard",
      CHAT,
      `${ROWS}[1]`,
      { layout: "places" },
      (page: Page) => elsewhere(page, "standard"),
      "Words",
    ],
    [
      "a row of the list beside a chat, in a narrow window",
      CHAT,
      `${ROWS}[1]`,
      { layout: "places" },
      (page: Page) => crosses(page, 390),
      "Words",
    ],
    [
      "the tree, in a narrow window",
      `contexts/${HERE}`,
      `document.querySelector(".side-tree")`,
      { layout: "standard" },
      (page: Page) => crosses(page, 390),
      "Items",
    ],
    [
      "the tree beside a chat, in places",
      CHAT,
      `document.querySelector(".side-tree")`,
      { layout: "standard" },
      (page: Page) => elsewhere(page, "places"),
      "Words",
    ],
  ] as const) {
    test(`on ${name}, goes to the view's heading`, async (t) => {
      const page = await open(t, await serve(t), path, opening);
      await until(page, `${element}?.checkVisibility({ visibilityProperty: true })`);
      if (path !== `contexts/${HERE}`) await ready(page);
      await press(page, "Tab");
      await page.evaluate(`${element}.focus()`);
      assert.equal(await page.evaluate(`${FOCUSED} === ${element}`), true);
      await change(page);
      await until(page, heading(to));
      await isBare(page);
    });
  }

  for (const [name, path, element, before, change] of [
    ["the composer", CHAT, COMPOSER, "", (page: Page) => elsewhere(page, "standard")],
    ["the composer, over a width", CHAT, COMPOSER, "", (page: Page) => crosses(page, 390)],
    [
      "the thread",
      CHAT,
      `${THREAD}`,
      `${FRAME}.focus()`,
      (page: Page) => elsewhere(page, "standard"),
    ],
    [
      "the agent's select",
      ASKING,
      `document.querySelector("main .session-agents")`,
      "",
      (page: Page) => crosses(page, 390),
    ],
    [
      "a decision",
      ASKING,
      `document.querySelector("main sl-waiting-calls")`,
      `document.querySelector("main sl-waiting-calls").shadowRoot.querySelector("input").focus()`,
      (page: Page) => elsewhere(page, "standard"),
    ],
    [
      "a row of the list at its address",
      "chats",
      `${ROWS}[2]`,
      "",
      (page: Page) => crosses(page, 390),
    ],
  ] as const) {
    test(`on ${name}, stays`, async (t) => {
      const page = await open(t, await serve(t), path);
      if (path === "chats") await until(page, `${ROWS}.length > 2`);
      else await ready(page);
      await page.evaluate(before || `${element}.focus()`);
      await page.evaluate(`void (window.held = ${FOCUSED},
        window.inner = ${FOCUSED}.shadowRoot?.activeElement ?? null)`);
      assert.equal(await page.evaluate(`window.held === ${element}`), true);
      await change(page);
      await quiet(page);
      assert.deepEqual(
        await page.evaluate(`[window.held === ${FOCUSED},
          window.inner === (${FOCUSED}.shadowRoot?.activeElement ?? null)]`),
        [true, true],
      );
    });
  }

  test("on nothing, is on nothing still", async (t) => {
    const page = await open(t, await serve(t), CHAT);
    await ready(page);
    await page.evaluate(`${FOCUSED}.blur()`);
    await elsewhere(page, "standard");
    await crosses(page, 390);
    await quiet(page);
    assert.equal(await page.evaluate(`${FOCUSED} === document.body`), true);
  });

  test("in the open drawer, stays in the tree, and from its Close goes to the heading", async (t) => {
    for (const isClose of [false, true]) {
      const page = await open(t, await serve(t), `contexts/${HERE}`, { width: 390 });
      await press(page, "c");
      await until(page, `document.querySelector("sl-drawer").open`);
      await until(page, `${FOCUSED}.matches(".side-tree")`);
      if (isClose) {
        await page.evaluate(
          `document.querySelector("sl-drawer").shadowRoot.querySelector("button").focus()`,
        );
      }
      await crosses(page, 1280);
      if (isClose) await until(page, heading("Items"));
      else {
        await quiet(page);
        assert.equal(await page.evaluate(`${FOCUSED}.matches(".side-tree")`), true);
      }
    }
  });

  test("on Settings' row, stays while the layout changes in it, in another tab, and with the width", async (t) => {
    const page = await open(t, await serve(t), CHAT);
    await ready(page);
    await press(page, "Tab");
    await press(page, "s");
    await until(page, `${SETTINGS} && ${FOCUSED}.value === "places"`);
    const chosen = `[${FOCUSED}.type, ${FOCUSED}.closest("#settings") !== null, ${SETTINGS}]`;
    await press(page, "ArrowLeft");
    await until(page, `${ROOTED} === "standard"`);
    await quiet(page);
    assert.deepEqual(await page.evaluate(`[${FOCUSED}.value, ...${chosen}]`), [
      "standard",
      "radio",
      true,
      true,
    ]);
    for (const change of [
      () => elsewhere(page, "places"),
      () => crosses(page, 390),
      () => crosses(page, 1280),
    ]) {
      await change();
      await quiet(page);
      assert.deepEqual(await page.evaluate(chosen), ["radio", true, true]);
    }
    await press(page, "Escape");
    await until(page, `!${SETTINGS}`);
    await quiet(page);
    assert.equal(await page.evaluate(`${FOCUSED}.matches('[commandfor="settings"]')`), true);
  });

  test("once a dialog closes whose opener the change took away, is on the heading", async (t) => {
    const page = await open(t, await serve(t), `contexts/${HERE}`, { layout: "standard" });
    const rename = `document.querySelector('sl-drawer [data-action="rename"]')`;
    await until(page, `!${rename}.disabled`);
    await clickAt(page, rename);
    await until(page, `document.querySelector("#context-rename").open`);
    await crosses(page, 390);
    await quiet(page);
    assert.equal(await page.evaluate(`${FOCUSED}.id`), "context-rename-name");
    await press(page, "Escape");
    await until(page, heading("Items"));
  });
});

test("Escape closes Settings, and the answer runs on", async (t) => {
  let go = () => {};
  const answerHold = new Promise<void>((resolve) => (go = resolve));
  const page = await open(t, await serve(t, { answerHold }), QUIET, { layout: "standard" });
  await ready(page);
  await send(page, "What do the tapes say?");
  await until(page, `${STATUS} === "Answering…"`);
  await chooses(page, "places");
  await quiet(page);
  assert.equal(await page.evaluate(STATUS), "Answering…");
  go();
  await until(page, `${STATUS} === ""`);
  const { origin } = new URL(await page.evaluate("location.href"));
  const { turns }: { turns: unknown[] } = await page.evaluate(
    `fetch("${origin}${API}contexts/${HERE}/sessions/${CHATS.quiet.session.id}")
      .then((read) => read.json())`,
  );
  assert.ok(turns.length > 1, "every turn of the answer was committed");
});
