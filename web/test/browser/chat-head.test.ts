// A chat's heading and its Rename and Delete, in the built client over the fixture API. The heading
// is the chat's name, or its time while it has none, with Citations, Answers, Rename, and Delete,
// each of which stays while it can't be used and says why, on a press too; where there is no room
// the last two are in a menu, which the arrows go through and Escape closes without stopping an
// answer. A name of 200 characters shows whole at either width, nothing past the pane sideways, and
// nothing in sight moves as it arrives, and the actions' icons keep their size in any room. Rename
// changes the heading and the list of all chats, and says why it refuses a name. Delete names the
// chat and what goes with it, and deletes that chat alone, its unsent message and its notice with
// it, then leaves for the context's Chat tab. It deletes nothing when the chat changed, can't be
// read, or is answering, here or elsewhere, nor once its dialog is closed.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { API, CHATS, CONTEXTS, SESSION_BUSY, problem } from "./support/api.ts";
import type { Chat, FixtureOptions, Meeting } from "./support/api.ts";
import { clickAt, mounted, openWith, press } from "./support/app.ts";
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

const CONTEXT = CONTEXTS.psyops.id;
const NAMED = CHATS.psyops.session;
const QUIET = CHATS.quiet.session;
const ASKING = CHATS.asking.session;
const UNDER_WAY = "An answer is running in this chat. Stop it, or wait until it ends.";
const STAYS =
  "Everything said in it goes, and what its sub-agents did. Analyses saved from it stay.";

const LONG = "Which of the carriers may still deliver to the northern quay at night? "
  .repeat(3)
  .slice(0, 199)
  .padEnd(200, "x");

const longChat = (): Chat => ({
  ...structuredClone(CHATS.psyops),
  session: {
    ...NAMED,
    id: "99999999-0000-4000-8000-000000000001",
    name: LONG,
    created_at: "2026-11-01T10:00:00Z",
    active_at: "2026-11-01T10:00:00Z",
  },
});

const pathOf = ({ id, context_id }: { id: string; context_id: string }) =>
  `contexts/${context_id}/chat/${id}`;

interface World {
  app: Served;
  asked: [string, string][];
  meet: Meeting | undefined;
}

async function serve(t: Case, fixture: FixtureOptions = {}): Promise<World> {
  const world: Partial<World> & Pick<World, "asked"> = { asked: [] };
  world.app = await serveBuild({
    fixture: {
      ...fixture,
      meeting: (route, id) => {
        world.asked.push([route, id]);
        return world.meet?.(route, id);
      },
    },
  });
  t.after(() => (world as World).app.stop());
  return world as World;
}

const deletes = ({ asked }: World) =>
  asked.filter(([route]) => route === "delete").map(([, id]) => id);

async function open(
  t: Case,
  { app }: World,
  path: string,
  { width = 1280, scheme = "light", isReady = true } = {},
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
  await page.goto(`${app.origin}${app.base}${path}`);
  if (!isReady) return page;
  await mounted(page, "app-session");
  await until(page, `${COMPOSER} && !${COMPOSER}.disabled`);
  return page;
}

const VIEW = `document.querySelector("main > app-session")`;
const HEAD = `${VIEW}?.querySelector(".action-bar")`;
const NAME = `${HEAD}?.querySelector("h2")`;
const MORE = `${HEAD}?.querySelector(".action-more")`;
const COMPOSER = `document.querySelector("main sl-composer")`;
const STRIP = `document.querySelector("main sl-unsent-messages")`;
const FOCUSED = "document.activeElement";
const action = (name: string) =>
  `${HEAD}?.querySelector('.action-bar-actions > [data-action="${name}"]')`;
const item = (name: string) => `${HEAD}?.querySelector('.action-menu [data-action="${name}"]')`;
const dialog = (name: string) => `document.querySelector("dialog#chat-${name}")`;
const submit = (name: string) => `${dialog(name)}.querySelector("[type=submit]")`;
const refusal = (name: string) => `${dialog(name)}.querySelector(".context-problem").textContent`;
const FIELD = `${dialog("rename")}.querySelector("input")`;
const TOLD = `[...${dialog("delete")}.querySelectorAll(".context-costs-now > *")].map((part) => part.textContent)`;

