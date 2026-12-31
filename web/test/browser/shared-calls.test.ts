// Waiting calls that share a call id, in the built client over the fixture API: a main agent's call
// named as a paused sub-agent's is listed stands in the main agent's thread and the sub-agent's in
// its own, one approved and one denied, and each gets its own decision, sent by the interaction's
// id. Two calls of one turn that share one can only be denied, and say why, a choice each, and are
// denied together; so can one whose id a call that has run in its turn has. Where the page can't
// tell, the service's refusal shows, and leaves Deny. The choices stay through an answer that fails
// before it keeps them, and a call that waits next has none, though its call id is an old one's. A
// call's entry on the page is its own, never another's.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import {
  ANSWER_ERROR,
  APPROVED_OUTPUT,
  ASKING_AGENTS,
  CONTEXTS,
  SHARED,
  deniedOutput,
  problem,
} from "./support/api.ts";
import { DENY_ONLY } from "../../src/components/pending-calls.ts";
import type { Pending, Resuming } from "./support/api.ts";
import {
  CARD,
  VIEW,
  entry,
  openChat,
  pick,
  press,
  reason,
  ready,
  sent,
  sentAll,
  shown,
  waitingCall,
  waitingChat,
  waits,
} from "./support/waiting.ts";

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const PROBLEM = `${VIEW}.querySelector(".session-problem").textContent`;

const choiceOf = async (page: Page, id: string) => (await shown(page, id)).chosen;

const decided = (page: Page): Promise<string> =>
  page.evaluate(`${CARD}.updateComplete.then(() =>
    ${CARD}.shadowRoot.querySelector(".progress").textContent)`);

const outputs = (page: Page): Promise<string[]> =>
  page.evaluate(`${VIEW}.querySelector("sl-chat-thread").items
    .filter(({ type }) => type === "function_call_output").map(({ output }) => output)`);

const BARRED = { approve: null, deny: true, only: DENY_ONLY, refused: true };

const onlyDeny = async (page: Page, id: string) => {
  const { approve, deny } = await shown(page, id);
  const [only, refused]: [string | null, boolean] = await page.evaluate(`[
    ${entry(id)}.querySelector(".only")?.textContent ?? null,
    "refused" in ${entry(id)}.querySelector(".allows").dataset,
  ]`);
  return { approve, deny: deny !== null, only, refused };
};

const settled = (page: Page): Promise<unknown> =>
  until(
    page,
    `${VIEW}.querySelector(".session-decisions").hidden &&
      ${VIEW}.querySelector("sl-composer").busy === false`,
  );

test("a main agent's call named like a sub-agent's is approved, and the sub-agent's denied", async (t) => {
  const page = await openChat(browser, t, SHARED.agents);
  const [main, sub] = SHARED.agents.pending;
  const { held } = ASKING_AGENTS;
  assert.equal(main.call_id, sub.call_id);
  await waits(page, [main.id]);
  assert.equal((await shown(page, main.id)).whose, "The main agent");
  await press(page, main.id, "approve");
  assert.equal(await decided(page), "1 of 2 calls decided");
  assert.deepEqual(await sent(page), []);

  await pick(page, held.id);
  await waits(page, [sub.id]);
  assert.equal((await shown(page, sub.id)).whose, `Sub-agent ${held.name}`);
  assert.equal(await choiceOf(page, sub.id), null, "the other call's approval isn't this one's");
  await reason(page, sub.id, "Not by you.");
  await pick(page, "");
  await waits(page, [main.id]);
  assert.equal(await choiceOf(page, main.id), "approve");
  await pick(page, held.id);
  await waits(page, [sub.id]);
  await press(page, sub.id, "deny");

  await settled(page);
  assert.equal(await page.evaluate(PROBLEM), "");
  assert.deepEqual(await sent(page), [
    [
      { id: main.id, decision: "approve" },
      { id: sub.id, decision: "deny", note: "Not by you." },
    ],
  ]);
  await pick(page, "");
  await until(page, `${VIEW}.querySelector("sl-chat-thread").items.length > 3`);
  assert.equal((await outputs(page))[0], APPROVED_OUTPUT);
});

