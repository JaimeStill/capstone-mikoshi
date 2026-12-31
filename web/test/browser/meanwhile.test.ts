// What happens to the calls that wait while a person decides, in the built client over the fixture
// API. Decisions go once: refused, dropped on the way or on the way back, or their answer failed
// or stopped before it kept them, the chat is read again, what still waits keeps its choices but
// the one pressed last, which says why it is asked again, and each approved says that it may have
// run; nothing goes again by itself. A view left and opened again while they are on their way
// holds every button too, and says the same. A call that another tab decided keeps its room and
// says that it no longer waits, at a press or as the page comes back into sight, when the place of
// each call is read again too, every button held until then. A press on a call whose place has
// another name than it was shown with sends nothing, and an approval that stopped counting isn't
// taken up again once another call was pressed. A sub-agent's thread that arrives late scrolls no
// call away from the focus. A message sent meanwhile is queued, once, and says so. The line over
// the last button says where its call acts, and how many it approves act outside.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { RAN_OTHER, RAN_THIS } from "../../src/components/pending-calls.ts";
import type { Decision } from "../../src/components/pending-calls.ts";
import {
  ANSWER_ERROR,
  API,
  ASKING_AGENTS,
  CONTEXTS,
  DEEP_CONTEXTS,
  DEEP_FIXTURE,
  problem,
} from "./support/api.ts";
import type { Pending, Resuming, SendTrouble } from "./support/api.ts";
import { clickAt } from "./support/app.ts";
import {
  CARD,
  VIEW,
  control,
  entry,
  openChat,
  pick,
  press,
  ready,
  reason,
  sent,
  sentAll,
  serveChat,
  shown,
  sight,
  takes,
  waitingCall,
  waitingChat,
  waits,
} from "./support/waiting.ts";
import type { Agent } from "./support/waiting.ts";

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const DECIDED = "These calls were decided already.";
const NOT_TAKEN = "Your decisions weren't accepted.";
const NO_ANSWER = "No answer came, so your decisions may have arrived.";
const FAILED = "The service failed, but it may have accepted your decisions.";
const NOT_KEPT = "The answer stopped before your decisions were saved.";
const QUEUED = "Your message is queued until you decide.";
const NO_LONGER = "The calls no longer wait for you.";

const { tour, share, intelligence, psyops } = CONTEXTS;

const PROBLEM = `${VIEW}.querySelector(".session-problem").textContent`;
const STATUS = `${VIEW}.querySelector(".session-bar [role=status]").textContent`;

const reads = (item: string, agent: string | null = null): Pending =>
  waitingCall("read", { item }, agent);

const starts = (target: string): Pending =>
  waitingCall("start_subagent", { target, name: "Berth planner", instruction: "Note them." });

const settle = (page: Page, ms: number): Promise<unknown> =>
  page.evaluate(`new Promise((resolve) => setTimeout(resolve, ${ms}))`);

const isGone = (page: Page, id: string): Promise<unknown> =>
  until(page, `${entry(id)}?.matches("[data-gone]")`);

const says = (page: Page, id: string, why: string): Promise<unknown> =>
  until(page, `${entry(id)}?.querySelector(".why")?.textContent.trim() === ${JSON.stringify(why)}`);

const said = (page: Page): Promise<string[]> =>
  page.evaluate(`${VIEW}.querySelector("sl-chat-thread").items.flatMap(({ content = [] }) =>
    typeof content === "string" ? [content] : content.map(({ text }) => text))`);

const outputs = (page: Page): Promise<number> =>
  page.evaluate(`${VIEW}.querySelector("sl-chat-thread").items
    .filter(({ type }) => type === "function_call_output").length`);

const requests = async (page: Page, path: string, method: string, body: unknown) =>
  assert.equal(
    await page.evaluate(`fetch(${JSON.stringify(API + path)}, {
      method: ${JSON.stringify(method)},
      headers: { "content-type": "application/json" },
      body: ${JSON.stringify(JSON.stringify(body))},
    }).then(({ ok }) => ok)`),
    true,
  );