const plain = (text: string) => text.replace(/\s/g, " ");

const nameShown = async (page: Page): Promise<string> =>
  plain(await page.evaluate(`${NAME}.textContent`));

async function openDialog(page: Page, name: "rename" | "delete"): Promise<void> {
  if (await page.evaluate(`${action(name)}.checkVisibility()`)) await clickAt(page, action(name));
  else {
    await clickAt(page, MORE);
    await until(page, `${item(name)}.checkVisibility()`);
    await clickAt(page, item(name));
  }
  await until(page, `${dialog(name)}.open`);
}

const askedAbout = (page: Page): Promise<unknown> =>
  until(page, `${dialog("delete")}.open && !${submit("delete")}.disabled`);

async function typeName(page: Page, name: string): Promise<void> {
  await page.evaluate(`${FIELD}.select()`);
  if (name === "") await page.evaluate(`${FIELD}.value = ""`);
  else await page.cdp("Input.insertText", { text: name });
}

async function send(page: Page, text: string): Promise<void> {
  await page.evaluate(`${COMPOSER}.updateComplete.then(() => ${COMPOSER}.focus())`);
  await page.cdp("Input.insertText", { text });
  await until(page, `${COMPOSER}.value === ${JSON.stringify(text)}`);
  await press(page, "Enter");
}

const isListed = async (t: Case, world: World, name: string): Promise<boolean> => {
  const page = await open(t, world, `chats?q=${encodeURIComponent(name)}`, { isReady: false });
  const list = `document.querySelector("main sl-chat-list")`;
  await until(page, `${list}?.textContent.includes("found") && ${list}.state !== "reading"`);
  const rows = `[...${list}.querySelectorAll('[data-half="chats"] .row-main')]`;
  return page.evaluate(`${rows}.some((row) => row.textContent.includes(${JSON.stringify(name)}))`);
};

interface Shown {
  name: string;
  words: string[];
  refused: (string | null)[];
  apart: boolean;
}

const shown = (page: Page): Promise<Shown> =>
  page.evaluate(`(() => {
    const buttons = [...${HEAD}.querySelectorAll(".action-bar-actions > button")]
      .filter((button) => button.checkVisibility());
    const at = buttons.map((button) => button.getBoundingClientRect());
    return {
      name: ${NAME}.textContent,
      words: buttons.map((button) => button.innerText.trim() || button.ariaLabel),
      refused: buttons.map((button) => button.ariaDisabled === "true" ? button.ariaDescription : null),
      apart: at.at(-1).left - at.at(-2).right > at[1].left - at[0].right,
    };
  })()`);

describe("a chat that isn't there", () => {
  const NOTE = `${VIEW}?.querySelector(".view-gone")`;
  const NOWHERE = "Nothing is at this place. It may have been deleted.";
  const told = (page: Page): Promise<unknown> =>
    page.evaluate(`({
      says: ${VIEW}.innerText.split("\\n").filter((line) => line.includes("Nothing is at")),
      role: ${NOTE}.querySelector("p").role,
      way: ${NOTE}.querySelector("a").textContent,
      parts: [".session-toolbar", ".session-thread"].filter((it) => ${VIEW}.querySelector(it)),
      isClosed: ${COMPOSER}.disabled,
    })`);
  const missing = async (t: Case) => {
    const world = await serve(t);
    const path = `contexts/${CONTEXT}/chat/00000000-0000-4000-8000-00000000dead`;
    const page = await open(t, world, path, { isReady: false });
    await until(page, NOTE);
    return page;
  };

  test("says so, over the way to its context's chats", async (t) => {
    const page = await missing(t);
    const way = "Open its context's chats";
    assert.deepEqual(await told(page), {
      says: [NOWHERE],
      role: "alert",
      way,
      parts: [],
      isClosed: true,
    });
    await clickAt(page, `${NOTE}.querySelector("a")`);
    await mounted(page, "app-chat");
    assert.equal(
      await page.evaluate("location.href"),
      await page.evaluate(`new URL("contexts/${CONTEXT}/chat", document.baseURI).href`),
    );
  });

  test("leads to the root once its context is gone too", async (t) => {
    const page = await missing(t);
    await page.evaluate(`fetch("${API}contexts/${CONTEXT}", { method: "DELETE" }).then(() => {})`);
    await page.evaluate(`void document.dispatchEvent(new Event("visibilitychange"))`);
    await until(page, `${NOTE}.querySelector("a").textContent === "Go to the root context"`);
    await clickAt(page, `${NOTE}.querySelector("a")`);
    await mounted(page, "app-context");
    assert.equal(await page.evaluate("document.baseURI === location.href"), true);
  });
});

