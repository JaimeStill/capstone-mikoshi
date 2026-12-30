// What is typed in a chat or a new chat and not sent yet, in the built client over the fixture API,
// in both layouts. It is there again when the person comes back to its chat, or to a new chat of
// its context, by Back or by a link, and each has its own; a change of layout leaves it; and a
// reload, for it is in no storage, doesn't bring it back. One that is sent is gone from the field,
// whether the service takes it, refuses it, when it is the unsent message alone, or queues it, and
// it goes once. One whose chat or context was deleted is gone too, the others staying.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { LAYOUTS } from "../../src/arrangement.ts";
import type { Layout } from "../../src/arrangement.ts";
import { CHATS, CONTEXTS, problem } from "./support/api.ts";
import type { SendTrouble } from "./support/api.ts";
import { clickAt, mounted, openWith, press, reload } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

interface Case {
  after(fn: () => Promise<void>): void;
}

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

interface World {
  app: Served;
  sent: string[];
  next?: SendTrouble;
  create?: SendTrouble;
}

async function serve(t: Case, answerHold?: Promise<unknown>): Promise<World> {
  const sent: string[] = [];
  const world: Partial<World> & Pick<World, "sent"> = { sent };
  world.app = await serveBuild({
    fixture: {
      answerHold,
      sending: (request, text) => {
        if (request === "create") return world.create;
        sent.push(text);
        return world.next;
      },
    },
  });
  t.after(() => (world as World).app.stop());
  return world as World;
}

const CONTEXT = CONTEXTS.psyops.id;
const ABOVE = CONTEXTS.share.id;
const NEW = `contexts/${CONTEXT}/chat`;
const NEW_ABOVE = `contexts/${ABOVE}/chat`;
const CHAT = `${NEW}/${CHATS.quiet.session.id}`;
const OTHER = `${NEW}/${CHATS.psyops.session.id}`;
const FAR = `contexts/${CHATS.asking.session.context_id}/chat`;
const TEXT = "Which tapes were added\nthis week?";

async function open(t: Case, { app }: World, path: string, layout: Layout): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.cdp("Page.enable");
    await page.cdp("Page.addScriptToEvaluateOnNewDocument", {
      source: `try { localStorage.setItem("mikoshi.layout", "${layout}"); } catch {}`,
    });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await ready(page, path);
  return page;
}

const COMPOSER = `document.querySelector("main sl-composer")`;
const TYPED = `${COMPOSER}.shadowRoot.querySelector("textarea").value`;

async function ready(page: Page, path: string): Promise<void> {
  await until(
    page,
    `location.pathname.endsWith(${JSON.stringify(path)}) || ${JSON.stringify(path)} === ""`,
  );
  await mounted(page, /\/chat$/.test(path) ? "app-chat" : "app-session");
  await until(page, `${COMPOSER} && !${COMPOSER}.disabled`);
  await page.evaluate(`${COMPOSER}.updateComplete.then(() => undefined)`);
}

async function goes(page: Page, path: string): Promise<void> {
  await page.evaluate(`navigation.navigate(new URL(${JSON.stringify(path)}, document.baseURI).href)
    .finished.then(() => undefined)`);
  await ready(page, path);
}

async function type(page: Page, text: string): Promise<void> {
  await page.evaluate(`${COMPOSER}.focus()`);
  await page.cdp("Input.insertText", { text });
  await until(page, `${COMPOSER}.value.endsWith(${JSON.stringify(text)})`);
}

const typed = (page: Page): Promise<string> => page.evaluate(TYPED);

const stored = (page: Page, text: string): Promise<boolean> =>
  page.evaluate(`[localStorage, sessionStorage].some((storage) =>
    JSON.stringify({ ...storage }).includes(${JSON.stringify(JSON.stringify(text).slice(1, -1))}))`);

