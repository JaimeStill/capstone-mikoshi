// The page's chat answers: one SessionStreams (sdk/session-streams.ts) for as long as the page
// lives, so an answer streams on while another view shows, and each message sent through the chat
// service: while the session's answer streams it is queued behind it, and otherwise its answer
// streams into the session's answer from the thread as it stands. A copy of each message is kept
// until the service has it (unsent.ts), and only a person's press sends one again. Once an answer
// has ended the session is read, so the next message goes by it as it is; after a stop or a failure
// it is read until it shows the messages the answer gave back to its queue. The page's too is each
// session's decisions on its pending calls, whose resumed answer streams into the session's answer
// the same way once the service opens it. Each session's draft of its decisions, one choice per
// call across every agent's calls, by the interaction's id, is the page's too
// (sdk/kept-choices.ts), so it stays as views change, and once sent, until an answer that ended, or
// a read, shows that the call no longer waits; when they are refused, or their answer stops before
// it keeps them, the call pressed last is open again. A session whose calls wait on decisions has a
// notice among the page's notices (notices.ts), linking to its view: set when its answer ends with
// `interaction_required`, or its view's read finds calls undecided, and cleared once its answer, or
// a read, holds none, as a resumed answer does from its start. A session that a person deleted
// takes its notice, its draft, and the unsent messages they were told of with it; one written to it
// since stays, to be copied.
// See ../../docs/chat.md

import { api } from "./api.ts";
import { tellChat } from "./chat-changes.ts";
import type { Choice, Decision, PendingCall } from "./components/pending-calls.ts";
import { chat, decisionKey, decisionNotice } from "./domains/chat.ts";
import type { Message, SessionItem, Transcript } from "./domains/chat.ts";
import { notices } from "./notices.ts";
import type { Answer, SubAgent, Thread } from "./sdk/answer.ts";
import { KeptChoices } from "./sdk/kept-choices.ts";
import type { AnswerChangeDetail } from "./sdk/session-streams.ts";
import { QUEUED, SessionStreams, refusalText } from "./sdk/session-streams.ts";
import { readChat, unsent } from "./unsent.ts";
import { sessionHref } from "./views/context-tabs.ts";

let shared: SessionStreams<SessionItem> | undefined;

const contextOf = new Map<string, string>();

const drafts = new KeptChoices<Choice>();

const sending = new Set<string>();

const pressedLast = new Map<string, string>();

/** Dispatches `change`, an AnswerChangeDetail, as a session's decisions are sent and as the service
 * answers. */
export const decisionSends = new EventTarget();

const tellSend = (session: string) =>
  decisionSends.dispatchEvent(
    new CustomEvent<AnswerChangeDetail>("change", { detail: { session } }),
  );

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
  notices().set(decisionNotice(session, sessionHref(context, session), pending, subagents, items));
}

const REREADS = [0, 500, 1000, 2000, 3000];

const isCutOff = ({ status }: Answer<SessionItem>) => status === "stopped" || status === "failed";

/** Whether a read of a session that gave `read` came before the session had back the messages of
 * `answer`, stopped or failed: it shows fewer queued than the answer left, and no turn since. */
export const isBeforeReturn = (
  { queued, turns }: Pick<Transcript, "queued" | "turns">,
  answer: Answer<SessionItem>,
): boolean =>
  isCutOff(answer) && queued.length < answer.queued.length && turns.length <= answer.turns.length;

async function readAfter(
  made: SessionStreams<SessionItem>,
  context: string,
  session: string,
): Promise<void> {
  const answer = made.answer(session);
  if (answer === undefined || (isCutOff(answer) && !answer.begun)) return;
  for (const wait of isCutOff(answer) ? REREADS : [0]) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    if (made.streaming(session)) return;
    const read = await readChat(context, session);
    if (!read.ok) continue;
    if (!isBeforeReturn(read.data, answer)) return;
  }
}

/** The page's answers, made on the first call. */
export function answers(): SessionStreams<SessionItem> {
  if (shared) return shared;
  const made = new SessionStreams<SessionItem>();
  const running = new Set<string>();
  made.addEventListener("change", (event) => {
    const { session } = (event as CustomEvent<AnswerChangeDetail>).detail;
    const answer = made.answer(session);
    const context = contextOf.get(session);
    if (!answer || context === undefined) return;
    if (answer.status === "streaming") running.add(session);
    else if (running.delete(session)) {
      if (answer.status === "done" || answer.status === "asking") {
        keepChoices(session, answer.pending);
      }
      void readAfter(made, context, session);
    }
    if (answer.status === "streaming" && answer.pending.length > 0) return;
    noticeDecisions(context, session, answer.pending, answer.subagents, answer.items);
  });
  shared = made;
  return made;
}

/** Session `session`'s draft of its decisions: each call's choice so far, by the call's `id`. */
export function decisionDraft(session: string): ReadonlyMap<string, Choice> {
  return drafts.of(session);
}

/** Puts `choice` as that of the call with id `id` in session `session`'s draft of its decisions. */
export function chooseDecision(session: string, id: string, choice: Choice): void {
  drafts.choose(session, id, choice);
}