describe("the heading", () => {
  test("is the chat's name, with Citations, Answers, Rename, and, apart, Delete", async (t) => {
    const world = await serve(t);
    const page = await open(t, world, pathOf(NAMED));
    assert.deepEqual(await shown(page), {
      name: NAMED.name,
      words: ["Citations", "Answers", "Rename", "Delete"],
      refused: [null, null, null, null],
      apart: true,
    });
    for (const name of ["citations", "answers"]) {
      await clickAt(page, action(name));
      await until(page, `document.querySelector("#session-${name}").open`);
      await press(page, "Escape");
      await until(page, `!document.querySelector("#session-${name}").open`);
    }
  });

  test("of a chat with no name is its time, and an action it can't use says why, pressed too", async (t) => {
    const world = await serve(t);
    const page = await open(t, world, pathOf(QUIET));
    const { name, refused } = await shown(page);
    assert.match(plain(name), /^Chat of \w+ \d+, 2026, /);
    const why = ["No answer here cites anything.", "This chat has no finished answer yet."];
    assert.deepEqual(refused, [...why, null, null]);
    await page.evaluate(`${action("answers")}.click()`);
    await until(page, `document.querySelector("#chat-answers-hint").matches(":popover-open")`);
    assert.equal(
      await page.evaluate(`document.querySelector("#chat-answers-hint").innerText`),
      `Answers. ${why[1]}`,
    );
    assert.equal(await page.evaluate(`document.querySelector("#session-answers").open`), false);
  });

  test("of a chat that can't be read refuses every action, and says so", async (t) => {
    const world = await serve(t);
    world.meet = () => problem(503);
    const page = await open(t, world, pathOf(NAMED), { isReady: false });
    await until(page, `${NAME}?.checkVisibility({ visibilityProperty: true })`);
    const { name, refused } = await shown(page);
    assert.equal(name, "Chat");
    assert.deepEqual(refused, Array(4).fill("The chat couldn't be read."));
  });

  test("takes the name of a chat's first message, and refuses Delete while it is answered", async (t) => {
    let end = () => {};
    const answerHold = new Promise<void>((resolve) => (end = resolve));
    const world = await serve(t, { answerHold });
    const page = await open(t, world, `contexts/${CONTEXT}/chat`, { isReady: false });
    await mounted(page, "app-chat");
    await until(page, `${COMPOSER} && !${COMPOSER}.disabled`);
    await send(page, "Which  tapes came in?");
    await mounted(page, "app-session");
    await until(page, `${action("delete")}?.ariaDescription === ${JSON.stringify(UNDER_WAY)}`);
    assert.equal(await nameShown(page), "Which tapes came in?");
    await clickAt(page, action("delete"));
    assert.equal(await page.evaluate(`${dialog("delete")}.open`), false);
    end();
    await until(page, `${action("delete")}.ariaDisabled !== "true"`);
    assert.equal(await nameShown(page), "Which tapes came in?");
  });

  test("keeps its icons' size in any room, its words giving way", async (t) => {
    const page = await open(t, await serve(t, { chats: [longChat()] }), pathOf(longChat().session));
    const forms = new Set<string>();
    for (let width = 700; width >= 200; width -= 10) {
      const { form, sizes }: { form: string; sizes: number[] } = await page.evaluate(`(async () => {
        const head = ${HEAD};
        head.style.inlineSize = "${width}px";
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        return {
          form: ${HEAD}.dataset.form,
          sizes: [...${HEAD}.querySelectorAll(".action-bar-actions > button > svg")]
            .filter((icon) => icon.checkVisibility())
            .map((icon) => icon.getBoundingClientRect().width),
        };
      })()`);
      forms.add(form);
      assert.ok(
        sizes.length > 0 && sizes.every((size) => size >= 14),
        `${width}px, ${form}: ${sizes}`,
      );
    }
    assert.deepEqual([...forms].slice(0, 2), ["words", "glyphs"]);
  });

  for (const [width, scheme] of [
    [390, "light"],
    [390, "dark"],
    [1280, "light"],
    [1280, "dark"],
  ] as const) {
    test(`at ${width}px, ${scheme}, shows 200 characters whole, nothing sideways, and nothing moves as they arrive`, async (t) => {
      const world = await serve(t, { chats: [longChat()] });
      let answer = () => {};
      const held = new Promise<undefined>((resolve) => (answer = () => resolve(undefined)));
      world.meet = () => held;
      const page = await open(t, world, pathOf(longChat().session), {
        width,
        scheme,
        isReady: false,
      });
      await until(page, `${COMPOSER} !== null`);
      const seen = () =>
        page.evaluate(`[...${VIEW}.querySelector(".chat-rows").children, ...${VIEW}.children]
          .filter((part) => part.checkVisibility({ visibilityProperty: true }))
          .map((part) => [part.classList[0], part.getBoundingClientRect().top])`);
      const before = (await seen()) as [string, number][];
      answer();
      await until(page, `${NAME}.checkVisibility({ visibilityProperty: true })`);
      const after = new Map((await seen()) as [string, number][]);
      for (const [part, top] of before) assert.equal(after.get(part), top, part);
      assert.ok(before.some(([part]) => part === "session-composer"));

      assert.equal(await nameShown(page), LONG);
      assert.deepEqual(
        await page.evaluate(`(() => {
          const main = document.querySelector("main");
          const right = main.getBoundingClientRect().right;
          const parts = [...${HEAD}.querySelectorAll("*")].filter((part) => part.checkVisibility());
          return {
            past: parts.filter((part) => part.getBoundingClientRect().right > right).map((part) => part.className),
            cut: ${NAME}.scrollWidth > ${NAME}.clientWidth || ${NAME}.scrollHeight > ${NAME}.clientHeight,
            sideways: main.scrollWidth > main.clientWidth || document.documentElement.scrollWidth > innerWidth,
          };
        })()`),
        { past: [], cut: false, sideways: false },
      );
      for (const name of ["rename", "delete"] as const) {
        await openDialog(page, name);
        assert.equal(
          await page.evaluate(`[...${dialog(name)}.querySelectorAll("*")].every((part) =>
            part.getBoundingClientRect().right <= ${dialog(name)}.getBoundingClientRect().right)`),
          true,
          name,
        );
        await press(page, "Escape");
        await until(page, `!${dialog(name)}.open`);
      }
    });
  }
});