const goes = (page: Page, href: string): Promise<unknown> =>
  page.evaluate(`navigation.navigate(${JSON.stringify(href)}).finished.then(() => {})`);

const type = async (page: Page, text: string) => {
  await page.evaluate(`${VIEW}.querySelector("sl-composer").focus()`);
  await page.cdp("Input.insertText", { text });
  await until(page, `${VIEW}.querySelector("sl-composer").value === ${JSON.stringify(text)}`);
  await page.evaluate(`${VIEW}.querySelector("sl-composer").send()`);
};

function troubled(...troubles: (SendTrouble | undefined)[]) {
  let count = 0;
  return {
    asked: () => count,
    deciding: () => {
      count += 1;
      return troubles.shift();
    },
  };
}

const approvals = (calls: readonly Pending[]): Decision[] =>
  calls.map(({ id }) => ({ id, decision: "approve" }));

test("refused, the choices stay, the call pressed last is open again and says why, and nothing goes by itself", async (t) => {
  const calls = [reads("a.csv"), reads("b.csv")];
  const [first, last] = calls;
  const { promise: hold, resolve: answer } = Promise.withResolvers<void>();
  const trouble = troubled({ hold, refused: problem(409, "an answer holds the session") });
  const chat = waitingChat(share, calls);
  const page = await openChat(browser, t, chat, { fixture: trouble });
  await press(page, first.id, "approve");
  await reason(page, last.id, "Not that one.");
  await press(page, last.id, "deny");
  await until(page, "window.sent.length === 1");
  await page.evaluate(`void (window.held = window.hold(${JSON.stringify(chat.session.id)}))`);
  answer();
  await settle(page, 900);
  assert.equal(await page.evaluate(`${CARD}.busy`), true, "held until the chat is read again");
  assert.equal(await page.evaluate(takes(last.id, "deny")), false);
  await page.evaluate("window.held.go()");
  await says(page, last.id, `${NOT_TAKEN} Conflict: an answer holds the session.`);
  const now = await shown(page, last.id);
  assert.deepEqual([now.chosen, now.reason], [null, "Not that one."]);
  const other = await shown(page, first.id);
  assert.deepEqual([other.chosen, other.why], ["approve", null], "a refusal ran nothing");
  await settle(page, 1500);
  assert.equal(trouble.asked(), 1);
  await press(page, last.id, "deny");
  await until(page, `${VIEW}.querySelector(".session-decisions").hidden`);
  assert.equal(trouble.asked(), 2);
});

test("dropped before the service took them, the calls wait and say that one may have run", async (t) => {
  const calls = [reads("a.csv"), reads("b.csv")];
  const [first, last] = calls;
  const page = await openChat(browser, t, waitingChat(share, calls));
  await page.evaluate(`void (window.held = window.hold("/decisions", true))`);
  await press(page, first.id, "approve");
  await press(page, last.id, "deny");
  await until(page, "window.sent.length === 1");
  await page.evaluate("window.held.go()");
  await says(page, last.id, `${NO_ANSWER} ${RAN_OTHER}`);
  await says(page, first.id, RAN_THIS);
  assert.equal((await shown(page, first.id)).chosen, "approve");
  await settle(page, 1500);
  assert.equal((await sent(page)).length, 1, "nothing is sent again by itself");
  await press(page, first.id, "deny");
  await says(page, first.id, RAN_THIS);
  await press(page, last.id, "deny");
  await until(page, `${VIEW}.querySelector(".session-decisions").hidden`);
  assert.deepEqual((await sent(page))[1], [
    { id: first.id, decision: "deny" },
    { id: last.id, decision: "deny" },
  ]);
});

test("dropped after the service took them, the chat shows what came of them, and the call says it waits no longer", async (t) => {
  const call = reads("a.csv");
  const trouble = troubled({ dropped: "after" });
  const page = await openChat(browser, t, waitingChat(share, [call]), { fixture: trouble });
  await press(page, call.id, "approve");
  await isGone(page, call.id);
  assert.equal(await page.evaluate(STATUS), NO_LONGER);
  assert.match(await page.evaluate(PROBLEM), new RegExp(`^(${NO_ANSWER}|${DECIDED})`));
  assert.equal(await outputs(page), 1, "it ran once");
  assert.equal((await sent(page)).length, 1);
});

