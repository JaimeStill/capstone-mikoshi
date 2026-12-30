// The calls a chat session waits on a person's decision for, as sl-call-decisions shows and decides
// them: whose call each is, the main agent's or a sub-agent's, as its `agent` says and nothing else
// does, or not known; what "always allow" allows for it, the target for `start_subagent` and the
// whole tool otherwise; its arguments as text; which of them stand in one agent's thread; how many
// have a choice so far, and the agents whose calls still have none; and the decisions a person's
// choices make, one per call, or none until each call has its choice. A choice and a decision name
// their call by its `id`: the model makes up the `call_id`, which two waiting calls can share.
// See ../../../docs/chat.md

/** A call waiting on a decision: its id, its own alone; the call's id, which another can share; who
 * asks, a sub-agent's id, null for the main agent, or absent when it isn't known; the tool; and its
 * arguments' JSON text. */
export interface PendingCall {
  id: string;
  call_id: string;
  agent?: string | null;
  name: string;
  arguments: string;
}

/** A sub-agent that can ask: its id, the id of the main agent's call that started it, and its
 * name. */
export interface Asker {
  agent: string;
  call_id: string;
  name: string;
}

/** A call's decision, as the decisions route takes it: the call's `id`, `note` only on a denial,
 * and `always` only on an approval. */
export interface Decision {
  id: string;
  decision: "approve" | "deny";
  note?: string;
  always?: boolean;
}

/** A person's choice on one call so far: approve, deny, or none yet; the note a denial sends; and
 * whether an approval always allows. */
export interface Choice {
  decision?: "approve" | "deny";
  note: string;
  always: boolean;
}

/** The tool whose `always` approval allows one target rather than the whole tool. */
export const START_SUBAGENT = "start_subagent";

/** What a call says of who asks when that isn't known, or names no sub-agent the chat lists. */
export const UNKNOWN_ASKER = "It can't be told which agent asks";

/** Who asks for `call`: the sub-agent of `agents` it names, null for the main agent, or undefined
 * when the call doesn't say, or names one that `agents` doesn't hold. */
export function askerOf<A extends Asker>(
  { agent }: Pick<PendingCall, "agent">,
  agents: readonly A[],
): A | null | undefined {
  return agent === null ? null : agents.find((held) => held.agent === agent);
}

/** Whose call `call` is: "The main agent", the sub-agent of `agents` with the id of the call that
 * started it, or UNKNOWN_ASKER. */
export function whoseCall(call: Pick<PendingCall, "agent">, agents: readonly Asker[]): string {
  const asker = askerOf(call, agents);
  if (asker === null) return "The main agent";
  return asker === undefined
    ? UNKNOWN_ASKER
    : `Sub-agent ${asker.name}, started by ${asker.call_id}`;
}

/** The agent in whose thread `call` stands: the id of the sub-agent of `agents` that asks, and
 * otherwise undefined, for the main agent's, where a call also stands that names no agent known. */
export function threadOf(
  call: Pick<PendingCall, "agent">,
  agents: readonly Asker[],
): string | undefined {
  return askerOf(call, agents)?.agent;
}

/** The calls of `calls` that stand in the thread of `agent`, a sub-agent's id, or undefined for the
 * main agent. */
export function agentCalls<T extends Pick<PendingCall, "agent">>(
  calls: readonly T[],
  agent: string | undefined,
  agents: readonly Asker[],
): T[] {
  return calls.filter((call) => threadOf(call, agents) === agent);
}

const isChosen = ({ id }: PendingCall, choices: ReadonlyMap<string, Choice>): boolean =>
  choices.get(id)?.decision !== undefined;

/** How many of `calls` have a choice, approve or deny, in `choices`, by the call's `id`. */
export function chosenCount(
  calls: readonly PendingCall[],
  choices: ReadonlyMap<string, Choice>,
): number {
  return calls.filter((call) => isChosen(call, choices)).length;
}

/** The agents in whose threads a call of `calls` stands that has no choice in `choices`, each once,
 * in the order of their first such call: undefined for the main agent, and otherwise the
 * sub-agent's id. */
export function unchosenAgents(
  calls: readonly PendingCall[],
  choices: ReadonlyMap<string, Choice>,
  agents: readonly Asker[],
): (string | undefined)[] {
  const unchosen = calls.filter((call) => !isChosen(call, choices));
  return [...new Set(unchosen.map((call) => threadOf(call, agents)))];
}

const argumentsOf = (text: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

/** What approving `call` with "always allow" allows: sub-agents on its target for
 * `start_subagent` with a target, the whole tool otherwise. */
export function alwaysLabel({ name, arguments: text }: PendingCall): string {
  const target = argumentsOf(text)?.target;
  if (name === START_SUBAGENT && typeof target === "string") {
    return `Always allow sub-agents on ${target}`;
  }
  return `Always allow ${name}`;
}

/** Arguments' JSON text `text` indented two spaces, or as it is when it isn't JSON. */
export function argumentsText(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** The decisions `choices` make on `calls`, by `id`, in the calls' order, or undefined while a call
 * has no choice. A denial carries its note when the note isn't blank; an approval carries `always`
 * when it always allows. */
export function decisionsOf(
  calls: readonly PendingCall[],
  choices: ReadonlyMap<string, Choice>,
): Decision[] | undefined {
  const decisions: Decision[] = [];
  for (const { id } of calls) {
    const choice = choices.get(id);
    if (choice?.decision === undefined) return undefined;
    if (choice.decision === "deny") {
      const note = choice.note.trim() === "" ? undefined : choice.note;
      decisions.push({ id, decision: "deny", ...(note !== undefined && { note }) });
    } else {
      decisions.push({ id, decision: "approve", ...(choice.always && { always: true }) });
    }
  }
  return decisions;
}
