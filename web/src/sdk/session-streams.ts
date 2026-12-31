// The page's running chat answers, one per session: each answer's stream, read to its end however
// the views change, so an answer goes on while another view shows and a session's view that mounts
// again finds it still streaming, with what it has streamed so far. An app makes one for the page
// and starts each answer through it with the session's id, the thread as it stands, how to open the
// answer's stream, a call that resolves when the response's headers arrive, to its events or to the
// problem that refused it, as web-app-sdk's `Client.stream` does, and the message it sends. Each
// event folds into the session's answer (answer.ts). An answer ends with its stream: `done` or
// `error` ends it, a 202 queues its message behind another answer, any other refusal or a failed
// read fails it, and an abort, or a stream that ends with no event that ends it, stops it. A
// message sent while the session's answer streams is queued: a 202 adds it to the answer's queue,
// where the answer's `message_started` finds it, and a stream the service opens for it instead,
// the answer having ended meanwhile, starts the session's next answer once the last one has read
// to its end. A resumed answer, the stream that sending a session's decisions opens, starts the
// session's answer only once its stream opens, so a refusal leaves the session's answer, and the
// calls it waits on, as they were. A session's last answer stays, ended, until the session's next
// answer starts.
// See ../../../docs/chat.md

import { applyEvent, beginAnswer, endAnswer, queueMessage, startAnswer } from "./answer.ts";
import type { Answer, AnswerItem, QueuedMessage, StreamEvent, Thread } from "./answer.ts";

/** The problem that refused a stream: its title, its detail, and the response's status, 0 or
 * absent when no response is behind it. */
export interface StreamProblem {
  title: string;
  detail?: string;
  status?: number;
}

/** What opening an answer's stream resolves to: its events, or the problem that refused it. */
export type OpenedStream =
  { ok: true; data: AsyncIterable<StreamEvent> } | { ok: false; problem: StreamProblem };

/** Opens an answer's stream, which `signal` aborts. */
export type OpenStream = (signal: AbortSignal) => Promise<OpenedStream>;

/** `change`'s detail: the session whose answer changed. */
export interface AnswerChangeDetail {
  session: string;
}

/** The reason of an answer that failed because its stream was refused or its read failed. */
export const CLIENT_FAILURE = "client";

/** The status of the refusal that is the service queuing the message: the 202 that arrives
 * through `Client.stream` as a decode problem. */
export const QUEUED = 202;

interface Run<T> {
  answer: Answer<T>;
  abort: AbortController;
  ended: Promise<void>;
  end: () => void;
}

/** The text a stream's problem shows: its title, then its detail when it has one. */
export const refusalText = ({ title, detail }: StreamProblem): string =>
  detail ? `${title}: ${detail}` : title;

const isQueued = (problem: StreamProblem) => problem.status === QUEUED;

const failure = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The page's answers, each item of type `T` or an item the stream adds: `answer`, a session's
 * running or last answer; `start`, a session's answer; `queue`, a message sent while the session's
 * answer streams; `resume`, a session's answer once its decisions are sent; and `abort`, a
 * session's running answer. Dispatches `change`, a CustomEvent of
 * AnswerChangeDetail, each time an answer starts, takes an event, queues a message, or ends. */
export class SessionStreams<T = never> extends EventTarget {
  readonly #runs = new Map<string, Run<T>>();

  /** Session `session`'s running answer, or its last one, ended; undefined when none started. */
  answer(session: string): Answer<T> | undefined {
    return this.#runs.get(session)?.answer;
  }

  /** Whether session `session` has an answer streaming. */
  streaming(session: string): boolean {
    return this.answer(session)?.status === "streaming";
  }

  /** Starts session `session`'s answer from `thread`, reading the stream `open` opens by sending
   * `sent`. Returns false, starting nothing, while the session has an answer streaming. */
  start(session: string, thread: Thread<T>, open: OpenStream, sent?: QueuedMessage): boolean {
    if (this.streaming(session)) return false;
    this.#begin(session, thread, new AbortController(), open, sent);
    return true;
  }