test("a failure of the service says that it may have accepted the decisions", async (t) => {
  const call = reads("a.csv");
  const trouble = troubled({ refused: problem(503, "the store is away") });
  const page = await openChat(browser, t, waitingChat(share, [call]), { fixture: trouble });
  await press(page, call.id, "approve");
  await says(page, call.id, `${FAILED} Service Unavailable: the store is away. ${RAN_THIS}`);
});

for (const [how, going] of [
  ["fails", "fails"],
  ["is stopped by the person", "hangs"],
] as const) {
  test(`an answer that ${how} before the choices are kept asks again, and says what may have run`, async (t) => {
    const calls = [reads("a.csv"), reads("b.csv")];
    const [first, last] = calls;
    const ways: ReturnType<Resuming>[] = [going];
    const page = await openChat(browser, t, waitingChat(share, calls), {
      fixture: { resuming: () => ways.shift() },
    });
    await press(page, first.id, "approve");
    await press(page, last.id, "approve");
    if (going === "hangs") {
      await until(page, `${VIEW}.querySelector("sl-composer").busy`);
      await clickAt(
        page,
        `${VIEW}.querySelector("sl-composer").shadowRoot.querySelector("button")`,
      );
    }
    await says(page, last.id, `${NOT_KEPT} ${RAN_THIS}`);
    await says(page, first.id, RAN_THIS);
    if (going === "fails") assert.equal(await page.evaluate(PROBLEM), ANSWER_ERROR.message);
    assert.deepEqual(
      [(await shown(page, first.id)).chosen, (await shown(page, last.id)).chosen],
      ["approve", null],
    );
    await settle(page, 1500);
    assert.equal((await sent(page)).length, 1, "nothing is sent again by itself");
    await press(page, first.id, "deny");
    await press(page, last.id, "deny");
    await until(page, `${VIEW}.querySelector(".session-decisions").hidden`);
    assert.equal((await sent(page)).length, 2);
  });
}

test("a press on calls that another tab decided runs nothing, and they keep their room and say so", async (t) => {
  const calls = [reads("a.csv"), reads("b.csv")];
  const [first, last] = calls;
  const chat = waitingChat(share, calls);
  const app = await serveChat(t, chat);
  const here = await openChat(browser, t, chat, { app, width: 390 });
  const there = await openChat(browser, t, chat, { app });
  await press(here, first.id, "approve");
  await ready(here, last.id, "approve");
  for (const { id } of calls) await press(there, id, "deny");
  await sentAll(there, 1);
  await until(there, `${VIEW}.querySelector(".session-decisions").hidden`);

  const tall = `[...${CARD}.shadowRoot.querySelectorAll("li")]
    .map((it) => it.getBoundingClientRect().height)`;
  const before: number[] = await here.evaluate(tall);
  await press(here, last.id, "approve");
  for (const { id } of calls) await isGone(here, id);
  const now = await shown(here, last.id);
  assert.deepEqual([now.isGone, now.approve, now.deny], [true, null, null]);
  assert.deepEqual(await here.evaluate(tall), before, "each keeps its room");
  assert.match(await here.evaluate(PROBLEM), new RegExp(`^${DECIDED} `));
  assert.equal(await outputs(here), 2);
  await settle(here, 700);
  await here.evaluate(`${control(last.id, "approve")}.click()`);
  assert.equal((await sent(here)).length, 1, "it takes no press");
  assert.equal(await here.evaluate(`document.activeElement === ${CARD}`), true, "focus stays");
});

