// A session's decision-waiting notice: keyed by the session, it names one call's tool and whose
// call it is, as its `agent` says, the main agent or the sub-agent by name, or, for several, says
// how many and names every call's tool and whose call it is, the calls of one tool and caller once
// with their count; then it quotes the first message a person said, cut at 60 characters, or names
// a chat session when none was said; it links to the session's view, showing the main agent while
// one of the calls is the main agent's, and otherwise the sub-agent whose call is first, by the
// agent query parameter.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { ThreadItem } from "@standards-lab/web-components/chat-thread.js";

import type { PendingCall } from "../../src/components/pending-calls.ts";
import { decisionKey, decisionNotice, undecided } from "../../src/domains/chat.ts";
import type { SubAgent } from "../../src/sdk/answer.ts";

const HREF = "contexts/ctx-1/chat/s-1";

const call = (agent: string | null | undefined, name = "extract"): PendingCall => ({
  id: crypto.randomUUID(),
  call_id: "call-1/call-4",
  ...(agent !== undefined && { agent }),
  name,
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
  const notice = decisionNotice("s-1", HREF, [call("a-2"), call(null)], SUBAGENTS, [
    user("  Survey   the tapes. "),
  ]);
  assert.deepEqual(notice, {
    key: decisionKey("s-1"),
    text: "2 calls wait for decisions: extract (Sweep), extract (main agent), in “Survey the tapes.”",
    href: HREF,
  });
});

test("sub-agents' calls alone link to the sub-agent of the first", () => {
  const notice = decisionNotice("s-1", HREF, [call("a-2"), call("a-1")], SUBAGENTS, []);
  assert.equal(notice.href, `${HREF}?agent=a-2`);
  assert.equal(
    notice.text,
    "2 calls wait for decisions: extract (Sweep), extract (Survey), in a chat",
  );
});

test("one main agent's call names its tool and the main agent, the first message quoted cut at 60 characters", () => {
  const said = "x".repeat(80);
  const notice = decisionNotice(
    "s-1",
    HREF,
    [call(null, "start_subagent")],
    [],
    [user(""), user(said)],
  );
  assert.equal(
    notice.text,
    `start_subagent (main agent) waits for a decision, in “${"x".repeat(59)}…”`,
  );
});

test("one sub-agent's call names its tool and the sub-agent, or a sub-agent while it is unknown", () => {
  const said = [user("Hello?")];
  assert.equal(
    decisionNotice("s-1", HREF, [call("a-1")], SUBAGENTS, said).text,
    "extract (Survey) waits for a decision, in “Hello?”",
  );
  assert.equal(
    decisionNotice("s-1", HREF, [call("a-7")], SUBAGENTS, said).text,
    "extract (a sub-agent) waits for a decision, in “Hello?”",
  );
  const unsaid = decisionNotice("s-1", HREF, [call(undefined)], SUBAGENTS, said);
  assert.equal(unsaid.text, "extract (an unknown agent) waits for a decision, in “Hello?”");
  assert.equal(unsaid.href, HREF, "it stands in the main agent's thread");
});

test("several calls name every call's tool and caller, the same tool and caller once with a count", () => {
  const said = [user("Hello?")];
  const three = [call(null, "start_subagent"), call("a-1", "search"), call(null, "search")];
  assert.equal(
    decisionNotice("s-1", HREF, three, SUBAGENTS, said).text,
    "3 calls wait for decisions: start_subagent (main agent), search (Survey), search (main agent), in “Hello?”",
  );
  const five = [
    call(null, "search"),
    call("a-7", "history"),
    call(null, "search"),
    call("a-2", "extract"),
    call(null, "a"),
  ];
  assert.equal(
    decisionNotice("s-1", HREF, five, SUBAGENTS, said).text,
    "5 calls wait for decisions: search ×2 (main agent), history (a sub-agent), extract (Sweep), a (main agent), in “Hello?”",
  );
});

test("a read's calls keep whose they are, or that it isn't said, and those decided already are left out", () => {
  const [main, sub, unsaid] = [call(null), call("a-1"), call(undefined)];
  const decided = { ...call("a-2"), decision: "approve" as const };
  assert.deepEqual(undecided([main, decided, sub, unsaid]), [main, sub, unsaid]);
});
