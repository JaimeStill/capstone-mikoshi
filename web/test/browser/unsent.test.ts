// The messages that weren't sent, in the built client over the fixture API, whose requests the case
// refuses, holds, or drops before or after they are stored. A first message whose session can't be
// made stands over the sessions view's field, and a later one over its session's, with its reason,
// Send again, Copy, and Discard, what the person is typing untouched; a notice leads to it from
// another view, after a reload too. A message whose answer was lost is looked for: one the service
// stored shows as waiting, one it didn't as unsent, and one it may have says so on the button. A
// press sends once, pressed twice or in two pages, with the browser's locks and without. A stop
// before the answer began looks for the message, and one after shows it as waiting. A page whose
// storage is refused keeps the message and says that it doesn't last. A discarded message is put
// back until the person leaves, by keyboard alone. At 390px and 1280px, light and dark, with long
// messages nothing is out of reach or past the pane sideways. In a window 480px tall, in either
// layout, what stands over the field comes into sight with the chat and doesn't move after, in half
// the view at most; where the chat can't be read it stands all the same.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { SETTLED, launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { LAYOUTS } from "../../src/arrangement.ts";
import {
  ANSWER,
  API,
  CHATS,
  CONTEXTS,
  DEEP_FIXTURE,
  LONG_CHAT,
  LONG_TEXT,
  problem,
} from "./support/api.ts";
import type { Answer, SendTrouble } from "./support/api.ts";
import { clickAt, mounted, openWith, press, reload } from "./support/app.ts";
import { openIn } from "./support/arranged.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

type Context = { after(fn: () => Promise<void> | void): void };

const CONTEXT = CONTEXTS.psyops.id;
const SESSION = CHATS.quiet.session.id;
const HERE = `contexts/${CONTEXT}/chat/${SESSION}`;

interface Trouble {
  next?: SendTrouble;
  create?: SendTrouble;
  sent: string[];
  received?(): void;
}

async function serve(
  t: Context,
  answerHold?: Promise<unknown>,
): Promise<{ app: Served; trouble: Trouble }> {
  const trouble: Trouble = { sent: [] };
  const app = await serveBuild({
    fixture: {
      answerHold,
      sending: (request, text) => {
        if (request === "create") return trouble.create;
        trouble.sent.push(text);
        trouble.received?.();
        return trouble.next;
      },
    },
  });
  t.after(() => app.stop());
  return { app, trouble };
}

async function open(
  app: Served,
  path: string,
  t: Context,
  { width = 1280, height = 720, scheme = "light", script = "" } = {},
): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: scheme }],
    });
    await page.cdp("Page.enable");
    if (script) await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: script });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, /\/chat$/.test(path) ? "app-chat" : "app-session");
  return page;
}

const COMPOSER = `document.querySelector("main sl-composer")`;
const STRIP = `document.querySelector("main sl-unsent-messages")`;
const ENTRY = `${STRIP}?.shadowRoot?.querySelector("li")`;

async function type(page: Page, text: string): Promise<void> {
  await until(page, `${COMPOSER} && !${COMPOSER}.disabled`);
  await page.evaluate(`${COMPOSER}.updateComplete.then(() => ${COMPOSER}.focus())`);
  await page.cdp("Input.insertText", { text });
  await until(page, `${COMPOSER}.value.endsWith(${JSON.stringify(text)})`);
}

async function send(page: Page, text: string): Promise<void> {
  await type(page, text);
  await press(page, "Enter");
}

const button = (name: string) => `${ENTRY}.querySelector("button.${name}")`;

interface Standing {
  text: string;
  reason: string;
  first: string;
}

const SAID = `(element) => [...element.querySelectorAll(".alternatives > :not([aria-hidden])")]
  .map((shown) => shown.textContent).join("")`;

const standing = (page: Page): Promise<Standing[]> =>
  page.evaluate(`${STRIP}.updateComplete.then(() => {
    const said = ${SAID};
    return [...${STRIP}.shadowRoot.querySelectorAll("li")].map((entry) => ({
      text: entry.querySelector(".text").textContent,
      reason: said(entry.querySelector(".reason")),
      first: said(entry.querySelector(".first")),
    }));
  })`);

