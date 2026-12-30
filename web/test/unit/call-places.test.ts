// Where a waiting call acts: start_subagent in its target, relay_to_subagent and stop_subagent in
// the context of the sub-agent they name, and any other in the context of the agent that asks. It
// stands inside only in the chat's own context, or in one whose path was read and leads through
// it; a path being read, one that can't be, a target or a sub-agent not named, and an agent not
// known all leave it unknown, never inside or outside. "Always allow" says the rule that the
// service would add, the tool, or start_subagent's target, and the context of the agent that asks,
// and is refused while any of that isn't known. A choice counts only as far as what it was made on
// still holds. A name can't pass for the words by it: what is hidden, or turns text round, shows
// as an escape, and a name with a slash stands in quotation marks.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  PLACE_READING,
  PLACE_UNLISTED,
  PLACE_UNNAMED,
  PLACE_UNREAD,
  RULE_NOWHERE,
  RULE_READING,
  RULE_UNKNOWN,
  briefText,
  callText,
  placeText,
  choicesNow,
  pathText,
  placesOf,
  reachOf,
  shownText,
} from "../../src/components/call-places.ts";
import type { Chat, PathRead, Reach } from "../../src/components/call-places.ts";
import type { Asker, Choice, PendingCall } from "../../src/components/pending-calls.ts";

const HERE = "ctx-quay";
const PATHS: Record<string, string[]> = {
  [HERE]: ["harbor", "quay"],
  "ctx-berth": ["harbor", "quay", "berth"],
  "ctx-cranes": ["harbor", "cranes"],
  "ctx-root": [],
};

const agent = (id: string, target: string): Asker => ({
  agent: id,
  call_id: `call-${id}`,
  target,
  name: `Agent ${id}`,
});

const AGENTS = [agent("in", "ctx-berth"), agent("out", "ctx-cranes"), agent("own", HERE)];

const chat = (reads: Record<string, PathRead> = {}, known = Object.keys(PATHS)): Chat => {
  const names = (id: string) => (known.includes(id) ? PATHS[id] : undefined);
  return {
    context: HERE,
    agents: AGENTS,
    readOf: (id) => reads[id] ?? (id in PATHS ? "read" : "unread"),
    paths: {
      names,
      isWithin: (id, above) => {
        const [low, high] = [names(id), names(above)];
        return (
          low !== undefined && high !== undefined && high.every((name, at) => low[at] === name)
        );
      },
    },
  };
};

const call = (name: string, given: unknown, by: string | null | undefined = null): PendingCall => ({
  id: `${name}-${by}`,
  call_id: "call-1",
  ...(by !== undefined && { agent: by }),
  name,
  arguments: JSON.stringify(given),
});

const start = (target: unknown, by: string | null = null) => call("start_subagent", { target }, by);

const at = (reach: Reach) => [reach.stands, reach.lead, reach.place && pathText(reach.place)];

test("start_subagent acts in its target, whoever asks", () => {
  assert.deepEqual(at(reachOf(start("ctx-berth"), chat())), [
    "inside",
    "target",
    "harbor/quay/berth",
  ]);
  assert.deepEqual(at(reachOf(start("ctx-cranes"), chat())), [
    "outside",
    "target",
    "harbor/cranes",
  ]);
  assert.deepEqual(at(reachOf(start("ctx-root"), chat())), ["outside", "target", "root"]);
  assert.deepEqual(at(reachOf(start(HERE), chat())), ["inside", "target", "harbor/quay"]);
  assert.deepEqual(at(reachOf(start("ctx-berth", "out"), chat())).slice(0, 2), [
    "inside",
    "target",
  ]);
});

test("a call on a sub-agent acts where that sub-agent works, not where the asking agent does", () => {
  for (const name of ["relay_to_subagent", "stop_subagent"]) {
    const on = (id: unknown, by: string | null = null) =>
      at(reachOf(call(name, { subagent_id: id }, by), chat()));
    assert.deepEqual(on("out"), ["outside", "the sub-agent works in", "harbor/cranes"]);
    assert.deepEqual(on("in", "out"), ["inside", "the sub-agent works in", "harbor/quay/berth"]);
    const unlisted = reachOf(call(name, { subagent_id: "none" }), chat());
    assert.equal(unlisted.stands, "unknown");
    assert.equal(unlisted.untold, PLACE_UNLISTED);
  }
});

test("any other call acts where the agent that asks works, and nobody knows where one unknown does", () => {
  assert.deepEqual(at(reachOf(call("read", {}), chat())), ["inside", undefined, undefined]);
  assert.deepEqual(at(reachOf(call("read", {}, "in"), chat())), [
    "inside",
    "works in",
    "harbor/quay/berth",
  ]);
  assert.deepEqual(at(reachOf(call("read", { target: HERE }, "out"), chat())), [
    "outside",
    "works in",
    "harbor/cranes",
  ]);
  for (const by of [undefined, "none"]) {
    const unknown = { ...call("read", {}), agent: by };
    const reach = reachOf(unknown, chat());
    assert.equal(reach.stands, "unknown");
    assert.equal(reach.always.refused, RULE_NOWHERE);
  }
});

