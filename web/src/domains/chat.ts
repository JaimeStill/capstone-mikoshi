// The chat domain's service over the API's sessions routes, as web-app-sdk's domain-service pattern
// writes one: each route a method returning the call's Result, holding no state. A session's turns
// hold their items in Open Responses' shape, which the chat thread takes as they are.
// See ../../../docs/chat.md

import type { Client, Page } from "@standards-lab/web-app-sdk/api.js";
import type { Service } from "@standards-lab/web-app-sdk/service.js";
import type { ThreadItem } from "@standards-lab/web-components/chat-thread.js";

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
  citations: unknown[];
}

/** A session as its own read gives it, with its turns, oldest first. */
export interface Transcript extends Session {
  turns: Turn[];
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
 * `id`, newest first; `create`, a new session under it; `find`, session `session` with its turns;
 * and `send`, message `text` to the session, resolving, once the response's headers arrive, to the
 * answer's event stream. */
export const chat = (client: Client) =>
  ({
    sessions: (id: string, { cursor, size }: SessionsQuery = {}, signal?: AbortSignal) =>
      client.get<Page<Session>>(sessionsPath(id), { query: { cursor, size }, signal }),
    create: (id: string, signal?: AbortSignal) =>
      client.post<Session>(sessionsPath(id), undefined, { signal }),
    find: (id: string, session: string, signal?: AbortSignal) =>
      client.get<Transcript>(sessionPath(id, session), { signal }),
    send: (id: string, session: string, text: string, signal?: AbortSignal) =>
      client.stream(`${sessionPath(id, session)}/messages`, { text }, { signal }),
  }) satisfies Service;

/** The items a session's thread shows: each turn's, in order. */
export function threadItems(turns: readonly Turn[]): ThreadItem[] {
  return turns.flatMap(({ items }) => items);
}
