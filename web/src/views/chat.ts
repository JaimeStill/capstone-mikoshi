// The chat views, each a context's path and tab row, the chat link current. The chat sessions view
// holds a composer that starts a session, then the context's sessions, newest first, a page at a
// time, read through the chat service (domains/chat.ts), each linking to its session's view and a
// saved one marked; More reads the next page from the last page's cursor. The first message sent
// creates a session, sends the message through the page's answers (answers.ts), and opens the
// session's view, where its answer streams; a refused create shows its problem and gives the text
// back to the composer. A session's view shows the session's turns in sl-chat-thread, verbose, so
// each tool call and its output shows, and its composer sends a message whose answer streams after
// them. The answer belongs to the page: a session's view that mounts while the session's answer
// streams shows the answer as it stands, and follows it, in place of reading the session. While the
// answer streams, the status line says so and the composer is busy; an answer that fails shows its
// message in an alert. The placeholder after the thread stands for what lineage adds. Their routes
// set the context's id as the `context` attribute, and a session's route its id as `session`. They
// render into light DOM, as the context view does. Loaded on the first visit to either.
// See ../../../docs/chat.md

import "@standards-lab/web-components/chat-thread.js";
import "@standards-lab/web-components/composer.js";
import type { SendDetail } from "@standards-lab/web-components/composer.js";
import { formatDateTime } from "@standards-lab/web-foundation/format.js";

import { answers, sendMessage } from "../answers.ts";
import { api, problemText } from "../api.ts";
import { chat, threadItems } from "../domains/chat.ts";
import type { Session } from "../domains/chat.ts";
import { placeholder } from "../placeholder.ts";
import type { AnswerChangeDetail } from "../sdk/session-streams.ts";
import { ROOT } from "../selection.ts";
import { contextHref, contextTabs } from "./context-tabs.ts";

/** The chat sessions view's tag, which the router mounts. */
export const chatTag = "app-chat";

/** One chat session's view's tag, which the router mounts. */
export const sessionTag = "app-session";

/** What a context's sessions list says while it holds none. */
export const NO_SESSIONS = "No sessions yet: send a message to start one.";

/** What a session's status line says while its answer streams. */
export const ANSWERING = "Answering…";

/** What a session's status line says once its answer has stopped before it ended. */
export const STOPPED = "The answer stopped before it ended.";

/** The href of session `session`'s view under context `context`, relative to the base:
 * `contexts/{context}/chat/{session}`. */
export function sessionHref(context: string, session: string): string {
  return `${contextHref(context, "chat")}/${session}`;
}

const go = (href: string) => navigation.navigate(new URL(href, document.baseURI).href);

const time = (at: string): HTMLTimeElement => {
  const element = document.createElement("time");
  element.dateTime = at;
  element.textContent = formatDateTime(new Date(at));
  return element;
};

function sessionEntry(context: string, session: Session): HTMLLIElement {
  const entry = document.createElement("li");
  entry.className = "session-entry";
  entry.dataset.session = session.id;
  const link = document.createElement("a");
  link.href = sessionHref(context, session.id);
  link.append("Session of ", time(session.created_at));
  const active = document.createElement("span");
  active.className = "session-active";
  active.append("active ", time(session.active_at));
  entry.append(link, " ", active);
  if (session.saved) {
    const saved = document.createElement("span");
    saved.className = "session-saved";
    saved.textContent = "Saved";
    entry.append(" ", saved);
  }
  return entry;
}

class AppChat extends HTMLElement {
  #read?: AbortController;

  connectedCallback() {
    const id = this.getAttribute("context") ?? ROOT;
    const heading = document.createElement("h2");
    heading.textContent = "Chat";
    const composer = document.createElement("sl-composer");
    composer.className = "chat-composer";
    composer.label = "Message";
    composer.placeholder = "Ask about this context";
    const alert = document.createElement("p");
    alert.className = "chat-problem";
    alert.setAttribute("role", "alert");
    composer.addEventListener("send", (event) => {
      void this.#start(id, (event as CustomEvent<SendDetail>).detail.text, composer, alert);
    });
    const listed = document.createElement("h2");
    listed.textContent = "Sessions";
    const status = document.createElement("p");
    status.className = "sessions-status status-line";
    status.setAttribute("role", "status");
    const list = document.createElement("ul");
    list.className = "session-list";
    const more = document.createElement("button");
    more.type = "button";
    more.className = "sessions-more";
    more.textContent = "More sessions";
    more.hidden = true;
    this.replaceChildren(
      contextTabs(id, "chat"),
      heading,
      composer,
      alert,
      listed,
      status,
      list,
      more,
    );
    const page = async (cursor?: string) => {
      this.#read?.abort();
      const read = new AbortController();
      this.#read = read;
      list.setAttribute("aria-busy", "true");
      more.disabled = true;
      status.textContent = "Reading the sessions…";
      const result = await chat(api()).sessions(id, { cursor }, read.signal);
      if (read.signal.aborted) return;
      list.removeAttribute("aria-busy");
      more.disabled = false;
      if (!result.ok) {
        status.textContent = problemText(result.problem);
        return;
      }
      list.append(...result.data.items.map((session) => sessionEntry(id, session)));
      status.textContent = list.childElementCount === 0 ? NO_SESSIONS : "";
      const next = result.data.next;
      more.hidden = next === undefined;
      more.onclick = next === undefined ? null : () => void page(next);
    };
    void page();
  }