describe("at 390px the menu", () => {
  test("holds Rename and Delete, which the arrows, Home, and End go between, by keyboard alone", async (t) => {
    const world = await serve(t);
    const page = await open(t, world, pathOf(NAMED), { width: 390 });
    assert.deepEqual((await shown(page)).words, ["Citations", "Answers", "More actions"]);
    await page.evaluate(`${MORE}.focus()`);
    await press(page, "Enter");
    const at = (name: string) => until(page, `${FOCUSED} === ${item(name)}`);
    await at("rename");
    await press(page, "ArrowDown");
    await at("delete");
    await press(page, "ArrowUp");
    await at("rename");
    await press(page, "End");
    await at("delete");
    await press(page, "Home");
    await at("rename");
    await press(page, "Enter");
    await until(page, `${dialog("rename")}.open && ${FOCUSED} === ${FIELD}`);
    await press(page, "Escape");
    await until(page, `!${dialog("rename")}.open && ${FOCUSED} === ${MORE}`);
  });

  test("says why Delete can't be used, and Escape closes it without stopping the answer", async (t) => {
    const world = await serve(t, { answerHold: new Promise(() => {}) });
    const page = await open(t, world, pathOf(NAMED), { width: 390 });
    await send(page, "And the third?");
    await until(page, `${item("delete")}.ariaDisabled === "true"`);
    await clickAt(page, MORE);
    await until(page, `${item("delete")}.checkVisibility()`);
    assert.equal(await page.evaluate(`${item("delete")}.innerText`), `Delete\n${UNDER_WAY}`);
    await clickAt(page, item("delete"));
    assert.equal(await page.evaluate(`${dialog("delete")}.open`), false);
    await press(page, "Escape");
    await until(page, `!${item("delete")}.checkVisibility()`);
    assert.equal(
      await page.evaluate(`${VIEW}.querySelector(".session-status").textContent`),
      "Answering…",
    );
  });
});

