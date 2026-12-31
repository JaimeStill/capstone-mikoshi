// The list of all chats in the layout `places`, in the built client over the fixture API. In a wide
// window it stands in the side pane for the whole area Chats, the tree and the pane's head away,
// and its own address says what to do with it; with the pane put away, or in a narrow window, it is
// the view there; there is always one. A chat opened from it leaves its words, its context, its
// pages, its scroll, and the focus as they are, and marks its row. At its own address the words and
// the context are the address's; beside a chat they are the list's alone, and T and the strip lead
// back with them. A chat made, renamed, or deleted, and a message sent, are in the list with
// nothing lost, and an answer that ends or waits changes its row's words where it stands. C leads
// from Chats to the tree, where the person last was, shown also when it was put away. All of it by
// keyboard alone, and at 390, 768, and 1280px, light and dark, a hundred chats, a long name, and a
// path five deep scroll in the list, nothing sideways, and nothing moves as a row is marked. Where
// a browser can't move an element with its state, the list keeps it all the same.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import {
  ASKING_MESSAGE,
  CHATS,
  CONTEXTS,
  DEEP_CONTEXTS,
  DEEP_FIXTURE,
  ITEMS,
  LONG_TALK,
  manyChats,
  problem,
} from "./support/api.ts";
import type { FixtureOptions } from "./support/api.ts";
import { click, clickAt, mounted, press, reload } from "./support/app.ts";
import { openIn, resize, settled } from "./support/arranged.ts";
import type { Case, Opening } from "./support/arranged.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

const LIST = `[...document.querySelectorAll("sl-chat-list")].find((it) => !it.own)`;
const FIELD = `${LIST}.querySelector("input")`;
const REGION = `${LIST}.querySelector(".chat-list-region")`;
const ROWS = `[...${LIST}.querySelectorAll('[data-half="chats"] .row-main')]`;
const SAID = `[...${LIST}.querySelectorAll('[data-half="said"] .row-main')]`;
const MARKED = `[...${LIST}.querySelectorAll(".row-selected .row-main")]`;
const FOCUSED = `document.activeElement`;
const C = `document.querySelector('body > header [commandfor="contexts"]')`;
const HERE = CONTEXTS.psyops;
const TAPES = CHATS.psyops.session;
const BRIEF = CHATS.reported.session;
const QUIET = CHATS.quiet.session;

const pathOf = ({ id, context_id }: { id: string; context_id: string }) =>
  `contexts/${context_id}/chat/${id}`;

const row = (id: string) => `${LIST}.querySelector('[data-key="${id}"]')`;

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

async function serve(t: Case, fixture: FixtureOptions = {}): Promise<Served> {
  const served = await serveBuild({ fixture });
  t.after(() => served.stop());
  return served;
}

async function open(
  t: Case,
  path: string,
  { served, ...opening }: Opening & { served?: Served } = {},
): Promise<Page> {
  const page = await openIn(t, browser, served ?? (await serve(t)), path, opening);
  await settled(page);
  return page;
}

const read = (page: Page, count = 1) => until(page, `${LIST} && ${ROWS}.length >= ${count}`);

const at = (page: Page): Promise<string> =>
  page.evaluate(`location.href.slice(document.baseURI.length)`);

const ids = (page: Page): Promise<string[]> =>
  page.evaluate(`${ROWS}.map((row) => row.dataset.key)`);

const comes = (page: Page, path: string) =>
  until(page, `location.href.slice(document.baseURI.length) === ${JSON.stringify(path)}`);

const type = (page: Page, text: string) => page.cdp("Input.insertText", { text });

const quiet = (page: Page): Promise<unknown> =>
  page.evaluate(`new Promise((done) => setTimeout(done, 250))`);

