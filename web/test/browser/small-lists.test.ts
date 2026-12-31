// The smaller lists, drawn in web-components' row, by real keys. A chat's citations are one stop of
// Tab, the arrows, Home, and End going between them, and Enter and Space opening the item; until an
// item's name comes, a line stands for its row and those after it, and one that couldn't be read is
// its id. A chat's answers to save keep Tab for their fields and buttons; one saved has the link to
// its analysis in the room of its form, which moves nothing and takes the focus, and a refused save
// gives the focus back. The notices are one stop of Tab too; one that comes or goes elsewhere moves
// the focus from no other, the focus of one that goes is the first's, and more of them than the
// window holds scroll inside it, at 390px and 1280px. The count on their button is 99+ above 99,
// the whole number in the button's name.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { SETTLED, launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { API, CHATS, CONTEXTS, ITEMS, problem } from "./support/api.ts";
import type { Chat } from "./support/api.ts";
import { clickAt, mounted, openWith, press, reload } from "./support/app.ts";
import { openIn, resize } from "./support/arranged.ts";
import { serveBuild } from "./support/build.ts";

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

const CONTEXT = CONTEXTS.psyops.id;
const PSYOPS = `contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`;

const action = (id: string) =>
  `document.querySelector('main .action-bar-actions > [data-action="${id}"]')`;

async function openDialog(page: Page, id: string): Promise<void> {
  await until(page, `${action(id)} && ${action(id)}.ariaDisabled !== "true"`);
  await clickAt(page, action(id));
  await until(page, `document.querySelector("#session-${id}").matches(":modal")`);
  await page.evaluate(SETTLED);
}

interface Paused {
  requestId: string;
  request: { url: string };
}

/** Holds each request that matches `pattern`, and answers its waiting one, or the next. */
async function hold(page: Page, pattern: string): Promise<(path: string, status?: number) => void> {
  const held: Paused[] = [];
  const answers = new Map<string, number | undefined>();
  const answer = () => {
    for (const paused of [...held]) {
      const path = [...answers.keys()].find((it) => paused.request.url.endsWith(it));
      if (path === undefined) continue;
      held.splice(held.indexOf(paused), 1);
      const { requestId } = paused;
      const status = answers.get(path);
      void (
        status === undefined
          ? page.cdp("Fetch.continueRequest", { requestId })
          : page.cdp("Fetch.fulfillRequest", { requestId, responseCode: status })
      ).catch(() => {});
    }
  };
  page.on("Fetch.requestPaused", (paused: Paused) => {
    held.push(paused);
    answer();
  });
  await page.cdp("Fetch.enable", { patterns: [{ urlPattern: pattern }] });
  return (path, status) => {
    answers.set(path, status);
    answer();
  };
}

const CITED = `document.querySelector("main sl-citations")`;
const CITED_ROWS = `[...${CITED}.querySelectorAll(".row-main")]`;

test("citations are one stop of Tab, the arrows, Home, and End go between them, and Enter and Space open one", async (t) => {
  const app = await serveBuild();
  t.after(() => app.stop());
  for (const [key, open, id] of [
    ["End", "Enter", ITEMS.tape2.item.id],
    ["Home", " ", ITEMS.tape1.item.id],
  ] as const) {
    const page = await openIn(t, browser, app, PSYOPS);
    await mounted(page, "app-session");
    await until(page, `${CITED} && ${CITED_ROWS}.length === 2`);
    await openDialog(page, "citations");
    const at = () => page.evaluate(`${CITED_ROWS}.indexOf(document.activeElement)`);
    await press(page, "Tab");
    await press(page, "Tab");
    assert.equal(await at(), 0, "after Close");
    await press(page, "ArrowDown");
    assert.equal(await at(), 1);
    await press(page, "ArrowUp");
    assert.equal(await at(), 0);
    await press(page, "Tab");
    assert.equal(await at(), -1, "one stop for both");
    await page.evaluate(`${CITED_ROWS}[0].focus()`);
    await press(page, key);
    await press(page, open);
    await mounted(page, "app-item");
    assert.equal(
      await page.evaluate("location.pathname"),
      `${app.base}contexts/${CONTEXT}/items/${id}`,
    );
    assert.equal(await page.evaluate(`document.querySelector("dialog:modal")`), null);
  }
});

