// The chat domain's service over the API's sessions routes, as web-app-sdk's domain-service pattern
// writes one: each route a method returning the call's Result, holding no state. A session's turns
// hold their items in Open Responses' shape, which the chat thread takes as they are, and the
// handles their answer text cites, which collect, each handle once, into the session's citations.
// Each `[hN]` an answer's text writes, or `[hN, hM]` for several, becomes a link to the item of the
// handle's first occurrence before the thread renders it; a handle the citations don't hold stays
// plain text. A session waits on a person's decision for its pending calls, those with no
// `decision` yet: a sub-agent's call decided already waits for a slot, not for a person. A
// sub-agent's transcript reads as its child, with its turns, and a message names the sub-agent it
// is sent to, absent for the main agent. A sub-agent's result in the turns becomes the thread's
// result line, its analysis linked under its target. The agent select's option for an agent names
// it, a sub-agent with its target and status, and marks a decision of its waiting. A session is
// called by its name, which its first message gives it and a person can change, or, while it has
// none, by its time. A committed turn's answer, the text of its assistant messages, is saved as an
// analysis item; a turn with no answer text has none to save.
// See ../../../docs/chat.md

import type { Client, Page } from "@standards-lab/web-app-sdk/api.js";
import type { Service } from "@standards-lab/web-app-sdk/service.js";
import type { SubagentResultItem, ThreadItem } from "@standards-lab/web-components/chat-thread.js";
import { formatDateTime } from "@standards-lab/web-foundation/format.js";

import type { Citation } from "../components/origin-fields.ts";
import { parentCall } from "../components/pending-calls.ts";
import type { Decision, PendingCall } from "../components/pending-calls.ts";
import { mergeCitations } from "../sdk/answer.ts";
import type { SubAgent, SubAgentStatus, SubagentResult, TurnMark } from "../sdk/answer.ts";
import type { ChatReading } from "../sdk/unsent-messages.ts";
import type { Notice } from "../sdk/notices.ts";
import type { Item } from "./items.ts";

/** A session as the reads give it: `created_at` and `active_at` RFC 3339 strings, and `name` null
 * until its first message names it. */
export interface Session {
  id: string;
  context_id: string;
  name: string | null;
  created_at: string;
  active_at: string;
}

/** An item of a session's turns: an item the chat thread shows as it is, or a sub-agent's result
 * as the read gives it. */
export type SessionItem = Exclude<ThreadItem, SubagentResultItem> | SubagentResult;

/** One committed model call of a session: its place from 1, its items, when it was committed, and
 * the handles its answer text cites. */
export interface Turn {
  seq: number;
  items: SessionItem[];
  created_at: string;
  citations: Citation[];
}

/** A message queued on a session that no answer holding its lease has taken: its id, its text,
 * whether it interrupts, and when it was queued, an RFC 3339 string. */
export interface Queued {
  id: string;
  text: string;
  interrupt: boolean;
  queued_at: string;
}

/** A call the session waits on: a decision's call, and, on a sub-agent's call decided already and
 * waiting for a slot, its decision. */
export interface Pending extends PendingCall {
  decision?: "approve" | "deny";
}

/** A sub-agent of the session as the read lists it: its child session's id, the id of the main
 * agent's call that started it, its target, its name, its status, and the analysis it last saved,
 * null until it first finishes. */
export interface Child {
  id: string;
  call_id: string;
  target: string;
  name: string;
  status: SubAgentStatus;
  item_id: string | null;
}

/** A sub-agent's transcript as its read gives it: the child, with its turns, oldest first. */
export interface ChildTranscript extends Child {
  turns: Turn[];
}

/** A session as its own read gives it, with its turns, oldest first, its queued messages, in the
 * order they arrived, the calls it waits on, and its sub-agents. */
export interface Transcript extends Session {
  turns: Turn[];
  queued: Queued[];
  pending: Pending[];
  children: Child[];
}

