// The service over the API's read of every context's sessions, as web-app-sdk's domain-service
// pattern writes one, and what the list of all chats shows of each session: its name, or "Chat of"
// and its time while it has none; its context's path; and when it was last active, the time today
// and the date before.
// See ../../../docs/chat.md

import type { Client, Page } from "@standards-lab/web-app-sdk/api.js";
import type { Service } from "@standards-lab/web-app-sdk/service.js";
import { formatDate, formatDateTime } from "@standards-lab/web-foundation/format.js";

import type { ChatRow } from "../components/chat-row.ts";
import type { Session } from "./chat.ts";

/** A session as the read of every context's gives it: its name, null until its first message; the
 * contexts from the root down to its own; and whether a call of its waits on a decision. */
export interface ListedSession extends Session {
  name: string | null;
  path: { id: string; name: string }[];
  needs_decision: boolean;
}

/** Which sessions a read asks for: those whose name and contexts' names hold each of `words`,
 * blank for any, in the context with id `within` and those beneath it, undefined for all; the
 * cursor the page before returned; and the size, the service's default when undefined. */
export interface SessionsSought {
  words?: string;
  within?: string;
  cursor?: string;
  size?: number;
}

/** The sessions service over `client`: `all`, one page of every context's sessions, the latest
 * active first, the first page with their total. */
export const sessions = (client: Client) =>
  ({
    all: ({ words, within, cursor, size }: SessionsSought, signal?: AbortSignal) =>
      client.get<Page<ListedSession>>("sessions", {
        query: { q: words || undefined, context: within, cursor, size },
        signal,
      }),
  }) satisfies Service;

/** When something at `at`, an RFC 3339 string, was last active, seen at `now`: its time of day on
 * the same day, else its date, in `locale`, the browser's by default. */
export function lastActive(at: string, now: Date, locale?: Intl.LocalesArgument): string {
  const then = new Date(at);
  return then.toDateString() === now.toDateString()
    ? then.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
    : formatDate(then, locale);
}

/** The row of `session` in the list of all chats, seen at `now`. */
export function chatRow(
  { id, name, path, created_at, active_at, needs_decision }: ListedSession,
  now: Date,
  locale?: Intl.LocalesArgument,
): ChatRow {
  return {
    id,
    name: name ?? `Chat of ${formatDateTime(new Date(created_at), locale)}`,
    waits: needs_decision,
    path: path.slice(1).map((context) => context.name),
    active: active_at,
    when: lastActive(active_at, now, locale),
  };
}
