// A session's decision-waiting notice: keyed by the session, it says how many decisions wait and
// quotes the first message a person said, cut at 60 characters, or names a chat session when none
// was said; it links to the session's view, showing the main agent while one of the calls is the
// main agent's, and otherwise the sub-agent whose call is first, by the agent query parameter.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { ThreadItem } from "@standards-lab/web-components/chat-thread.js";

import type { PendingCall } from "../../src/components/pending-calls.ts";
import { decisionKey, decisionNotice } from "../../src/domains/chat.ts";
import type { SubAgent } from "../../src/sdk/answer.ts";

const HREF = "contexts/ctx-1/chat/s-1";

const call = (call_id: string): PendingCall => ({
  id: `p-${call_id}`,
  call_id,
  name: "extract",
  arguments: "{}",
});

const user = (text: string): ThreadItem => ({
  type: "message",
  role: "user",
  content: [{ type: "input_text", text }],
});

const SUBAGENTS: SubAgent[] = [
  { agent: "a-1", call_id: "call-1", target: "ctx-2", name: "Survey", status: "paused" },
  { agent: "a-2", call_id: "call-2", target: "ctx-3", name: "Sweep", status: "paused" },
];

test("a main agent's call links to the session's view, the main agent shown", () => {
  const notice = decisionNotice("s-1", HREF, [call("call-2/call-9"), call("call-3")], SUBAGENTS, [
    user("  Survey   the tapes. "),
  ]);
  assert.deepEqual(notice, {
    key: decisionKey("s-1"),
    text: "2 decisions wait: “Survey the tapes.”",
    href: HREF,
  });
});

test("sub-agents' calls alone link to the sub-agent of the first", () => {
  const notice = decisionNotice(
    "s-1",
    HREF,
    [call("call-2/call-9"), call("call-1/call-4")],
    SUBAGENTS,
    [],
  );
  assert.equal(notice.href, `${HREF}?agent=a-2`);
  assert.equal(notice.text, "2 decisions wait in a chat session");
});

test("one decision, the first message quoted cut at 60 characters", () => {
  const said = "x".repeat(80);
  const notice = decisionNotice("s-1", HREF, [call("call-3")], [], [user(""), user(said)]);
  assert.equal(notice.text, `A decision waits: “${"x".repeat(59)}…”`);
});