test("a call decided elsewhere keeps the room of its reason and of why it was asked again", async (t) => {
  const call = reads("a.csv");
  const chat = waitingChat(share, [call]);
  const goings: ReturnType<Resuming>[] = [[reads("b.csv")]];
  const page = await openChat(browser, t, chat, {
    width: 390,
    fixture: {
      ...troubled({ refused: problem(409, "an answer holds the session") }),
      resuming: () => goings.shift(),
    },
  });
  await waits(page, [call.id]);
  await reason(page, call.id, "Not that one.");
  await press(page, call.id, "deny");
  await says(page, call.id, `${NOT_TAKEN} Conflict: an answer holds the session.`);
  const href: string = await page.evaluate("location.href");
  await goes(page, href.slice(0, href.lastIndexOf("/")));
  await until(page, `${VIEW} === null`);
  await goes(page, href);
  await says(page, call.id, `${NOT_TAKEN} Conflict: an answer holds the session.`);
  const field = `${entry(call.id)}.querySelector("textarea")`;
  assert.equal(await page.evaluate(`${field}.value`), "Not that one.");
  const tall = `${entry(call.id)}.getBoundingClientRect().height`;
  const before: number = await page.evaluate(tall);
  await sight(page, "hidden");
  await requests(
    page,
    `contexts/${chat.session.context_id}/sessions/${chat.session.id}/decisions`,
    "POST",
    { decisions: [{ id: call.id, decision: "deny" }] },
  );
  await settle(page, 300);
  await sight(page, "visible");
  await isGone(page, call.id);
  assert.equal(await page.evaluate(tall), before);
});

test("as the page comes back into sight it shows what another tab decided, and a new call takes no old choice", async (t) => {
  const calls = [reads("a.csv"), reads("b.csv")];
  const [first] = calls;
  const next = { ...reads("c.csv"), call_id: first.call_id };
  const chat = waitingChat(share, calls);
  const goings: ReturnType<Resuming>[] = [[next]];
  const app = await serveChat(t, chat, { resuming: () => goings.shift() });
  const page = await openChat(browser, t, chat, { app });
  await press(page, first.id, "approve");
  await sight(page, "hidden");
  await requests(
    page,
    `contexts/${chat.session.context_id}/sessions/${chat.session.id}/decisions`,
    "POST",
    { decisions: calls.map(({ id }) => ({ id, decision: "deny" })) },
  );
  await page.evaluate("void window.sent.splice(0)");
  await settle(page, 300);
  assert.equal((await shown(page, first.id)).isGone, false);
  await sight(page, "visible");
  await waits(
    page,
    [...calls, next].map(({ id }) => id),
  );
  for (const { id } of calls) assert.equal((await shown(page, id)).isGone, true);
  const { chosen, isGone: hasGone, approve } = await shown(page, next.id);
  assert.deepEqual([chosen, hasGone, approve], [null, false, "Approve"]);
  assert.deepEqual(await sent(page), []);
  await press(page, next.id, "deny");
  assert.deepEqual(await sentAll(page, 1), [[{ id: next.id, decision: "deny" }]]);
});

test("as the page comes back into sight each place is read again, and nothing is pressed until it is", async (t) => {
  const call = starts(psyops.id);
  const page = await openChat(browser, t, waitingChat(intelligence, [call]));
  await ready(page, call.id, "approve");
  assert.equal(
    (await shown(page, call.id)).line,
    "Acts outside share/intelligence, in share/psyops. Nothing runs until you decide.",
  );
  await sight(page, "hidden");
  await requests(page, `contexts/${psyops.id}/move`, "POST", { parent_id: intelligence.id });
  await page.evaluate(`void (window.held = window.hold("${psyops.id}/path"))`);
  await sight(page, "visible");
  await settle(page, 900);
  assert.equal(await page.evaluate(takes(call.id, "approve")), false);
  await clickAt(page, control(call.id, "approve"));
  assert.deepEqual(await sent(page), []);
  await page.evaluate("window.held.go()");
  await until(page, `${entry(call.id)}.matches(":not(.warned)")`);
  const now = await shown(page, call.id);
  assert.deepEqual(
    [now.place, now.line],
    ["target: share/intelligence/psyops", "Nothing runs until you decide."],
  );
  await press(page, call.id, "approve");
  assert.deepEqual(await sentAll(page, 1), [approvals([call])]);
});