/** A message to send: its text, whether it interrupts the answer in progress, and the id of the
 * sub-agent it is sent to, absent for the main agent. */
export interface Message {
  text: string;
  interrupt: boolean;
  to?: string;
}

/** An answer to save as an analysis: the number of its turn and its name, the service's default
 * when absent. */
export interface AnswerSave {
  seq: number;
  name?: string;
}

/** What `session` and its turns and queue, none for one just made, say to the page's unsent
 * messages: its activity, whether it has a name, and what a person said in each turn and waits in
 * the queue. */
export function readingOf(
  session: Session,
  { turns, queued }: Pick<Transcript, "turns" | "queued"> = { turns: [], queued: [] },
): ChatReading {
  return {
    activity: session.active_at,
    unnamed: session.name === null,
    turns: turns.map(({ seq, items }) => ({ seq, said: items.flatMap(saidBy) })),
    queued: queued.map(({ id, text, queued_at }) => ({ id, text, at: queued_at })),
  };
}

const saidBy = (item: SessionItem): { text: string; to?: string }[] => {
  if (item.type !== "message" || item.role !== "user") return [];
  const text = item.content.map((part) => ("text" in part ? part.text : "")).join("");
  const { to } = item as { to?: unknown };
  return [{ text, ...(typeof to === "string" && { to }) }];
};

/** Which page of sessions a read asks for: the cursor the last page returned, and the size, the
 * service's default when absent. */
export interface SessionsQuery {
  cursor?: string;
  size?: number;
}

const sessionsPath = (id: string) => `contexts/${encodeURIComponent(id)}/sessions`;

const sessionPath = (id: string, session: string) =>
  `${sessionsPath(id)}/${encodeURIComponent(session)}`;

/** The chat service over `client`: `sessions`, one page of the sessions of the context with id
 * `id`, newest first; `create`, a new session under it; `find`, session `session` with its turns
 * and queued messages; `child`, the transcript of the session's sub-agent `child`; `send`, a
 * message to the session, resolving, once the response's headers arrive, to the answer's event
 * stream, or to the decode problem of status 202 when the service queued the message, its body
 * unread; `decide`, the decisions on the session's pending calls, resolving, once the response's
 * headers arrive, to the resumed answer's event stream or to the problem that refused them;
 * `rename`, the session under another name; `remove`, the delete of the session with all it holds;
 * and `saveAnswer`, the answer of a turn of the session saved as an analysis item. */
export const chat = (client: Client) =>
  ({
    sessions: (id: string, { cursor, size }: SessionsQuery = {}, signal?: AbortSignal) =>
      client.get<Page<Session>>(sessionsPath(id), { query: { cursor, size }, signal }),
    create: (id: string, signal?: AbortSignal) =>
      client.post<Session>(sessionsPath(id), undefined, { signal }),
    find: (id: string, session: string, signal?: AbortSignal) =>
      client.get<Transcript>(sessionPath(id, session), { signal }),
    child: (id: string, session: string, child: string, signal?: AbortSignal) =>
      client.get<ChildTranscript>(
        `${sessionPath(id, session)}/children/${encodeURIComponent(child)}`,
        { signal },
      ),
    send: (id: string, session: string, { text, interrupt, to }: Message, signal?: AbortSignal) =>
      client.stream(
        `${sessionPath(id, session)}/messages`,
        { text, interrupt, ...(to !== undefined && { to }) },
        { signal },
      ),
    decide: (id: string, session: string, decisions: readonly Decision[], signal?: AbortSignal) =>
      client.stream(`${sessionPath(id, session)}/decisions`, { decisions }, { signal }),
    rename: (id: string, session: string, name: string, signal?: AbortSignal) =>
      client.put<Session>(sessionPath(id, session), { name }, { signal }),
    remove: (id: string, session: string, signal?: AbortSignal) =>
      client.delete<undefined>(sessionPath(id, session), { signal }),
    saveAnswer: (id: string, session: string, { seq, name }: AnswerSave, signal?: AbortSignal) =>
      client.post<Item>(
        `${sessionPath(id, session)}/analyses`,
        { seq, ...(name !== undefined && { name }) },
        { signal },
      ),
  }) satisfies Service;

