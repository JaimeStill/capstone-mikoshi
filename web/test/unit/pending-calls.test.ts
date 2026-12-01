// The calls a session waits on a decision for: a call id with a `/` is a sub-agent's, named by the
// start call before the `/` when its name is known; "always allow" allows start_subagent's target,
// else the whole tool; arguments show indented when they are JSON; and the choices make one
// decision per call, in order, a denial's note only when it isn't blank and `always` only on an
// approval, or none while a call is undecided. Each agent's calls are those under its start call,
// the main agent's under none; the choices count the calls chosen, and name the agents whose calls
// still wait, each once.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  agentCalls,
  alwaysLabel,
  argumentsText,
  chosenCount,
  decisionsOf,
  parentCall,
  unchosenAgents,
  whoseCall,
} from "../../src/components/pending-calls.ts";
import type { Choice, PendingCall } from "../../src/components/pending-calls.ts";

const call = (call_id: string, name: string, args: unknown): PendingCall => ({
  id: `p-${call_id}`,
  call_id,
  name,
  arguments: JSON.stringify(args),
});

const START = call("call-1", "start_subagent", { target: "ctx-share", name: "Survey" });
const EXTRACT = call("call-1/call-2", "extract", { item_ids: ["i1"] });
const HISTORY = call("call-3", "history", {});

test("a call id with a slash is a sub-agent's, under its start call", () => {
  assert.equal(parentCall("call-1"), undefined);
  assert.equal(parentCall("call-1/call-2"), "call-1");
  assert.equal(whoseCall("call-1", { "call-1": "Survey" }), "The main agent");
  assert.equal(
    whoseCall("call-1/call-2", { "call-1": "Survey" }),
    "Sub-agent Survey, started by call-1",
  );
  assert.equal(
    whoseCall("call-4/call-5", { "call-1": "Survey" }),
    "A sub-agent, started by call-4",
  );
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

test("the choices make one decision per call, in order, once each call has its choice", () => {
  const choices = new Map<string, Choice>([
    [HISTORY.call_id, { decision: "approve", note: "ignored", always: false }],
    [EXTRACT.call_id, { decision: "deny", note: "Not yet.", always: true }],
    [START.call_id, { decision: "approve", note: "", always: true }],
  ]);
  assert.deepEqual(decisionsOf([START, EXTRACT, HISTORY], choices), [
    { call_id: START.call_id, decision: "approve", always: true },
    { call_id: EXTRACT.call_id, decision: "deny", note: "Not yet." },
    { call_id: HISTORY.call_id, decision: "approve" },
  ]);
  choices.set(EXTRACT.call_id, { decision: "deny", note: "  ", always: false });
  assert.deepEqual(decisionsOf([EXTRACT], choices), [
    { call_id: EXTRACT.call_id, decision: "deny" },
  ]);
  choices.set(HISTORY.call_id, { note: "", always: false });
  assert.equal(decisionsOf([START, HISTORY], choices), undefined);
  assert.equal(decisionsOf([call("call-9", "search", {})], choices), undefined);
  assert.deepEqual(decisionsOf([], choices), []);
});

test("each agent's calls are those under its start call, the main agent's under none", () => {
  const calls = [START, EXTRACT, HISTORY];
  assert.deepEqual(agentCalls(calls, undefined), [START, HISTORY]);
  assert.deepEqual(agentCalls(calls, "call-1"), [EXTRACT]);
  assert.deepEqual(agentCalls(calls, "call-9"), []);
});

test("the choices count the calls chosen and name the agents still waiting, each once", () => {
  const calls = [START, EXTRACT, HISTORY];
  const none = new Map<string, Choice>();
  assert.equal(chosenCount(calls, none), 0);
  assert.deepEqual(unchosenAgents(calls, none), [undefined, "call-1"]);
  const some = new Map<string, Choice>([
    [START.call_id, { decision: "approve", note: "", always: false }],
    [HISTORY.call_id, { note: "draft", always: false }],
  ]);
  assert.equal(chosenCount(calls, some), 1, "a note alone is no choice");
  const mains = new Map<string, Choice>([
    ...some,
    [HISTORY.call_id, { decision: "deny", note: "", always: false }],
  ]);
  assert.equal(chosenCount(calls, mains), 2);
  assert.deepEqual(unchosenAgents(calls, mains), ["call-1"]);
  const all = new Map<string, Choice>([
    ...mains,
    [EXTRACT.call_id, { decision: "approve", note: "", always: true }],
  ]);
  assert.deepEqual(unchosenAgents(calls, all), []);
});
