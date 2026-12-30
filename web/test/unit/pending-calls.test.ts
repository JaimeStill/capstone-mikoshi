// The calls a session waits on a decision for: whose a call is comes from its `agent` alone, a
// sub-agent's id or null for the main agent, however its call id reads, and a call that names none,
// or one the chat doesn't list, says that it can't be told, standing in the main agent's thread;
// "always allow" allows start_subagent's target, else the whole tool; arguments show indented when
// they are JSON; and the choices, by the call's `id`, make one decision per call, in order, a
// denial's note only when it isn't blank and `always` only on an approval, or none while a call is
// undecided. The choices count the calls chosen, and name the agents whose calls still wait, each
// once. Two calls that share a call id are two everywhere.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  UNKNOWN_ASKER,
  agentCalls,
  alwaysLabel,
  argumentsText,
  chosenCount,
  decisionsOf,
  unchosenAgents,
  whoseCall,
} from "../../src/components/pending-calls.ts";
import type { Asker, Choice, PendingCall } from "../../src/components/pending-calls.ts";

const SURVEY: Asker = { agent: "a-1", call_id: "call-1", name: "Survey" };
const SWEEP: Asker = { agent: "a-2", call_id: "call-1", name: "Sweep" };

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
  assert.equal(whoseCall(START, agents), "The main agent");
  assert.equal(whoseCall(ALIKE, agents), "The main agent");
  assert.equal(whoseCall(EXTRACT, agents), "Sub-agent Survey, started by call-1");
  assert.equal(
    whoseCall({ ...EXTRACT, agent: "a-2" }, agents),
    "Sub-agent Sweep, started by call-1",
    "two sub-agents whose start calls share an id",
  );
});

test("a call that names no agent, or one the chat doesn't list, is never said to be the main agent's", () => {
  for (const unknown of [UNSAID, UNLISTED]) {
    assert.equal(whoseCall(unknown, [SURVEY]), UNKNOWN_ASKER);
    assert.deepEqual(agentCalls([unknown], undefined, [SURVEY]), [unknown], "in the main thread");
    assert.deepEqual(agentCalls([unknown], "a-1", [SURVEY]), []);
  }
});

test("always allow names start_subagent's target, and the whole tool otherwise", () => {
  assert.equal(alwaysLabel(START), "Always allow sub-agents on ctx-share");
  assert.equal(alwaysLabel(EXTRACT), "Always allow extract");
  assert.equal(alwaysLabel({ ...START, arguments: "{}" }), "Always allow start_subagent");
  assert.equal(alwaysLabel({ ...START, arguments: "not json" }), "Always allow start_subagent");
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
  assert.deepEqual(unchosenAgents(calls, one, [SURVEY]), ["a-1"]);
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

test("the choices count the calls chosen and name the agents still waiting, each once", () => {
  const calls = [START, EXTRACT, HISTORY];
  const none = new Map<string, Choice>();
  assert.equal(chosenCount(calls, none), 0);
  assert.deepEqual(unchosenAgents(calls, none, [SURVEY]), [undefined, "a-1"]);
  const some = new Map<string, Choice>([
    [START.id, approve],
    [HISTORY.id, { note: "draft", always: false }],
  ]);
  assert.equal(chosenCount(calls, some), 1, "a note alone is no choice");
  const mains = new Map<string, Choice>([...some, [HISTORY.id, deny]]);
  assert.equal(chosenCount(calls, mains), 2);
  assert.deepEqual(unchosenAgents(calls, mains, [SURVEY]), ["a-1"]);
  const all = new Map<string, Choice>([...mains, [EXTRACT.id, { ...approve, always: true }]]);
  assert.deepEqual(unchosenAgents(calls, all, [SURVEY]), []);
});