const stands = (page: Page, reason: string): Promise<unknown> =>
  until(
    page,
    `${ENTRY} && (${SAID})(${ENTRY}.querySelector(".reason")).startsWith(${JSON.stringify(reason)})`,
  );

const COPIES = `Object.keys(localStorage).filter((key) => key.startsWith("mikoshi.unsent."))`;

const noneStands = (page: Page): Promise<unknown> =>
  until(page, `${STRIP}?.hidden === true && ${STRIP}.messages.length === 0`);

const noneLeft = async (page: Page): Promise<void> => {
  await until(page, `${COPIES}.length === 0`);
  await noneStands(page);
};

const queued = (page: Page, texts: string[]): Promise<unknown> =>
  until(
    page,
    `JSON.stringify([...document.querySelectorAll(".queued-text")].map((it) => it.textContent)) ===
      ${JSON.stringify(JSON.stringify(texts))}`,
  );

const said = (page: Page): Promise<unknown> =>
  until(
    page,
    `document.querySelector("sl-chat-thread")?.items?.at(-1)?.content?.[0].text.includes("matches")`,
  );

const REFUSED = { refused: problem(400, "the message is too long") };
const TEXT = "Which tapes were added this week?";

test("a first message whose session can't be made stands over the field, and begins one when it is sent again", async (t) => {
  const { app, trouble } = await serve(t);
  trouble.create = REFUSED;
  const page = await open(app, `contexts/${CONTEXT}/chat`, t);
  await send(page, TEXT);
  await stands(page, "Your message wasn't sent. Bad Request: the message is too long");
  assert.equal(await page.evaluate(`${COMPOSER}.value`), "", "the field is the person's");
  await reload(page);
  await stands(page, "Your message wasn't sent.");
  trouble.create = undefined;
  await clickAt(page, button("first"));
  await mounted(page, "app-session");
  await said(page);
  assert.deepEqual(trouble.sent, [TEXT]);
  await noneLeft(page);
});

test("a refused message stands over its session's field, what is typed untouched, and a notice leads to it after a reload", async (t) => {
  const { app, trouble } = await serve(t);
  trouble.next = REFUSED;
  const page = await open(app, HERE, t);
  await send(page, TEXT);
  await type(page, "Another thought");
  await stands(page, "Your message wasn't sent.");
  assert.deepEqual(await standing(page), [
    {
      text: TEXT,
      reason: "Your message wasn't sent. Bad Request: the message is too long",
      first: "Send again",
    },
  ]);
  assert.equal(await page.evaluate(`${COMPOSER}.value`), "Another thought");
  assert.equal(await page.evaluate(`document.querySelector(".session-problem").textContent`), "");
  assert.equal(
    await page.evaluate(`${STRIP}.nextElementSibling === ${COMPOSER}`),
    true,
    "directly over the field",
  );

  await page.goto(`${app.origin}${app.base}signals`);
  await mounted(page, "app-signals");
  await until(page, `document.querySelector(".notices-count").textContent === "1"`);
  assert.equal(
    await page.evaluate(`document.querySelector(".notices-list a").textContent`),
    `“${TEXT}” wasn't sent`,
  );
  await press(page, "n");
  await until(page, `document.querySelector("#notices").matches(":popover-open")`);
  await clickAt(page, `document.querySelector(".notices-list a")`);
  await mounted(page, "app-session");
  await stands(page, "Your message wasn't sent.");

  trouble.next = undefined;
  await clickAt(page, button("first"));
  await said(page);
  await noneLeft(page);
  assert.equal(await page.evaluate(`document.querySelector(".notices-count").hidden`), true);
  assert.deepEqual(trouble.sent, [TEXT, TEXT]);
});

