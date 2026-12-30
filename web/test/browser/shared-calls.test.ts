// Waiting calls that share a call id, in the built client over the fixture API: a main agent's call
// named as a paused sub-agent's is listed stands in the main agent's thread and the sub-agent's in
// its own, one approved and one denied, and each gets its own decision, sent by the interaction's
// id. Two calls of one turn that share one hold a choice each; approving one is refused in the
// service's words, every choice kept, and denying both goes on. The choices stay through an answer
// that fails before it keeps them, and a call that waits next has none, though its call id is an
// old one's. A call's entry on the page is its own, never another's.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import {
  ANSWER_ERROR,
  APPROVED_OUTPUT,
  ASKING_AGENTS,
  SHARED,
  deniedOutput,
} from "./support/api.ts";
import type { Chat, Pending, Resuming } from "./support/api.ts";
import { clickAt, mounted, openWith } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const VIEW = `document.querySelector("main > app-session")`;
const CARD = `${VIEW}.querySelector("sl-call-decisions")`;
const SEND = `${CARD}.shadowRoot.querySelector("button.send")`;
const SWITCH = `${VIEW}.querySelector(".session-agents")`;
const PROBLEM = `${VIEW}.querySelector(".session-problem").textContent`;

const entry = (id: string) =>
  `${CARD}.shadowRoot.querySelector(${JSON.stringify(`li[data-call="${id}"]`)})`;

async function open(
  t: { after(fn: () => Promise<void> | void): void },
  chat: Chat,
  resuming?: Resuming,
): Promise<Page> {
  const app = await serveBuild({ fixture: { chats: [chat], resuming } });
  t.after(() => app.stop());
  const page = await openWith(browser, "about:blank", async () => {});
  t.after(() => page.close());
  const { id, context_id } = chat.session;
  await page.goto(`${app.origin}${app.base}contexts/${context_id}/chat/${id}`);
  await mounted(page, "app-session");
  await page.evaluate(`(() => {
    window.sent = [];
    const { fetch } = window;
    window.fetch = async (input, init) => {
      const request = new Request(input, init);
      if (request.url.endsWith("/decisions")) window.sent.push(await request.clone().json());
      return fetch(request);
    };
  })()`);
  return page;
}

const waits = (page: Page, ids: readonly string[]): Promise<unknown> =>
  until(
    page,
    `JSON.stringify([...(${CARD}?.shadowRoot?.querySelectorAll("li[data-call]") ?? [])]
      .map((entry) => entry.dataset.call)) === ${JSON.stringify(JSON.stringify(ids))}`,
  );

async function press(page: Page, element: string): Promise<void> {
  await page.evaluate(`${CARD}.updateComplete.then(() =>
    (${element}).scrollIntoView({ block: "center" }))`);
  await clickAt(page, element);
  await page.evaluate(`${CARD}.updateComplete`);
}

const choose = (page: Page, id: string, choice: "approve" | "deny"): Promise<void> =>
  press(page, `${entry(id)}.querySelector("input.${choice}")`);

async function note(page: Page, id: string, text: string): Promise<void> {
  await page.evaluate(`${entry(id)}.querySelector("textarea").focus()`);
  await page.cdp("Input.insertText", { text });
  await until(page, `${entry(id)}.querySelector("textarea").value === ${JSON.stringify(text)}`);
}

const choiceOf = (page: Page, id: string): Promise<string | null> =>
  page.evaluate(`${CARD}.updateComplete.then(() =>
    ${entry(id)}.querySelector("input[type=radio]:checked")?.className ?? null)`);

const sent = (page: Page): Promise<unknown> => page.evaluate("window.sent.at(-1).decisions");

const chosen = (page: Page): Promise<string> =>
  page.evaluate(`${CARD}.updateComplete.then(() =>
    ${CARD}.shadowRoot.querySelector(".progress").textContent)`);

