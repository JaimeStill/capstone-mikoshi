// The choices kept until their calls no longer wait, and how sending them went: each choice on one
// interaction of one session, by its id, one changed taking the place of the one before, a new call
// having none, though its call id is an old one's, and a session that is gone taking its own. Sent
// once at a time, they stay as they are; refused, unanswered, or cut off before they were kept, the
// call pressed last is open again and says why, each approved that may have run stays known as
// such, and whatever happens, in whatever order, no session is left with a choice on every call and
// nothing on its way, nor held for an answer that has come.

import assert from "node:assert/strict";
import { test } from "node:test";

import { KeptChoices } from "../../src/sdk/kept-choices.ts";
import type { KeptChoice } from "../../src/sdk/kept-choices.ts";

interface Made extends KeptChoice {
  note?: string;
}

const APPROVE: Made = { decision: "approve" };
const DENY: Made = { decision: "deny", note: "Not now." };

const CALLS = [{ id: "p-1" }, { id: "p-2" }];

const kept = (): KeptChoices<Made> => {
  const choices = new KeptChoices<Made>();
  choices.choose("s-1", "p-1", APPROVE);
  choices.choose("s-1", "p-2", DENY);
  choices.choose("s-2", "p-3", APPROVE);
  return choices;
};

const all = (choices: KeptChoices<Made>, session: string) => [...choices.of(session)];

const outcomeOf = (choices: KeptChoices<Made>) => {
  const { last, why, ran, barred } = choices.outcome("s-1");
  return { last, why, ran: [...ran], barred: [...barred] };
};

test("a choice is on one interaction of one session, and the last made counts", () => {
  const choices = kept();
  const before = choices.of("s-1");
  choices.choose("s-1", "p-1", DENY);
  assert.deepEqual(all(choices, "s-1"), [
    ["p-1", DENY],
    ["p-2", DENY],
  ]);
  assert.equal(before.get("p-1"), APPROVE, "a map given before stays as it was");
  assert.deepEqual(all(choices, "s-2"), [["p-3", APPROVE]]);
  assert.deepEqual(all(choices, "s-9"), []);
});

test("a call that waits still keeps its choice, and a new one has none, its call id used before or not", () => {
  const choices = kept();
  const waiting = [
    { id: "p-2", call_id: "call-2" },
    { id: "p-4", call_id: "call-1" },
  ];
  choices.waits("s-1", waiting);
  assert.deepEqual(all(choices, "s-1"), [["p-2", DENY]]);
  assert.deepEqual(all(choices, "s-2"), [["p-3", APPROVE]], "another session's stay");
  choices.waits("s-1", []);
  assert.deepEqual(all(choices, "s-1"), []);
});

test("when all that is left has a choice, the last of it is asked again, its reason kept", () => {
  const choices = kept();
  choices.choose("s-1", "p-0", APPROVE);
  choices.waits("s-1", CALLS);
  assert.deepEqual(all(choices, "s-1"), [
    ["p-1", APPROVE],
    ["p-2", { decision: undefined, note: "Not now." }],
  ]);
  assert.equal(choices.outcome("s-1").why, undefined);
});

test("while they are on their way the choices stay as they are, and no others go", () => {
  const choices = kept();
  assert.equal(choices.send("s-1", "p-2", ["p-1"]), true);
  assert.equal(choices.send("s-1", "p-1", ["p-1"]), false);
  choices.choose("s-1", "p-1", DENY);
  choices.waits("s-1", CALLS);
  assert.deepEqual(all(choices, "s-1"), [
    ["p-1", APPROVE],
    ["p-2", DENY],
  ]);
  assert.equal(choices.isSending("s-1"), true);
  assert.equal(choices.isSending("s-2"), false);
});

test("refused, nothing ran, and the call pressed last is open and says why", () => {
  const choices = kept();
  choices.send("s-1", "p-1", ["p-1"]);
  choices.refused("s-1", "No.", "p-1");
  choices.waits("s-1", CALLS);
  assert.deepEqual(outcomeOf(choices), { last: "p-1", why: "No.", ran: [], barred: ["p-1"] });
  assert.equal(choices.of("s-1").get("p-1")?.decision, undefined);
  assert.equal(choices.of("s-1").get("p-2"), DENY);
  choices.waits("s-1", [{ id: "p-2" }]);
  assert.deepEqual(outcomeOf(choices), { last: undefined, why: undefined, ran: [], barred: [] });
});

