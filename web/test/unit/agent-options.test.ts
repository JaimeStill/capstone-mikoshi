// The agent select's option text: the main agent's says Main agent, and a sub-agent's its name, its
// target by the name read for it, or by its id until one is, and its status, joined by " · "; an
// agent with a decision waiting has " · decision waiting" after it.

import assert from "node:assert/strict";
import { test } from "node:test";

import { agentOption } from "../../src/domains/chat.ts";
import type { SubAgent } from "../../src/sdk/answer.ts";

const BRIEF: SubAgent = {
  agent: "a-1",
  call_id: "call_1",
  target: "ctx-psyops",
  name: "psyops-brief.md",
  status: "finished",
};

const NAMES = { "ctx-psyops": "share/psyops" };

test("the main agent's option says Main agent", () => {
  assert.equal(agentOption(undefined, NAMES, false), "Main agent");
});

test("a sub-agent's option names it, its target's path, and its status", () => {
  assert.equal(agentOption(BRIEF, NAMES, false), "psyops-brief.md · share/psyops · finished");
});

test("a sub-agent's target shows as its id until its name is read", () => {
  assert.equal(
    agentOption({ ...BRIEF, status: "running" }, {}, false),
    "psyops-brief.md · ctx-psyops · running",
  );
});

test("an agent with a decision waiting is marked", () => {
  assert.equal(agentOption(undefined, NAMES, true), "Main agent · decision waiting");
  assert.equal(
    agentOption({ ...BRIEF, status: "paused" }, NAMES, true),
    "psyops-brief.md · share/psyops · paused · decision waiting",
  );
});