/** Keeps of session `session`'s draft only the choices on `pending`, the calls it waits on now.
 * Once they all have one and nothing is being sent, the one pressed last is open again, or the
 * last of them, its reason kept, so that a person's press, and nothing else, sends them. */
export function keepChoices(session: string, pending: readonly PendingCall[]): void {
  drafts.keepOnly(session, pending);
  if (sending.has(session) || pending.length === 0) return;
  const draft = drafts.of(session);
  if (pending.some(({ id }) => draft.get(id)?.decision === undefined)) return;
  const last = pending.find(({ id }) => id === pressedLast.get(session)) ?? pending.at(-1);
  const choice = last && draft.get(last.id);
  if (!choice) return;
  drafts.choose(session, last.id, { note: choice.note, always: choice.always });
}

/** Whether session `session`'s decisions are being sent, the service yet to answer. */
export const isSending = (session: string): boolean => sending.has(session);

async function sendCopy(
  id: string,
  context: string,
  session: string,
  message: Message,
  thread: Thread<SessionItem>,
): Promise<void> {
  contextOf.set(session, context);
  const carried = unsent().carry(id, (signal) =>
    chat(api()).send(context, session, message, signal),
  );
  const open = async (signal: AbortSignal) => {
    const sent = await carried(signal);
    if (sent.ok || sent.problem.status === QUEUED) tellChat({ change: "sent", chat: session });
    return sent;
  };
  const shared = answers();
  if (!shared.start(session, thread, open, message)) await shared.queue(session, open, message);
}

/** Sends `message` to session `session` of context `context`, a copy of it kept until the service
 * has it. While the session's answer streams, the message is queued behind it; otherwise its answer
 * streams into the page's answers from `thread`. */
export async function sendMessage(
  context: string,
  session: string,
  message: Message,
  thread: Thread<SessionItem>,
): Promise<void> {
  const { text, to } = message;
  const id = unsent().write({ text, context, chat: session, to });
  await sendCopy(id, context, session, message, thread);
}

async function begin(id: string, context: string, text: string): Promise<string | undefined> {
  const session = await unsent().create(id);
  if (session === undefined) return undefined;
  tellChat({ change: "made", chat: session });
  void sendCopy(id, context, session, { text, interrupt: false }, { items: [] });
  return session;
}

/** Sends `text` as the first message of a new session of context `context`, a copy of it kept from
 * before the session is made. Resolves to the session's id, or to undefined when none was made. */
export function beginSession(context: string, text: string): Promise<string | undefined> {
  return begin(unsent().write({ text, context }), context, text);
}

/** Sends the unsent message `id` again, as a person's press asks, as a plain message to the session
 * and the sub-agent it was written to, its answer streaming from `thread`; a first message whose
 * session was never made begins one. Nothing is sent when the message turns out to have arrived, or
 * may have and the person wasn't told yet. Resolves to the session it went to, or to undefined. */
export async function sendAgain(
  id: string,
  thread: () => Thread<SessionItem>,
): Promise<string | undefined> {
  if (!(await unsent().press(id))) return undefined;
  const copy = unsent()
    .list()
    .find((message) => message.id === id);
  if (copy === undefined) return undefined;
  const { context, chat: session, text, to } = copy;
  if (session === undefined) return begin(id, context, text);
  const message = { text, interrupt: false, ...(to !== undefined && { to }) };
  void sendCopy(id, context, session, message, thread());
  return session;
}

/** Sends `decisions` on session `session`'s pending calls, of context `context`, together, as the
 * press on the call `last` asks; while earlier ones are being sent it sends nothing. Once the
 * service opens the resumed answer, it streams into the page's answers from `thread`, waiting on
 * no call. The session's draft stays: the service takes the decisions only as the answer goes on,
 * so a call can wait still once it stops. Refused, `last` is open again (keepChoices). Resolves to
 * the text of the problem that refused the decisions, or undefined. */
export async function sendDecisions(
  context: string,
  session: string,
  decisions: readonly Decision[],
  last: string,
  thread: Required<Pick<Thread<SessionItem>, "pending">> & Thread<SessionItem>,
): Promise<string | undefined> {
  if (sending.has(session)) return undefined;
  contextOf.set(session, context);
  sending.add(session);
  pressedLast.set(session, last);
  tellSend(session);
  try {
    const problem = await answers().resume(session, { ...thread, pending: [] }, (signal) =>
      chat(api()).decide(context, session, decisions, signal),
    );
    sending.delete(session);
    if (problem) keepChoices(session, thread.pending);
    return problem && refusalText(problem);
  } finally {
    sending.delete(session);
    tellSend(session);
  }
}

/** Session `session` was deleted, and the unsent messages `messages` with it. */
export function forgetSession(session: string, messages: readonly string[]): void {
  notices().clear(decisionKey(session));
  drafts.forget(session);
  pressedLast.delete(session);
  contextOf.delete(session);
  unsent().forget(messages);
  unsent().lost(session);
}
