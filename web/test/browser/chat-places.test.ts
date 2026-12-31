// A chat and a new chat in the layout places, in the built client over the fixture API. Under a
// chat's name stands its context, in smaller letters, and a screen reader meets the name first; a
// new chat is headed New chat, over its context and a line that says what to do, its field at the
// foot. Neither, nor any other view of a context, has the tabs, the way to all chats, or the
// context's own chats, for the eye, Tab, or a screen reader, and in standard nothing of a new
// chat's shows. Either's heading can take the focus. At 390, 768, and 1280px, light and dark, with
// a name of 200 characters, a path five deep, a long text, and long unsent messages, nothing goes
// past the pane sideways, the page doesn't scroll, and nothing moves as a chat arrives. Where a
// chat's rows outgrow the pane nothing moves either, in both layouts.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { SETTLED, launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { LAYOUTS } from "../../src/arrangement.ts";
import { CHATS, CONTEXTS, DEEP_CONTEXTS, DEEP_FIXTURE, ITEMS, problem } from "./support/api.ts";
import type { Chat, FixtureOptions } from "./support/api.ts";
import { mounted, press } from "./support/app.ts";
import { openIn } from "./support/arranged.ts";
import type { Case, Opening } from "./support/arranged.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const HERE = CONTEXTS.psyops.id;
const DEEP = DEEP_CONTEXTS.findings.id;
const NAME = "Which of the carriers may still deliver to the northern quay? "
  .repeat(4)
  .slice(0, 200);
const LONG: Chat = {
  ...structuredClone(CHATS.psyops),
  session: {
    ...CHATS.psyops.session,
    id: "99999999-0000-4000-8000-000000000003",
    context_id: DEEP,
    name: NAME,
  },
};
const CHAT = `contexts/${HERE}/chat/${CHATS.psyops.session.id}`;

async function serve(t: Case, fixture: FixtureOptions = {}): Promise<Served> {
  const app = await serveBuild({ fixture: { ...DEEP_FIXTURE, chats: [LONG], ...fixture } });
  t.after(() => app.stop());
  return app;
}

const open = (t: Case, app: Served, path: string, opening?: Opening): Promise<Page> =>
  openIn(t, browser, app, path, opening);

const COMPOSER = `document.querySelector("main sl-composer")`;
const HEADING = `document.querySelector("main .action-bar-name")`;
const PATH = `document.querySelector("main .context-path")`;
const STRIP = `document.querySelector("main sl-unsent-messages")`;

const isReady = (page: Page): Promise<unknown> =>
  until(
    page,
    `${COMPOSER} && !${COMPOSER}.disabled && !document.querySelector("main [aria-busy=true]")`,
  );

interface Node {
  nodeId: string;
  ignored: boolean;
  role?: { value: string };
  name?: { value: string };
  childIds?: string[];
}

async function read(page: Page): Promise<string[]> {
  const { nodes }: { nodes: Node[] } = await page.cdp("Accessibility.getFullAXTree");
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const told: string[] = [];
  const walk = (node: Node | undefined): void => {
    if (!node) return;
    const { ignored, role, name, childIds = [] } = node;
    if (!ignored && ["heading", "StaticText", "navigation", "link"].includes(role?.value ?? "")) {
      told.push(`${role?.value} ${name?.value}`);
    }
    for (const id of childIds) walk(byId.get(id));
  };
  walk(nodes.find(({ role }) => role?.value === "main"));
  return told;
}

interface Box {
  left: number;
  top: number;
  bottom: number;
}

const boxes = (page: Page): Promise<Record<"name" | "path" | "composer" | "main", Box>> =>
  page.evaluate(`Object.fromEntries(Object.entries({
    name: ${HEADING}, path: ${PATH}, composer: ${COMPOSER}, main: document.querySelector("main"),
  }).map(([part, element]) => [part, element.getBoundingClientRect().toJSON()]))`);

const sizes = (page: Page): Promise<number[]> =>
  page.evaluate(
    `[${HEADING}, document.querySelector("main"), ${PATH}].map((it) => parseFloat(getComputedStyle(it).fontSize))`,
  );