test("a path that isn't known leaves the call unknown, never inside or outside", () => {
  const reading = reachOf(start("ctx-berth"), chat({ "ctx-berth": "reading" }, [HERE]));
  assert.deepEqual([reading.stands, reading.untold], ["unknown", PLACE_READING]);
  const held = reachOf(start("ctx-berth"), chat({ "ctx-berth": "reading" }));
  assert.equal(held.stands, "unknown", "a path known from before may be an old one");
  const gone = reachOf(start("ctx-gone"), chat());
  assert.deepEqual([gone.stands, gone.untold], ["unknown", PLACE_UNREAD]);
  const failed = reachOf(start("ctx-berth"), chat({ "ctx-berth": "unread" }));
  assert.deepEqual([failed.stands, failed.place], ["unknown", undefined]);
  for (const target of [undefined, "", 7]) {
    const unnamed = reachOf(start(target), chat());
    assert.deepEqual([unnamed.stands, unnamed.untold], ["unknown", PLACE_UNNAMED]);
  }
  assert.equal(reachOf({ ...start(HERE), arguments: "not json" }, chat()).stands, "unknown");
});

test("always allow says the rule the service adds, and is refused while it can't be said", () => {
  const { always: own } = reachOf(call("read", {}), chat());
  assert.deepEqual(own, { tool: "read", at: PATHS[HERE] });
  const { always: sub } = reachOf(call("read", {}, "out"), chat());
  assert.deepEqual(sub, { tool: "read", at: PATHS["ctx-cranes"] });
  const { always: target } = reachOf(start("ctx-berth", "out"), chat());
  assert.deepEqual(target, {
    tool: "start_subagent",
    target: PATHS["ctx-berth"],
    at: PATHS["ctx-cranes"],
  });
  const refusal = (made: PendingCall, where: Chat) => reachOf(made, where).always.refused;
  assert.equal(refusal(start("ctx-berth"), chat({ "ctx-berth": "reading" })), RULE_READING);
  assert.equal(refusal(call("read", {}, "out"), chat({ "ctx-cranes": "reading" })), RULE_READING);
  assert.equal(refusal(start("ctx-gone"), chat()), RULE_UNKNOWN);
  assert.equal(refusal(start(undefined), chat()), RULE_UNKNOWN);
  assert.equal(refusal(call("read", {}), chat({ [HERE]: "unread" }, [])), RULE_UNKNOWN);
});

test("the paths to read are those the places and the rules are said by, each once", () => {
  assert.deepEqual(
    placesOf([start("ctx-berth", "out"), call("stop_subagent", { subagent_id: "in" })], chat()),
    [HERE, "ctx-berth", "ctx-cranes"],
  );
});

test("a choice counts only while what it was made on holds", () => {
  const made = start("ctx-berth");
  const given: Choice = { decision: "approve", stands: "inside", note: "n", always: true };
  const now = (choice: Choice, where: Chat) =>
    choicesNow(
      [made],
      new Map([[made.id, choice]]),
      new Map([[made.id, reachOf(made, where)]]),
    ).get(made.id);
  assert.deepEqual(now(given, chat()), given);
  const unknown = now(given, chat({ "ctx-berth": "reading" }));
  assert.deepEqual(unknown, { note: "n", always: false }, "no longer known to be inside");
  const warned: Choice = { ...given, stands: "unknown" };
  assert.equal(now(warned, chat({ "ctx-berth": "reading" }))?.decision, "approve");
  assert.equal(
    now({ ...given, decision: "deny" }, chat({ "ctx-berth": "reading" }))?.decision,
    "deny",
  );
  assert.equal(choicesNow([], new Map([[made.id, given]]), new Map()).size, 0);
  const denied = (choice: Choice) =>
    choicesNow(
      [made],
      new Map([[made.id, choice]]),
      new Map([[made.id, reachOf(made, chat())]]),
      new Set([made.id]),
    ).get(made.id);
  assert.equal(denied(given)?.decision, undefined, "one that can only be denied isn't approved");
  assert.equal(denied(given)?.always, false);
  assert.equal(denied({ ...given, decision: "deny" })?.decision, "deny");
});

test("what a model names shows as it is, its hidden characters as escapes, and is no other path", () => {
  assert.equal(shownText("a\u202eb\u200bc\u0007\n\td"), "a\\u202eb\\u200bc\\u0007\n\td");
  assert.equal(shownText("\u{e0041}"), "\\u{e0041}");
  assert.equal(pathText(["harbor", "quay"]), "harbor/quay");
  assert.equal(pathText(["harbor/quay"]), "“harbor/quay”");
  assert.equal(pathText([]), "root");
  assert.equal(pathText(["root"]), "“root”");
  const brief = briefText(`${"a".repeat(100)}${"b".repeat(100)}`);
  assert.equal([...brief].length, 80);
  assert.match(brief, /^a+…b+$/);
});

test("in words, a call is its tool, who asks, and where it acts", () => {
  const words = (made: PendingCall, where = chat()) =>
    `${callText(made, AGENTS)} ${placeText(reachOf(made, where))}`;
  assert.equal(words(call("read", {})), "read. The main agent. Acts in harbor/quay.");
  assert.equal(
    words(start("ctx-cranes")),
    "start_subagent. The main agent. Acts outside harbor/quay, target: harbor/cranes.",
  );
  assert.equal(
    words(call("read", {}, "out"), chat({ "ctx-cranes": "reading" }, [HERE])),
    `read. Sub-agent Agent out. May act outside harbor/quay, works in: ${PLACE_READING}.`,
  );
});