const stands = (page: Page): Promise<{ list: string; tree: boolean; says: boolean }> =>
  page.evaluate(`(() => {
    const lists = [...document.querySelectorAll("sl-chat-list")].filter((it) => !it.own);
    const sees = (it) => Boolean(it?.checkVisibility({ visibilityProperty: true }));
    return {
      list: lists.length !== 1 ? lists.length + " lists" : !sees(lists[0]) ? "none" :
        lists[0].closest("main") ? "view" : "pane",
      tree: sees(document.querySelector(".side-tree")) && sees(document.querySelector(".side-head")),
      says: sees(document.querySelector("main .chats-choose")),
    };
  })()`);

const IN_PANE = { list: "pane", tree: false, says: false };

const goes = async (page: Page, path: string): Promise<void> => {
  await page.evaluate(`navigation.navigate(new URL(${JSON.stringify(path)}, document.baseURI).href)
    .finished.then(() => undefined)`);
  await settled(page);
};

const send = async (page: Page, text: string): Promise<void> => {
  const composer = `document.querySelector("main sl-composer")`;
  await until(page, `${composer}?.disabled === false`);
  await page.evaluate(`${composer}.focus()`);
  await type(page, text);
  await press(page, "Enter");
};

describe("where it stands", () => {
  test("in the pane for the whole area Chats, the tree there everywhere else", async (t) => {
    const page = await open(t, "chats");
    await read(page);
    assert.deepEqual(await stands(page), { ...IN_PANE, says: true });
    assert.equal(
      await page.evaluate(`document.querySelector("main .chats-choose").textContent`),
      "Choose a chat from the list, or start a new one.",
    );
    assert.equal(await page.evaluate(`document.querySelector("sl-drawer").label`), "Chats");
    for (const path of [pathOf(TAPES), `contexts/${HERE.id}/chat`]) {
      await goes(page, path);
      assert.deepEqual(await stands(page), IN_PANE, path);
    }
    for (const path of ["", `contexts/${HERE.id}/items/${ITEMS.tape1.item.id}`, "signals", "no"]) {
      await goes(page, path);
      assert.deepEqual(await stands(page), { list: "none", tree: true, says: false }, path);
      assert.equal(await page.evaluate(`document.querySelector("sl-drawer").label`), "Contexts");
    }
  });

  test("opened or reloaded at a chat it is there, and the tree never shows first", async (t) => {
    const page = await open(t, pathOf(TAPES), {
      script: `new MutationObserver(() => {
        const tree = document.querySelector(".side-tree");
        if (tree?.checkVisibility()) window.hasShown = true;
      }).observe(document, { attributes: true, childList: true, subtree: true });`,
    });
    for (const step of ["opened", "reloaded"]) {
      if (step === "reloaded") {
        await reload(page);
        await settled(page);
      }
      await read(page, 4);
      assert.deepEqual(await stands(page), IN_PANE, step);
      assert.equal(await page.evaluate("window.hasShown"), undefined, step);
    }
  });

  test("with the pane put away, or in a narrow window, it is the view at its address", async (t) => {
    const page = await open(t, "");
    await press(page, "c");
    await until(page, `document.body.classList.contains("side-collapsed")`);
    await press(page, "t");
    await mounted(page, "app-chats");
    await read(page);
    const inView = { list: "view", tree: false, says: false };
    assert.deepEqual(await stands(page), inView);
    const narrow = await open(t, "chats", { width: 390 });
    await read(narrow);
    assert.deepEqual(await stands(narrow), inView);
    await clickAt(narrow, `${ROWS}[0]`);
    await mounted(narrow, "app-session");
    assert.deepEqual(await stands(narrow), { list: "none", tree: false, says: false });
  });

  for (const [name, script] of [
    ["", ""],
    [
      ", where a browser can't move an element with its state",
      "delete Element.prototype.moveBefore;",
    ],
  ])
    test(`across 48rem it is moved as it is${name}`, async (t) => {
      const served = await serve(t, manyChats(HERE));
      const page = await open(t, "chats?q=many", { served, script });
      await read(page, 4);
      await clickAt(page, `${LIST}.querySelector(".chat-list-more")`);
      await read(page, 8);
      await page.evaluate(`void (window.list = ${LIST}, window.kept = ${ROWS}[6],
        ${ROWS}[6].focus(), ${REGION}.scrollTop = 60)`);
      await quiet(page);
      const count = await page.evaluate(`${ROWS}.length`);
      const same = `window.list === ${LIST} && window.kept === ${ROWS}[6]`;
      const first = `${ROWS}.find((row) => row.getBoundingClientRect().bottom >
        ${REGION}.getBoundingClientRect().top + 1).dataset.key`;
      const top = await page.evaluate(first);
      for (const [width, where] of [
        [390, "view"],
        [1280, "pane"],
      ] as const) {
        await resize(page, width);
        await until(page, `${LIST}.closest(${where === "view" ? '"main"' : '".side-pane"'})`);
        await quiet(page);
        assert.equal((await stands(page)).list, where);
        assert.deepEqual(
          await page.evaluate(`[${same}, ${ROWS}.length, ${first}, ${FIELD}.value,
            ${FOCUSED} === window.kept]`),
          [true, count, top, "many", true],
          where,
        );
      }
    });

  test("in standard it is the view at its address, and begins anew each time", async (t) => {
    const page = await open(t, "chats?q=tapes", { layout: "standard" });
    await read(page, 2);
    assert.equal((await stands(page)).list, "view");
    await clickAt(page, `${ROWS}[0]`);
    await mounted(page, "app-session");
    assert.deepEqual(await stands(page), { list: "none", tree: true, says: false });
    await press(page, "t");
    await comes(page, "chats");
    await until(page, `${FIELD}?.value === "" && ${ROWS}.length === 4`);
    await clickAt(page, `${LIST}.querySelector(".chat-list-more")`);
    await read(page, 6);
    await goes(page, "signals");
    await press(page, "t");
    await mounted(page, "app-chats");
    await read(page, 4);
    assert.equal(await page.evaluate(`${ROWS}.length`), 4);
  });

  test("a layout chosen while a chat is open brings the list, and takes it away", async (t) => {
    const page = await open(t, pathOf(TAPES), { layout: "standard" });
    const choose = async (name: string) => {
      await press(page, "s");
      await until(page, `document.querySelector("#settings").open`);
      await clickAt(page, `document.querySelector('.layout-choice [value="${name}"]')`);
      await press(page, "Escape");
      await until(page, `!document.querySelector("#settings").open`);
    };
    await choose("places");
    await read(page);
    assert.deepEqual(await stands(page), IN_PANE);
    assert.equal(await page.evaluate(`${C}.ariaExpanded`), null);
    await choose("standard");
    assert.deepEqual(await stands(page), { list: "none", tree: true, says: false });
    assert.equal(await page.evaluate(`${C}.ariaExpanded`), "true");
  });
});