describe("in places", () => {
  for (const width of [390, 1280]) {
    test(`at ${width}px a chat's context stands under its name, in smaller letters, and is read after it`, async (t) => {
      const page = await open(t, await serve(t), CHAT, { width });
      await mounted(page, "app-session");
      await isReady(page);
      const { name, path } = await boxes(page);
      assert.ok(path.top >= name.bottom && path.top - name.bottom < 16, "directly under it");
      assert.equal(path.left, name.left);
      const [large, body, small] = await sizes(page);
      assert.ok(small < body && body <= large, `${small}px under ${large}px, ${body}px the text`);
      const told = await read(page);
      const heading = told.indexOf(`heading ${CHATS.psyops.session.name}`);
      const context = told.findIndex((it) => it.startsWith("StaticText share"));
      assert.ok(heading >= 0 && context > heading, told.slice(0, 12).join(" | "));
      assert.ok(!told.includes("navigation Context views"));
      await page.evaluate(`${HEADING}.focus()`);
      assert.equal(await page.evaluate(`document.activeElement === ${HEADING}`), true);
    });

    test(`at ${width}px a new chat is headed so, over its context and what to do, its field at the foot`, async (t) => {
      const page = await open(t, await serve(t), `contexts/${HERE}/chat`, { width });
      await mounted(page, "app-chat");
      await isReady(page);
      await until(page, `document.querySelector("main sl-chat-list .row") !== null`);
      const { name, path, composer, main } = await boxes(page);
      assert.ok(path.top >= name.bottom && path.top - name.bottom < 16);
      const ask: Box = await page.evaluate(
        `document.querySelector("main .chat-new-ask > p").getBoundingClientRect().toJSON()`,
      );
      assert.ok(ask.top >= path.bottom && ask.bottom < composer.top);
      assert.ok(main.bottom - composer.bottom < 24, "at the foot");
      const told = (await read(page)).map((it) => it.replace(/\s+/g, " "));
      assert.deepEqual(
        told.filter((it) => !it.startsWith("StaticText")),
        ["heading New chat"],
        "no tab, no way to all chats, and no chat of the context's is told",
      );
      assert.ok(told.includes("StaticText Ask below about what this context holds."));
      await page.evaluate(`${HEADING}.focus()`);
      assert.equal(await page.evaluate(`document.activeElement === ${HEADING}`), true);
      await press(page, "Tab");
      assert.equal(await page.evaluate(`document.activeElement === ${COMPOSER}`), true);
    });
  }

  test("a chat stands where the new chat it began in stood", async (t) => {
    const page = await open(t, await serve(t), `contexts/${HERE}/chat`);
    await mounted(page, "app-chat");
    await isReady(page);
    const before = await boxes(page);
    await page.evaluate(`${COMPOSER}.focus()`);
    await page.cdp("Input.insertText", { text: "A short question" });
    await press(page, "Enter");
    await mounted(page, "app-session");
    await until(page, `${HEADING}.checkVisibility({ visibilityProperty: true })`);
    await until(page, `!${COMPOSER}.busy`);
    const after = await boxes(page);
    assert.deepEqual(
      [after.name.top, after.path.top, after.composer.bottom],
      [before.name.top, before.path.top, before.composer.bottom],
    );
  });

  test("no view of a context has its tabs", async (t) => {
    const app = await serve(t);
    for (const [path, tag] of [
      ["", "app-context"],
      [`contexts/${HERE}`, "app-context"],
      [`contexts/${HERE}/search?q=ghost`, "app-search"],
      [`contexts/${HERE}/items/${ITEMS.tape1.item.id}`, "app-item"],
    ]) {
      for (const layout of ["places", "standard"] as const) {
        const page = await open(t, app, path, { layout });
        await mounted(page, tag);
        assert.deepEqual(
          await page.evaluate(
            `[${PATH}, document.querySelector("main .context-tabs nav")].map((it) => it.checkVisibility())`,
          ),
          [layout === "places" && tag === "app-item", layout === "standard"],
          `${layout}: ${path}`,
        );
      }
    }
  });
});

test("in standard the Chat tab is as it was, with nothing of a new chat's", async (t) => {
  const page = await open(t, await serve(t), `contexts/${HERE}/chat`, { layout: "standard" });
  await mounted(page, "app-chat");
  await isReady(page);
  const told = await read(page);
  assert.deepEqual(
    told.filter((it) => /^(heading|navigation)/.test(it)),
    ["navigation Context views", "heading Chat"],
  );
  assert.ok(told.includes("link All chats"));
  assert.ok(!told.some((it) => it.includes("Ask below")));
});

