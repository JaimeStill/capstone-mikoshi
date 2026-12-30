// The page's unsent messages: one UnsentMessages (sdk/unsent-messages.ts) for as long as the page
// lives, its copies in localStorage, its locks the browser's, or, where the browser has none,
// claims in localStorage, and its reads the chat service's; and what the page says about each: why
// it wasn't sent, over the field of its chat, and a notice among the page's notices (notices.ts)
// that leads there. Every read of a chat made through `readChat` is told to it, and to the view
// that shows the chat (`chatReads`), so what one read finds shows in both.
// See ../../docs/client.md

import { api, problemText } from "./api.ts";
import type { MessageNotSent } from "./components/unsent-messages.ts";
import { AGENT_PARAM, chat, quoted, readingOf } from "./domains/chat.ts";
import type { Transcript } from "./domains/chat.ts";
import { notices } from "./notices.ts";
import { storedLocks, webLocks } from "./sdk/page-locks.ts";
import { pageClock } from "./sdk/page-storage.ts";
import { UnsentMessages } from "./sdk/unsent-messages.ts";
import type { Asked, ChatService, Home, UnsentMessage } from "./sdk/unsent-messages.ts";
import { contextHref, sessionHref } from "./views/context-tabs.ts";

/** How long a read of a chat may take before it counts as unanswered, in milliseconds. */
const READ_LASTS = 10_000;

/** `read`'s detail: the session read, when it was asked for, by `performance.now()`, and what the
 * read gave. */
export interface ChatReadDetail {
  session: string;
  asked: number;
  transcript: Transcript;
}

/**
 * Tells of the reads made through `readChat`: dispatches `read`, a CustomEvent of ChatReadDetail.
 */
export const chatReads = new EventTarget();

/** Reads session `session` of context `context`, and tells the page's unsent messages and
 * `chatReads` what it shows. */
export async function readChat(context: string, session: string): Promise<Asked<Transcript>> {
  const asked = performance.now();
  const read = await chat(api()).find(context, session, AbortSignal.timeout(READ_LASTS));
  if (!read.ok) {
    return {
      ok: false,
      trouble: { status: read.problem.status, text: problemText(read.problem) },
    };
  }
  unsent().saw(session, readingOf(read.data, read.data));
  chatReads.dispatchEvent(
    new CustomEvent<ChatReadDetail>("read", { detail: { session, asked, transcript: read.data } }),
  );
  return { ok: true, data: read.data };
}

const service: ChatService = {
  async create(context) {
    const made = await chat(api()).create(context);
    if (made.ok) return { ok: true, data: { chat: made.data.id, reading: readingOf(made.data) } };
    const { problem } = made;
    return { ok: false, trouble: { status: problem.status, text: problemText(problem) } };
  },
  async read(context, session) {
    const read = await readChat(context, session);
    return read.ok ? { ok: true, data: readingOf(read.data, read.data) } : read;
  },
};

const token = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

const storage = () => localStorage;

const locks = () =>
  "locks" in navigator ? webLocks(navigator.locks) : storedLocks(storage, pageClock, token);

let shared: UnsentMessages | undefined;

/** The page's unsent messages, made and taken up from localStorage on the first call. */
export function unsent(): UnsentMessages {
  if (shared) return shared;
  const made = new UnsentMessages({
    storage,
    locks: locks(),
    clock: pageClock,
    service,
    id: token,
  });
  shared = made;
  made.addEventListener("change", () => notice(made.list()));
  window.addEventListener("storage", ({ key, oldValue, newValue }) =>
    made.heard(key, oldValue, newValue),
  );
  made.start();
  return made;
}

/** What the page says while it looks whether a message arrived. */
export const LOOKING = "Looking in the chat for your message…";

/** What the page says of a message that may have arrived. */
export const MAY_HAVE_ARRIVED =
  "No answer came, so your message may have arrived. Look through the chat before you send it again.";

/** What the page says of a message that wasn't sent, before the problem, if any. */
export const NOT_SENT = "Your message wasn't sent.";

/** What the page says of a message whose chat is gone. */
export const CHAT_GONE = "This chat is gone, so your message can't go there. Copy it to keep it.";

/** What the page says of a first message whose context is gone. */
export const CONTEXT_GONE =
  "This context is gone, so your message can't go there. Copy it to keep it.";

/** What the page says of a message it couldn't send again, before the problem. */
export const UNREAD = "The chat couldn't be read, so nothing was sent.";

/** What the page adds for a message the browser wouldn't store. */
export const NOT_LASTING =
  "It lasts only while this page is open: the browser refused to store it.";

/**
 * Why `message` stands there: the state it is in, and that it won't outlast the page when it won't.
 */
export function unsentReason({
  chat: session,
  state,
  doubt,
  gone,
  unread,
  problem,
  lasting,
}: Pick<
  UnsentMessage,
  "chat" | "state" | "doubt" | "gone" | "unread" | "problem" | "lasting"
>): string {
  const said = problem === undefined ? [] : [problem];
  const why = gone
    ? [session === undefined ? CONTEXT_GONE : CHAT_GONE]
    : state === "looking"
      ? [LOOKING]
      : unread
        ? [UNREAD, ...said]
        : doubt
          ? [MAY_HAVE_ARRIVED]
          : [NOT_SENT, ...said];
  return [...why, ...(lasting ? [] : [NOT_LASTING])].join(" ");
}

/** The messages that stand over the field of `home`, a sub-agent they were sent to named by
 * `names`, by its id. */
export function notSentAt(home: Home, names: ReadonlyMap<string, string>): MessageNotSent[] {
  return unsent()
    .at(home)
    .map((message) => ({
      id: message.id,
      text: message.text,
      ...(message.to !== undefined && { to: names.get(message.to) ?? "a sub-agent" }),
      reason: unsentReason(message),
      doubt: message.doubt,
      gone: message.gone,
      looking: message.state === "looking",
      discarded: message.discarded,
    }));
}

const noticeKey = (id: string): string => `unsent:${id}`;

const noticed = new Set<string>();

function notice(messages: readonly UnsentMessage[]): void {
  const waiting = messages.filter(({ state, discarded }) => state !== "sending" && !discarded);
  const ids = new Set(waiting.map(({ id }) => id));
  for (const id of noticed) {
    if (ids.has(id)) continue;
    noticed.delete(id);
    notices().clear(noticeKey(id));
  }
  for (const { id, text, context, chat: session, to, state, doubt, gone } of waiting) {
    if (state === "looking") continue;
    noticed.add(id);
    const agent = to === undefined ? "" : `?${new URLSearchParams({ [AGENT_PARAM]: to })}`;
    notices().set({
      key: noticeKey(id),
      text: `“${quoted(text)}” ${doubt && !gone ? "may not have been sent" : "wasn't sent"}`,
      href:
        session === undefined
          ? contextHref(context, "chat")
          : `${sessionHref(context, session)}${agent}`,
    });
  }
}
