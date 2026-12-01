// The calls a chat session waits on a person's decision for, as sl-call-decisions shows and decides
// them: whose call each is, the main agent's, or a sub-agent's, its id the start call's, a `/`, and
// the sub-agent's own; what "always allow" allows for it, the target for `start_subagent` and the
// whole tool otherwise; its arguments as text; which of them are one agent's, so each shows in its
// agent's thread; how many have a choice so far, and the agents whose calls still have none; and
// the decisions a person's choices make, one per call, or none until each call has its choice.
// See ../../../docs/chat.md

/** A call waiting on a decision: its id, the call's id, the tool, and its arguments' JSON text. */
export interface PendingCall {
  id: string;
  call_id: string;
  name: string;
  arguments: string;
}

/** A call's decision, as the decisions route takes it: `note` only on a denial, `always` only on
 * an approval. */
export interface Decision {
  call_id: string;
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

/** The id of the main agent's call that started the sub-agent whose call `callId` is, or
 * undefined when `callId` is the main agent's. */
export function parentCall(callId: string): string | undefined {
  const at = callId.indexOf("/");
  return at === -1 ? undefined : callId.slice(0, at);
}

/** Whose call `callId` is: "The main agent", or the sub-agent its start call `agents` names,
 * with the start call's id, else "A sub-agent" with it. `agents` maps a start call's id to its
 * sub-agent's name. */
export function whoseCall(callId: string, agents: Readonly<Record<string, string>>): string {
  const parent = parentCall(callId);
  if (parent === undefined) return "The main agent";
  const name = agents[parent];
  return name === undefined
    ? `A sub-agent, started by ${parent}`
    : `Sub-agent ${name}, started by ${parent}`;
}

/** The calls of `calls` that are one agent's: the main agent's, with no `/` in their ids, when
 * `start` is undefined, and otherwise those of the sub-agent the main agent's call `start`
 * started. */
export function agentCalls<T extends { call_id: string }>(
  calls: readonly T[],
  start: string | undefined,
): T[] {
  return calls.filter(({ call_id }) => parentCall(call_id) === start);
}

/** How many of `calls` have a choice, approve or deny, in `choices`. */
export function chosenCount(
  calls: readonly PendingCall[],
  choices: ReadonlyMap<string, Choice>,
): number {
  return calls.filter(({ call_id }) => choices.get(call_id)?.decision !== undefined).length;
}

/** The agents with a call of `calls` that has no choice in `choices`, each once, in the order of
 * their first such call: undefined for the main agent, and otherwise the id of the main agent's
 * call that started the sub-agent. */
export function unchosenAgents(
  calls: readonly PendingCall[],
  choices: ReadonlyMap<string, Choice>,
): (string | undefined)[] {
  const agents = calls
    .filter(({ call_id }) => choices.get(call_id)?.decision === undefined)
    .map(({ call_id }) => parentCall(call_id));
  return [...new Set(agents)];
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

/** The decisions `choices` make on `calls`, in the calls' order, or undefined while a call has no
 * choice. A denial carries its note when the note isn't blank; an approval carries `always` when
 * it always allows. */
export function decisionsOf(
  calls: readonly PendingCall[],
  choices: ReadonlyMap<string, Choice>,
): Decision[] | undefined {
  const decisions: Decision[] = [];
  for (const { call_id } of calls) {
    const choice = choices.get(call_id);
    if (choice?.decision === undefined) return undefined;
    if (choice.decision === "deny") {
      const note = choice.note.trim() === "" ? undefined : choice.note;
      decisions.push({ call_id, decision: "deny", ...(note !== undefined && { note }) });
    } else {
      decisions.push({ call_id, decision: "approve", ...(choice.always && { always: true }) });
    }
  }
  return decisions;
}
