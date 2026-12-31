// Where a waiting call acts, as sl-waiting-calls says it, apart from the page: the context that it
// targets, that of the sub-agent it names, or else that of the agent that asks; whether that is
// outside the chat's context, or can't be told; and which rule "Always allow" would add, and where.
// What isn't known is never taken for inside. The names in it are a model's or a person's, so each
// is written so that it can't pass for more than one name or change how the words by it read. It
// touches no DOM and fetches nothing: the host passes in the paths it knows and how each read went.
// See ../../../docs/chat.md

import { START_SUBAGENT, askerOf, argumentsOf, whoseText } from "./pending-calls.ts";
import type { Asker, Choice, PendingCall, Stands } from "./pending-calls.ts";

const NAMES_SUBAGENT = ["relay_to_subagent", "stop_subagent"];

/** The contexts' paths the page knows, as src/context-paths.ts holds them. */
export interface Paths {
  names(id: string): readonly string[] | undefined;
  isWithin(id: string, above: string): boolean;
}

/** How the read of a context's path went: under way, done, or failed. */
export type PathRead = "reading" | "read" | "unread";

/** The chat a call waits in: its context, the paths the page knows, how the read of each other
 * context's path went since the chat was opened, and its sub-agents. */
export interface Chat {
  context: string;
  paths: Paths;
  readOf(id: string): PathRead;
  agents: readonly Asker[];
}

/** The rule that "Always allow" adds: the tool, the path of the target it is for, where it is for
 * one alone, and the path of the context it goes to; or `refused`, why it can't be added now. */
export interface AlwaysRule {
  tool: string;
  target?: readonly string[];
  at?: readonly string[];
  refused?: string;
}

/** Where a call acts, seen from the chat's context: how it `stands` to it; `lead`, what the place
 * is called on a line of its own, for a call that acts elsewhere than its chat by what it names or
 * who asks; `place`, that place's path, or `untold`, why it has none; `here`, the path of the
 * chat's context, once known; and the rule that "Always allow" adds. */
export interface Reach {
  stands: Stands;
  lead?: string;
  place?: readonly string[];
  untold?: string;
  here?: readonly string[];
  always: AlwaysRule;
}

/** What is said of a place whose path is being read. */
export const PLACE_READING = "a context whose name is being read";

/** What is said of a place whose path can't be read. */
export const PLACE_UNREAD = "a context that is gone, or whose name can't be read";

/** What is said of a place that a call doesn't name. */
export const PLACE_UNNAMED = "a context that the call doesn't name";

/** What is said of the place of a sub-agent that the chat doesn't list. */
export const PLACE_UNLISTED = "a sub-agent that this chat doesn't list";

/** Why "Always allow" can't be ticked while a path that its rule is said by is read. */
export const RULE_READING = "Reading which rule that adds…";

/** Why it can't be when such a path can't be read. */
export const RULE_UNKNOWN = "It can't be told which rule this adds.";

/** Why it can't be when it isn't known who asks. */
export const RULE_NOWHERE = "It can't be told where the rule would go.";

/** What the chat's context is called while its path isn't known. */
export const THIS_CONTEXT = "this chat's context";

interface Place {
  id?: string;
  lead?: string;
  untold?: string;
}

function placeOf(call: PendingCall, { context, agents }: Pick<Chat, "context" | "agents">): Place {
  const given = argumentsOf(call.arguments);
  if (call.name === START_SUBAGENT) {
    const target = given?.target;
    return typeof target === "string" && target !== ""
      ? { id: target, lead: "target" }
      : { lead: "target", untold: PLACE_UNNAMED };
  }
  if (NAMES_SUBAGENT.includes(call.name)) {
    const named = agents.find(({ agent }) => agent === given?.subagent_id);
    const lead = "the sub-agent works in";
    return named ? { id: named.target, lead } : { lead: "acts on", untold: PLACE_UNLISTED };
  }
  const asker = askerOf(call, agents);
  if (asker === undefined) return {};
  return asker === null ? { id: context } : { id: asker.target, lead: "works in" };
}

/** The contexts whose paths have to be read to say where `calls` act, and where their rules would
 * go, in a chat about `context` with the sub-agents `agents`: each once. */
export function placesOf(
  calls: readonly PendingCall[],
  { context, agents }: Pick<Chat, "context" | "agents">,
): string[] {
  const ids = calls.flatMap((call) => [
    context,
    placeOf(call, { context, agents }).id,
    askerOf(call, agents)?.target,
  ]);
  return [...new Set(ids.filter((id) => id !== undefined))];
}

function ruleOf(call: PendingCall, chat: Chat): AlwaysRule {
  const { context, paths, readOf, agents } = chat;
  const { name: tool } = call;
  const asker = askerOf(call, agents);
  if (asker === undefined) return { tool, refused: RULE_NOWHERE };
  const own = asker?.target ?? context;
  const isTargeted = tool === START_SUBAGENT;
  const target = isTargeted ? placeOf(call, chat).id : undefined;
  if (isTargeted && target === undefined) return { tool, refused: RULE_UNKNOWN };
  const isRead = (id: string) =>
    paths.names(id) !== undefined && (id === context || readOf(id) === "read");
  const missing = [own, target].filter((id) => id !== undefined && !isRead(id));
  if (missing.length > 0) {
    const isReading = missing.every((id) => id !== undefined && readOf(id) === "reading");
    return { tool, refused: isReading ? RULE_READING : RULE_UNKNOWN };
  }
  return {
    tool,
    ...(target !== undefined && { target: paths.names(target) }),
    at: paths.names(own),
  };
}

