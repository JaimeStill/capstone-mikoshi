// The path over a context's views, in the built client over the fixture API. A view under a context
// is drawn once the context's path is read, a line saying so until then, so nothing in it moves for
// a deep one, at 390px and at 1280px. Once the page has read a path, the context's other views are
// drawn at once. A path that can't be read, or not within a second, shows the context's id, and the
// view with it. A context renamed or moved shows its new path over the view, whose composer stays
// where it is. As the room over the composer runs out, the thread gives way first, then the unsent
// messages, and then what is over them scrolls. A name wider than its line, as in the side pane's
// rows, breaks after a hyphen rather than inside a word.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { CHATS, DEEP_CONTEXTS, DEEP_FIXTURE, ITEMS, manyChats, problem } from "./support/api.ts";
import type { FixtureOptions } from "./support/api.ts";
import {
  canDo,
  clickAt,
  contextAction,
  mounted,
  openWith,
  pathLines,
  press,
  reload,
} from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

const DEEP = DEEP_CONTEXTS.findings.id;
const CHAT = {
  ...structuredClone(CHATS.psyops),
  session: {
    ...CHATS.psyops.session,
    id: "99999999-0000-4000-8000-000000000002",
    context_id: DEEP,
    name: "Harbor inspection notes ".repeat(9).slice(0, 200),
  },
};

const VIEWS: [string, string][] = [
  ["the Context tab", ""],
  ["the Chat tab", "/chat"],
  ["a chat", `/chat/${CHAT.session.id}`],
  ["a search", "/search?q=ghost"],
  ["an item", `/items/${ITEMS.tape1.item.id}`],
];

const many = manyChats(DEEP_CONTEXTS.findings);
const FIXTURE: FixtureOptions = {
  ...DEEP_FIXTURE,
  ...many,
  chats: [...(many.chats ?? []), CHAT],
  sending: () => ({ refused: problem(400, "the message is too long") }),
};

let browser: Browser;
let app: Served;

before(async () => {
  browser = await launch();
  app = await serveBuild({ fixture: FIXTURE });
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

interface Case {
  after(fn: () => Promise<void>): void;
}

async function open(
  t: Case,
  path: string,
  width: number,
  answer: string,
  held = DEEP,
  served = app,
  first = "",
): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Page.enable");
    await page.cdp("Page.addScriptToEvaluateOnNewDocument", {
      source: `{
        ${first}
        const read = window.fetch;
        const named = new Promise((resolve) => (window.nameIt = resolve));
        window.fetch = async (...request) => {
          const { pathname } = new URL(request[0]?.url ?? request[0], location.href);
          if (pathname.endsWith("${held}/path")) { ${answer} }
          return read(...request);
        };
      }`,
    });
  });
  t.after(() => page.close());
  await page.goto(`${served.origin}${served.base}contexts/${DEEP}${path}`);
  return page;
}

const PATH = `document.querySelector("main sl-context-path")`;
const NAMED = `${PATH}?.matches(":state(named)")`;
const LINK = `document.querySelector("main .context-tabs a")`;

const UNTIMED = "AbortSignal.timeout = () => new AbortController().signal;";

describe("a deep path is there as its view is drawn", () => {
  for (const width of [390, 1280]) {
    for (const [view, path] of VIEWS) {
      test(`at ${width}px, over ${view}`, async (t) => {
        const page = await open(t, path, width, "await named;", undefined, undefined, UNTIMED);
        await until(page, `document.querySelector("sl-drawer sl-context-tree")?.nodes?.length > 0`);
        await until(page, `document.querySelector("main > .context-reading")`);
        assert.equal(await page.evaluate(`document.querySelector("main").childElementCount`), 1);
        await page.evaluate(`{
          window.drawn = [];
          new MutationObserver(() => requestAnimationFrame(() => {
            const path = ${PATH};
            drawn.push([path?.text, path?.parentElement.offsetHeight, ${LINK}?.getBoundingClientRect().top]);
          })).observe(document.querySelector("main"), { childList: true });
          nameIt();
        }`);
        await until(page, `window.drawn.length > 0 && ${NAMED}`);
        await page.evaluate("new Promise((resolve) => setTimeout(resolve, 300))");
        const later = await page.evaluate(
          `[${PATH}.text, ${PATH}.parentElement.offsetHeight, ${LINK}.getBoundingClientRect().top]`,
        );
        assert.deepEqual((await page.evaluate("window.drawn")) as unknown, [later]);
        assert.match((later as string[])[0], /\/findings$|\/.*\//);
      });
    }
  }
});

test("a name wider than its line starts one, and breaks after a hyphen, not inside a word", async (t) => {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width: 768,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Page.enable");
    await page.cdp("Page.addScriptToEvaluateOnNewDocument", {
      source: `localStorage.setItem("mikoshi.layout", "places")`,
    });
  });
  t.after(async () => {
    await page.evaluate("localStorage.clear()");
    await page.close();
  });
  await page.goto(`${app.origin}${app.base}chats?q=many&context=${DEEP}`);
  const row = `document.querySelector("sl-drawer .row-main sl-context-path")`;
  await until(page, `${row}?.matches(":state(named)")`);
  const lines = await pathLines(page, row);
  assert.equal(lines.join(""), await page.evaluate(`${row}.text`));
  assert.ok(
    lines.slice(0, -1).every((line) => /[/-]$/.test(line)),
    lines.join(" | "),
  );
  const names = lines.join("").split("/");
  const broken = names.filter((name) => !lines.some((line) => line.includes(name)));
  assert.ok(broken.includes("northern-relay-stations-review"), "one is wider than the line");
  for (const name of broken) {
    const from = lines.findIndex((line) => line.length > 1 && name.startsWith(line));
    assert.ok(from > 0 && lines[from - 1].endsWith("/"), `${name} starts a line`);
  }
});