for (const layout of LAYOUTS) {
  describe(`in ${layout}`, () => {
    test("each chat and each new chat has its own again, by a link and by Back, until a reload", async (t) => {
      const page = await open(t, await serve(t), NEW, layout);
      const texts: [string, string][] = [
        [NEW, "For a new chat"],
        [CHAT, TEXT],
        [OTHER, "For the other"],
        [NEW_ABOVE, "For one above"],
      ];
      for (const [path, text] of texts) {
        await goes(page, path);
        assert.equal(await typed(page), "", path);
        await type(page, text);
        assert.equal(await stored(page, text), false, "in no storage");
      }
      for (const [path, text] of texts) {
        await goes(page, path);
        assert.equal(await typed(page), text, path);
      }
      await page.evaluate("history.back()");
      await ready(page, OTHER);
      assert.equal(await typed(page), "For the other");
      await reload(page);
      await ready(page, OTHER);
      assert.equal(await typed(page), "");
    });

    test("one sent is gone from the field and goes once, and one refused is the unsent message alone", async (t) => {
      const world = await serve(t);
      const page = await open(t, world, CHAT, layout);
      await type(page, TEXT);
      await goes(page, OTHER);
      await goes(page, CHAT);
      await page.evaluate(`${COMPOSER}.focus()`);
      await press(page, "Enter");
      await until(page, `!${COMPOSER}.busy && ${TYPED} === ""`);
      await goes(page, OTHER);
      await goes(page, CHAT);
      assert.equal(await typed(page), "");
      assert.deepEqual(world.sent, [TEXT]);

      world.next = { refused: problem(400, "the message is too long") };
      await type(page, "Refused");
      await press(page, "Enter");
      const unsent = `document.querySelector("main sl-unsent-messages")?.messages.map(({ text }) => text).join()`;
      await until(page, `${unsent} === "Refused"`);
      await goes(page, OTHER);
      await goes(page, CHAT);
      assert.equal(await typed(page), "");
      assert.equal(await page.evaluate(unsent), "Refused");
      assert.deepEqual(world.sent, [TEXT, "Refused"]);
    });

    test("a first message is gone from the new chat, sent or refused", async (t) => {
      const world = await serve(t);
      world.create = { refused: problem(400, "the message is too long") };
      const page = await open(t, world, NEW, layout);
      await type(page, TEXT);
      await press(page, "Enter");
      await until(
        page,
        `document.querySelector("main sl-unsent-messages")?.messages.length === 1 && !${COMPOSER}.disabled`,
      );
      await goes(page, CHAT);
      await goes(page, NEW);
      assert.equal(await typed(page), "");
      world.create = undefined;
      await type(page, "Another");
      await press(page, "Enter");
      await mounted(page, "app-session");
      await until(page, `!${COMPOSER}.busy && !${COMPOSER}.disabled`);
      assert.equal(await typed(page), "");
      await page.evaluate("history.back()");
      await ready(page, NEW);
      assert.equal(await typed(page), "");
      assert.deepEqual(world.sent, ["Another"]);
    });

    test("one queued while an answer runs is gone from the field", async (t) => {
      const world = await serve(t, new Promise(() => {}));
      const page = await open(t, world, CHAT, layout);
      for (const text of ["First", "Second"]) {
        await type(page, text);
        await press(page, "Enter");
        await until(page, `${COMPOSER}.busy && ${TYPED} === ""`);
      }
      await until(page, `document.querySelectorAll("main .queued-message").length === 1`);
      await type(page, "Third");
      await goes(page, OTHER);
      await goes(page, CHAT);
      assert.equal(await typed(page), "Third");
      assert.deepEqual(world.sent, ["First", "Second"]);
    });

    test("one whose chat is deleted goes, and the others stay", async (t) => {
      const page = await open(t, await serve(t), NEW, layout);
      await type(page, "For a new chat");
      await goes(page, CHAT);
      await type(page, TEXT);
      const remove = `document.querySelector('main .chat-actions > [data-action="delete"]')`;
      await until(page, `${remove} && !${remove}.ariaDisabled`);
      await clickAt(page, remove);
      await clickAt(page, `document.querySelector("#chat-delete [type=submit]")`);
      await ready(page, NEW);
      assert.equal(await typed(page), "For a new chat");
      await page.evaluate(`navigation.navigate(new URL("${CHAT}", document.baseURI).href)
        .finished.then(() => undefined)`);
      await mounted(page, "app-session");
      await until(page, `document.querySelector("main .session-problem").textContent !== ""`);
      assert.equal(await page.evaluate(`${COMPOSER}.value`), "");
    });

    test("those in and beneath a deleted context go, and the others stay", async (t) => {
      const page = await open(t, await serve(t), FAR, layout);
      await type(page, "Far");
      for (const path of [NEW, CHAT, NEW_ABOVE]) {
        await goes(page, path);
        await type(page, `At ${path}`);
      }
      const remove = `document.querySelector('sl-drawer [data-action="delete"]')`;
      await page.evaluate(`navigation.navigate(new URL("contexts/${CONTEXT}", document.baseURI).href)
        .finished.then(() => undefined)`);
      await mounted(page, "app-context");
      await until(page, `!${remove}.disabled`);
      await clickAt(page, remove);
      await clickAt(page, `document.querySelector("#context-delete [type=submit]")`);
      await until(page, `location.pathname.endsWith("contexts/${ABOVE}")`);
      await mounted(page, "app-context");
      const at = (path: string): Promise<string> =>
        page
          .evaluate(
            `navigation.navigate(new URL(${JSON.stringify(path)}, document.baseURI).href)
              .finished.then(() => undefined)`,
          )
          .then(() => mounted(page, path === CHAT ? "app-session" : "app-chat"))
          .then(() => page.evaluate(`${COMPOSER}.value`));
      assert.equal(await at(NEW), "");
      assert.equal(await at(CHAT), "");
      assert.equal(await at(NEW_ABOVE), `At ${NEW_ABOVE}`);
      assert.equal(await at(FAR), "Far");
    });
  });
}

test("a change of layout leaves what is typed", async (t) => {
  for (const path of [NEW, CHAT]) {
    const page = await open(t, await serve(t), path, "standard");
    await type(page, TEXT);
    await page.evaluate(`document.activeElement.blur()`);
    await press(page, "s");
    await until(page, `document.querySelector("#settings").open`);
    await press(page, "ArrowRight");
    await until(page, `document.documentElement.dataset.layout === "places"`);
    await press(page, "Escape");
    assert.equal(await typed(page), TEXT);
    await goes(page, OTHER);
    await goes(page, path);
    assert.equal(await typed(page), TEXT);
  }
});