test("a message whose answer was lost shows as waiting when the service stored it, and as unsent when it didn't", async (t) => {
  const { app, trouble } = await serve(t);
  trouble.next = { dropped: "after" };
  const page = await open(app, HERE, t);
  await send(page, TEXT);
  await queued(page, [TEXT]);
  await noneLeft(page);
  assert.deepEqual(trouble.sent, [TEXT]);

  trouble.next = { dropped: "before" };
  await send(page, "And last week?");
  await stands(page, "Looking in the chat");
  await stands(page, "Your message wasn't sent.");
  assert.equal(
    await page.evaluate(`${ENTRY}.querySelector(".text").textContent`),
    "And last week?",
  );
  await queued(page, [TEXT]);
});

test("a message that may have arrived says so on the button, and goes on the press after", async (t) => {
  const { app, trouble } = await serve(t);
  trouble.next = { dropped: "before" };
  const page = await open(app, HERE, t);
  await send(page, TEXT);
  await stands(page, "Your message wasn't sent.");
  trouble.next = undefined;
  await page.evaluate(`fetch(${JSON.stringify(`${API}contexts/${CONTEXT}/sessions/${SESSION}/messages`)}, {
    method: "POST", body: JSON.stringify({ text: "Someone else's" }),
  }).then((response) => response.text())`);
  trouble.sent = [];
  await clickAt(page, button("first"));
  await stands(page, "No answer came, so your message may have arrived.");
  assert.equal((await standing(page))[0].first, "Send again, though it may have arrived");
  assert.deepEqual(trouble.sent, [], "nothing was sent");
  assert.equal(
    await page.evaluate(`${STRIP}.shadowRoot.activeElement === ${button("first")}`),
    true,
    "the focus stays on the button",
  );
  await press(page, "Enter");
  await noneLeft(page);
  assert.deepEqual(trouble.sent, [TEXT]);
});

test("a reload while a message is held finds what became of it", async (t) => {
  let release = () => {};
  const { app, trouble } = await serve(t);
  trouble.next = { hold: new Promise<void>((resolve) => (release = resolve)), dropped: "after" };
  const received = new Promise<void>((resolve) => (trouble.received = resolve));
  const page = await open(app, HERE, t);
  await send(page, TEXT);
  await received;
  await reload(page);
  await stands(page, "Looking in the chat");
  release();
  await queued(page, [TEXT]);
  await noneLeft(page);
});

const NO_LOCKS = "delete Navigator.prototype.locks;";

for (const [how, script] of [
  ["with the browser's locks", ""],
  ["without them", NO_LOCKS],
]) {
  test(`pressed twice, and in two pages, a message goes once, ${how}`, async (t) => {
    const { app, trouble } = await serve(t);
    trouble.next = REFUSED;
    const page = await open(app, HERE, t, { script });
    assert.equal(await page.evaluate(`"locks" in navigator`), script === "");
    await send(page, TEXT);
    await stands(page, "Your message wasn't sent.");
    const other = await open(app, HERE, t, { script });
    await stands(other, "Your message wasn't sent.");
    trouble.next = undefined;
    trouble.sent = [];
    const twice = `(() => { const first = ${button("first")}; first.click(); first.click(); })()`;
    await Promise.all([page.evaluate(twice), other.evaluate(twice)]);
    await noneLeft(page);
    await noneLeft(other);
    assert.deepEqual(trouble.sent, [TEXT]);
  });
}

test("a stop before the answer began looks for the message, and one after it shows the message as waiting", async (t) => {
  const { app, trouble } = await serve(t, new Promise(() => {}));
  trouble.next = { hold: new Promise(() => {}) };
  const page = await open(app, HERE, t);
  await send(page, TEXT);
  await until(page, `document.querySelector(".session-status").textContent === "Answering…"`);
  await press(page, "Escape");
  await stands(page, "Looking in the chat");
  await stands(page, "Your message wasn't sent.");
  assert.equal(await page.evaluate(`document.querySelector(".session-status").textContent`), "");

  trouble.next = undefined;
  await clickAt(page, button("first"));
  await until(
    page,
    `document.querySelector("sl-chat-thread").items.at(-1)?.content?.[0].text === ${JSON.stringify(ANSWER.opening.join(""))}`,
  );
  await page.evaluate(`${COMPOSER}.focus()`);
  await press(page, "Escape");
  await queued(page, [TEXT]);
  await noneLeft(page);
});