describe("opening a chat from the pane", () => {
  test("leaves its words, context, pages, and scroll, and the focus on the row, which is marked", async (t) => {
    const served = await serve(t, manyChats(HERE));
    const page = await open(t, `chats?q=many&context=${CONTEXTS.share.id}`, { served });
    await read(page, 4);
    await clickAt(page, `${LIST}.querySelector(".chat-list-more")`);
    await read(page, 8);
    await page.evaluate(`void (window.shown = ${ROWS}, ${ROWS}[5].focus({ preventScroll: true }))`);
    await page.evaluate(`void (${REGION}.scrollTop = 90)`);
    await quiet(page);
    const look = `(() => ({
      top: ${REGION}.scrollTop,
      words: ${FIELD}.value,
      within: ${LIST}.querySelector(".chat-list-context sl-context-path").shadowRoot.textContent,
      same: ${ROWS}.length === window.shown.length &&
        ${ROWS}.every((row, at) => row === window.shown[at]),
      boxes: ${ROWS}.map((row) => {
        const { x, y, width, height } = row.getBoundingClientRect();
        return [x, y, width, height];
      }),
    }))()`;
    const before = await page.evaluate(look);
    assert.equal(before.top, 90);
    for (const [index, act] of [
      [5, () => press(page, "Enter")],
      [6, () => clickAt(page, `${ROWS}[6]`)],
    ] as const) {
      await act();
      await until(page, `${MARKED}[0] === ${ROWS}[${index}]`);
      await settled(page);
      await quiet(page);
      assert.equal(await at(page), pathOf(manyChats(HERE).chats![index + 1].session));
      assert.deepEqual(await page.evaluate(look), before);
      assert.deepEqual(
        await page.evaluate(`[${MARKED}.length, ${ROWS}[${index}].ariaCurrent,
          ${FOCUSED} === ${ROWS}[${index}]]`),
        [1, "true", true],
      );
    }
    await goes(page, "chats");
    assert.equal(await page.evaluate(`${MARKED}.length`), 0);
  });

  test("Enter in the field opens the first found, and the arrows go on from its row", async (t) => {
    const page = await open(t, "chats");
    await read(page);
    await page.evaluate(`${FIELD}.focus()`);
    await type(page, "tapes");
    await until(page, `${ROWS}.length === 2`);
    await press(page, "Enter");
    await mounted(page, "app-session");
    await until(page, `${FOCUSED} === ${ROWS}[0]`);
    await press(page, "ArrowDown");
    await press(page, "Enter");
    await comes(page, pathOf(TAPES));
    await until(page, `${FOCUSED} === ${ROWS}[1] && ${MARKED}[0] === ${ROWS}[1]`);
  });

  test("something said opens its turn, its own row and its chat's marked", async (t) => {
    const served = await serve(t, { chats: [LONG_TALK] });
    const page = await open(t, "chats?q=crane", { served });
    await until(page, `${SAID}.length > 0`);
    await clickAt(page, `${SAID}[0]`);
    await mounted(page, "app-session");
    await until(page, `location.search.startsWith("?turn=")`);
    await until(page, `${FOCUSED} === ${SAID}[0]`);
    assert.equal(await page.evaluate(`${MARKED}.includes(${SAID}[0])`), true);
    assert.equal(await page.evaluate(`${FIELD}.value`), "crane");
  });

  test("New chat puts the cursor in its field, about the open chat's context", async (t) => {
    const page = await open(t, pathOf(BRIEF));
    await read(page);
    await clickAt(page, `${LIST}.querySelector(".chat-list-new")`);
    await comes(page, `contexts/${BRIEF.context_id}/chat`);
    await until(page, `${FOCUSED}.localName === "sl-composer"`);
    assert.deepEqual(await stands(page), IN_PANE);
  });

  test("New chat, or a row, given up for somewhere else leaves nothing unhandled", async (t) => {
    const page = await open(t, pathOf(BRIEF));
    await read(page);
    await page.evaluate(`void (window.unhandled = [],
      addEventListener("unhandledrejection", ({ reason }) => unhandled.push(String(reason))))`);
    for (const pressed of [`${LIST}.querySelector(".chat-list-new")`, `${ROWS}[0]`]) {
      await page.evaluate(`(${pressed}.click(),
        navigation.navigate(new URL("signals", document.baseURI).href).finished.then(() => undefined))`);
      await mounted(page, "app-signals");
      await quiet(page);
      assert.deepEqual(await page.evaluate("unhandled"), [], pressed);
      await goes(page, pathOf(BRIEF));
    }
  });
});