test("an approval that stopped counting is not taken up again, so a call is always left to press", async (t) => {
  const calls = [starts(psyops.id), reads("a.csv")];
  const [moved, other] = calls;
  const page = await openChat(browser, t, waitingChat(share, calls));
  const moves = (parent: string) =>
    requests(page, `contexts/${psyops.id}/move`, "POST", { parent_id: parent });
  await press(page, moved.id, "approve");
  await sight(page, "hidden");
  await moves(tour.id);
  await sight(page, "visible");
  await until(page, `${entry(moved.id)}.matches(".warned")`);
  assert.equal((await shown(page, moved.id)).chosen, null, "it was approved for another place");
  await press(page, other.id, "deny");
  await moves(share.id);
  await page.evaluate(`document.querySelector("sl-drawer sl-context-tree").dispatchEvent(
    new CustomEvent("expand", { detail: { id: ${JSON.stringify(share.id)} } }))`);
  await until(
    page,
    `(document.dispatchEvent(new Event("close")), ${entry(moved.id)}.matches(":not(.warned)"))`,
  );
  assert.deepEqual(
    [(await shown(page, moved.id)).chosen, (await shown(page, other.id)).chosen],
    [null, "deny"],
  );
  await press(page, moved.id, "approve");
  assert.deepEqual(await sentAll(page, 1), [
    [
      { id: moved.id, decision: "approve" },
      { id: other.id, decision: "deny" },
    ],
  ]);
});

test("a sub-agent's thread that arrives late moves no call that the person is at", async (t) => {
  const agent: Agent = { id: ASKING_AGENTS.survey.id, name: "Tape survey", target: psyops.id };
  const long = { item: "a.csv", note: "Read each report. ".repeat(60) };
  const call = waitingCall("read", long, agent.id);
  const page = await openChat(browser, t, waitingChat(share, [call], [agent]), {
    held: [`children/${agent.id}`],
    height: 560,
  });
  await pick(page, agent.id);
  await ready(page, call.id, "approve");
  await page.evaluate(`${control(call.id, "approve")}.focus()`);
  const top = `${control(call.id, "approve")}.getBoundingClientRect().top`;
  const frame = `${VIEW}.querySelector("sl-chat-thread").shadowRoot.querySelector(".frame")`;
  await page.evaluate(`void ${frame}.scrollTo(0, ${frame}.scrollHeight)`);
  await settle(page, 300);
  const before = await page.evaluate(top);
  await page.evaluate("window.holds[0].go()");
  await settle(page, 500);
  assert.equal(await page.evaluate(top), before);
});

test("a press on a call whose place has another name than it was shown with sends nothing", async (t) => {
  const call = starts(DEEP_CONTEXTS.harbor.id);
  const page = await openChat(browser, t, waitingChat(intelligence, [call]), {
    fixture: DEEP_FIXTURE,
  });
  await ready(page, call.id, "approve");
  await requests(page, `contexts/${DEEP_CONTEXTS.harbor.id}`, "PUT", { name: "renamed" });
  const node = (id: string) =>
    `document.querySelector("sl-drawer sl-context-tree").shadowRoot.querySelector('[data-key="${id}"]')`;
  await until(page, `${node(tour.id)} !== null`);
  await page.evaluate(`document.querySelector("sl-drawer sl-context-tree").dispatchEvent(
    new CustomEvent("expand", { detail: { id: ${JSON.stringify(tour.id)} } }))`);
  await until(page, `${node(DEEP_CONTEXTS.harbor.id)}?.textContent.includes("renamed")`);
  assert.match(
    (await shown(page, call.id)).line,
    /in tour\/exercise-quiet-harbor\./,
    "still as it was shown",
  );
  await ready(page, call.id, "approve");
  await clickAt(page, control(call.id, "approve"));
  await until(
    page,
    `${entry(call.id)}.querySelector(".line sl-context-path:nth-of-type(2)")
    .shadowRoot.textContent.includes("renamed")`,
  );
  assert.deepEqual(await sent(page), []);
  assert.equal(await page.evaluate(takes(call.id, "approve")), false);
  await press(page, call.id, "approve");
  assert.deepEqual(await sentAll(page, 1), [approvals([call])]);
});

