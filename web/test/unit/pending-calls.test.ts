// The calls a session waits on a decision for: whose a call is comes from its `agent` alone, a
// sub-agent's id or null for the main agent, however its call id reads, two sub-agents of one name
// told apart by the calls that started them, and a call that names none, or one the chat doesn't
// list, says that it can't be told, standing in the main agent's thread; arguments show indented
// when they are JSON; and the choices, by the call's `id`, make one decision per call, in order, a
// denial's note only when it isn't blank and `always` only on an approval, or none while a call is
// undecided. A press sends only on the last call without a choice, and then exactly the choices
// that the line over it counts, with how many are out of view; a press that changes a choice never
// sends. The line counts too the approved that act outside the chat's context, or may. Two calls
// that share a call id are two everywhere, and can only be denied, as can one whose call id another
// call of its agent's turn has, a call id used in another turn being no matter. Asked again, the
// call pressed last says why, and each that may have run says so.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ALONE,
  KEPT,
  RAN_OTHER,
  RAN_THIS,
  UNKNOWN_ASKER,
  againText,
  agentCalls,
  buttonText,
  argumentsText,
  chosenCount,
  decisionsOf,
  lineOver,
  linesOver,
  onlyDenied,
  sentBy,
  whoseText,
} from "../../src/components/pending-calls.ts";
import type { Asker, CallThread, Choice, PendingCall } from "../../src/components/pending-calls.ts";

const SURVEY: Asker = { agent: "a-1", call_id: "call-1", target: "ctx-a", name: "Survey" };
const SWEEP: Asker = { agent: "a-2", call_id: "call-1", target: "ctx-b", name: "Sweep" };

const call = (
  id: string,
  call_id: string,
  agent: string | null | undefined,
  name: string,
  args: unknown,
): PendingCall => ({
  id,
  call_id,
  ...(agent !== undefined && { agent }),
  name,
  arguments: JSON.stringify(args),
});

const START = call("p-1", "call-1", null, "start_subagent", { target: "ctx-share" });
const EXTRACT = call("p-2", "call-1/call-2", "a-1", "extract", { item_ids: ["i1"] });
const HISTORY = call("p-3", "call-3", null, "history", {});
const ALIKE = call("p-4", "call-1/call-2", null, "extract", {});
const UNSAID = call("p-5", "call-5", undefined, "search", {});
const UNLISTED = call("p-6", "call-1/call-6", "a-9", "search", {});

const approve: Choice = { decision: "approve", note: "", always: false };
const deny: Choice = { decision: "deny", note: "", always: false };

test("a call is its agent's, whatever its call id reads", () => {
  const agents = [SURVEY, SWEEP];
  assert.equal(whoseText(START, agents), "The main agent");
  assert.equal(whoseText(ALIKE, agents), "The main agent");
  assert.equal(whoseText(EXTRACT, agents), "Sub-agent Survey");
  assert.equal(whoseText({ ...EXTRACT, agent: "a-2" }, agents), "Sub-agent Sweep");
});

test("two sub-agents of one name are told apart by the calls that started them", () => {
  const agents = [SURVEY, { ...SWEEP, name: "Survey", call_id: "call-9" }];
  assert.equal(whoseText(EXTRACT, agents), "Sub-agent Survey, started by call-1");
  assert.equal(
    whoseText({ ...EXTRACT, agent: "a-2" }, agents),
    "Sub-agent Survey, started by call-9",
  );
});

test("a call that names no agent, or one the chat doesn't list, is never said to be the main agent's", () => {
  for (const unknown of [UNSAID, UNLISTED]) {
    assert.equal(whoseText(unknown, [SURVEY]), UNKNOWN_ASKER);
    assert.deepEqual(agentCalls([unknown], undefined, [SURVEY]), [unknown], "in the main thread");
    assert.deepEqual(agentCalls([unknown], "a-1", [SURVEY]), []);
  }
});

test("arguments show indented when they are JSON, and as they are otherwise", () => {
  assert.equal(argumentsText('{"a":1}'), '{\n  "a": 1\n}');
  assert.equal(argumentsText("not json"), "not json");
});