/** What `session` is called: its name, or "Chat of" and its time, in `locale`, the browser's by
 * default, while it has none. */
export const chatName = (
  { name, created_at }: Pick<Session, "name" | "created_at">,
  locale?: Intl.LocalesArgument,
): string => name ?? `Chat of ${formatDateTime(new Date(created_at), locale)}`;

/** The most characters a session's name has. */
export const NAME_LENGTH = 200;

/** `text` on one line, each run of white space one space, as the service keeps a name. */
export const oneLine = (text: string): string => text.trim().replace(/\s+/g, " ");

const OPENING_LENGTH = 80;

/** The name a session's first message `text` gives it: its beginning, on one line, cut to 80
 * characters with an ellipsis the last. */
export function openingName(text: string): string {
  const line = [...oneLine(text)];
  if (line.length <= OPENING_LENGTH) return line.join("");
  return `${line
    .slice(0, OPENING_LENGTH - 1)
    .join("")
    .trimEnd()}…`;
}

/** The calls of `pending` a person decides: those with no decision yet, in order. */
export function undecided(pending: readonly Pending[]): PendingCall[] {
  return pending.flatMap(({ decision, id, call_id, name, arguments: args }) =>
    decision === undefined ? [{ id, call_id, name, arguments: args }] : [],
  );
}

/** The query parameter that names the sub-agent a session's view shows, absent for the main
 * agent. */
export const AGENT_PARAM = "agent";

/** The query parameter that names the turn of its main agent's a session's view opens at, absent
 * for the end. */
export const TURN_PARAM = "turn";

/** The key of session `session`'s notice that a decision waits. */
export const decisionKey = (session: string): string => `decisions:${session}`;

const QUOTED = 60;

/** The beginning of `text` as a notice quotes it: on one line, cut at 60 characters. */
export const quoted = (text: string): string => {
  const said = oneLine(text);
  return said.length > QUOTED ? `${said.slice(0, QUOTED - 1)}…` : said;
};

const firstSaid = (items: readonly unknown[]): string | undefined => {
  for (const item of items) {
    if (item === null || typeof item !== "object") continue;
    const { type, role, content } = item as { type?: unknown; role?: unknown; content?: unknown };
    if (type !== "message" || role !== "user" || !Array.isArray(content)) continue;
    const text: unknown = (content[0] as { text?: unknown } | undefined)?.text;
    if (typeof text !== "string" || text.trim() === "") continue;
    return quoted(text);
  }
  return undefined;
};

const callerOf = (callId: string, subagents: readonly SubAgent[]): string => {
  const start = parentCall(callId);
  if (start === undefined) return "main agent";
  return subagents.find(({ call_id }) => call_id === start)?.name ?? "a sub-agent";
};

const callsOf = (pending: readonly PendingCall[], subagents: readonly SubAgent[]): string => {
  const calls: { name: string; caller: string; count: number }[] = [];
  for (const { name, call_id } of pending) {
    const caller = callerOf(call_id, subagents);
    const same = calls.find((call) => call.name === name && call.caller === caller);
    if (same === undefined) calls.push({ name, caller, count: 1 });
    else same.count += 1;
  }
  return calls
    .map(({ name, caller, count }) => `${name}${count === 1 ? "" : ` ×${count}`} (${caller})`)
    .join(", ");
};