const TAB = `document.querySelector("main .context-tabs li:last-child a")`;
const ALL = `document.querySelector("main .context-chats a")`;

test("the context's other views are drawn at once, a press right after a press not lost", async (t) => {
  const page = await open(t, "", 390, "if (window.isSlow) await named;");
  await until(page, NAMED);
  await page.evaluate("window.isSlow = true");
  await clickAt(page, TAB);
  await mounted(page, "app-chat");
  assert.equal(await page.evaluate(`${ALL}.checkVisibility({ visibilityProperty: true })`), true);
  await clickAt(page, ALL);
  await mounted(page, "app-chats");
});

const COMPOSER = `document.querySelector("main sl-composer")`;
const STRIP = `document.querySelector("main sl-unsent-messages")`;

async function send(page: Page, text: string): Promise<void> {
  await until(page, `${COMPOSER} && !${COMPOSER}.disabled`);
  await page.evaluate(`${COMPOSER}.updateComplete.then(() => ${COMPOSER}.focus())`);
  await page.cdp("Input.insertText", { text });
  await until(page, `${COMPOSER}.value === ${JSON.stringify(text)}`);
  await press(page, "Enter");
}

const STANDS = `(() => {
  const box = document.querySelector("main").getBoundingClientRect();
  const [strip, composer] = [${STRIP}, ${COMPOSER}].map((part) => part.getBoundingClientRect());
  return {
    composer: composer.bottom <= box.bottom,
    over: strip.top >= box.top && strip.bottom <= composer.top + 0.5 && strip.height >= 90,
    hit: document.elementFromPoint(strip.x + strip.width / 2, strip.y + strip.height / 2) === ${STRIP},
  };
})()`;

test("at 390px, under a deep path and a name of 200 characters, the unsent messages and the composer stay at the foot", async (t) => {
  const app = await serveBuild({ fixture: FIXTURE });
  t.after(() => app.stop());
  const page = await open(t, `/chat/${CHAT.session.id}`, 390, "", undefined, app);
  await until(page, `${COMPOSER} && !${COMPOSER}.disabled`);
  const foot = `${COMPOSER}.getBoundingClientRect().bottom`;
  const before = await page.evaluate(foot);
  await send(page, "First");
  await until(
    page,
    `${STRIP}.messages.length === 1 && document.querySelector(".session-status").textContent !== "Answering…"`,
  );
  await send(page, "Second");
  await until(page, `${STRIP}.messages.length === 2`);
  const held = { composer: true, over: true, hit: true };
  assert.deepEqual(await page.evaluate(STANDS), held);
  assert.equal(await page.evaluate(foot), before);
  assert.ok(
    await page.evaluate(`(() => {
      const over = document.querySelector("main .chat-over");
      over.scrollTo(0, 10_000);
      document.querySelector("main").scrollTo(0, 10_000);
      return over.scrollTop > 0 && document.querySelector("main").scrollTop === 0;
    })()`),
    "what is over them scrolls, and the pane doesn't",
  );
  assert.deepEqual(await page.evaluate(STANDS), held);
  await reload(page);
  await until(page, `${STRIP}?.messages.length === 2 && ${NAMED}`);
  await until(
    page,
    `document.querySelector(".action-bar-name")?.checkVisibility({ visibilityProperty: true })`,
  );
  assert.deepEqual(await page.evaluate(STANDS), held);
  assert.equal(await page.evaluate(foot), before);
});

interface Room {
  thread: number;
  least: number;
  strip: number;
  whole: number;
  scrolls: boolean;
  foot: number;
}

const ROOM = `(() => {
  const main = document.querySelector("main");
  const thread = document.querySelector("main .session-thread");
  const over = document.querySelector("main .chat-over");
  return {
    thread: thread.offsetHeight,
    least: Math.round(parseFloat(getComputedStyle(thread).minBlockSize)),
    strip: ${STRIP}.offsetHeight,
    whole: Math.min(${STRIP}.scrollHeight, ${STRIP}.parentElement.offsetHeight / 2),
    scrolls: over.scrollHeight > over.clientHeight,
    foot: main.getBoundingClientRect().bottom - ${COMPOSER}.getBoundingClientRect().bottom,
  };
})()`;