test("with no answer, or one cut off, what was approved may have run until it no longer waits", () => {
  const lost = kept();
  lost.send("s-1", "p-2", ["p-1"]);
  lost.lost("s-1", "No answer.");
  const cut = kept();
  cut.send("s-1", "p-2", ["p-1"]);
  cut.taken("s-1");
  cut.cut("s-1", "It stopped.");
  for (const [choices, why] of [
    [lost, "No answer."],
    [cut, "It stopped."],
  ] as const) {
    choices.waits("s-1", CALLS);
    assert.deepEqual(outcomeOf(choices), { last: "p-2", why, ran: ["p-1"], barred: [] });
    choices.choose("s-1", "p-1", DENY);
    choices.send("s-1", "p-2", []);
    choices.refused("s-1", "No.");
    assert.deepEqual(outcomeOf(choices).ran, ["p-1"], "a later refusal doesn't unsay it");
    choices.waits("s-1", [{ id: "p-2" }]);
    assert.deepEqual(outcomeOf(choices).ran, []);
  }
});

test("an answer that came to its end says nothing, nor does a later one that stops", () => {
  const choices = kept();
  choices.send("s-1", "p-2", ["p-1"]);
  choices.taken("s-1");
  choices.settled("s-1");
  choices.waits("s-1", [{ id: "p-4" }]);
  choices.cut("s-1", "It stopped.");
  assert.deepEqual(outcomeOf(choices), { last: undefined, why: undefined, ran: [], barred: [] });
});

const HAPPENS = ["refused", "before", "after", "cut", "taken", "elsewhere", "read", "stale"];

const orders = (length: number): string[][] =>
  length === 0
    ? [[]]
    : orders(length - 1).flatMap((order) => HAPPENS.map((happens) => [...order, happens]));

test("in every order of what can happen, a call goes only by a press on it, and nothing hangs", () => {
  for (const order of orders(4)) {
    const choices = new KeptChoices<Made>();
    let made = 2;
    let waiting = [...CALLS];
    const mayHaveRun = new Set<string>();
    const next = () => (waiting = [{ id: `p-${(made += 1)}` }, { id: `p-${(made += 1)}` }]);
    const said = order.join(", ");
    const isOpen = ({ id }: { id: string }) => choices.of("s-1").get(id)?.decision === undefined;
    for (const happens of order) {
      const before = waiting;
      if (happens === "elsewhere") next();
      else if (happens !== "read" && happens !== "stale") {
        const open = waiting.filter(isOpen);
        assert.ok(open.length > 0, said);
        for (const { id } of open) choices.choose("s-1", id, APPROVE);
        assert.equal(choices.send("s-1", open[open.length - 1].id, [waiting[0].id]), true, said);
        choices.waits("s-1", waiting);
        assert.equal(waiting.some(isOpen), false, said);
        if (happens === "refused") choices.refused("s-1", "No.");
        else if (happens === "before" || happens === "after") {
          mayHaveRun.add(waiting[0].id);
          if (happens === "after") next();
          choices.lost("s-1", "No answer.");
        } else {
          choices.taken("s-1");
          if (happens === "cut") {
            mayHaveRun.add(waiting[0].id);
            choices.cut("s-1", "It stopped.");
          } else {
            next();
            choices.settled("s-1");
          }
        }
      }
      if (happens === "stale") choices.waits("s-1", before);
      choices.waits("s-1", waiting);
      assert.equal(choices.isSending("s-1"), false, said);
      assert.ok(waiting.some(isOpen), said);
      const ids = waiting.map(({ id }) => id);
      assert.ok(
        [...choices.of("s-1").keys()].every((id) => ids.includes(id)),
        said,
      );
      assert.deepEqual(
        [...choices.outcome("s-1").ran],
        ids.filter((id) => mayHaveRun.has(id)),
        said,
      );
      if (waiting !== before) assert.ok(waiting.every(isOpen), said);
    }
  }
});

test("a session that is gone takes its choices", () => {
  const choices = kept();
  choices.send("s-1", "p-2", ["p-1"]);
  choices.forget("s-1");
  assert.deepEqual(all(choices, "s-1"), []);
  assert.equal(choices.isSending("s-1"), false);
  assert.deepEqual(all(choices, "s-2"), [["p-3", APPROVE]]);
});