/** The notice that session `session`'s calls `pending` wait on decisions, under its key
 * (`decisionKey`). Its text names one call's tool and whose call it is, "main agent" or the
 * sub-agent of `subagents` that made it, "a sub-agent" while its name is unknown, as "extract
 * (Survey) waits for a decision"; or, for several, says how many and names every call's tool and
 * whose call it is, the calls of one tool and caller once with their count, as "3 calls wait for
 * decisions: search ×2 (main agent), extract (Survey)"; then ", in" and the first message a
 * person said in `items`, the session's thread, quoted and cut at 60 characters, or ", in a chat
 * session" when none was said. It links to `href`, the session's view, showing the main agent
 * when one of the calls is the main agent's, and otherwise the sub-agent of `subagents` whose call
 * is first, named by the AGENT_PARAM query parameter. */
export function decisionNotice(
  session: string,
  href: string,
  pending: readonly PendingCall[],
  subagents: readonly SubAgent[],
  items: readonly unknown[],
): Notice {
  const [only] = pending;
  const waits =
    pending.length === 1 && only !== undefined
      ? `${only.name} (${callerOf(only.call_id, subagents)}) waits for a decision`
      : `${pending.length} calls wait for decisions: ${callsOf(pending, subagents)}`;
  const said = firstSaid(items);
  const text = said === undefined ? `${waits}, in a chat session` : `${waits}, in “${said}”`;
  const starts = pending.map(({ call_id }) => parentCall(call_id));
  const start = starts.includes(undefined) ? undefined : starts[0];
  const agent = subagents.find(({ call_id }) => call_id === start)?.agent;
  const query = agent === undefined ? "" : `?${new URLSearchParams({ [AGENT_PARAM]: agent })}`;
  return { key: decisionKey(session), text, href: `${href}${query}` };
}

/** The sub-agents the session read's `children` lists, each by its child session's id. */
export function subagentsOf(children: readonly Child[]): SubAgent[] {
  return children.map(({ id, call_id, target, name, status, item_id }) => ({
    agent: id,
    call_id,
    target,
    name,
    status,
    ...(item_id !== null && { item_id }),
  }));
}

/** Each sub-agent of `subagents`'s name, by the id of the main agent's call that started it. */
export function agentNames(subagents: readonly SubAgent[]): Record<string, string> {
  return Object.fromEntries(subagents.map(({ call_id, name }) => [call_id, name]));
}

/** What the agent select's option for the main agent says. */
export const MAIN_AGENT = "Main agent";

/** What an agent's option adds while a decision of its waits. */
export const DECISION_WAITING = " · decision waiting";

const ENDED = new Set<SubAgentStatus>(["finished", "stopped", "failed"]);

/** Whether a sub-agent of status `status` has ended: finished, stopped, or failed. */
export const hasEnded = (status: SubAgentStatus): boolean => ENDED.has(status);

/** The text of the agent select's option for `agent`, or for the main agent when it is undefined:
 * MAIN_AGENT, or the sub-agent's name, its target as `targets` names its id, or as the id, and its
 * status, joined by " · ", then DECISION_WAITING when `waiting`. */
export function agentOption(
  agent: SubAgent | undefined,
  targets: Readonly<Record<string, string>>,
  waiting: boolean,
): string {
  const named =
    agent === undefined
      ? MAIN_AGENT
      : [agent.name, targets[agent.target] ?? agent.target, agent.status].join(" · ");
  return waiting ? `${named}${DECISION_WAITING}` : named;
}

/** The items of a session's turns: each turn's, in order. */
export function threadItems(turns: readonly Turn[]): SessionItem[] {
  return turns.flatMap(({ items }) => items);
}

/** What a sub-agent result's link says while the analysis's name is unknown. */
export const ANALYSIS_LABEL = "Analysis";

/** The session's items `items` as the chat thread shows them: each sub-agent's result as the
 * thread's result item, by its name and status, its analysis, when it saved one, linked to `href`
 * of its target and the analysis's id and labelled by its name in `names`, or ANALYSIS_LABEL while
 * unknown, then its content or its error; every other item as it is. */