const SIDEWAYS = `[document.documentElement, ...document.querySelectorAll(
    "main, main *:not(.visually-hidden, [popover], svg, svg *)")]
  .filter((it) => it.checkVisibility() && getComputedStyle(it).display !== "inline" &&
    (it.scrollWidth > it.clientWidth + 1 ||
      it.getBoundingClientRect().right > innerWidth + 0.5))
  .map((it) => it.className || it.localName)`;

const watchShifts = (page: Page): Promise<unknown> =>
  page.evaluate(`void (window.shifts = [], new PerformanceObserver((list) => {
  for (const entry of list.getEntries()) if (!entry.hadRecentInput)
    window.shifts.push(...entry.sources.flatMap(({ node }) =>
      document.querySelector("main").contains(node) ? [node.className || node.nodeName] : []));
}).observe({ type: "layout-shift", buffered: true }))`);

const TEXT = `${"A long thought about the ghost tapes. ".repeat(20)}\n${"x".repeat(300)}`;

for (const width of [390, 768, 1280]) {
  for (const scheme of ["light", "dark"] as const) {
    test(`at ${width}px, ${scheme}, long names, paths, and texts stay in the pane, and nothing moves as a chat arrives`, async (t) => {
      const app = await serve(t, {
        sending: () => ({ refused: problem(400, "the message is too long") }),
      });
      for (const [path, tag] of [
        [`contexts/${DEEP}/chat/${LONG.session.id}`, "app-session"],
        [`contexts/${DEEP}/chat`, "app-chat"],
      ]) {
        const page = await open(t, app, path, { width, scheme });
        await watchShifts(page);
        await mounted(page, tag);
        await isReady(page);
        await page.evaluate(`new Promise((done) => setTimeout(done, 300))`);
        assert.deepEqual(
          await page.evaluate(`window.shifts`),
          [],
          `${tag}: nothing moves as it is read`,
        );
        for (const [index, isSent] of [true, true, false].entries()) {
          await page.evaluate(`${COMPOSER}.focus()`);
          await page.cdp("Input.insertText", { text: TEXT });
          if (!isSent) break;
          await press(page, "Enter");
          await until(
            page,
            `${STRIP}.shadowRoot?.querySelectorAll("li").length === ${index + 1} && !${COMPOSER}.disabled`,
          );
        }
        assert.deepEqual(await page.evaluate(SIDEWAYS), [], tag);
        const { composer, main } = await boxes(page);
        assert.ok(composer.bottom <= main.bottom && composer.top >= main.top, `${tag}: the field`);
        assert.equal(
          await page.evaluate(`document.documentElement.scrollHeight <= innerHeight`),
          true,
        );
      }
    });
  }
}

for (const layout of LAYOUTS) {
  test(`in ${layout}, a chat whose rows outgrow the pane says that it is read, and moves nothing as it arrives`, async (t) => {
    const chat = structuredClone(CHATS.asking);
    chat.session.name = NAME;
    const read = Promise.withResolvers<undefined>();
    const app = await serve(t, { chats: [chat], meeting: () => read.promise });
    const path = `contexts/${chat.session.context_id}/chat/${chat.session.id}`;
    const page = await open(t, app, path, { layout, width: 390, height: 400 });
    const seen = `[...document.querySelectorAll("main .session-bar > *")]
      .filter((it) => it.checkVisibility({ visibilityProperty: true })).map((it) => it.textContent).join("")`;
    await watchShifts(page);
    await until(page, `${seen} === "Reading the chat…"`);
    await page.evaluate(SETTLED);
    read.resolve(undefined);
    await isReady(page);
    await page.evaluate(SETTLED);
    assert.equal(await page.evaluate(seen), "The answer waits for your decisions.");
    assert.ok(
      await page.evaluate(`(({ scrollHeight, clientHeight }) => scrollHeight > clientHeight)(
        document.querySelector("main .chat-over"))`),
      "the rows outgrow the pane",
    );
    await page.evaluate(`new Promise((done) => setTimeout(done, 300))`);
    assert.deepEqual(await page.evaluate(`window.shifts`), []);
  });
}
