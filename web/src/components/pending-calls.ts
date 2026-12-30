// The calls a chat session waits on a person's decision for, as sl-waiting-calls shows and decides
// them: whose call each is, the main agent's or a sub-agent's, as its `agent` says and nothing else
// does, or not known; its arguments as text; which of them stand in one agent's thread; how many
// have a choice so far; what a press on one does, which keeps a choice, or, on the last that has
// none, sends them all; what is said of that, in the line over the buttons and on them; and the
// decisions a person's choices make, one per call, or none until each call has its choice. A choice
// and a decision name their call by its `id`: the model makes up the `call_id`, which two waiting
// calls can share.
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

/** A sub-agent that can ask: its id, the id of the main agent's call that started it, the context
 * it works in, and its name. */
export interface Asker {
  agent: string;
  call_id: string;
  target: string;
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

/** How the place a call acts in stands to the chat's context: in it or beneath it, elsewhere, or
 * not known. */
export type Stands = "inside" | "outside" | "unknown";

/** A person's choice on one call so far: approve, deny, or none yet, and how the call stood as they
 * decided; the note a denial sends; and whether an approval always allows. */
export interface Choice {
  decision?: "approve" | "deny";
  stands?: Stands;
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

/** Whose call `call` is, in `words`: "The main agent", UNKNOWN_ASKER, or "Sub-agent", whose `name`
 * stands after it, and, where another sub-agent of `agents` has the same name, `start`, the id of
 * the call that started this one. */
export function whoseCall(
  call: Pick<PendingCall, "agent">,
  agents: readonly Asker[],
): { words: string; name?: string; start?: string } {
  const asker = askerOf(call, agents);
  if (asker === null) return { words: "The main agent" };
  if (asker === undefined) return { words: UNKNOWN_ASKER };
  const { name, call_id: start } = asker;
  const isAlone = agents.filter((held) => held.name === name).length === 1;
  return { words: "Sub-agent", name, ...(!isAlone && { start }) };
}

/** Whose call `call` is, as whoseCall says it, as text. */
export function whoseText(call: Pick<PendingCall, "agent">, agents: readonly Asker[]): string {
  const { words, name, start } = whoseCall(call, agents);
  const named = name === undefined ? words : `${words} ${name}`;
  return start === undefined ? named : `${named}, started by ${start}`;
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

/** The arguments of the JSON text `text`, or undefined when it holds no object. */
export const argumentsOf = (text: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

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

/** The decisions a press on the call `id` sends, which chooses `choice` on it: one for each of
 * `calls`, where that is the last of them without a choice in `choices`; else undefined, since the
 * press is kept. */
export function sentBy(
  calls: readonly PendingCall[],
  choices: ReadonlyMap<string, Choice>,
  id: string,
  choice: Choice,
): Decision[] | undefined {
  if (choices.get(id)?.decision !== undefined) return undefined;
  return decisionsOf(calls, new Map([...choices, [id, choice]]));
}

/** What stands over the buttons of a call that waits alone. */
export const ALONE = "Nothing runs until you decide.";

/** What stands there once the call is approved, or denied, and others are still open. */
export const KEPT = {
  approve: "Approved. You can change it until all are decided.",
  deny: "Denied. You can change it until all are decided.",
};

const summed = (choices: readonly Choice[]): string => {
  const count = (word: string, fits: (choice: Choice) => boolean) =>
    [choices.filter(fits).length, word] as const;
  return [
    count("approved", ({ decision, always }) => decision === "approve" && !always),
    count("allowed always", ({ decision, always }) => decision === "approve" && always),
    count("denied", ({ decision }) => decision === "deny"),
  ]
    .filter(([sum]) => sum > 0)
    .map(([sum, word]) => `${sum} ${word}`)
    .join(", ");
};

const unseenText = (count: number): string =>
  count === 0 ? "" : ` ${count} ${count === 1 ? "is" : "are"} out of view.`;

const openText = (count: number): string => `Nothing is sent until all ${count} are decided.`;

const sendsText = (count: number, others: string, away: number): string =>
  `This sends all ${count}: ${others}, and this one.${unseenText(away)}`;

const isLast = (
  calls: readonly PendingCall[],
  choices: ReadonlyMap<string, Choice>,
  id: string,
): boolean =>
  choices.get(id)?.decision === undefined && chosenCount(calls, choices) === calls.length - 1;

/** What stands over the buttons of the call `id`, one of `calls`: what a press on them does, or
 * what was chosen by them. On the last it counts the choices that the press sends, and `away`,
 * how many of those are out of view. */
export function lineOver(
  calls: readonly PendingCall[],
  choices: ReadonlyMap<string, Choice>,
  id: string,
  away: number,
): string {
  if (calls.length === 1) return ALONE;
  const { decision } = choices.get(id) ?? {};
  if (decision !== undefined) return KEPT[decision];
  if (!isLast(calls, choices, id)) return openText(calls.length);
  const others = calls.filter((call) => call.id !== id);
  const kept = others.flatMap((call) => choices.get(call.id) ?? []);
  return sendsText(calls.length, summed(kept), away);
}

/** All that may stand over a button of one of `count` calls, of which the line keeps the room of
 * the longest. */
export const linesOver = (count: number): string[] =>
  count === 1
    ? [ALONE]
    : [
        ...Object.values(KEPT),
        openText(count),
        sendsText(count, "1 approved, 1 allowed always, 1 denied", count - 1),
      ];

/** What the button `word`, Approve or Deny, of the call `id` says: that it sends them all, on the
 * last of several without a choice. */
export function buttonText(
  calls: readonly PendingCall[],
  choices: ReadonlyMap<string, Choice>,
  id: string,
  word: "Approve" | "Deny",
): string {
  if (calls.length === 1) return word;
  return isLast(calls, choices, id) ? `${word} and send all` : `${word} this one`;
}