describe("Rename", () => {
  test("opens on the name, and changes the heading and the list of all chats", async (t) => {
    const world = await serve(t);
    const page = await open(t, world, pathOf(NAMED));
    await openDialog(page, "rename");
    assert.equal(await page.evaluate(`${FIELD}.value`), NAMED.name);
    await typeName(page, "  Ghost   tapes, both ");
    await press(page, "Enter");
    await until(page, `!${dialog("rename")}.open`);
    assert.equal(await nameShown(page), "Ghost tapes, both");
    assert.equal(await isListed(t, world, "Ghost tapes, both"), true);
    assert.equal(await isListed(t, world, NAMED.name ?? ""), false);
  });

  test("takes 200 characters, and refuses a blank name and 201 with the reason", async (t) => {
    const world = await serve(t);
    const page = await open(t, world, pathOf(NAMED));
    await openDialog(page, "rename");
    for (const [name, why] of [
      ["", "Write a name first."],
      ["   ", "Write a name first."],
      ["é".repeat(201), "A name has at most 200 characters, and this one has 201."],
    ]) {
      await typeName(page, name);
      await press(page, "Enter");
      await until(page, `${refusal("rename")} === ${JSON.stringify(why)}`);
    }
    assert.deepEqual(
      world.asked.filter(([route]) => route === "rename"),
      [],
    );
    await typeName(page, "é".repeat(200));
    await press(page, "Enter");
    await until(page, `!${dialog("rename")}.open`);
    assert.equal(await nameShown(page), "é".repeat(200));
  });

  test("keeps its dialog and the name when the service refuses", async (t) => {
    const world = await serve(t);
    const page = await open(t, world, pathOf(NAMED));
    await openDialog(page, "rename");
    for (const [status, detail] of [
      [400, "invalid chat request: name must not be blank"],
      [404, "no such chat"],
    ] as const) {
      world.meet = (route) => (route === "rename" ? problem(status, detail) : undefined);
      await typeName(page, "Another");
      await press(page, "Enter");
      await until(page, `${refusal("rename")}.includes(${JSON.stringify(detail)})`);
      assert.equal(await page.evaluate(`${dialog("rename")}.open`), true);
      assert.equal(await nameShown(page), NAMED.name);
    }
  });

  test("isn't undone by a read asked for before it", async (t) => {
    const world = await serve(t);
    const page = await open(t, world, pathOf(NAMED));
    await page.evaluate(`(() => {
      const { fetch } = globalThis;
      const { promise, resolve } = Promise.withResolvers();
      globalThis.release = resolve;
      globalThis.fetch = async (request, init) => {
        const answer = await fetch(request, init);
        const isRead = (init?.method ?? request.method ?? "GET") === "GET";
        if (isRead && answer.url.endsWith("${NAMED.id}")) await promise;
        return answer;
      };
    })()`);
    await openDialog(page, "delete");
    await press(page, "Escape");
    await until(page, `!${dialog("delete")}.open`);
    await openDialog(page, "rename");
    await typeName(page, "Another");
    await press(page, "Enter");
    await until(page, `!${dialog("rename")}.open`);
    await page.evaluate("release()");
    await page.evaluate("new Promise((resolve) => setTimeout(resolve, 200))");
    assert.equal(await nameShown(page), "Another");
  });
});