for (const isRefused of [true, false]) {
  test(`a view opened again while the decisions are on their way holds, then ${isRefused ? "says that they were refused" : "shows their answer"}`, async (t) => {
    const call = reads("a.csv");
    const { promise: hold, resolve: answer } = Promise.withResolvers<void>();
    const refused = isRefused ? { refused: problem(409, "an answer holds the session") } : {};
    const trouble = troubled({ hold, ...refused });
    const chat = waitingChat(share, [call]);
    const page = await openChat(browser, t, chat, { fixture: trouble });
    const href: string = await page.evaluate("location.href");
    await press(page, call.id, "approve");
    await until(page, "window.sent.length === 1");
    await goes(page, href.slice(0, href.lastIndexOf("/")));
    await until(page, `${VIEW} === null`);
    await goes(page, href);
    await waits(page, [call.id]);
    await settle(page, 900);
    assert.equal(await page.evaluate(takes(call.id, "approve")), false);
    assert.equal(await page.evaluate(`${CARD}.busy`), true);
    answer();
    if (isRefused) {
      await says(page, call.id, `${NOT_TAKEN} Conflict: an answer holds the session.`);
      assert.equal(trouble.asked(), 1);
      await press(page, call.id, "approve");
    }
    await until(page, `${VIEW}.querySelector(".session-decisions").hidden`);
    await until(page, `${VIEW}.querySelector("sl-composer").busy === false`);
    assert.equal(await outputs(page), 1);
    assert.equal(trouble.asked(), isRefused ? 2 : 1);
  });
}

test("a message sent while calls wait is queued, says so, and goes once they are decided", async (t) => {
  const calls = [reads("a.csv"), reads("b.csv")];
  const [first, last] = calls;
  const page = await openChat(browser, t, waitingChat(share, calls));
  await press(page, first.id, "approve");
  const text = "Then tell the quay.";
  await page.evaluate(`void (window.held = window.hold("/messages"))`);
  await type(page, text);
  await settle(page, 300);
  assert.equal((await shown(page, last.id)).approve, "Approve and send all", "they wait meanwhile");
  assert.equal(await page.evaluate(`${VIEW}.querySelector("sl-composer").busy`), false);
  await page.evaluate("window.held.go()");
  await until(page, `${VIEW}.querySelector(".session-queued")?.textContent.includes("${text}")`);
  assert.equal(await page.evaluate(STATUS), QUEUED);
  assert.equal((await shown(page, first.id)).chosen, "approve", "the calls wait on, as they stood");
  assert.deepEqual(await sent(page), []);
  await press(page, last.id, "deny");
  await until(
    page,
    `${VIEW}.querySelector("sl-chat-thread").items.some(({ role, content }) =>
    role === "user" && JSON.stringify(content).includes("${text}"))`,
  );
  await until(page, `${VIEW}.querySelector("sl-composer").busy === false`);
  assert.equal((await said(page)).filter((it) => it === text).length, 1, "once");
  assert.equal(
    await page.evaluate(`${VIEW}.querySelector("sl-unsent-messages")?.checkVisibility() ?? false`),
    false,
  );
});

test("the last call's line says where it acts, and how many it approves act outside", async (t) => {
  const agent: Agent = { id: ASKING_AGENTS.survey.id, name: "Tape survey", target: psyops.id };
  const calls = [starts(psyops.id), starts(share.id), reads("a.csv")];
  const [out, denied, inside] = calls;
  const far = reads("b.csv", agent.id);
  const page = await openChat(browser, t, waitingChat(intelligence, [...calls, far], [agent]));
  await press(page, out.id, "approve");
  await press(page, denied.id, "deny");
  await press(page, inside.id, "approve");
  await pick(page, agent.id);
  await waits(page, [far.id]);
  await ready(page, far.id, "approve");
  assert.equal(
    (await shown(page, far.id)).line,
    "Acts outside share/intelligence, in share/psyops. This sends all 4: 2 approved, 1 denied, and this one. 1 approved call acts outside this chat's context. 3 of them are out of view.",
  );
});
