// The tool rules' pure logic: the inherited rules grouped under each ancestor, nearest first, named
// by the selected context's path; the contexts the keyed rules name; the words a rule shows as;
// what a tool's default says; and the rule the add form names.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  defaultText,
  isTargeted,
  newRule,
  ruleGroups,
  ruleLabel,
  targetIds,
} from "../../src/components/rule-lists.ts";
import type { Rule, Tool } from "../../src/components/rule-lists.ts";

const TOOLS: Tool[] = [
  { name: "search", default: "allow" },
  { name: "read", default: "allow" },
  { name: "start_subagent", default: "ask", key: "target" },
];

const rule = (id: string, context: string, fields: Partial<Rule> = {}): Rule => ({
  id,
  context_id: context,
  tool: "search",
  effect: "deny",
  created_at: "2026-11-20T10:00:00Z",
  ...fields,
});

const path = [
  { id: "root", name: "root" },
  { id: "share", name: "share" },
  { id: "intel", name: "intelligence" },
  { id: "vlf", name: "vlf" },
];

describe("ruleGroups", () => {
  test("groups the rules under each ancestor, nearest first, named by the path's prefix", () => {
    const inherited = [
      rule("a", "intel"),
      rule("b", "intel"),
      rule("c", "share"),
      rule("d", "root"),
    ];
    assert.deepEqual(ruleGroups(path, inherited), [
      {
        context_id: "intel",
        names: ["share", "intelligence"],
        rules: [inherited[0], inherited[1]],
      },
      { context_id: "share", names: ["share"], rules: [inherited[2]] },
      { context_id: "root", names: [], rules: [inherited[3]] },
    ]);
  });

  test("orders by the path, whatever order the rules come in, and gives an ancestor with no rule no group", () => {
    const inherited = [rule("d", "root"), rule("a", "intel")];
    assert.deepEqual(
      ruleGroups(path, inherited).map(({ context_id }) => context_id),
      ["intel", "root"],
    );
  });

  test("puts the rules of a context the path doesn't hold last, unnamed", () => {
    const inherited = [rule("x", "elsewhere"), rule("d", "root")];
    assert.deepEqual(ruleGroups(path, inherited), [
      { context_id: "root", names: [], rules: [inherited[1]] },
      { context_id: "elsewhere", names: undefined, rules: [inherited[0]] },
    ]);
  });

  test("gives no group with no inherited rule, and the selected context's own id none", () => {
    assert.deepEqual(ruleGroups(path, []), []);
    assert.deepEqual(ruleGroups([{ id: "root", name: "root" }], []), []);
  });
});

describe("targets", () => {
  const keyed = rule("k", "vlf", {
    tool: "start_subagent",
    argument: "target",
    values: ["psyops", "intel"],
    effect: "allow",
  });

  test("a rule on its tool's permission key is targeted; a whole-tool rule or another argument isn't", () => {
    assert.equal(isTargeted(keyed, TOOLS), true);
    assert.equal(isTargeted(rule("w", "vlf", { tool: "start_subagent" }), TOOLS), false);
    assert.equal(
      isTargeted(rule("r", "vlf", { tool: "read", argument: "item_id", values: ["i"] }), TOOLS),
      false,
    );
    assert.equal(isTargeted(keyed, []), false, "a tool the tools read doesn't list has no key");
  });

  test("names each targeted context once, in the order first named", () => {
    const other = rule("o", "share", {
      tool: "start_subagent",
      argument: "target",
      values: ["intel", "audio"],
    });
    const read = rule("r", "vlf", { tool: "read", argument: "item_id", values: ["item"] });
    assert.deepEqual(targetIds([keyed, read, other], TOOLS), ["psyops", "intel", "audio"]);
  });
});

describe("ruleLabel", () => {
  test("a whole-tool rule is its effect and its tool", () => {
    assert.equal(ruleLabel(rule("a", "vlf", { tool: "history", effect: "ask" })), "ask history");
  });

  test("a keyed rule adds its argument and its values, as shown", () => {
    const keyed = rule("k", "vlf", {
      tool: "start_subagent",
      argument: "target",
      values: ["psyops", "intel"],
      effect: "allow",
    });
    assert.equal(ruleLabel(keyed), "allow start_subagent when target is psyops or intel");
    assert.equal(
      ruleLabel(keyed, (id) => (id === "psyops" ? "share/psyops" : id)),
      "allow start_subagent when target is share/psyops or intel",
    );
  });
});

describe("defaultText", () => {
  test("says what each default does with a call no rule decides", () => {
    assert.deepEqual((["allow", "ask", "deny"] as const).map(defaultText), [
      "Allowed when no rule decides",
      "Asks when no rule decides",
      "Denied when no rule decides",
    ]);
  });
});

describe("newRule", () => {
  const [search, , start] = TOOLS;

  test("a tool with no permission key takes a rule on the whole tool, whatever the target", () => {
    assert.deepEqual(newRule(search, "deny", undefined), { tool: "search", effect: "deny" });
    assert.deepEqual(newRule(search, "ask", "intel"), { tool: "search", effect: "ask" });
  });

  test("a keyed tool's rule names its one target by the key", () => {
    assert.deepEqual(newRule(start, "allow", "intel"), {
      tool: "start_subagent",
      argument: "target",
      values: ["intel"],
      effect: "allow",
    });
  });

  test("names no rule for a keyed tool with no target, or with no tool", () => {
    assert.equal(newRule(start, "allow", undefined), undefined);
    assert.equal(newRule(undefined, "allow", "intel"), undefined);
  });
});