describe("its words and context", () => {
  test("are the address's at its own, and beside a chat the list's, with which T and the strip lead back", async (t) => {
    const page = await open(t, "chats");
    await read(page);
    await page.evaluate(`${FIELD}.focus()`);
    await type(page, "tapes");
    await comes(page, "chats?q=tapes");
    await until(page, `${ROWS}.length === 2`);
    await clickAt(page, `${ROWS}[1]`);
    await comes(page, pathOf(TAPES));
    await settled(page);
    const entries = await page.evaluate("history.length");
    await page.evaluate(`${FIELD}.select()`);
    await type(page, "signals");
    await until(page, `${ROWS}.length === 2 && ${ROWS}[1].textContent.includes("signals moved")`);
    await clickAt(page, `${LIST}.querySelector(".chat-list-context")`);
    const tree = `document.querySelector("#chats-context sl-context-tree")`;
    const share = `[...${tree}.shadowRoot.querySelectorAll('[role="treeitem"]')]
      .find((it) => it.querySelector(":scope > .row .name").textContent === "intelligence")
      ?.querySelector(":scope > .row .name")`;
    await clickAt(page, share);
    await click(page, '#chats-context [type="submit"]');
    await until(page, `${LIST}.querySelector(".chat-list-everywhere") !== null`);
    await quiet(page);
    assert.equal(await at(page), pathOf(TAPES));
    assert.equal(await page.evaluate("history.length"), entries);
    const kept = `chats?q=signals&context=${CONTEXTS.intelligence.id}`;
    assert.equal(
      await page.evaluate(
        `document.querySelector('.strip [data-area="chats"]').href.slice(document.baseURI.length)`,
      ),
      kept,
    );
    await page.evaluate(`${ROWS}[0].focus()`);
    await press(page, "t");
    await comes(page, kept);
    await mounted(page, "app-chats");
    assert.equal(await page.evaluate(`${FIELD}.value`), "signals");
    await goes(page, pathOf(TAPES));
    await click(page, '.strip [data-area="chats"]');
    await comes(page, kept);
    await page.evaluate("history.go(-3)");
    await comes(page, pathOf(TAPES));
    await page.evaluate("history.back()");
    await comes(page, "chats?q=tapes");
    await until(page, `${FIELD}.value === "tapes" && ${ROWS}.length === 2`);
    assert.equal(await page.evaluate(`${LIST}.querySelector(".chat-list-everywhere")`), null);
  });

  test("stay through Contexts and back to the chat, and a reload at the list's address finds them", async (t) => {
    const page = await open(t, "chats?q=tapes");
    await read(page, 2);
    await clickAt(page, `${ROWS}[1]`);
    await comes(page, pathOf(TAPES));
    await click(page, '.strip [data-area="contexts"]');
    await mounted(page, "app-context");
    await click(page, '.strip [data-area="chats"]');
    await comes(page, pathOf(TAPES));
    assert.equal(await page.evaluate(`${FIELD}.value`), "tapes");
    assert.deepEqual(await ids(page), [BRIEF.id, TAPES.id]);
    await press(page, "t");
    await comes(page, "chats?q=tapes");
    await reload(page);
    await settled(page);
    await until(page, `${LIST} && ${ROWS}.length === 2 && ${FIELD}.value === "tapes"`);
  });

  test("the dialog that chooses the context closes once Back takes the list away", async (t) => {
    const page = await open(t, "signals", { width: 390 });
    await press(page, "t");
    await mounted(page, "app-chats");
    await read(page);
    await clickAt(page, `${LIST}.querySelector(".chat-list-context")`);
    const isOpen = `document.querySelector("#chats-context").open`;
    await until(page, isOpen);
    await page.evaluate("history.back()");
    await mounted(page, "app-signals");
    assert.equal(await page.evaluate(isOpen), false);
  });

  test("a context deleted here narrows the list no more", async (t) => {
    const page = await open(t, `chats?q=tapes&context=${HERE.id}`);
    await read(page);
    await goes(page, `contexts/${HERE.id}`);
    const action = `document.querySelector('sl-drawer [data-action="delete"]')`;
    await until(page, `!${action}.disabled`);
    await clickAt(page, action);
    const sure = `document.querySelector("#context-delete [type=submit]")`;
    await until(page, `!${sure}.disabled`);
    await clickAt(page, sure);
    await comes(page, `contexts/${CONTEXTS.share.id}`);
    await settled(page);
    await click(page, '.strip [data-area="chats"]');
    await comes(page, "chats?q=tapes");
    await until(page, `${ROWS}.length === 1`);
    assert.deepEqual(await ids(page), [BRIEF.id]);
  });
});

