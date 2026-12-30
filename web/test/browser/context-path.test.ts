// The path over a context's views, in the built client over the fixture API. While a deep context's
// path is read its line says so, and nothing in sight moves when it arrives, at 390px and at
// 1280px, in each of the views that open with it: what it would move shows with it. A path that
// can't be read, or that takes too long, shows the context's id, and the view with it.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { CHATS, DEEP_CONTEXTS, DEEP_FIXTURE, ITEMS, manyChats } from "./support/api.ts";
import { openWith } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

const DEEP = DEEP_CONTEXTS.findings.id;
const CHAT = {
  ...structuredClone(CHATS.psyops),
  session: {
    ...CHATS.psyops.session,
    id: "99999999-0000-4000-8000-000000000002",
    context_id: DEEP,
  },
};

const VIEWS: [string, string][] = [
  ["the Context tab", ""],
  ["the Chat tab", "/chat"],
  ["a chat", `/chat/${CHAT.session.id}`],
  ["a search", "/search?q=ghost"],
  ["an item", `/items/${ITEMS.tape1.item.id}`],
];

let browser: Browser;
let app: Served;

before(async () => {
  browser = await launch();
  const many = manyChats(DEEP_CONTEXTS.findings);
  app = await serveBuild({
    fixture: { ...DEEP_FIXTURE, ...many, chats: [...(many.chats ?? []), CHAT] },
  });
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

interface Case {
  after(fn: () => Promise<void>): void;
}

async function open(t: Case, path: string, width: number, answer: string): Promise<Page> {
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
        const read = window.fetch;
        const named = new Promise((resolve) => (window.nameIt = resolve));
        window.fetch = async (...request) => {
          const { pathname } = new URL(request[0]?.url ?? request[0], location.href);
          if (pathname.endsWith("${DEEP}/path")) { ${answer} }
          return read(...request);
        };
      }`,
    });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}contexts/${DEEP}${path}`);
  return page;
}

const PATH = `document.querySelector("main sl-context-path")`;
const NAMED = `${PATH}?.matches(":state(named)")`;
const LINK = `document.querySelector("main .context-tabs a")`;

const inSight = (page: Page): Promise<number[]> =>
  page.evaluate(`(() => {
    window.parts ??= [...document.querySelectorAll("main *")].filter((part) =>
      !part.closest(".context-path") && part.checkVisibility({ visibilityProperty: true }) &&
      part.matches("a, button, input, select, h2, li, sl-composer"));
    return parts.map((part) => part.getBoundingClientRect().top);
  })()`);

describe("while a deep path is read", () => {
  for (const width of [390, 1280]) {
    for (const [view, path] of VIEWS) {
      test(`at ${width}px nothing in sight of ${view} moves as it arrives`, async (t) => {
        const page = await open(t, path, width, "await named;");
        await until(page, `document.querySelector(".context-path-reading")?.checkVisibility()`);
        await page.evaluate("new Promise((resolve) => setTimeout(resolve, 300))");
        const before = await inSight(page);
        const line = await page.evaluate(`${PATH}.parentElement.offsetHeight`);
        await page.evaluate("nameIt()");
        await until(page, NAMED);
        assert.deepEqual(await inSight(page), before);
        assert.equal(
          await page.evaluate(`${LINK}.checkVisibility({ visibilityProperty: true })`),
          true,
        );
        assert.equal(
          await page.evaluate(`document.querySelector(".context-path-reading").checkVisibility()`),
          false,
        );
        if (width === 390) {
          assert.ok(
            ((await page.evaluate(`${PATH}.parentElement.offsetHeight`)) as number) >
              (line as number),
          );
        }
      });
    }
  }
});

for (const [what, answer] of [
  ["can't be read", `return new Response("{}", { status: 503 });`],
  ["takes too long", "await named;"],
]) {
  test(`a path that ${what} shows the context's id, and the chat with it`, async (t) => {
    const page = await open(t, `/chat/${CHAT.session.id}`, 390, answer);
    await until(page, NAMED);
    assert.equal(await page.evaluate(`${PATH}.text`), DEEP);
    await until(
      page,
      `document.querySelector("main .chat-name")?.checkVisibility({ visibilityProperty: true })`,
    );
    await page.evaluate("nameIt()");
    await page.evaluate("new Promise((resolve) => setTimeout(resolve, 200))");
    assert.equal(await page.evaluate(`${PATH}.text`), DEEP);
  });
}