async function pick(page: Page, agent: string): Promise<void> {
  await page.evaluate(`(() => {
    ${SWITCH}.value = ${JSON.stringify(agent)};
    ${SWITCH}.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
}

const outputs = (page: Page): Promise<string[]> =>
  page.evaluate(`${VIEW}.querySelector("sl-chat-thread").items
    .filter(({ type }) => type === "function_call_output").map(({ output }) => output)`);

const settled = (page: Page): Promise<unknown> =>
  until(
    page,
    `${VIEW}.querySelector(".session-decisions").hidden &&
      ${VIEW}.querySelector("sl-composer").busy === false`,
  );

test("a main agent's call named like a sub-agent's is approved, and the sub-agent's denied", async (t) => {
  const page = await open(t, SHARED.agents);
  const [main, sub] = SHARED.agents.pending;
  const { held } = ASKING_AGENTS;
  assert.equal(main.call_id, sub.call_id);
  await waits(page, [main.id]);
  const whose = (id: string) => page.evaluate(`${entry(id)}.querySelector(".whose").textContent`);
  assert.equal(await whose(main.id), "The main agent");
  await choose(page, main.id, "approve");
  assert.equal(await chosen(page), "1 of 2 chosen");
  assert.equal(await page.evaluate(`${SEND}.disabled`), true);

  await pick(page, held.id);
  await waits(page, [sub.id]);
  assert.equal(await whose(sub.id), `Sub-agent ${held.name}, started by ${held.call_id}`);
  assert.equal(await choiceOf(page, sub.id), null, "the other call's approval isn't this one's");
  await choose(page, sub.id, "deny");
  await note(page, sub.id, "Not by you.");
  await pick(page, "");
  await waits(page, [main.id]);
  assert.equal(await choiceOf(page, main.id), "approve");

  await press(page, SEND);
  await settled(page);
  assert.equal(await page.evaluate(PROBLEM), "");
  assert.deepEqual(await sent(page), [
    { id: main.id, decision: "approve" },
    { id: sub.id, decision: "deny", note: "Not by you." },
  ]);
  assert.equal((await outputs(page))[0], APPROVED_OUTPUT);
});

test("two calls of one turn hold a choice each, can't be approved, and are denied together", async (t) => {
  const page = await open(t, SHARED.turn);
  const [first, second] = SHARED.turn.pending;
  await waits(page, [first.id, second.id]);
  await choose(page, first.id, "approve");
  assert.equal(await choiceOf(page, second.id), null);
  assert.equal(await chosen(page), "1 of 2 chosen");
  await choose(page, second.id, "deny");
  await note(page, second.id, "Once is enough.");
  await press(page, SEND);
  await until(page, `${PROBLEM} !== ""`);
  assert.equal(
    await page.evaluate(PROBLEM),
    `Bad Request: invalid chat request: call "${first.id}" can't be approved, because another call in its agent's turn has the same call_id, "call-1"; deny it by its id`,
  );
  assert.equal(await choiceOf(page, first.id), "approve");
  assert.equal(await choiceOf(page, second.id), "deny");

  await choose(page, first.id, "deny");
  await note(page, first.id, "Nor this.");
  await press(page, SEND);
  await settled(page);
  assert.deepEqual(await sent(page), [
    { id: first.id, decision: "deny", note: "Nor this." },
    { id: second.id, decision: "deny", note: "Once is enough." },
  ]);
  const denied = deniedOutput("Nor this.\nOnce is enough.");
  assert.deepEqual((await outputs(page)).slice(0, 2), [denied, denied]);
});

test("the choices stay until they are kept, and a new call takes none of an old one's", async (t) => {
  const [first, second] = SHARED.turn.pending;
  const again: Pending = { ...first, id: "e1000000-0000-4000-8000-000000000005" };
  const goes: ReturnType<Resuming>[] = ["fails", [again]];
  const page = await open(t, SHARED.turn, () => goes.shift());
  await waits(page, [first.id, second.id]);
  await choose(page, first.id, "deny");
  await choose(page, second.id, "deny");
  await press(page, SEND);
  await until(page, `${PROBLEM} === ${JSON.stringify(ANSWER_ERROR.message)}`);
  await waits(page, [first.id, second.id]);
  assert.equal(await choiceOf(page, first.id), "deny");
  assert.equal(await choiceOf(page, second.id), "deny");
  assert.equal(await page.evaluate("window.sent.length"), 1, "nothing is sent again by itself");

  await press(page, SEND);
  await waits(page, [again.id]);
  assert.equal(again.call_id, first.call_id);
  assert.equal(await choiceOf(page, again.id), null);
  assert.equal(await chosen(page), "0 of 1 chosen");
  assert.equal(await page.evaluate(`${SEND}.disabled`), true);
});

test("a call that takes another's place on the page has an entry of its own", async (t) => {
  const page = await open(t, SHARED.turn);
  const [first, second] = SHARED.turn.pending;
  await waits(page, [first.id, second.id]);
  await page.evaluate(`void (window.entries = [${entry(first.id)}, ${entry(second.id)}])`);
  await page.evaluate(`void (${CARD}.calls = ${CARD}.calls.slice(1))`);
  await waits(page, [second.id]);
  assert.deepEqual(
    await page.evaluate(`window.entries.map((entry) => entry === ${entry(second.id)})`),
    [false, true],
  );
});