test("a citation shows once its item's name is read, moving none in sight, and one that can't be read is its id", async (t) => {
  const app = await serveBuild();
  t.after(() => app.stop());
  let answer: (path: string, status?: number) => void = () => {};
  const page = await openWith(browser, "about:blank", async (page) => {
    await resize(page, 390);
    answer = await hold(page, "*/api/items/*");
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${PSYOPS}`);
  await mounted(page, "app-session");
  await openDialog(page, "citations");
  const seen = () =>
    page.evaluate(`${CITED}.updateComplete.then(() => ({
      names: ${CITED_ROWS}.map((row) => row.querySelector(".row-name").textContent),
      waits: ${CITED}.querySelector(".citations-reading")?.textContent.trim() ?? null,
    }))`);
  const waits = "Reading the names of what is cited…";
  answer(`items/${ITEMS.tape2.item.id}`, 503);
  await until(page, `${CITED}.names[${JSON.stringify(ITEMS.tape2.item.id)}] !== undefined`);
  assert.deepEqual(await seen(), { names: [], waits }, "none before the one over it");
  const line = `${CITED}.querySelector(".citations-reading").getBoundingClientRect().top`;
  const top = await page.evaluate(line);
  answer(`items/${ITEMS.tape1.item.id}`);
  await until(page, `${CITED_ROWS}.length === 2`);
  assert.deepEqual(await seen(), {
    names: [ITEMS.tape1.item.name, ITEMS.tape2.item.id],
    waits: null,
  });
  assert.equal(
    await page.evaluate(`${CITED_ROWS}[0].getBoundingClientRect().top`),
    top,
    "the first row where the line stood",
  );
});

const twice = (): Chat => {
  const chat = structuredClone(CHATS.psyops);
  const last = chat.turns.at(-1)!;
  chat.turns.push({ ...structuredClone(last), seq: last.seq + 1 });
  return { ...chat, session: { ...chat.session, id: "99999999-0000-4000-8000-000000000009" } };
};

const SAVES = `document.querySelector("main sl-answer-saves")`;
const FOCUSED = `(() => {
  const it = document.activeElement;
  return (it.closest("[data-seq]")?.dataset.seq ?? "") + " " + it.localName;
})()`;

test("answers keep Tab for their fields, and one saved has its link where its form was, moving nothing", async (t) => {
  const chat = twice();
  const app = await serveBuild({ fixture: { chats: [chat] } });
  t.after(() => app.stop());
  for (const width of [390, 1280]) {
    const page = await openIn(t, browser, app, `contexts/${CONTEXT}/chat/${chat.session.id}`, {
      width,
    });
    await mounted(page, "app-session");
    await openDialog(page, "answers");
    const seqs: string[] = await page.evaluate(
      `[...${SAVES}.querySelectorAll("[data-seq]")].map(({ dataset }) => dataset.seq)`,
    );
    assert.equal(seqs.length, 2);
    const [first, second] = seqs;
    const reached: string[] = [await page.evaluate(FOCUSED)];
    for (let count = 0; count < 3; count += 1) {
      await press(page, "Tab");
      reached.push(await page.evaluate(FOCUSED));
    }
    assert.deepEqual(reached, [
      `${first} input`,
      `${first} button`,
      `${second} input`,
      `${second} button`,
    ]);
    const boxes = `[...${SAVES}.querySelectorAll(".row, form")].map((it) => {
      const { left, top, width, height } = it.getBoundingClientRect();
      return [left, top, width, height].join(" ");
    })`;
    const was = await page.evaluate(boxes);
    await press(page, "Enter");
    await until(page, `${FOCUSED} === "${second} a"`);
    assert.deepEqual(await page.evaluate(boxes), was, `${width}px: a save moves nothing`);
    await page.evaluate(`${SAVES}.querySelector("input").focus()`);
    await press(page, "Tab");
    await press(page, "Tab");
    assert.equal(await page.evaluate(FOCUSED), `${second} a`, "past the form that is saved");
    await press(page, "Enter");
    await mounted(page, "app-item");
  }
});

test("a refused save gives the focus back to the field it was pressed in", async (t) => {
  const app = await serveBuild();
  t.after(() => app.stop());
  const page = await openIn(t, browser, app, PSYOPS);
  await mounted(page, "app-session");
  await openDialog(page, "answers");
  await page.evaluate(`fetch("${API}contexts/${CONTEXT}?confirm=0", { method: "DELETE" })
    .then((response) => response.status)`);
  await page.cdp("Input.insertText", { text: "tapes.md" });
  await press(page, "Enter");
  await until(page, `document.querySelector(".session-dialog-problem").textContent !== ""`);
  await until(page, `${FOCUSED} === "3 input"`);
  assert.equal(await page.evaluate("document.activeElement.value"), "tapes.md");
});

const NOTICES = `document.querySelector("#notices")`;
const LINKS = `[...${NOTICES}.querySelectorAll(".notices-list .row-main")]`;
const COPY = `Object.keys(localStorage).filter((key) => key.startsWith("mikoshi.unsent."))`;

async function withNotices(t: Case, count: number, width: number): Promise<[Page, Page]> {
  const refused = problem(400, "the message is too long");
  const app = await serveBuild({ fixture: { sending: () => ({ refused }) } });
  t.after(() => app.stop());
  const page = await openIn(t, browser, app, PSYOPS, { width });
  await mounted(page, "app-session");
  const composer = `document.querySelector("main sl-composer")`;
  await until(page, `${composer} && !${composer}.disabled`);
  await page.evaluate(`${composer}.updateComplete.then(() => ${composer}.focus())`);
  await page.cdp("Input.insertText", { text: "Which tapes were added this week?" });
  await press(page, "Enter");
  const shown = (is: number | string) =>
    until(page, `document.querySelector(".notices-count").textContent === "${is}"`);
  await shown(1);
  await page.evaluate(`(() => {
    const [own] = ${COPY};
    const copy = JSON.parse(localStorage.getItem(own));
    for (let at = 1; at < ${count}; at += 1) {
      const id = String(at).padStart(32, "0");
      const chat = "00000000-0000-4000-8000-" + String(at).padStart(12, "0");
      const other = { ...copy, chat, at: copy.at + at };
      localStorage.setItem(own.slice(0, -id.length) + id, JSON.stringify(other));
    }
  })()`);
  await reload(page);
  await mounted(page, "app-session");
  await shown(count > 99 ? "99+" : count);
  const other = await openWith(browser, `${app.origin}${app.base}signals`, async () => {});
  t.after(() => other.close());
  return [page, other];
}

test("notices are one stop of Tab, and one that goes elsewhere takes the focus from no other", async (t) => {
  const [page, other] = await withNotices(t, 4, 1280);
  await press(page, "n").then(() => until(page, `${NOTICES}.matches(":popover-open")`));
  const at = () => page.evaluate(`${LINKS}.indexOf(document.activeElement)`);
  assert.equal(await page.evaluate(`${LINKS}.filter(({ tabIndex }) => tabIndex === 0).length`), 1);
  await page.evaluate(`document.querySelector(".notices-button").focus()`);
  await press(page, "Tab");
  assert.equal(await at(), 0);
  await press(page, "End");
  assert.equal(await at(), 3);
  await press(page, "ArrowUp");
  assert.equal(await at(), 2);
  const held = `document.activeElement.dataset.key`;
  const key = await page.evaluate(held);
  const goes = async (index: number, left: number) => {
    const id = (await page.evaluate(`${LINKS}[${index}].dataset.key`)).split(/\W/).at(-1);
    await other.evaluate(`${COPY}.filter((key) => key.endsWith(${JSON.stringify(id)}))
      .forEach((key) => localStorage.removeItem(key))`);
    await until(page, `${LINKS}.length === ${left}`);
  };
  await goes(0, 3);
  assert.equal(await page.evaluate(held), key, "the focus stays");
  await goes(await at(), 2);
  assert.equal(await at(), 0, "the first takes the focus of the one that went");
  await press(page, "Escape");
  await until(page, `!${NOTICES}.matches(":popover-open")`);
});

for (const width of [390, 1280]) {
  test(`at ${width}px, more notices than the window holds scroll inside it`, async (t) => {
    const [page] = await withNotices(t, 30, width);
    await press(page, "n").then(() => until(page, `${NOTICES}.matches(":popover-open")`));
    await page.evaluate(`${LINKS}[0].focus()`);
    await press(page, "End");
    assert.deepEqual(
      await page.evaluate(`(() => {
        const menu = ${NOTICES};
        const { top, bottom, left, right } = menu.getBoundingClientRect();
        const last = document.activeElement.getBoundingClientRect();
        return {
          isInWindow: top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth,
          isLast: document.activeElement === ${LINKS}.at(-1),
          isInSight: last.top >= top && last.bottom <= bottom + 1,
          isSideways: menu.scrollWidth > menu.clientWidth,
        };
      })()`),
      { isInWindow: true, isLast: true, isInSight: true, isSideways: false },
    );
  });
}

test("above 99 the notices' count is 99+, and the button's name says the whole number", async (t) => {
  const [page] = await withNotices(t, 120, 390);
  assert.equal(
    await page.evaluate(`document.querySelector(".notices-button").ariaLabel`),
    "Notices, 120",
  );
});
