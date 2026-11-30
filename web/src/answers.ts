// The page's chat answers: one SessionStreams (sdk/session-streams.ts) for as long as the page
// lives, so an answer streams on while another view shows, and each message sent through the chat
// service: while the session's answer streams it is queued behind it, and otherwise its answer
// streams into the session's answer from the thread as it stands; and each session's decisions on
// its pending calls, whose resumed answer streams into the session's answer the same way once the
// service opens it.
// See ../../docs/chat.md

import type { ThreadItem } from "@standards-lab/web-components/chat-thread.js";

import { api } from "./api.ts";
import type { Decision } from "./components/pending-calls.ts";
import { chat } from "./domains/chat.ts";
import type { Message } from "./domains/chat.ts";
import type { Thread } from "./sdk/answer.ts";
import { SessionStreams, refusalText } from "./sdk/session-streams.ts";

let shared: SessionStreams<ThreadItem> | undefined;

/** The page's answers, made on the first call. */
export function answers(): SessionStreams<ThreadItem> {
  shared ??= new SessionStreams<ThreadItem>();
  return shared;
}

/** Sends `message` to session `session` of context `context`. While the session's answer
 * streams, the message is queued behind it; otherwise its answer streams into the page's answers
 * from `thread`. Resolves to the text of the problem that refused the message, or undefined. */
export async function sendMessage(
  context: string,
  session: string,
  message: Message,
  thread: Thread<ThreadItem>,
): Promise<string | undefined> {
  const open = (signal: AbortSignal) => chat(api()).send(context, session, message, signal);
  const shared = answers();
  if (shared.start(session, thread, open, message)) return undefined;
  const problem = await shared.queue(session, open, message);
  return problem && refusalText(problem);
}

/** Sends `decisions` on session `session`'s pending calls, of context `context`, together. Once the
 * service opens the resumed answer, it streams into the page's answers from `thread`, waiting on
 * no call. Resolves to the text of the problem that refused the decisions, or undefined. */
export async function sendDecisions(
  context: string,
  session: string,
  decisions: readonly Decision[],
  thread: Thread<ThreadItem>,
): Promise<string | undefined> {
  const problem = await answers().resume(session, { ...thread, pending: [] }, (signal) =>
    chat(api()).decide(context, session, decisions, signal),
  );
  return problem && refusalText(problem);
}