/** Where `call` acts in the chat `chat`. It stands inside only when it acts in the chat's own
 * context, or in one whose path was read since the chat was opened and leads through it. */
export function reachOf(call: PendingCall, chat: Chat): Reach {
  const { context, paths, readOf } = chat;
  const { id, lead, untold } = placeOf(call, chat);
  const here = paths.names(context);
  const always = ruleOf(call, chat);
  const base = { ...(lead && { lead }), ...(here && { here }), always };
  if (id === undefined) return { ...base, stands: "unknown", ...(untold && { untold }) };
  const place = paths.names(id);
  const known = place && { place };
  if (id === context) {
    return { ...base, stands: "inside", ...(lead && (known ?? { untold: THIS_CONTEXT })) };
  }
  const read = readOf(id);
  if (read === "read" && place) {
    return { ...base, stands: paths.isWithin(id, context) ? "inside" : "outside", place };
  }
  const why = read === "reading" ? PLACE_READING : PLACE_UNREAD;
  return { ...base, stands: "unknown", ...((read === "reading" && known) || { untold: why }) };
}

/** `choices` as they count now that `calls` act where `reaches` says: "Always allow" only where its
 * rule can be said, an approval of a call that acted inside the chat's context only while it
 * still does, and none of a call of `denied`, which can only be denied. What doesn't count is left
 * out, and counts again once it can. */
export function choicesNow(
  calls: readonly PendingCall[],
  choices: ReadonlyMap<string, Choice>,
  reaches: ReadonlyMap<string, Reach>,
  denied: ReadonlySet<string> = new Set(),
): Map<string, Choice> {
  const now = new Map<string, Choice>();
  for (const { id } of calls) {
    const choice = choices.get(id);
    if (choice === undefined) continue;
    const { decision, note, always, stands } = choice;
    const reach = reaches.get(id);
    const hasLeft = stands === "inside" && reach?.stands !== "inside";
    const isBarred = denied.has(id);
    const isAlways =
      always && !isBarred && reach !== undefined && reach.always.refused === undefined;
    const counts = decision !== undefined && !(decision === "approve" && (hasLeft || isBarred));
    now.set(id, { ...(counts && { decision, stands }), note, always: isAlways });
  }
  return now;
}

const HIDDEN =
  /(?![\n\t])[\p{Cc}\u00ad\u061c\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\u{e0000}-\u{e007f}]/gu;

/** `text` with each character that shows nothing, or turns the way that others run, written as its
 * escape, as in `\u202e`; the line breaks and tabs stay. */
export const shownText = (text: string): string =>
  text.replace(HIDDEN, (it) => {
    const code = it.codePointAt(0) ?? 0;
    return code > 0xffff ? `\\u{${code.toString(16)}}` : `\\u${code.toString(16).padStart(4, "0")}`;
  });

const LONGEST = 80;

/** `text` as shownText writes it, cut in its middle where it is longer than 80 characters. */
export function briefText(text: string): string {
  const all = [...shownText(text)];
  const half = LONGEST / 2;
  return all.length <= LONGEST
    ? all.join("")
    : `${all.slice(0, half).join("")}…${all.slice(1 - half).join("")}`;
}

/** The names of the path `names` as they are written out: a name with a slash in it, or one that
 * reads as the root's, in quotation marks, so that it is no other path. */
export const shownNames = (names: readonly string[]): string[] =>
  names.map((name) => {
    const shown = shownText(name);
    const isAmbiguous = name.includes("/") || (names.length === 1 && name === "root");
    return isAmbiguous ? `“${shown}”` : shown;
  });

/** The path `names` as text, "root" for the root's own. */
export const pathText = (names: readonly string[]): string =>
  names.length === 0 ? "root" : shownNames(names).join("/");

/** Whether where the call acts, or the rule it would add, may yet be told once a path is read. */
export const isUntoldYet = ({ stands, place, untold, always }: Reach): boolean =>
  always.refused === RULE_READING ||
  (stands === "unknown" &&
    (place !== undefined || untold === PLACE_READING || untold === PLACE_UNREAD));

const hereText = ({ here }: Reach): string => (here ? pathText(here) : THIS_CONTEXT);

/** What the tag of a call that doesn't stand inside says before the chat's path. */
export const tagWords = (stands: Stands): string =>
  stands === "outside" ? "Acts outside" : "May act outside";

/** What tells a call apart, in words for a screen reader: the tool, and who asks. */
export const callText = (call: PendingCall, agents: readonly Asker[]): string =>
  `${shownText(call.name)}. ${shownText(whoseText(call, agents))}.`;

/** Where a call acts, in words for a screen reader. */
export function placeText(reach: Reach): string {
  const { stands, lead, place, untold } = reach;
  const at = place ? pathText(place) : untold;
  const where =
    stands === "inside"
      ? `Acts in ${lead === undefined ? hereText(reach) : (at ?? hereText(reach))}`
      : `${tagWords(stands)} ${hereText(reach)}${at === undefined ? "" : `, ${lead ?? "in"}: ${at}`}`;
  return `${where}.`;
}