export function shownItems(
  items: readonly SessionItem[],
  href: (target: string, item: string) => string,
  names: Readonly<Record<string, string>>,
): ThreadItem[] {
  return items.map((item) => {
    if (item.type !== "subagent_result") return item;
    const { name, status, target, item_id, content, error } = item;
    return {
      type: "subagent_result",
      name,
      status,
      ...(item_id !== undefined && {
        href: href(target, item_id),
        label: names[item_id] ?? ANALYSIS_LABEL,
      }),
      ...(content !== undefined && { content }),
      ...(error !== undefined && { error }),
    };
  });
}

/** Where each of a session's turns `turns` ends in the items `threadItems` gives them. */
export function turnMarks(turns: readonly Turn[]): TurnMark[] {
  let end = 0;
  return turns.map(({ seq, items }) => {
    end += items.length;
    return { seq, end };
  });
}

/** Where turn `seq` begins and ends in the thread's items that `turns` marks; undefined when they
 * hold no such turn. */
export function turnSpan(
  turns: readonly TurnMark[],
  seq: number,
): { start: number; end: number } | undefined {
  const at = turns.findIndex((turn) => turn.seq === seq);
  return at === -1 ? undefined : { start: turns[at - 1]?.end ?? 0, end: turns[at].end };
}

/** A committed turn's answer: the turn's number and its text. */
export interface TurnAnswer {
  seq: number;
  text: string;
}

/** The answers of the turns `turns` marks in the thread's items `items`, in order: each turn's
 * assistant messages' text, a turn with none left out. */
export function savableAnswers(
  items: readonly SessionItem[],
  turns: readonly TurnMark[],
): TurnAnswer[] {
  let start = 0;
  return turns.flatMap(({ seq, end }) => {
    const text = items
      .slice(start, end)
      .flatMap((item) =>
        item.type === "message" && item.role === "assistant"
          ? item.content.flatMap((part) => (part.type === "output_text" ? [part.text] : []))
          : [],
      )
      .join("");
    start = end;
    return text === "" ? [] : [{ seq, text }];
  });
}

/** The handles a session's turns cite: each turn's citations in order, each handle once. */
export function turnCitations(turns: readonly Turn[]): Citation[] {
  return turns.reduce<Citation[]>((cited, { citations }) => mergeCitations(cited, citations), []);
}

const MARKS = /\[(h\d+(?:\s*,\s*h\d+)*)\]/g;

/** Answer text `text` with each `[hN]` or `[hN, hM]` mark written as Markdown that shows the same
 * text, each handle with an occurrence in `citations` a link to `href` of its first occurrence's
 * item and any other handle plain text. A mark none of whose handles `citations` holds is left as
 * written. */
export function linkCitations(
  text: string,
  citations: readonly Citation[],
  href: (item: string) => string,
): string {
  const items = new Map(
    citations.flatMap(({ handle, occurrences }) =>
      occurrences.length > 0 ? [[handle, occurrences[0].item_id] as const] : [],
    ),
  );
  return text.replace(MARKS, (mark, list: string) => {
    const handles = list.split(",").map((handle) => handle.trim());
    if (!handles.some((handle) => items.has(handle))) return mark;
    const linked = handles.map((handle) => {
      const item = items.get(handle);
      return item === undefined ? handle : `[${handle}](${href(item)})`;
    });
    return `\\[${linked.join(", ")}\\]`;
  });
}

/** The thread's items `items` with each assistant message's text marks linked by
 * `linkCitations`; every other item as it is. */
export function linkedItems(
  items: readonly ThreadItem[],
  citations: readonly Citation[],
  href: (item: string) => string,
): ThreadItem[] {
  if (citations.length === 0) return [...items];
  return items.map((item) =>
    item.type === "message" && item.role === "assistant"
      ? {
          ...item,
          content: item.content.map((part) =>
            part.type === "output_text"
              ? { ...part, text: linkCitations(part.text, citations, href) }
              : part,
          ),
        }
      : item,
  );
}
