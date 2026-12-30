// The choices kept until their calls no longer wait: each on one interaction of one session, by its
// id; a choice changed takes the place of the one before; when the calls that wait are known anew,
// the others' choices go, and a new call has none, though its call id is an old one's; and a
// session that is gone takes its own.

import assert from "node:assert/strict";
import { test } from "node:test";

import { KeptChoices } from "../../src/sdk/kept-choices.ts";

const kept = (): KeptChoices<string> => {
  const choices = new KeptChoices<string>();
  choices.choose("s-1", "p-1", "approve");
  choices.choose("s-1", "p-2", "deny");
  choices.choose("s-2", "p-3", "approve");
  return choices;
};

const all = (choices: KeptChoices<string>, session: string) => [...choices.of(session)];

test("a choice is on one interaction of one session, and the last made counts", () => {
  const choices = kept();
  const before = choices.of("s-1");
  choices.choose("s-1", "p-1", "deny");
  assert.deepEqual(all(choices, "s-1"), [
    ["p-1", "deny"],
    ["p-2", "deny"],
  ]);
  assert.equal(before.get("p-1"), "approve", "a map given before stays as it was");
  assert.deepEqual(all(choices, "s-2"), [["p-3", "approve"]]);
  assert.deepEqual(all(choices, "s-9"), []);
});

test("a call that waits still keeps its choice, and a new one has none, its call id used before or not", () => {
  const choices = kept();
  const waiting = [
    { id: "p-2", call_id: "call-2" },
    { id: "p-4", call_id: "call-1" },
  ];
  choices.keepOnly("s-1", waiting);
  assert.deepEqual(all(choices, "s-1"), [["p-2", "deny"]]);
  assert.deepEqual(all(choices, "s-2"), [["p-3", "approve"]], "another session's stay");
  choices.keepOnly("s-1", []);
  assert.deepEqual(all(choices, "s-1"), []);
});

test("a session that is gone takes its choices", () => {
  const choices = kept();
  choices.forget("s-1");
  assert.deepEqual(all(choices, "s-1"), []);
  assert.deepEqual(all(choices, "s-2"), [["p-3", "approve"]]);
});
