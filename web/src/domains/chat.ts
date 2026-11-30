// The chat domain's service over the API's sessions routes, as web-app-sdk's domain-service pattern
// writes one: each route a method returning the call's Result, holding no state. A session's turns
// hold their items in Open Responses' shape, which the chat thread takes as they are, and the
// handles their answer text cites, which collect, each handle once, into the session's citations.
// Each `[hN]` an answer's text writes, or `[hN, hM]` for several, becomes a link to the item of the
// handle's first occurrence before the thread renders it; a handle the citations don't hold stays
// plain text.
// See ../../../docs/chat.md

import type { Client, Page } from "@standards-lab/web-app-sdk/api.js";
import type { Service } from "@standards-lab/web-app-sdk/service.js";
import type { ThreadItem } from "@standards-lab/web-components/chat-thread.js";

import type { Citation } from "../components/origin-fields.ts";
import { mergeCitations } from "../sdk/answer.ts";

/** A session as the reads give it: `created_at` and `active_at` RFC 3339 strings, and `saved`
 * whether expiry passes it over. */
export interface Session {
  id: string;
  context_id: string;
  saved: boolean;
  created_at: string;
  active_at: string;
}

/** One committed model call of a session: its place from 1, its items, when it was committed, and
 * the handles its answer text cites. */
export interface Turn {
  seq: number;
  items: ThreadItem[];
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

/** A session as its own read gives it, with its turns, oldest first, and its queued messages, in
 * the order they arrived. */
export interface Transcript extends Session {
  turns: Turn[];
  queued: Queued[];
}

/** A message to send: its text, and whether it interrupts the answer in progress. */
export interface Message {
  text: string;
  interrupt: boolean;
}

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
 * and queued messages; and `send`, a message to the session, resolving, once the response's
 * headers arrive, to the answer's event stream, or to the decode problem of status 202 when the
 * service queued the message, its body unread. */
export const chat = (client: Client) =>
  ({
    sessions: (id: string, { cursor, size }: SessionsQuery = {}, signal?: AbortSignal) =>
      client.get<Page<Session>>(sessionsPath(id), { query: { cursor, size }, signal }),
    create: (id: string, signal?: AbortSignal) =>
      client.post<Session>(sessionsPath(id), undefined, { signal }),
    find: (id: string, session: string, signal?: AbortSignal) =>
      client.get<Transcript>(sessionPath(id, session), { signal }),
    send: (id: string, session: string, { text, interrupt }: Message, signal?: AbortSignal) =>
      client.stream(`${sessionPath(id, session)}/messages`, { text, interrupt }, { signal }),
  }) satisfies Service;

/** The items a session's thread shows: each turn's, in order. */
export function threadItems(turns: readonly Turn[]): ThreadItem[] {
  return turns.flatMap(({ items }) => items);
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