describe("what changes here", () => {
  const more = async (page: Page): Promise<string[]> => {
    await read(page, 4);
    await clickAt(page, `${LIST}.querySelector(".chat-list-more")`);
    await until(page, `${LIST}.querySelector(".chat-list-more") === null`);
    await page.evaluate(`void (window.lost = 0, new MutationObserver(() => {
      if (${ROWS}.length < 5) window.lost += 1;
    }).observe(${LIST}, { childList: true, subtree: true }))`);
    return ids(page);
  };

  test("a message sent brings its chat to the top, every page still there, and its answer's end moves no row", async (t) => {
    const release = Promise.withResolvers<void>();
    const asked: string[] = [];
    const served = await serve(t, {
      answerHold: release.promise,
      listing: (query) => void asked.push(query.toString()),
    });
    const page = await open(t, pathOf(TAPES), { served });
    const before = await more(page);
    assert.equal(before.indexOf(TAPES.id), 4);
    await send(page, "Summarize the tapes.");
    await until(page, `${ROWS}[0].dataset.key === "${TAPES.id}"`);
    assert.deepEqual(await ids(page), [TAPES.id, ...before.filter((id) => id !== TAPES.id)]);
    assert.equal(await page.evaluate(`${MARKED}[0] === ${ROWS}[0]`), true);
    assert.equal(await page.evaluate(`${FOCUSED}.localName`), "sl-composer");
    await quiet(page);
    const reads = asked.length;
    const active = `${row(TAPES.id)}.querySelector("time").dateTime`;
    const sentAt: string = await page.evaluate(active);
    release.resolve();
    await until(page, `document.querySelector("main sl-composer").busy === false`);
    await quiet(page);
    assert.ok((await page.evaluate(active)) > sentAt, "its time is that of the answer");
    assert.equal(asked.length, reads, "the end of an answer reads no list");
    assert.equal(await page.evaluate("window.lost"), 0);
  });

  test("an answer that waits marks its row where it stands", async (t) => {
    const page = await open(t, pathOf(QUIET));
    await more(page);
    await send(page, ASKING_MESSAGE);
    await until(page, `${ROWS}[0].dataset.key === "${QUIET.id}"`);
    const order = await ids(page);
    await until(page, `${row(QUIET.id)}.textContent.includes("Waiting for you")`);
    assert.deepEqual(await ids(page), order);
  });

  test("a chat made here is there by its name", async (t) => {
    const page = await open(t, `contexts/${HERE.id}/chat`);
    const before = await more(page);
    await send(page, "Where is the relay?");
    await mounted(page, "app-session");
    await until(
      page,
      `${ROWS}[0].querySelector(".row-name").textContent === "Where is the relay?"`,
    );
    const now = await ids(page);
    assert.deepEqual(now.slice(1), before);
    await until(page, `${MARKED}[0] === ${ROWS}[0]`);
    assert.equal(await at(page), `contexts/${HERE.id}/chat/${now[0]}`);
    assert.equal(await page.evaluate("window.lost"), 0);
  });

  test("one renamed has its new name in its place, and one deleted is gone, though the list can't be read", async (t) => {
    let isDown = false;
    const served = await serve(t, {
      listing: () => (isDown ? problem(503, "unreachable") : undefined),
    });
    const page = await open(t, pathOf(TAPES), { served });
    const before = await more(page);
    isDown = true;
    const act = async (name: string) => {
      const action = `document.querySelector('main .action-bar-actions > [data-action="${name}"]')`;
      await until(page, `${action} && !${action}.ariaDisabled`);
      await clickAt(page, action);
      await until(page, `document.querySelector("#chat-${name}").open`);
    };
    await act("rename");
    await page.evaluate(`document.querySelector("#chat-rename input").select()`);
    await type(page, "Both tapes");
    await press(page, "Enter");
    await until(page, `${row(TAPES.id)}.querySelector(".row-name").textContent === "Both tapes"`);
    assert.deepEqual(await ids(page), before);
    await until(page, `!document.querySelector("#chat-rename").open`);
    await act("delete");
    const sure = `document.querySelector("#chat-delete [type=submit]")`;
    await until(page, `!${sure}.disabled`);
    await clickAt(page, sure);
    await until(page, `${row(TAPES.id)} === null`);
    assert.deepEqual(
      await ids(page),
      before.filter((id) => id !== TAPES.id),
    );
  });

  test("the focus stays on a row that moves, and what is being read stays in place", async (t) => {
    const listing = Promise.withResolvers<void>();
    let isHeld = false;
    const served = await serve(t, {
      ...manyChats(HERE),
      answerHold: new Promise(() => {}),
      listing: async () => void (isHeld && (await listing.promise)),
    });
    const { id } = manyChats(HERE).chats![7].session;
    const page = await open(t, `contexts/${HERE.id}/chat/${id}`, { served });
    for (const count of [4, 8, 12]) {
      await read(page, count);
      await page.evaluate(`${LIST}.querySelector(".chat-list-more").click()`);
    }
    await read(page, 16);
    await page.evaluate(`void (${REGION}.scrollTop = 150)`);
    await quiet(page);
    isHeld = true;
    await send(page, "And now?");
    await until(page, `document.querySelector("main sl-composer").busy`);
    await page.evaluate(`${row(id)}.focus({ preventScroll: true })`);
    const inSight = (await ids(page))[3];
    const y = `${row(inSight)}.getBoundingClientRect().y`;
    const before: number = await page.evaluate(y);
    listing.resolve();
    await until(page, `${ROWS}[0].dataset.key === "${id}"`);
    await quiet(page);
    assert.equal(await page.evaluate(`${FOCUSED} === ${row(id)}`), true);
    assert.ok(Math.abs((await page.evaluate(y)) - before) < 1);
  });
});