test("two calls of one turn that share a call id can only be denied, a choice each, together", async (t) => {
  const page = await openChat(browser, t, SHARED.turn);
  const [first, second] = SHARED.turn.pending;
  await waits(page, [first.id, second.id]);
  for (const { id } of [first, second]) assert.deepEqual(await onlyDeny(page, id), BARRED);
  await reason(page, first.id, "Nor this.");
  await press(page, first.id, "deny");
  assert.equal(await choiceOf(page, second.id), null);
  assert.equal(await decided(page), "1 of 2 calls decided");
  await reason(page, second.id, "Once is enough.");
  await press(page, second.id, "deny");
  await settled(page);
  assert.deepEqual((await sent(page)).at(-1), [
    { id: first.id, decision: "deny", note: "Nor this." },
    { id: second.id, decision: "deny", note: "Once is enough." },
  ]);
  const denied = deniedOutput("Nor this.\nOnce is enough.");
  assert.deepEqual((await outputs(page)).slice(0, 2), [denied, denied]);
});

test("a call whose id one that has run in its turn has can only be denied", async (t) => {
  const again = waitingCall("read", { item: "a.csv" });
  const chat = waitingChat(CONTEXTS.share, [again]);
  const ran = { type: "function_call", call_id: again.call_id, name: "read", arguments: "{}" };
  chat.turns[0].items.push(ran, { ...ran, arguments: again.arguments });
  const page = await openChat(browser, t, chat);
  await waits(page, [again.id]);
  assert.deepEqual(await onlyDeny(page, again.id), BARRED);
  await press(page, again.id, "deny");
  assert.deepEqual(await sentAll(page, 1), [[{ id: again.id, decision: "deny" }]]);
});

test("a call that the service says can't be approved keeps only its Deny, and is asked again", async (t) => {
  const calls = [waitingCall("read", { item: "a.csv" }), waitingCall("read", { item: "b.csv" })];
  const [first, last] = calls;
  const detail = `call "${first.id}" can't be approved, because another call in its agent's turn has the same call_id, "${first.call_id}"; deny it by its id`;
  const troubles = [{ refused: problem(400, detail) }];
  const page = await openChat(browser, t, waitingChat(CONTEXTS.share, calls), {
    fixture: { deciding: () => troubles.shift() },
  });
  await waits(
    page,
    calls.map(({ id }) => id),
  );
  assert.equal((await onlyDeny(page, first.id)).approve, "Approve this one");
  await press(page, first.id, "approve");
  await press(page, last.id, "approve");
  await sentAll(page, 1);
  assert.deepEqual(await onlyDeny(page, first.id), BARRED);
  assert.equal(await choiceOf(page, first.id), null);
  assert.equal(
    (await shown(page, last.id)).why,
    `Your decisions weren't accepted. Bad Request: ${detail}.`,
  );
  await press(page, first.id, "deny");
  await press(page, last.id, "approve");
  assert.deepEqual((await sentAll(page, 2)).at(-1), [
    { id: first.id, decision: "deny" },
    { id: last.id, decision: "approve" },
  ]);
});

test("the choices stay until they are kept, and a new call takes none of an old one's", async (t) => {
  const [first, second] = SHARED.turn.pending;
  const again: Pending = { ...first, id: "e1000000-0000-4000-8000-000000000005" };
  const goes: ReturnType<Resuming>[] = ["fails", [again]];
  const page = await openChat(browser, t, SHARED.turn, {
    fixture: { resuming: () => goes.shift() },
  });
  await waits(page, [first.id, second.id]);
  await press(page, first.id, "deny");
  await press(page, second.id, "deny");
  await until(page, `${PROBLEM} === ${JSON.stringify(ANSWER_ERROR.message)}`);
  await waits(page, [first.id, second.id]);
  await ready(page, second.id, "deny");
  assert.equal(await choiceOf(page, first.id), "deny");
  assert.equal(await choiceOf(page, second.id), null, "the call pressed last is open again");
  assert.equal((await sent(page)).length, 1, "nothing is sent again by itself");

  await press(page, second.id, "deny");
  await waits(page, [again.id]);
  assert.equal(again.call_id, first.call_id);
  const { chosen, line, approve } = await shown(page, again.id);
  assert.deepEqual(
    { chosen, line, approve },
    { chosen: null, line: "Nothing runs until you decide.", approve: null },
  );
  assert.equal((await sent(page)).length, 2);
});

test("a call that takes another's place on the page has an entry of its own", async (t) => {
  const page = await openChat(browser, t, SHARED.turn);
  const [first, second] = SHARED.turn.pending;
  await waits(page, [first.id, second.id]);
  await ready(page, first.id, "deny");
  await page.evaluate(`void (window.entries = [${entry(first.id)}, ${entry(second.id)}])`);
  await page.evaluate(`(() => {
    const card = ${CARD};
    card.calls = card.calls.slice(1);
  })()`);
  await waits(page, [second.id]);
  assert.deepEqual(
    await page.evaluate(`window.entries.map((entry) => entry === ${entry(second.id)})`),
    [false, true],
  );
});