describe("Delete", () => {
  test("names the chat and what goes, and deletes that chat alone, then shows the Chat tab", async (t) => {
    const world = await serve(t, { chats: [longChat()] });
    const page = await open(t, world, pathOf(NAMED));
    assert.equal(await isListed(t, world, NAMED.name ?? ""), true);
    await openDialog(page, "delete");
    await askedAbout(page);
    assert.equal(
      await page.evaluate(`${dialog("delete")}.querySelector("strong").textContent`),
      NAMED.name,
    );
    assert.deepEqual(await page.evaluate(TOLD), [STAYS]);
    assert.deepEqual(deletes(world), []);
    await clickAt(page, submit("delete"));
    await mounted(page, "app-chat");
    assert.equal(
      await page.evaluate("location.pathname"),
      `${world.app.base}contexts/${CONTEXT}/chat`,
    );
    assert.equal(await page.evaluate(`${dialog("delete")}.open`), false);
    assert.deepEqual(deletes(world), [NAMED.id]);
    assert.equal(await isListed(t, world, NAMED.name ?? ""), false);
    assert.equal(await isListed(t, world, LONG.slice(0, 60)), true);
  });

  test("tells of the calls that wait and the message that wasn't sent, which go with their notices", async (t) => {
    const world = await serve(t, {
      sending: () => ({ refused: problem(400, "the message is too long") }),
    });
    const page = await open(t, world, pathOf(ASKING));
    await send(page, "Never mind");
    await until(
      page,
      `${STRIP}?.messages.length === 1 && ${action("delete")}.ariaDisabled !== "true"`,
    );
    const notices = `Number(document.querySelector(".notices-count").textContent)`;
    await until(page, `${notices} === 2`);
    await openDialog(page, "delete");
    await askedAbout(page);
    assert.deepEqual(await page.evaluate(TOLD), [
      "2 calls wait in it, and will never run.",
      "Your unsent message here goes too.",
      STAYS,
    ]);
    await clickAt(page, submit("delete"));
    await mounted(page, "app-chat");
    await until(page, `${notices} === 0`);
    assert.equal(
      await page.evaluate(
        `Object.keys(localStorage).filter((key) => key.startsWith("mikoshi.unsent.")).length`,
      ),
      0,
    );
  });

  test("deletes nothing when the chat changed since it was shown, and asks again", async (t) => {
    const world = await serve(t);
    const page = await open(t, world, pathOf(NAMED));
    await openDialog(page, "delete");
    await askedAbout(page);
    await page.evaluate(`fetch("${API}contexts/${CONTEXT}/sessions/${NAMED.id}", {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Both tapes" }),
    }).then((answer) => { if (!answer.ok) throw new Error(String(answer.status)); })`);
    await clickAt(page, submit("delete"));
    await until(page, `${TOLD}.at(-1).startsWith("Nothing was deleted: the chat changed.")`);
    await askedAbout(page);
    assert.equal(
      await page.evaluate(`${dialog("delete")}.querySelector("strong").textContent`),
      "Both tapes",
    );
    assert.deepEqual(deletes(world), []);
    await clickAt(page, submit("delete"));
    await mounted(page, "app-chat");
    assert.deepEqual(deletes(world), [NAMED.id]);
  });

  test("closed by Escape or left while it reads, sends no delete", async (t) => {
    const world = await serve(t);
    const page = await open(t, world, pathOf(NAMED));
    await openDialog(page, "delete");
    await askedAbout(page);
    let answer = () => {};
    const held = new Promise<undefined>((resolve) => (answer = () => resolve(undefined)));
    const reads = world.asked.length;
    world.meet = (route) => (route === "read" ? held : undefined);
    await clickAt(page, submit("delete"));
    await until(page, `${submit("delete")}.disabled`);
    while (world.asked.length === reads) await new Promise((resolve) => setTimeout(resolve, 5));
    await press(page, "Escape");
    await until(page, `!${dialog("delete")}.open`);
    answer();
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.deepEqual(deletes(world), []);
    assert.equal(await nameShown(page), NAMED.name);
  });

  test("answered after the person has gone to Signals leaves them there", async (t) => {
    const world = await serve(t);
    const page = await open(t, world, pathOf(NAMED));
    const held = Promise.withResolvers<undefined>();
    world.meet = (route) => (route === "delete" ? held.promise : undefined);
    await openDialog(page, "delete");
    await askedAbout(page);
    await clickAt(page, submit("delete"));
    while (deletes(world).length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    await press(page, "Escape");
    await until(page, `!${dialog("delete")}.open`);
    await press(page, "f");
    await mounted(page, "app-signals");
    const answered = `performance.getEntriesByType("resource")
      .filter(({ name }) => name.endsWith("/sessions/${NAMED.id}")).length`;
    const before: number = await page.evaluate(answered);
    held.resolve(undefined);
    await until(page, `${answered} > ${before}`);
    await page.evaluate("new Promise((done) => requestAnimationFrame(() => setTimeout(done)))");
    await mounted(page, "app-signals");
    assert.equal(await page.evaluate("location.pathname"), `${world.app.base}signals`);
  });

  test("can't be pressed while the chat can't be read, and Try again reads it", async (t) => {
    const world = await serve(t);
    const page = await open(t, world, pathOf(NAMED));
    world.meet = () => problem(503, "restarting");
    await openDialog(page, "delete");
    await until(page, `${TOLD}[0].startsWith("The chat couldn't be read.")`);
    assert.equal(await page.evaluate(`${submit("delete")}.disabled`), true);
    world.meet = undefined;
    await clickAt(page, `${dialog("delete")}.querySelector(".context-costs-now button")`);
    await askedAbout(page);
    assert.deepEqual(await page.evaluate(TOLD), [STAYS]);
    assert.deepEqual(deletes(world), []);
  });

  test("while an answer runs elsewhere shows the service's refusal, and nothing goes", async (t) => {
    const world = await serve(t, {
      answerHold: new Promise(() => {}),
      sending: (_request, text) =>
        text === "Kept" ? { refused: problem(400, "the message is too long") } : undefined,
    });
    const page = await open(t, world, pathOf(QUIET));
    await send(page, "Kept");
    await until(
      page,
      `${STRIP}?.messages.length === 1 && ${action("delete")}.ariaDisabled !== "true"`,
    );
    const elsewhere = await open(t, world, pathOf(QUIET));
    await send(elsewhere, "What came in?");
    await until(elsewhere, `${VIEW}.querySelector("sl-chat-thread").items.length > 1`);
    await openDialog(page, "delete");
    await askedAbout(page);
    await clickAt(page, submit("delete"));
    await until(page, `${refusal("delete")}.includes(${JSON.stringify(SESSION_BUSY)})`);
    assert.deepEqual(
      await page.evaluate(
        `[${dialog("delete")}.open, location.pathname, ${STRIP}.messages.map(({ text }) => text)]`,
      ),
      [true, `${world.app.base}${pathOf(QUIET)}`, ["Kept"]],
    );
    await press(page, "Escape");
    await until(page, `!${dialog("delete")}.open`);
    assert.equal(await isListed(t, world, "What came in?"), true);
  });
});