describe("C", () => {
  test("leads from Chats to where the person last was, the tree shown, and there hides and shows it", async (t) => {
    const page = await open(t, `contexts/${HERE.id}/search?q=ghost`);
    assert.equal(await page.evaluate(`${C}.ariaExpanded`), "true");
    await goes(page, pathOf(TAPES));
    assert.equal(await page.evaluate(`${C}.ariaExpanded`), null);
    await press(page, "c");
    await comes(page, `contexts/${HERE.id}/search?q=ghost`);
    await settled(page);
    assert.deepEqual(await stands(page), { list: "none", tree: true, says: false });
    assert.equal(await page.evaluate(`${C}.ariaExpanded`), "true");
    await press(page, "c");
    await until(page, `${C}.ariaExpanded === "false"`);
    await press(page, "c");
    await until(page, `${C}.ariaExpanded === "true"`);
  });

  test("shows the tree also if it was put away, and that holds over a reload", async (t) => {
    const page = await open(t, "");
    await press(page, "c");
    await until(page, `${C}.ariaExpanded === "false"`);
    await goes(page, pathOf(TAPES));
    assert.equal((await stands(page)).list, "none");
    await click(page, 'body > header [commandfor="contexts"]');
    await comes(page, "");
    await settled(page);
    assert.equal((await stands(page)).tree, true);
    await reload(page);
    await settled(page);
    assert.equal((await stands(page)).tree, true);
  });

  test("in a narrow window it opens the drawer, which has the tree", async (t) => {
    const page = await open(t, "chats", { width: 390 });
    await read(page);
    for (const path of ["chats", pathOf(TAPES)]) {
      await goes(page, path);
      await press(page, "c");
      await until(page, `document.querySelector("sl-drawer").open`);
      const { tree, list } = await stands(page);
      assert.deepEqual([tree, list], [true, path === "chats" ? "view" : "none"]);
      assert.equal(await page.evaluate(`document.querySelector("sl-drawer").label`), "Contexts");
      await press(page, "Escape");
      await until(page, `!document.querySelector("sl-drawer").open`);
    }
  });
});

