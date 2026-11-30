// The page's chat answers: one SessionStreams (sdk/session-streams.ts) for as long as the page
// lives, so an answer streams on while another view shows, and each message sent through the chat
// service, its answer streamed into the session's answer from the thread's items as they stand and
// the handles they cite.
// See ../../docs/chat.md

import type { ThreadItem } from "@standards-lab/web-components/chat-thread.js";

import { api } from "./api.ts";
import { chat } from "./domains/chat.ts";
import type { AnswerCitation } from "./sdk/answer.ts";
import { SessionStreams } from "./sdk/session-streams.ts";

let shared: SessionStreams<ThreadItem> | undefined;

/** The page's answers, made on the first call. */
export function answers(): SessionStreams<ThreadItem> {
  shared ??= new SessionStreams<ThreadItem>();
  return shared;
}

/** Sends message `text` to session `session` of context `context` and streams its answer into the
 * page's answers, after the thread's items `before` and the handles they cite, `cited`. Returns
 * false, sending nothing, while the session has an answer streaming. */
export function sendMessage(
  context: string,
  session: string,
  text: string,
  before: readonly ThreadItem[],
  cited: readonly AnswerCitation[] = [],
): boolean {
  return answers().start(
    session,
    before,
    (signal) => chat(api()).send(context, session, text, signal),
    cited,
  );
}