  disconnectedCallback() {
    this.#read?.abort();
  }

  async #start(
    context: string,
    text: string,
    composer: HTMLElementTagNameMap["sl-composer"],
    alert: HTMLElement,
  ): Promise<void> {
    composer.disabled = true;
    alert.textContent = "";
    const created = await chat(api()).create(context);
    composer.disabled = false;
    if (!created.ok) {
      alert.textContent = problemText(created.problem);
      composer.value = text;
      return;
    }
    sendMessage(context, created.data.id, text, []);
    void go(sessionHref(context, created.data.id));
  }
}

class AppSession extends HTMLElement {
  #read?: AbortController;
  #listening?: AbortController;

  connectedCallback() {
    const context = this.getAttribute("context") ?? ROOT;
    const session = this.getAttribute("session") ?? "";
    const heading = document.createElement("h2");
    heading.textContent = "Chat session";
    const thread = document.createElement("sl-chat-thread");
    thread.className = "session-thread";
    thread.verbose = true;
    const status = document.createElement("p");
    status.className = "session-status status-line";
    status.setAttribute("role", "status");
    const alert = document.createElement("p");
    alert.className = "session-problem";
    alert.setAttribute("role", "alert");
    const composer = document.createElement("sl-composer");
    composer.className = "session-composer";
    composer.label = "Message";
    composer.placeholder = "Ask a follow-up";
    composer.disabled = true;
    this.replaceChildren(
      contextTabs(context, "chat"),
      heading,
      thread,
      status,
      alert,
      composer,
      placeholder({
        view: "a chat session's lineage walk",
        fills: [
          { task: "lineage", uses: ["the lineage walk, a new element in web/src/components"] },
        ],
      }),
    );
    const shared = answers();
    let following = false;
    const show = () => {
      const answer = shared.answer(session);
      if (!answer) return;
      if (answer.status === "streaming") following = true;
      if (!following) return;
      this.#read?.abort();
      thread.removeAttribute("aria-busy");
      thread.items = answer.items;
      const streaming = answer.status === "streaming";
      composer.disabled = false;
      composer.busy = streaming;
      status.textContent = streaming ? ANSWERING : answer.status === "stopped" ? STOPPED : "";
      alert.textContent = answer.error?.message ?? "";
    };
    const listening = new AbortController();
    this.#listening = listening;
    shared.addEventListener(
      "change",
      (event) => {
        if ((event as CustomEvent<AnswerChangeDetail>).detail.session === session) show();
      },
      { signal: listening.signal },
    );
    composer.addEventListener(
      "send",
      (event) => {
        const { text } = (event as CustomEvent<SendDetail>).detail;
        if (!sendMessage(context, session, text, thread.items)) composer.value = text;
      },
      { signal: listening.signal },
    );
    if (shared.streaming(session)) show();
    else void this.#show(context, session, thread, status, alert, composer);
  }

  disconnectedCallback() {
    this.#read?.abort();
    this.#listening?.abort();
  }

  async #show(
    context: string,
    session: string,
    thread: HTMLElementTagNameMap["sl-chat-thread"],
    status: HTMLElement,
    alert: HTMLElement,
    composer: HTMLElementTagNameMap["sl-composer"],
  ): Promise<void> {
    const read = new AbortController();
    this.#read = read;
    thread.setAttribute("aria-busy", "true");
    status.textContent = "Reading the session…";
    const result = await chat(api()).find(context, session, read.signal);
    if (read.signal.aborted) return;
    thread.removeAttribute("aria-busy");
    status.textContent = "";
    if (!result.ok) {
      alert.textContent = problemText(result.problem);
      return;
    }
    thread.items = threadItems(result.data.turns);
    composer.disabled = false;
  }
}

customElements.define(chatTag, AppChat);
customElements.define(sessionTag, AppSession);