test("a page whose storage is refused keeps the message, and says that it doesn't last", async (t) => {
  const { app, trouble } = await serve(t);
  trouble.next = REFUSED;
  const page = await open(app, HERE, t, {
    script: `Object.defineProperty(window, "localStorage", { get() { throw new DOMException("", "SecurityError"); } });`,
  });
  await send(page, TEXT);
  await stands(page, "Your message wasn't sent.");
  assert.match((await standing(page))[0].reason, /It lasts only while this page is open/);
  trouble.next = undefined;
  await clickAt(page, button("first"));
  await said(page);
  await noneStands(page);
});

test("by keyboard, a message is discarded, put back, and copied, and one left discarded is gone", async (t) => {
  const { app, trouble } = await serve(t);
  trouble.next = REFUSED;
  const page = await open(app, HERE, t);
  await send(page, TEXT);
  await stands(page, "Your message wasn't sent.");
  const height = `${ENTRY}.getBoundingClientRect().height`;
  const tall = await page.evaluate(height);
  await page.evaluate(`${button("discard")}.focus()`);
  await press(page, "Enter");
  await stands(page, "Discarded.");
  assert.equal(await page.evaluate(`document.querySelector(".notices-count").hidden`), true);
  assert.equal(await page.evaluate(height), tall, "nothing moves");
  assert.equal((await standing(page))[0].first, "Put back");
  await press(page, "Enter");
  await stands(page, "Your message wasn't sent.");
  await page.evaluate(`${button("copy")}.focus()`);
  await press(page, "Enter");
  await until(page, `(${SAID})(${button("copy")}) === "Copied"`);
  await page.evaluate(`${button("discard")}.focus()`);
  await press(page, "Enter");
  await stands(page, "Discarded.");
  await clickAt(page, `document.querySelector('.context-tabs nav a[href$="/chat"]')`);
  await mounted(page, "app-chat");
  await until(page, `${COPIES}.length === 0`);
});

test("a message whose session is gone can only be copied or discarded", async (t) => {
  const { app, trouble } = await serve(t);
  trouble.next = REFUSED;
  const page = await open(app, HERE, t);
  await send(page, TEXT);
  await stands(page, "Your message wasn't sent.");
  const gone = `contexts/${CONTEXT}/chat/00000000-0000-4000-8000-00000000dead`;
  await page.evaluate(`(() => {
    const key = Object.keys(localStorage).find((key) => key.startsWith("mikoshi.unsent."));
    const copy = JSON.parse(localStorage.getItem(key));
    copy.chat = "00000000-0000-4000-8000-00000000dead";
    localStorage.setItem(key, JSON.stringify(copy));
  })()`);
  await page.goto(`${app.origin}${app.base}${gone}`);
  await stands(page, "This chat is gone");
  const note = `document.querySelector("main .view-gone")`;
  assert.deepEqual(await page.evaluate(`${note}.innerText.split("\\n").filter(Boolean)`), [
    "Nothing is at this place. It may have been deleted.",
    "Open its context's chats",
  ]);
  assert.equal(await page.evaluate(`${button("first")}.checkVisibility()`), false);
  assert.equal(await page.evaluate(`${button("copy")}.checkVisibility()`), true);
  assert.equal(await page.evaluate(`${button("discard")}.checkVisibility()`), true);
});

const LONG = `${"Write me a table of every record we keep, and who keeps it now. ".repeat(12)}\n${"x".repeat(300)}`;

