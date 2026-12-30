// The service over the API's reads of every context's sessions, as web-app-sdk's domain-service
// pattern writes one: the sessions, and the turns in which some words were said, which the database
// finds and no model. What a list of chats shows of each session is its name, or "Chat of" and its
// time while it has none; its context's path; and when it was last active, the time today and the
// date before; and of each turn found, its session's name and path, when it was said, who said it,
// and the passage, its Markdown's marks dropped. One context's own sessions, as its Chat tab lists
// them, are those of this read too, since it alone says which wait on a decision.
// See ../../../docs/chat.md

import type { Client, Page, Result } from "@standards-lab/web-app-sdk/api.js";
import type { Service } from "@standards-lab/web-app-sdk/service.js";
import { formatDate } from "@standards-lab/web-foundation/format.js";

import type { ChatRow, SaidRow } from "../components/chat-row.ts";
import { plainText } from "../components/plain-text.ts";
import { chat, chatName } from "./chat.ts";
import type { Session } from "./chat.ts";

/** A session as the read of every context's gives it, with the contexts from the root down to its
 * own, and whether a call of its waits on a decision. */
export interface ListedSession extends Session {
  path: { id: string; name: string }[];
  needs_decision: boolean;
}

/** A turn in which the words looked for were said: when, its session, its place there, its context
 * with the contexts from the root down to it, and whose words the passage is of. */
export interface SaidTurn {
  said_at: string;
  session_id: string;
  seq: number;
  context_id: string;
  name: string | null;
  path: { id: string; name: string }[];
  role: "user" | "assistant";
  passage: string;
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
 * active first, the first page with their total; and `said`, one page of the turns in which each of
 * the words was said, a person's words and the agent's answers, the latest first, with no total. */
export const sessions = (client: Client) =>
  ({
    all: ({ words, within, cursor, size }: SessionsSought, signal?: AbortSignal) =>
      client.get<Page<ListedSession>>("sessions", {
        query: { q: words || undefined, context: within, cursor, size },
        signal,
      }),
    said: ({ words, within, cursor, size }: SessionsSought, signal?: AbortSignal) =>
      client.get<Page<SaidTurn>>("sessions/said", {
        query: { q: words || undefined, context: within, cursor, size },
        signal,
      }),
  }) satisfies Service;

/** How many turns a page of what was said holds in the list of all chats. */
export const SAID_SIZE = 5;

/** The fewest sessions a page of one context's own holds, unless there are no more. */
export const OWN_SIZE = 20;

const READ_SIZE = 100;

/** A page of one context's own sessions, and the cursor of the page after it, absent on the
 * last. */
export interface OwnPage {
  items: ListedSession[];
  next?: string;
}

/** The read of the sessions of the context with id `id` alone, the latest active first, a page at a
 * time by the cursor that the page before returned. It leaves those of the contexts beneath out of
 * `sessions`' read, going on until OWN_SIZE are found or, by the count of the context's own read,
 * none is left. */
export const ownSessions =
  (client: Client, id: string) =>
  async ({ cursor }: { cursor?: string }, signal?: AbortSignal): Promise<Result<OwnPage>> => {
    let left: number;
    let next: string | undefined;
    if (cursor === undefined) {
      const counted = await chat(client).sessions(id, { size: 1 }, signal);
      if (!counted.ok) return counted;
      left = counted.data.total ?? Infinity;
    } else {
      const at = cursor.indexOf(" ");
      left = Number(cursor.slice(0, at));
      next = cursor.slice(at + 1);
    }
    const items: ListedSession[] = [];
    while (left > 0 && items.length < OWN_SIZE) {
      const page = await sessions(client).all(
        { within: id, cursor: next, size: READ_SIZE },
        signal,
      );
      if (!page.ok) return page;
      const own = page.data.items.filter(({ context_id }) => context_id === id);
      items.push(...own);
      next = page.data.next;
      left = next === undefined ? 0 : left - own.length;
    }
    return { ok: true, data: { items, ...(left > 0 && { next: `${left} ${next}` }) } };
  };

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
    name: chatName({ name, created_at }, locale),
    waits: needs_decision,
    path: path.slice(1).map((context) => context.name),
    active: active_at,
    when: lastActive(active_at, now, locale),
  };
}

/** The row of the turn found `said` in the list of all chats, seen at `now`. */
export function saidRow(
  { said_at, session_id, seq, name, path, role, passage }: SaidTurn,
  now: Date,
  locale?: Intl.LocalesArgument,
): SaidRow {
  return {
    id: session_id,
    turn: seq,
    name: chatName({ name, created_at: said_at }, locale),
    path: path.slice(1).map((context) => context.name),
    at: said_at,
    when: lastActive(said_at, now, locale),
    role,
    passage: plainText(passage),
  };
}
