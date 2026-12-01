// The page's chat answers: one SessionStreams (sdk/session-streams.ts) for as long as the page
// lives, so an answer streams on while another view shows, and each message sent through the chat
// service: while the session's answer streams it is queued behind it, and otherwise its answer
// streams into the session's answer from the thread as it stands; and each session's decisions on
// its pending calls, whose resumed answer streams into the session's answer the same way once the
// service opens it. Each session's draft of its decisions, one choice per call across every agent's
// calls, is the page's too, so it stays as views change, until its decisions are sent. A session
// whose calls wait on decisions has a notice among the page's notices (notices.ts), linking to its
// view: set when its answer ends with `interaction_required`, or its view's read finds calls
// undecided, and cleared once its answer, or a read, holds none, as a resumed answer does from its
// start.
// See ../../docs/chat.md

import type { ThreadItem } from "@standards-lab/web-components/chat-thread.js";

import { api } from "./api.ts";
import type { Choice, Decision, PendingCall } from "./components/pending-calls.ts";
import { chat, decisionKey, decisionNotice } from "./domains/chat.ts";
import type { Message } from "./domains/chat.ts";
import { notices } from "./notices.ts";
import type { SubAgent, Thread } from "./sdk/answer.ts";
import type { AnswerChangeDetail } from "./sdk/session-streams.ts";
import { SessionStreams, refusalText } from "./sdk/session-streams.ts";
import { contextHref } from "./views/context-tabs.ts";

let shared: SessionStreams<ThreadItem> | undefined;

const contextOf = new Map<string, string>();

const drafts = new Map<string, ReadonlyMap<string, Choice>>();

const NO_CHOICES: ReadonlyMap<string, Choice> = new Map();

/** Notes that session `session`'s calls `pending` wait on decisions, with its sub-agents
 * `subagents` and its thread's items `items`: with any call, the session's notice is set,
 * linking to its view under context `context`; with none, it is cleared. */
export function noticeDecisions(
  context: string,
  session: string,
  pending: readonly PendingCall[],
  subagents: readonly SubAgent[],
  items: readonly unknown[],
): void {
  contextOf.set(session, context);
  if (pending.length === 0) {
    notices().clear(decisionKey(session));
    return;
  }
  const href = `${contextHref(context, "chat")}/${session}`;
  notices().set(decisionNotice(session, href, pending, subagents, items));
}

/** The page's answers, made on the first call. */
export function answers(): SessionStreams<ThreadItem> {
  if (shared) return shared;
  const made = new SessionStreams<ThreadItem>();
  made.addEventListener("change", (event) => {
    const { session } = (event as CustomEvent<AnswerChangeDetail>).detail;
    const answer = made.answer(session);
    const context = contextOf.get(session);
    if (!answer || context === undefined) return;
    if (answer.status === "streaming" && answer.pending.length > 0) return;
    noticeDecisions(context, session, answer.pending, answer.subagents, answer.items);
  });
  shared = made;
  return made;
}

/** Session `session`'s draft of its decisions: each call's choice so far, by its call's id. */
export function decisionDraft(session: string): ReadonlyMap<string, Choice> {
  return drafts.get(session) ?? NO_CHOICES;
}

/** Puts `choice` as call `callId`'s in session `session`'s draft of its decisions. */
export function chooseDecision(session: string, callId: string, choice: Choice): void {
  drafts.set(session, new Map([...decisionDraft(session), [callId, choice]]));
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
  contextOf.set(session, context);
  const open = (signal: AbortSignal) => chat(api()).send(context, session, message, signal);
  const shared = answers();
  if (shared.start(session, thread, open, message)) return undefined;
  const problem = await shared.queue(session, open, message);
  return problem && refusalText(problem);
}

/** Sends `decisions` on session `session`'s pending calls, of context `context`, together. Once the
 * service opens the resumed answer, it streams into the page's answers from `thread`, waiting on
 * no call, and the session's draft is dropped. Resolves to the text of the problem that refused
 * the decisions, the draft kept, or undefined. */
export async function sendDecisions(
  context: string,
  session: string,
  decisions: readonly Decision[],
  thread: Thread<ThreadItem>,
): Promise<string | undefined> {
  contextOf.set(session, context);
  const problem = await answers().resume(session, { ...thread, pending: [] }, (signal) =>
    chat(api()).decide(context, session, decisions, signal),
  );
  if (problem) return refusalText(problem);
  drafts.delete(session);
  return undefined;
}