for (const [width, scheme] of [
  [390, "light"],
  [390, "dark"],
  [1280, "light"],
  [1280, "dark"],
] as const) {
  test(`at ${width}px, ${scheme}, long messages stay in the pane, the composer in reach`, async (t) => {
    const { app, trouble } = await serve(t);
    trouble.next = REFUSED;
    const page = await open(app, HERE, t, { width, scheme });
    for (const [count, text] of [LONG, "Second", "Third", "Fourth"].entries()) {
      await send(page, text);
      await until(page, `${STRIP}.shadowRoot?.querySelectorAll("li").length === ${count + 1}`);
    }
    const seen: { sideways: string[]; composer: boolean; share: number; main: boolean } =
      await page.evaluate(`(() => {
        const main = document.querySelector("main");
        const box = main.getBoundingClientRect();
        const parts = [...document.querySelectorAll("main *"), ...${STRIP}.shadowRoot.querySelectorAll("*")];
        const view = main.firstElementChild;
        return {
          sideways: parts.filter((part) => part.checkVisibility() &&
            !part.matches(".visually-hidden") &&
            part.getBoundingClientRect().right > box.right + 0.5).map((part) => part.className || part.localName),
          composer: ${COMPOSER}.getBoundingClientRect().bottom <= box.bottom,
          share: ${STRIP}.getBoundingClientRect().height / view.getBoundingClientRect().height,
          main: main.scrollHeight <= main.clientHeight && document.documentElement.scrollWidth <= innerWidth,
        };
      })()`);
    assert.deepEqual(seen.sideways, []);
    assert.equal(
      await page.evaluate(`(() => {
        ${STRIP}.scrollTop = ${STRIP}.scrollHeight;
        const last = ${STRIP}.shadowRoot.querySelector("li:last-child").getBoundingClientRect();
        const strip = ${STRIP}.getBoundingClientRect();
        return last.top >= strip.top && last.bottom <= strip.bottom;
      })()`),
      true,
      "the last message is reached by scrolling the strip",
    );
    assert.deepEqual(
      [seen.composer, seen.main, seen.share <= 0.51],
      [true, true, true],
      `${seen.share}`,
    );
  });
}

const PLACES = `window.places = new Set();
  (function look() {
    const strip = document.querySelector("main sl-unsent-messages");
    if (strip?.checkVisibility({ visibilityProperty: true })) {
      const { top, height } = strip.getBoundingClientRect();
      places.add(top + " " + height);
    }
    requestAnimationFrame(look);
  })();`;

for (const layout of LAYOUTS) {
  for (const width of [390, 768, 1280]) {
    test(`in ${layout}, at ${width}px and 480px tall, what wasn't sent holds its place as the chat arrives`, async (t) => {
      const asking = structuredClone(CHATS.asking);
      asking.session.name = LONG_CHAT.session.name;
      for (const [chat, text, read] of [
        [CHATS.quiet, TEXT, undefined],
        [LONG_CHAT, LONG_TEXT, undefined],
        [asking, TEXT, undefined],
        [LONG_CHAT, TEXT, problem(503, "the store is away")],
      ] as const) {
        const store: { away?: Promise<Answer | undefined> } = {};
        const app = await serveBuild({
          fixture: {
            ...DEEP_FIXTURE,
            chats: [LONG_CHAT, asking],
            sending: () => REFUSED,
            meeting: () => store.away,
          },
        });
        t.after(() => app.stop());
        const { context_id, id } = chat.session;
        const page = await openIn(t, browser, app, `contexts/${context_id}/chat/${id}`, {
          layout,
          width,
          height: 480,
          script: PLACES,
        });
        await mounted(page, "app-session");
        await send(page, text);
        await stands(page, "Your message wasn't sent.");

        const { promise, resolve } = Promise.withResolvers<Answer | undefined>();
        store.away = promise;
        await reload(page);
        await until(
          page,
          `document.querySelector(".session-reading")?.textContent === "Reading the chat…"`,
        );
        await until(page, `${ENTRY} != null`);
        await page.evaluate(SETTLED);
        resolve(read);
        await until(
          page,
          read
            ? `document.querySelector(".session-problem").textContent !== ""`
            : `!${COMPOSER}.disabled`,
        );
        await until(page, `${STRIP}.checkVisibility({ visibilityProperty: true })`);
        await page.evaluate(SETTLED);
        const at = `${chat.session.name ?? "a chat without a name"}${read ? ", which can't be read" : ""}`;
        assert.equal(await page.evaluate("places.size"), 1, at);
        const share: number = await page.evaluate(`${STRIP}.offsetHeight /
          document.querySelector("main").firstElementChild.offsetHeight`);
        assert.ok(share <= 0.5, `${at}: ${share} of the view`);
      }
    });
  }
}