test("the choices make one decision per call, by its id, in order, once each call has its choice", () => {
  const choices = new Map<string, Choice>([
    [HISTORY.id, { ...approve, note: "ignored" }],
    [EXTRACT.id, { decision: "deny", note: "Not yet.", always: true }],
    [START.id, { ...approve, always: true }],
  ]);
  assert.deepEqual(decisionsOf([START, EXTRACT, HISTORY], choices), [
    { id: START.id, decision: "approve", always: true },
    { id: EXTRACT.id, decision: "deny", note: "Not yet." },
    { id: HISTORY.id, decision: "approve" },
  ]);
  choices.set(EXTRACT.id, { ...deny, note: "  " });
  assert.deepEqual(decisionsOf([EXTRACT], choices), [{ id: EXTRACT.id, decision: "deny" }]);
  choices.set(HISTORY.id, { note: "", always: false });
  assert.equal(decisionsOf([START, HISTORY], choices), undefined);
  assert.equal(decisionsOf([UNSAID], choices), undefined);
  assert.deepEqual(decisionsOf([], choices), []);
});

test("a choice on one of two calls that share a call id is none on the other", () => {
  const calls = [ALIKE, EXTRACT];
  const one = new Map([[ALIKE.id, approve]]);
  assert.equal(chosenCount(calls, one), 1);
  assert.equal(decisionsOf(calls, one), undefined);
  assert.deepEqual(decisionsOf(calls, new Map([...one, [EXTRACT.id, deny]])), [
    { id: ALIKE.id, decision: "approve" },
    { id: EXTRACT.id, decision: "deny" },
  ]);
  const byCallId = new Map([[ALIKE.call_id, approve]]);
  assert.equal(chosenCount(calls, byCallId), 0, "a call id names no choice");
});

test("each agent's calls stand in its thread", () => {
  const calls = [START, EXTRACT, HISTORY, ALIKE];
  assert.deepEqual(agentCalls(calls, undefined, [SURVEY]), [START, HISTORY, ALIKE]);
  assert.deepEqual(agentCalls(calls, "a-1", [SURVEY]), [EXTRACT]);
  assert.deepEqual(agentCalls(calls, "a-2", [SURVEY, SWEEP]), []);
});

test("a choice counts once its call is approved or denied, a note alone being none", () => {
  const calls = [START, EXTRACT, HISTORY];
  assert.equal(chosenCount(calls, new Map()), 0);
  const some = new Map<string, Choice>([
    [START.id, approve],
    [HISTORY.id, { note: "draft", always: true }],
  ]);
  assert.equal(chosenCount(calls, some), 1);
  assert.equal(chosenCount(calls, new Map([...some, [HISTORY.id, deny]])), 2);
});

test("a press sends only on the last call without a choice, and every choice with it", () => {
  const calls = [START, EXTRACT, HISTORY];
  assert.deepEqual(sentBy([START], new Map(), START.id, approve), [
    { id: START.id, decision: "approve" },
  ]);
  assert.equal(sentBy(calls, new Map(), START.id, approve), undefined);
  const one = new Map<string, Choice>([[START.id, { ...approve, always: true }]]);
  assert.equal(sentBy(calls, one, EXTRACT.id, deny), undefined, "another is still open");
  const two = new Map<string, Choice>([...one, [EXTRACT.id, { ...deny, note: "No." }]]);
  assert.deepEqual(sentBy(calls, two, HISTORY.id, approve), [
    { id: START.id, decision: "approve", always: true },
    { id: EXTRACT.id, decision: "deny", note: "No." },
    { id: HISTORY.id, decision: "approve" },
  ]);
  assert.equal(sentBy(calls, two, EXTRACT.id, approve), undefined, "a choice changed is kept");
  const all = new Map<string, Choice>([...two, [HISTORY.id, deny]]);
  assert.equal(sentBy(calls, all, START.id, deny), undefined, "none open, a change is kept");
});

test("the line and the buttons say what a press does, and the last counts what it sends", () => {
  const calls = [START, EXTRACT, HISTORY, ALIKE];
  const say = (choices: ReadonlyMap<string, Choice>, id: string, away = 0) => [
    lineOver(calls, choices, id, away),
    buttonText(calls, choices, id, "Approve"),
    buttonText(calls, choices, id, "Deny"),
  ];
  assert.equal(lineOver([START], new Map(), START.id, 0), ALONE);
  assert.equal(buttonText([START], new Map(), START.id, "Approve"), "Approve");
  const open = "Nothing is sent until all 4 are decided.";
  const kept = ["Approve this one", "Deny this one"];
  assert.deepEqual(say(new Map(), START.id), [open, ...kept]);
  const three = new Map<string, Choice>([
    [START.id, { ...approve, always: true }],
    [EXTRACT.id, deny],
    [HISTORY.id, approve],
  ]);
  const send = ["Approve and send all", "Deny and send all"];
  const line = "This sends all 4: 1 approved, 1 allowed always, 1 denied, and this one.";
  assert.deepEqual(say(three, ALIKE.id), [line, ...send]);
  assert.deepEqual(say(three, ALIKE.id, 1), [`${line} 1 of them is out of view.`, ...send]);
  assert.deepEqual(say(three, ALIKE.id, 3), [`${line} 3 of them are out of view.`, ...send]);
  assert.deepEqual(say(three, START.id), [KEPT.approve, ...kept], "no other press says it sends");
  assert.deepEqual(say(three, EXTRACT.id), [KEPT.deny, ...kept]);
});

