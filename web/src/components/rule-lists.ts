// The tool rules' pure logic, which sl-tool-rules (tool-rules.ts) and the app share: a rule and a
// tool as the rules and tools reads give them, the inherited rules grouped under each ancestor,
// nearest first, the contexts a rule's permission key names, the words a rule shows as, what a
// tool's default says, and the rule the add form names.
// See ../../../docs/chat.md

/** What a rule makes of the calls it matches. */
export type Effect = "allow" | "deny" | "ask";

/** A tool rule as the rules read gives it: `argument` and `values` only on a rule keyed by one,
 * absent on a rule for the whole tool. */
export interface Rule {
  id: string;
  context_id: string;
  tool: string;
  argument?: string;
  values?: string[];
  effect: Effect;
  created_at: string;
}

/** A tool as the tools read gives it: its name, the effect a call no rule decides takes, and its
 * permission key, absent when it declares none. */
export interface Tool {
  name: string;
  default: Effect;
  key?: string;
}

/** One context of a path read: its id and its name. */
export interface PathContext {
  id: string;
  name: string;
}

/** An ancestor's inherited rules: the ancestor's id, its path of names below the root, root first,
 * undefined when the selected context's path doesn't hold it, and its rules in the order read. */
export interface RuleGroup {
  context_id: string;
  names: readonly string[] | undefined;
  rules: readonly Rule[];
}

/**
 * The rules `inherited` grouped by the context each is on, nearest ancestor first, as `path`, the
 * selected context's path from the root down to the context itself, orders them; each ancestor's
 * names are the path's prefix down to it. An ancestor with no rule has no group, and the rules of
 * a context `path` doesn't hold follow, each such context a group of its own, unnamed.
 */
export function ruleGroups(path: readonly PathContext[], inherited: readonly Rule[]): RuleGroup[] {
  const byContext = new Map<string, Rule[]>();
  for (const rule of inherited) {
    byContext.set(rule.context_id, [...(byContext.get(rule.context_id) ?? []), rule]);
  }
  const groups: RuleGroup[] = [];
  for (let at = path.length - 2; at >= 0; at -= 1) {
    const { id } = path[at];
    const rules = byContext.get(id);
    if (!rules) continue;
    groups.push({ context_id: id, names: path.slice(1, at + 1).map(({ name }) => name), rules });
    byContext.delete(id);
  }
  for (const [id, rules] of byContext) groups.push({ context_id: id, names: undefined, rules });
  return groups;
}

/** Whether `rule` is keyed by its tool's permission key, as `tools` declares it, so its values are
 * context ids: a start_subagent rule's targets. */
export function isTargeted(rule: Rule, tools: readonly Tool[]): boolean {
  const key = tools.find(({ name }) => name === rule.tool)?.key;
  return rule.argument !== undefined && rule.argument === key;
}

/** The context ids the rules of `rules` keyed by their tools' permission keys name, each once, in
 * the order first named. */
export function targetIds(rules: readonly Rule[], tools: readonly Tool[]): string[] {
  const ids = rules.flatMap((rule) => (isTargeted(rule, tools) ? (rule.values ?? []) : []));
  return [...new Set(ids)];
}

/** The words `rule` shows as: its effect, its tool, and, on a keyed rule, its argument and its
 * values, each as `shown` writes it, as "allow start_subagent when target is share/psyops". */
export function ruleLabel(rule: Rule, shown: (value: string) => string = (value) => value): string {
  const head = `${rule.effect} ${rule.tool}`;
  if (rule.argument === undefined) return head;
  return `${head} when ${rule.argument} is ${(rule.values ?? []).map(shown).join(" or ")}`;
}

/** A rule as the add takes it: `argument` and `values` only on a rule keyed by its tool's
 * permission key, absent on a rule for the whole tool. */
export interface NewRule {
  tool: string;
  argument?: string;
  values?: string[];
  effect: Effect;
}

const DEFAULTS: Record<Effect, string> = { allow: "Allowed", ask: "Asks", deny: "Denied" };

/** What a tool whose default is `effect` does with a call no rule decides, as "Asks when no rule
 * decides". */
export function defaultText(effect: Effect): string {
  return `${DEFAULTS[effect]} when no rule decides`;
}

/** The rule the add form names: `tool`'s rule with `effect`, for a tool with a permission key on
 * `target` alone, the key its argument and the target's id its one value, and for any other tool
 * on the whole tool; undefined with no tool, or for a keyed tool with no target. */
export function newRule(
  tool: Tool | undefined,
  effect: Effect,
  target: string | undefined,
): NewRule | undefined {
  if (tool === undefined) return undefined;
  if (tool.key === undefined) return { tool: tool.name, effect };
  if (target === undefined) return undefined;
  return { tool: tool.name, argument: tool.key, values: [target], effect };
}
