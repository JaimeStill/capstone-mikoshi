// The page's running chat answers, one per session: each answer's stream, read to its end however
// the views change, so an answer goes on while another view shows and a session's view that mounts
// again finds it still streaming, with what it has streamed so far. An app makes one for the page
// and starts each answer through it with the session's id, the thread's items as they stand, the
// handles they cite, and how to open the answer's stream, a call that resolves when the response's headers arrive, to its
// events or to the problem that refused it, as web-app-sdk's `Client.stream` does. Each event
// folds into the session's answer (answer.ts). An answer ends with its stream: `done` or `error`
// ends it, a refusal or a failed read fails it, and an abort, or a stream that ends with no event
// that ends it, stops it. A session's last answer stays, ended, until the session's next answer
// starts.
// See ../../../docs/chat.md

import { applyEvent, endAnswer, startAnswer } from "./answer.ts";
import type { Answer, AnswerCitation, StreamEvent } from "./answer.ts";

/** What opening an answer's stream resolves to: its events, or the problem that refused it. */
export type OpenedStream =
  | { ok: true; data: AsyncIterable<StreamEvent> }
  | { ok: false; problem: { title: string; detail?: string } };

/** Opens an answer's stream, which `signal` aborts. */
export type OpenStream = (signal: AbortSignal) => Promise<OpenedStream>;

/** `change`'s detail: the session whose answer changed. */
export interface AnswerChangeDetail {
  session: string;
}

/** The reason of an answer that failed because its stream was refused or its read failed. */
export const CLIENT_FAILURE = "client";

interface Run<T> {
  answer: Answer<T>;
  abort: AbortController;
}

const said = ({ title, detail }: { title: string; detail?: string }) =>
  detail ? `${title}: ${detail}` : title;

const failure = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The page's answers, each item of type `T` or an item the stream adds: `answer`, a session's
 * running or last answer; `start`, a session's answer; and `abort`, a session's running answer.
 * Dispatches `change`, a CustomEvent of AnswerChangeDetail, each time an answer starts, takes an
 * event, or ends. */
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

  /** Starts session `session`'s answer from the thread's items `before` and the handles they cite,
   * `cited`, reading the stream `open` opens. Returns false, starting nothing, while the session has
   * an answer streaming. */
  start(
    session: string,
    before: readonly T[],
    open: OpenStream,
    cited: readonly AnswerCitation[] = [],
  ): boolean {
    if (this.streaming(session)) return false;
    const run: Run<T> = { answer: startAnswer(before, cited), abort: new AbortController() };
    this.#runs.set(session, run);
    this.#changed(session);
    void this.#read(session, run, open);
    return true;
  }

  /** Aborts session `session`'s streaming answer, which stops; an ended answer is left as it is. */
  abort(session: string): void {
    const run = this.#runs.get(session);
    if (run?.answer.status === "streaming") run.abort.abort();
  }

  async #read(session: string, run: Run<T>, open: OpenStream): Promise<void> {
    const { signal } = run.abort;
    try {
      const opened = await open(signal);
      if (signal.aborted) return this.#end(session, run, "stopped");
      if (!opened.ok) {
        return this.#end(session, run, "failed", {
          reason: CLIENT_FAILURE,
          message: said(opened.problem),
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
    status: "failed" | "stopped",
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