test("as a window gets shorter the thread gives way, then the unsent messages, then what is over them scrolls", async (t) => {
  const app = await serveBuild({ fixture: FIXTURE });
  t.after(() => app.stop());
  const page = await open(t, `/chat/${CHAT.session.id}`, 768, "", undefined, app);
  for (const count of [1, 2]) {
    await send(page, "A long thought about the ghost tapes. ".repeat(20).trim());
    await until(page, `${STRIP}.messages.length === ${count}`);
  }
  const stages = new Set<string>();
  const feet = new Set<number>();
  for (let height = 1100; height >= 480; height -= 20) {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width: 768,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.evaluate(
      `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))`,
    );
    const { thread, least, strip, whole, scrolls, foot }: Room = await page.evaluate(ROOM);
    const at = `${height}px: ${JSON.stringify({ thread, least, strip, whole, scrolls })}`;
    feet.add(foot);
    if (strip < whole - 1) assert.ok(Math.abs(thread - least) <= 1, at);
    if (scrolls) assert.equal(strip, 96, at);
    stages.add(scrolls ? "scrolls" : strip < whole - 1 ? "strip" : "thread");
  }
  assert.deepEqual([...stages], ["thread", "strip", "scrolls"]);
  assert.equal(feet.size, 1, "the composer stays at the foot");
});

for (const what of ["rename", "move"] as const) {
  test(`after a ${what} answered over a chat, the view shows the new path, its composer and what is typed in it as they were`, async (t) => {
    const app = await serveBuild({ fixture: FIXTURE });
    t.after(() => app.stop());
    const page = await open(t, `/chat/${CHAT.session.id}`, 1280, "", undefined, app);
    await until(page, `${COMPOSER} && !${COMPOSER}.disabled`);
    await page.evaluate(`${COMPOSER}.updateComplete.then(() => ${COMPOSER}.focus())`);
    await page.cdp("Input.insertText", { text: "A draft" });
    await until(page, `${COMPOSER}.value === "A draft"`);
    await page.evaluate(`navigation.navigate(document.querySelector("main .context-tabs a").href)
      .finished.then(() => undefined)`);
    await until(page, canDo(what));
    const dialog = `document.querySelector("dialog#context-${what}")`;
    await clickAt(page, contextAction(what));
    await until(page, `${dialog}.open`);
    await page.evaluate("void history.back()");
    await until(page, `${COMPOSER} && !${COMPOSER}.disabled`);
    const top = await page.evaluate(`${COMPOSER}.getBoundingClientRect().top`);
    const old = await page.evaluate(`${PATH}.text`);
    if (what === "rename") {
      await page.evaluate(`${dialog}.querySelector("input[name=name]").value = "renamed-now"`);
    } else {
      const root = `${dialog}.querySelector("sl-context-tree").shadowRoot.querySelector('[role="treeitem"] .row')`;
      await until(page, `${root} !== null`);
      await clickAt(page, root);
    }
    await until(page, `!${dialog}.querySelector("[type=submit]").disabled`);
    await clickAt(page, `${dialog}.querySelector("[type=submit]")`);
    await until(page, `!${dialog}.open && ${PATH}.text !== ${JSON.stringify(old)}`);
    const name = String(old).split("/").at(-1);
    assert.equal(
      await page.evaluate(`${PATH}.text`),
      what === "rename" ? String(old).replace(/[^/]+$/, "renamed-now") : name,
    );
    assert.deepEqual(
      await page.evaluate(`[${COMPOSER}.value, ${COMPOSER}.getBoundingClientRect().top]`),
      ["A draft", top],
    );
    assert.equal(await page.evaluate(`${TAB}.checkVisibility({ visibilityProperty: true })`), true);
  });
}

for (const [what, answer] of [
  ["can't be read", `return new Response("{}", { status: 503 });`],
  [
    "takes too long",
    `const from = performance.now();
    new MutationObserver(() => {
      if (document.querySelector("main .context-tabs")) window.drawnAfter ??= performance.now() - from;
    }).observe(document, { childList: true, subtree: true });
    await new Promise((_, stop) => {
      const { signal } = request[1] ?? request[0];
      signal.addEventListener("abort", () => stop(signal.reason));
    });`,
  ],
]) {
  test(`a path that ${what} shows the context's id, and the chat with it`, async (t) => {
    const page = await open(t, `/chat/${CHAT.session.id}`, 390, answer);
    await until(page, NAMED);
    assert.equal(await page.evaluate(`${PATH}.text`), DEEP);
    const waited: number | null = await page.evaluate("window.drawnAfter ?? null");
    if (waited !== null) assert.ok(waited >= 900 && waited < 2500, `${waited} ms`);
    await until(
      page,
      `document.querySelector("main .action-bar-name")?.checkVisibility({ visibilityProperty: true })`,
    );
    await page.evaluate("nameIt()");
    await page.evaluate("new Promise((resolve) => setTimeout(resolve, 200))");
    assert.equal(await page.evaluate(`${PATH}.text`), DEEP);
  });
}