  /** Sends `sent` to session `session` through `open` while its answer streams, or while it waits
   * on decisions, and resolves once the service answers: to undefined when it queued the message,
   * or opened a stream for it, which starts the session's next answer, from `thread` or else from
   * the last one, once that has read to its end; otherwise to the problem that refused it. */
  async queue(
    session: string,
    open: OpenStream,
    sent: QueuedMessage,
    thread?: Thread<T>,
  ): Promise<StreamProblem | undefined> {
    const abort = new AbortController();
    const opened = await open(abort.signal);
    if (!opened.ok) {
      if (!isQueued(opened.problem)) return opened.problem;
      const run = this.#runs.get(session);
      if (run) {
        run.answer = queueMessage(run.answer, sent);
        this.#changed(session);
      }
      return undefined;
    }
    await this.#runs.get(session)?.ended;
    const from = thread ?? this.answer(session) ?? { items: [] };
    this.#begin(session, from, abort, async () => opened, sent);
    return undefined;
  }

  /** Opens session `session`'s resumed answer through `open` and resolves once the service
   * answers: to undefined when it opened the stream, which starts the session's answer from
   * `thread`, or to the problem that refused it, starting nothing. */
  async resume(
    session: string,
    thread: Thread<T>,
    open: OpenStream,
  ): Promise<StreamProblem | undefined> {
    const abort = new AbortController();
    const opened = await open(abort.signal);
    if (!opened.ok) return opened.problem;
    await this.#runs.get(session)?.ended;
    this.#begin(session, thread, abort, async () => opened);
    return undefined;
  }

  /** Aborts session `session`'s streaming answer, which stops; an ended answer is left as it is. */
  abort(session: string): void {
    const run = this.#runs.get(session);
    if (run?.answer.status === "streaming") run.abort.abort();
  }

  #begin(
    session: string,
    thread: Thread<T | AnswerItem>,
    abort: AbortController,
    open: OpenStream,
    sent?: QueuedMessage,
  ): void {
    const { promise, resolve } = Promise.withResolvers<void>();
    const run: Run<T> = {
      answer: startAnswer<T>(thread, sent),
      abort,
      ended: promise,
      end: resolve,
    };
    this.#runs.set(session, run);
    this.#changed(session);
    void this.#read(session, run, open).finally(run.end);
  }

  async #read(session: string, run: Run<T>, open: OpenStream): Promise<void> {
    const { signal } = run.abort;
    try {
      const opened = await open(signal);
      if (opened.ok) run.answer = beginAnswer(run.answer);
      if (signal.aborted) return this.#end(session, run, "stopped");
      if (!opened.ok) {
        if (isQueued(opened.problem)) return this.#end(session, run, "queued");
        return this.#end(session, run, "failed", {
          reason: CLIENT_FAILURE,
          message: refusalText(opened.problem),
        });
      }
      for await (const event of opened.data) {
        const next = applyEvent(run.answer, event);
        if (next === run.answer) continue;
        run.answer = next;
        this.#changed(session);
        if (next.status !== "streaming") return;
      }
      this.#end(session, run, "stopped");
    } catch (error) {
      this.#end(
        session,
        run,
        signal.aborted ? "stopped" : "failed",
        signal.aborted ? undefined : { reason: CLIENT_FAILURE, message: failure(error) },
      );
    }
  }

  #end(
    session: string,
    run: Run<T>,
    status: "failed" | "stopped" | "queued",
    error?: { reason: string; message: string },
  ): void {
    const ended = endAnswer(run.answer, status, error);
    if (ended === run.answer) return;
    run.answer = ended;
    this.#changed(session);
  }

  #changed(session: string): void {
    this.dispatchEvent(new CustomEvent<AnswerChangeDetail>("change", { detail: { session } }));
  }
}