test("the last call's line says how many of the approved act outside, or may", () => {
  const calls = [START, EXTRACT, HISTORY, ALIKE];
  const choices = new Map([
    [START.id, approve],
    [EXTRACT.id, approve],
    [HISTORY.id, deny],
  ]);
  const say = (outside: string[], unknown: string[]) =>
    lineOver(calls, choices, ALIKE.id, 0, (id) =>
      outside.includes(id) ? "outside" : unknown.includes(id) ? "unknown" : "inside",
    );
  const line = "This sends all 4: 2 approved, 1 denied, and this one.";
  const [outside, may] = ["outside this chat's context.", "may act outside this chat's context."];
  assert.equal(say([], []), line);
  assert.equal(say([START.id, HISTORY.id], []), `${line} 1 approved call acts ${outside}`);
  assert.equal(say([START.id, EXTRACT.id], []), `${line} 2 approved calls act ${outside}`);
  const both = say([START.id], [EXTRACT.id]);
  assert.equal(both, `${line} 1 approved call acts ${outside} 1 approved call ${may}`);
  const longest = Math.max(...linesOver(4, true).map(({ length }) => length));
  assert.ok(both.length <= longest);
});

test("a call that shares its call id within its agent's turn can only be denied", () => {
  const made = (call_id: string) => ({ type: "function_call", call_id });
  const said = { type: "message" };
  const denied = (calls: PendingCall[], threads: Record<string, CallThread> = {}) => [
    ...onlyDenied(calls, [SURVEY, SWEEP], (agent) => threads[agent ?? ""]),
  ];
  assert.deepEqual(denied([START, EXTRACT, HISTORY]), []);
  const twin = { ...HISTORY, id: "p-9" };
  assert.deepEqual(denied([START, HISTORY, twin]), [HISTORY.id, twin.id]);
  assert.deepEqual(
    denied([HISTORY, { ...twin, agent: "a-2" }]),
    [],
    "another agent's is no matter",
  );
  const ran = { items: [said, made("call-3"), made("call-3")], turns: [{ end: 3 }] };
  assert.deepEqual(denied([START, HISTORY], { "": ran }), [HISTORY.id]);
  const apart = { items: [made("call-3"), said, made("call-3")], turns: [{ end: 1 }, { end: 3 }] };
  assert.deepEqual(denied([HISTORY], { "": apart }), [], "nor is another turn's");
  assert.deepEqual(denied([HISTORY], { "": { items: ran.items } }), [], "turns not known");
  const own = { items: [made("call-2"), made("call-2")], turns: [{ end: 2 }] };
  assert.deepEqual(denied([EXTRACT], { "a-1": own }), [EXTRACT.id], "by its own call id there");
  assert.deepEqual(denied([EXTRACT], { "": own }), []);
});

test("asked again, the call pressed last says why, and each that may have run says so", () => {
  const again = { last: "p-1", why: "It stopped.", ran: new Set(["p-2"]) };
  assert.equal(againText("p-1", again), `It stopped. ${RAN_OTHER}`);
  assert.equal(againText("p-2", again), RAN_THIS);
  assert.equal(againText("p-3", again), undefined);
  assert.equal(againText("p-1", { ...again, ran: new Set(["p-1"]) }), `It stopped. ${RAN_THIS}`);
  assert.equal(againText("p-1", { ...again, ran: new Set() }), "It stopped.");
  assert.equal(againText("p-1", { last: "p-1", ran: new Set(["p-2"]) }), undefined);
});

test("the line keeps room for the longest that may stand there", () => {
  const calls = [START, EXTRACT, HISTORY, ALIKE];
  const longest = Math.max(...linesOver(calls.length).map(({ length }) => length));
  const kinds: Choice[] = [approve, { ...approve, always: true }, deny];
  for (const first of kinds) {
    for (const second of kinds) {
      for (const third of kinds) {
        const choices = new Map([
          [START.id, first],
          [EXTRACT.id, second],
          [HISTORY.id, third],
        ]);
        assert.ok(lineOver(calls, choices, ALIKE.id, 3).length <= longest);
      }
    }
  }
});