test("by keyboard alone a chat is found in the pane, opened, and written to", async (t) => {
  const page = await open(t, "");
  const tabTo = async (element: string) => {
    for (let presses = 0; presses < 40; presses += 1) {
      if (await page.evaluate(`${FOCUSED} === (${element})`)) return;
      await press(page, "Tab");
    }
    throw new Error(`Tab never came to ${element}`);
  };
  await press(page, "t");
  await mounted(page, "app-chats");
  await page.evaluate(`document.querySelector('body > header [commandfor="settings"]').focus()`);
  await tabTo(FIELD);
  await type(page, "tapes psyops");
  await until(page, `${ROWS}.length === 1`);
  await press(page, "ArrowDown");
  await press(page, "Enter");
  await comes(page, pathOf(TAPES));
  await until(page, `${FOCUSED} === ${ROWS}[0]`);
  await until(page, `document.querySelector("main sl-composer")?.disabled === false`);
  await tabTo(`document.querySelector("main sl-composer")`);
});

for (const width of [390, 768, 1280]) {
  for (const scheme of ["light", "dark"] as const) {
    test(`at ${width}px, ${scheme}, a hundred chats, a long name, and a deep path stay inside the list`, async (t) => {
      const served = await serve(t, {
        ...DEEP_FIXTURE,
        ...manyChats(DEEP_CONTEXTS.findings),
      });
      const page = await open(t, `chats?context=${CONTEXTS.root.id}`, { served, width, scheme });
      await until(
        page,
        `(() => {
          const more = ${LIST}?.querySelector(".chat-list-more");
          more?.click();
          return !more && ${LIST} && ${ROWS}.length >= 106;
        })()`,
        20000,
      );
      const wide = `[document.documentElement, ...document.querySelectorAll(
          "main, .side-pane, sl-chat-list *:not(.visually-hidden, [popover], svg, svg *)")]
        .filter((it) => it.checkVisibility() && it.scrollWidth > it.clientWidth + 1 &&
          getComputedStyle(it).display !== "inline").map((it) => it.className || it.localName)`;
      assert.deepEqual(await page.evaluate(wide), []);
      const boxes = `[".chat-list-find", ".chat-list-within", ".chat-list-region"].map((part) => {
        const { x, y, width, height } = ${LIST}.querySelector(part).getBoundingClientRect();
        return [x, y, width, height];
      })`;
      const before = await page.evaluate(boxes);
      assert.deepEqual(
        await page.evaluate(`[document.documentElement.scrollHeight - innerHeight,
          ${REGION}.scrollHeight > ${REGION}.clientHeight]`),
        [0, true],
      );
      if (width < 768) return;
      const { bottom } = await page.evaluate(`${REGION}.getBoundingClientRect().toJSON()`);
      assert.ok(Math.abs(bottom - 720) < 1, "the list reaches the pane's foot");
      await page.evaluate(`${ROWS}[1].scrollIntoView({ block: "nearest" })`);
      await clickAt(page, `${ROWS}[1]`);
      await until(page, `${MARKED}.length === 1`);
      await settled(page);
      assert.deepEqual(await page.evaluate(boxes), before);
      assert.deepEqual(await page.evaluate(wide), []);
    });
  }
}
