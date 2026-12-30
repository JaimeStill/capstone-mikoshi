// The chat views, each a context's path and tab row, the chat link current. The chat sessions view
// holds a composer that starts a session, then the context's sessions, newest first, a page at a
// time, read through the chat service (domains/chat.ts), each linking to its session's view and a
// saved one marked, in the view's one region, under its fixed rows; More, at the list's end, reads
// the next page from the last page's cursor. The first message sent creates a session, sends the
// message through the page's answers (answers.ts), and opens the session's view, where its answer
// streams. In both views the messages that weren't sent, or may not have been, stand directly over
// the composer, whose text they never touch (sl-unsent-messages, unsent.ts), each to send again, to
// copy, or to discard: in the sessions view the first messages whose session was never made, and in
// a session's view its own. A session's view is a column of fixed rows filling the main pane,
// .session-work: the path and tab row, then a toolbar, the agent select at its start and its
// actions at its end, then the session's turns in sl-chat-thread, verbose, so each tool call and
// its output shows, taking the rest of the pane's height, its frame the view's one region, which
// the thread follows while the reader is at its end and brings there for a message sent, the
// agent's calls waiting on decisions slotted after its items, and each sub-agent's result its line,
// its analysis linked under its target by the analysis's name once read, and its content or error
// as the session's read gives it, read again once an answer that ends holds a result with neither;
// under the thread the status bar, .session-bar, one line tall in every state, the answer's state
// at its start, in the status line, cut to the line with the whole text announced, and at its end
// the slot for the context's usage, .session-usage, empty for now; and at its foot the composer,
// which sends a message whose answer streams after them. The views bind a composer's keys, since
// sl-composer binds none: in either, Enter sends and Shift+Enter adds a newline, and a key pressed
// while an input method composes does neither. While a session's answer streams, the composer's
// control is Stop and its placeholder names the keys: Enter queues the composer's text as a plain
// message, Ctrl+Enter, ⌘+Enter on macOS, sends it as an interrupting one, and Escape cancels the
// answer. A message the service queues shows in the strip of queued messages directly above the
// composer, an interrupting one marked, until the answer's `message_started` takes it into the
// thread; the session's read lists its queued messages the same way, so they show after a reload.
// Each `[hN]` an answer cites links to the view of the item of the handle's first occurrence, under
// the session's context. The toolbar's actions, at its end, are glyph buttons, each with its hint:
// Citations, Answers, and the save toggle. Citations, shown while the agent shown cites anything,
// opens a modal dialog where sl-citations lists each handle the agent's answers cite with its
// occurrences, each item named as its read arrives and linked to its view, from the turns'
// citations once the session is read and from each committed turn's as the answer streams, then the
// placeholder that stands for what lineage adds. Following a link in either dialog closes it and
// navigates. The answer belongs to the page: a session's view that mounts while the session's
// answer streams shows the answer as it stands, and follows it, in place of reading the session.
// While the answer streams, the status line says so; the stop control, and Escape while no modal
// dialog or drawer is open, cancel the answer, the thread keeping what was committed and the
// messages the answer took back in the queued strip. When the answer stops for a person's decisions
// (`interaction_required`), or the session's read lists calls with no decision yet,
// sl-call-decisions, slotted after the thread's items, inside its frame, asks for a decision on
// each call of the agent shown, the main agent's in its thread and a sub-agent's in the
// sub-agent's: its tool, its arguments, and whose call it is, named from the sub-agents the answer
// started or the read lists. Every choice, in any agent's thread, goes into the session's one
// draft, the page's (answers.ts), so switching agents or views keeps it; until each call is chosen
// it says how many are, links to an agent whose calls still wait, and holds Send decisions, which
// then sends every decision together, their resumed answer streaming through the page's answers as
// a message's does; a refusal shows its problem in the alert, the choices kept. While the answer
// streams, a paused sub-agent's calls (`subagent_paused`) show in its thread as waiting, not yet
// decidable. The view notes the calls its read finds undecided, and those it finds none, to the
// page's notices of decisions waiting (answers.ts), and follows the `agent` query parameter as the
// location changes, as a notice's link or the link to an agent still waiting changes it. An answer
// that fails shows its message in the alert above the composer, as does a message the service
// refuses, its text given back to the composer. The agent select, a native select labelled Agent,
// always shown, has an option for the main agent, then one for each sub-agent with its name, its
// target's path, and its status, as the answer's events or the session's read give them, each agent
// with a decision waiting marked; its options change in place as events arrive, so the one chosen
// and focus stay. The view shows one agent's thread at a time, the one chosen kept in the `agent`
// query parameter so a reload shows it again. A sub-agent's thread is built from its tagged events
// while the session's answer streams and, otherwise, from its transcript, read again once the
// answer ends; its `[hN]` links and its citations point at items under its target, and its saved
// analysis links to its item view under the target, from the toolbar. The composer sends to the
// agent shown, a sub-agent's id as the message's `to`; while the sub-agent shown has ended, the
// composer is disabled and a note says so. A queued message sent to a sub-agent names it. The save
// toggle, a bookmark pressed while the session is saved, as its read gives it, saves or unsaves the
// session, its hint saying that a session is kept either way, and a refusal shows its problem in
// the view's alert. Answers, shown while the main agent shows and has committed answer text, opens
// a modal dialog where sl-answer-saves lists each turn the main agent committed with answer text,
// previewed as plain text, the turns numbered from the session's read and from each committed turn
// the answer streams, and saves one as an analysis under the name given or the service's default,
// then links to the analysis's item view under the session's context; a refused save shows its
// problem in the dialog's alert. It opens on the first unsaved answer's name field, or on its
// heading once every answer is saved; Citations opens on its heading. Each dialog's header stays
// fixed over its body, which scrolls. Their routes set the context's id as the `context` attribute,
// and a session's route its id as `session`. They render into light DOM, as the context view does.
// Loaded on the first visit to either.
// See ../../../docs/chat.md

import "@standards-lab/web-components/chat-thread.js";
import "@standards-lab/web-components/composer.js";
import type { SendDetail } from "@standards-lab/web-components/composer.js";
import { formatDateTime } from "@standards-lab/web-foundation/format.js";
import { register } from "@standards-lab/web-foundation/keys.js";
import bookmarkFill from "@standards-lab/web-icons/octicon/bookmark-fill-16";
import bookmark from "@standards-lab/web-icons/octicon/bookmark-16";
import note from "@standards-lab/web-icons/octicon/note-16";
import quote from "@standards-lab/web-icons/octicon/quote-16";
import x from "@standards-lab/web-icons/octicon/x-16";

import {
  answers,
  chooseDecision,
  decisionDraft,
  beginSession,
  noticeDecisions,
  sendAgain,
  sendDecisions,
  sendMessage,
} from "../answers.ts";
import { api, problemText } from "../api.ts";
import "../components/answer-saves.ts";
import type { SavedAnalysis } from "../components/answer-saves.ts";
import "../components/call-decisions.ts";
import type { PendingCall, WaitingAgent } from "../components/call-decisions.ts";
import "../components/citations.ts";
import "../components/unsent-messages.ts";
import type { Citation } from "../components/origin-fields.ts";
import {
  agentCalls,
  chosenCount,
  decisionsOf,
  parentCall,
  unchosenAgents,
} from "../components/pending-calls.ts";
import {
  AGENT_PARAM,
  MAIN_AGENT,
  agentNames,
  agentOption,
  chat,
  linkedItems,
  hasEnded,
  savableAnswers,
  shownItems,
  subagentsOf,
  threadItems,
  turnCitations,
  turnMarks,
  undecided,
} from "../domains/chat.ts";
import type { Message, Session, SessionItem, Transcript as SessionRead } from "../domains/chat.ts";
import { contexts, pathNames } from "../domains/contexts.ts";
import { items } from "../domains/items.ts";
import { placeholder } from "../placeholder.ts";
import { queryParam, setQuery } from "../route-query.ts";
import type { AgentThread, QueuedMessage, SubAgent, Thread } from "../sdk/answer.ts";
import type { AnswerChangeDetail } from "../sdk/session-streams.ts";
import type { Home } from "../sdk/unsent-messages.ts";
import { ROOT } from "../selection.ts";
import { chatReads, notSentAt, readChat, unsent } from "../unsent.ts";
import type { ChatReadDetail } from "../unsent.ts";
import { contextTabs, itemHref, sessionHref } from "./context-tabs.ts";

const MAC = /mac|iphone|ipad/i.test(
  (navigator as Navigator & { userAgentData?: { platform: string } }).userAgentData?.platform ??
    navigator.platform,
);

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

/** What a session's status line says while it waits on a person's decisions. */
export const ASKING = "The answer waits for your decisions.";

/** What a session's view says while it shows a sub-agent that has ended. */
export const AGENT_ENDED =
  "This sub-agent has ended, so it takes no more messages: switch to the main agent to send one.";

/** What the toolbar's agent select is labelled. */
export const AGENT_LABEL = "Agent";

/** What the toolbar's button that opens a session's citations is named. */
export const CITATIONS_LABEL = "Citations";

/** What the toolbar's button that opens a session's answers to save is named. */
export const ANSWERS_LABEL = "Answers";

/** What the toolbar's toggle that saves a session is named; it is pressed while the session is
 * saved. */
export const KEEP_LABEL = "Save session";

/** What the save toggle's hint says while the session isn't saved. */
export const KEEP_HINT = "Save session — a mark only: every session is kept until it is deleted";

/** What the save toggle's hint says while the session is saved. */
export const UNKEEP_HINT = "Unsave session — it is kept all the same";

export { AGENT_PARAM } from "../domains/chat.ts";

/** What the key binding that cancels a streaming answer is labelled. */
export const STOP_LABEL = "Stop the answer";

/** What a session's composer says while nothing streams. */
export const FOLLOW_UP = "Ask a follow-up";

/** The keys that send a message as an interrupt while an answer streams: ⌘+Enter on macOS,
 * Ctrl+Enter elsewhere. */
export const INTERRUPT_KEYS = MAC ? "⌘+Enter" : "Ctrl+Enter";

/** What a session's composer says while its answer streams. */
export const STREAMING_PLACEHOLDER = `Enter queues · ${INTERRUPT_KEYS} interrupts`;

/** What a composer's keys do: `send` on Enter while nothing streams; `queue` on Enter and
 * `interrupt` on the interrupt keys while an answer streams; `stop` on Escape while it streams. */
interface ComposerKeys {
  streaming(): boolean;
  send(): void;
  queue(): void;
  interrupt(): void;
  stop(): void;
}

function bindComposerKeys(
  composer: HTMLElementTagNameMap["sl-composer"],
  keys: ComposerKeys,
  signal: AbortSignal,
): void {
  composer.addEventListener(
    "keydown",
    (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (!(event.composedPath()[0] instanceof HTMLTextAreaElement)) return;
      const streaming = keys.streaming();
      if (event.key === "Escape") {
        if (!streaming) return;
        event.preventDefault();
        keys.stop();
        return;
      }
      if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
      const interrupting = MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!interrupting && (event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      if (!streaming) keys.send();
      else if (interrupting) keys.interrupt();
      else keys.queue();
    },
    { signal },
  );
}

const go = (href: string) => navigation.navigate(new URL(href, document.baseURI).href);

const time = (at: string): HTMLTimeElement => {
  const element = document.createElement("time");
  element.dateTime = at;
  element.textContent = formatDateTime(new Date(at));
  return element;
};

function glyphButton(
  label: string,
  glyph: string,
  hintId: string,
  hintText: string,
): [HTMLButtonElement, HTMLElement] {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "glyph-button";
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-description", "");
  button.setAttribute("interestfor", hintId);
  button.innerHTML = glyph;
  const hint = document.createElement("div");
  hint.id = hintId;
  hint.className = "glyph-hint";
  hint.setAttribute("popover", "hint");
  hint.setAttribute("aria-hidden", "true");
  hint.textContent = hintText;
  return [button, hint];
}

function dialogOpener(
  dialog: HTMLDialogElement,
  label: string,
  glyph: string,
): [HTMLButtonElement, HTMLElement] {
  const [button, hint] = glyphButton(label, glyph, `${dialog.id}-hint`, label);
  button.setAttribute("commandfor", dialog.id);
  button.setAttribute("command", "show-modal");
  button.hidden = true;
  return [button, hint];
}

const followed = (event: MouseEvent): boolean =>
  event.button === 0 &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.shiftKey &&
  !event.altKey &&
  event.composedPath().some((target) => target instanceof HTMLAnchorElement && target.href !== "");

function sessionDialog(
  id: string,
  heading: string,
  ...body: Node[]
): [HTMLDialogElement, HTMLHeadingElement] {
  const dialog = document.createElement("dialog");
  dialog.id = id;
  dialog.className = "dialog-wide session-dialog";
  dialog.setAttribute("aria-labelledby", `${id}-title`);
  const header = document.createElement("header");
  header.className = "dialog-header";
  const title = document.createElement("h2");
  title.id = `${id}-title`;
  title.tabIndex = -1;
  title.autofocus = true;
  title.textContent = heading;
  const [close, hint] = glyphButton("Close", x, `${id}-close-hint`, "Close");
  close.setAttribute("commandfor", id);
  close.setAttribute("command", "close");
  const keys = document.createElement("span");
  keys.setAttribute("aria-hidden", "true");
  const escape = document.createElement("kbd");
  escape.textContent = "Esc";
  keys.append(escape);
  close.append(keys);
  header.append(title, close, hint);
  const content = document.createElement("div");
  content.className = "dialog-body";
  content.append(...body);
  dialog.append(header, content);
  dialog.addEventListener("click", (event) => {
    if (followed(event)) dialog.close();
  });
  return [dialog, title];
}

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

type NotSent = HTMLElementTagNameMap["sl-unsent-messages"];

function notSentStrip(
  home: Home,
  composer: HTMLElementTagNameMap["sl-composer"],
  again: (id: string) => void,
  signal: AbortSignal,
): [NotSent, (names?: ReadonlyMap<string, string>) => void] {
  const strip = document.createElement("sl-unsent-messages");
  strip.className = "chat-unsent scroll-frame";
  let named: ReadonlyMap<string, string> = new Map();
  const show = async (names = named) => {
    named = names;
    const hadFocus = document.activeElement === strip;
    strip.messages = notSentAt(home, named);
    strip.hidden = strip.messages.length === 0;
    if (!hadFocus) return;
    await strip.updateComplete;
    if (strip.shadowRoot?.activeElement == null) composer.focus();
  };
  const messages = unsent();
  messages.addEventListener("change", () => void show(), { signal });
  strip.addEventListener("again", (event) => again(event.detail.id), { signal });
  strip.addEventListener("discard", (event) => void messages.discard(event.detail.id), { signal });
  strip.addEventListener("restore", (event) => messages.restore(event.detail.id), { signal });
  signal.addEventListener("abort", () => messages.leave(home), { once: true });
  void show();
  return [strip, (names) => void show(names)];
}

class AppChat extends HTMLElement {
  #read?: AbortController;
  #listening?: AbortController;

  connectedCallback() {
    const id = this.getAttribute("context") ?? ROOT;
    const heading = document.createElement("h2");
    heading.textContent = "Chat";
    const composer = document.createElement("sl-composer");
    composer.className = "chat-composer";
    composer.label = "Message";
    composer.placeholder = "Ask about this context";
    const listening = new AbortController();
    this.#listening = listening;
    composer.addEventListener(
      "send",
      (event) => {
        const { text } = (event as CustomEvent<SendDetail>).detail;
        void this.#start(id, composer, () => beginSession(id, text));
      },
      { signal: listening.signal },
    );
    const send = () => composer.send();
    bindComposerKeys(
      composer,
      { streaming: () => false, send, queue: send, interrupt: send, stop: () => {} },
      listening.signal,
    );
    const [notSent] = notSentStrip(
      { context: id },
      composer,
      (message) =>
        void sendAgain(message, () => ({ items: [] })).then((session) => this.#open(id, session)),
      listening.signal,
    );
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
    const region = document.createElement("div");
    region.className = "view-region scroll-frame";
    region.append(list, more);
    this.classList.add("fixed-rows");
    this.replaceChildren(
      contextTabs(id, "chat"),
      heading,
      notSent,
      composer,
      listed,
      status,
      region,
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
    this.#listening?.abort();
  }

  async #start(
    context: string,
    composer: HTMLElementTagNameMap["sl-composer"],
    begin: () => Promise<string | undefined>,
  ): Promise<void> {
    composer.disabled = true;
    const session = await begin();
    composer.disabled = false;
    this.#open(context, session);
    if (session !== undefined) return;
    await composer.updateComplete;
    composer.focus();
  }

  #open(context: string, session: string | undefined): void {
    if (session !== undefined) void go(sessionHref(context, session));
  }
}

function queuedEntry(
  { id, text, interrupt, to }: QueuedMessage,
  names: ReadonlyMap<string, string>,
): HTMLLIElement {
  const entry = document.createElement("li");
  entry.className = "queued-message";
  if (id !== undefined) entry.dataset.id = id;
  const said = document.createElement("span");
  said.className = "queued-text";
  said.textContent = text;
  entry.append(said);
  if (to !== undefined) {
    const sentTo = document.createElement("span");
    sentTo.className = "queued-to";
    sentTo.textContent = `To ${names.get(to) ?? to}`;
    entry.append(" ", sentTo);
  }
  if (interrupt) {
    const marked = document.createElement("span");
    marked.className = "queued-interrupt";
    marked.textContent = "Interrupt";
    entry.append(" ", marked);
  }
  return entry;
}

type Shown = Required<Thread<SessionItem>>;

const NOT_FOUND = 404;

const isOlder = (read: SessionRead, than: SessionRead | undefined): boolean =>
  than !== undefined && Date.parse(read.active_at) < Date.parse(than.active_at);

const untold = (items: readonly SessionItem[]): boolean =>
  items.some(
    (item) =>
      item.type === "subagent_result" && item.content === undefined && item.error === undefined,
  );

type Display = (shown: Shown, streaming?: boolean) => void;

type Transcript = AgentThread<SessionItem>;

const EMPTY: Shown = {
  items: [],
  turns: [],
  citations: [],
  queued: [],
  pending: [],
  subagents: [],
  threads: {},
};

const NO_TRANSCRIPT: Transcript = { items: [], citations: [] };

class AppSession extends HTMLElement {
  #read?: AbortController;
  #latest?: SessionRead;
  #listening?: AbortController;
  #unbind?: () => void;
  #thread: Shown = EMPTY;
  #named = new Set<string>();
  #agent = "";
  #transcripts = new Map<string, Transcript | undefined>();
  #targets = new Set<string>();
  #targetNames: Record<string, string> = {};
  #analyses: Record<number, SavedAnalysis> = {};
  #results = new Set<string>();
  #resultNames: Record<string, string> = {};

  connectedCallback() {
    const context = this.getAttribute("context") ?? ROOT;
    const session = this.getAttribute("session") ?? "";
    const [keep, keepHint] = glyphButton(KEEP_LABEL, bookmark, "session-keep-hint", KEEP_HINT);
    keep.classList.add("session-keep");
    keep.setAttribute("aria-pressed", "false");
    keep.hidden = true;
    const switcher = document.createElement("select");
    switcher.className = "session-agents";
    const switchLabel = document.createElement("label");
    switchLabel.className = "session-agent";
    switchLabel.append(AGENT_LABEL, switcher);
    const analysis = document.createElement("p");
    analysis.className = "agent-analysis";
    analysis.hidden = true;
    const analysisLink = document.createElement("a");
    analysis.append("Saved analysis: ", analysisLink);
    const toolbarStart = document.createElement("div");
    toolbarStart.className = "session-toolbar-start";
    toolbarStart.append(switchLabel);
    const saves = document.createElement("sl-answer-saves");
    const savesProblem = document.createElement("p");
    savesProblem.className = "session-dialog-problem";
    savesProblem.setAttribute("role", "alert");
    const [answered, answersTitle] = sessionDialog(
      "session-answers",
      ANSWERS_LABEL,
      savesProblem,
      saves,
    );
    const citations = document.createElement("sl-citations");
    citations.itemHref = (item) => itemHref(context, item);
    const [cited] = sessionDialog(
      "session-citations",
      CITATIONS_LABEL,
      citations,
      placeholder({
        view: "a chat session's lineage walk",
        fills: [
          { task: "lineage", uses: ["the lineage walk, a new element in web/src/components"] },
        ],
      }),
    );
    const [citing, citingHint] = dialogOpener(cited, CITATIONS_LABEL, quote);
    const [answering, answeringHint] = dialogOpener(answered, ANSWERS_LABEL, note);
    const toolbarActions = document.createElement("div");
    toolbarActions.className = "session-toolbar-actions";
    toolbarActions.append(analysis, citing, citingHint, answering, answeringHint, keep, keepHint);
    const toolbar = document.createElement("div");
    toolbar.className = "session-toolbar";
    toolbar.append(toolbarStart, toolbarActions);
    const thread = document.createElement("sl-chat-thread");
    thread.className = "session-thread";
    thread.verbose = true;
    const waiting = document.createElement("section");
    waiting.className = "session-queued";
    waiting.setAttribute("aria-label", "Queued messages");
    waiting.hidden = true;
    const queuedList = document.createElement("ol");
    queuedList.className = "queued-list";
    waiting.append(queuedList);
    const asking = document.createElement("section");
    asking.slot = "after";
    asking.className = "session-decisions";
    asking.hidden = true;
    asking.setAttribute("aria-labelledby", "session-decisions-title");
    const askingHeading = document.createElement("h2");
    askingHeading.id = "session-decisions-title";
    askingHeading.className = "visually-hidden";
    askingHeading.textContent = "Decisions";
    const decisions = document.createElement("sl-call-decisions");
    asking.append(askingHeading, decisions);
    thread.append(asking);
    const status = document.createElement("p");
    status.className = "session-status status-line";
    status.setAttribute("role", "status");
    const usage = document.createElement("span");
    usage.className = "session-usage";
    const bar = document.createElement("div");
    bar.className = "session-bar";
    bar.append(status, usage);
    const alert = document.createElement("p");
    alert.className = "session-problem";
    alert.setAttribute("role", "alert");
    const ended = document.createElement("p");
    ended.className = "agent-ended";
    ended.textContent = AGENT_ENDED;
    ended.hidden = true;
    const composer = document.createElement("sl-composer");
    composer.className = "session-composer";
    composer.label = "Message";
    composer.placeholder = FOLLOW_UP;
    composer.disabled = true;
    const listening = new AbortController();
    this.#listening = listening;
    const [notSent, showNotSent] = notSentStrip(
      { context, chat: session },
      composer,
      (message) => void sendAgain(message, startingFrom),
      listening.signal,
    );
    this.classList.add("fixed-rows", "session-work");
    this.replaceChildren(
      contextTabs(context, "chat"),
      toolbar,
      thread,
      bar,
      alert,
      ended,
      waiting,
      notSent,
      composer,
      cited,
      answered,
    );
    this.#thread = EMPTY;
    this.#latest = undefined;
    this.#named = new Set();
    this.#agent = queryParam(AGENT_PARAM) ?? "";
    this.#transcripts = new Map();
    this.#targets = new Set();
    this.#targetNames = {};
    this.#analyses = {};
    this.#results = new Set();
    this.#resultNames = {};
    let ready = false;
    let streaming = false;
    let generation = 0;
    let waitingAgents = new Set<string>();
    const shownAgent = (): SubAgent | undefined =>
      this.#agent === ""
        ? undefined
        : this.#thread.subagents.find(({ agent }) => agent === this.#agent);
    const sendable = () => {
      const agent = shownAgent();
      composer.disabled = !ready || (agent !== undefined && hasEnded(agent.status));
    };
    const readTranscript = (agent: string) => {
      const at = generation;
      this.#transcripts.set(agent, undefined);
      void chat(api())
        .child(context, session, agent, listening.signal)
        .then((result) => {
          if (listening.signal.aborted || at !== generation) return;
          if (!result.ok) {
            alert.textContent = problemText(result.problem);
            this.#transcripts.set(agent, NO_TRANSCRIPT);
            render();
            return;
          }
          const { turns, status: now, item_id } = result.data;
          this.#transcripts.set(agent, {
            items: threadItems(turns),
            citations: turnCitations(turns),
          });
          const subagents = this.#thread.subagents.map((held) =>
            held.agent === agent
              ? { ...held, status: now, ...(item_id !== null && { item_id }) }
              : held,
          );
          this.#thread = { ...this.#thread, subagents };
          render();
        });
    };
    const nameTargets = (subagents: readonly SubAgent[]) => {
      for (const { target } of subagents) {
        if (this.#targets.has(target)) continue;
        this.#targets.add(target);
        void contexts(api())
          .path(target, listening.signal)
          .then((result) => {
            if (listening.signal.aborted || !result.ok) return;
            const named = pathNames(result.data).join("/") || (result.data.at(-1)?.name ?? target);
            this.#targetNames = { ...this.#targetNames, [target]: named };
            showAgents();
          });
      }
    };
    const showKept = (saved: boolean) => {
      keep.hidden = false;
      keep.setAttribute("aria-pressed", String(saved));
      keep.innerHTML = saved ? bookmarkFill : bookmark;
      keepHint.textContent = saved ? UNKEEP_HINT : KEEP_HINT;
      keep.setAttribute("aria-description", keepHint.textContent);
    };
    const showAgents = () => {
      const entries: [string, string][] = [
        ["", agentOption(undefined, this.#targetNames, waitingAgents.has(""))],
        ...this.#thread.subagents.map((sub): [string, string] => [
          sub.agent,
          agentOption(sub, this.#targetNames, waitingAgents.has(sub.agent)),
        ]),
      ];
      entries.forEach(([value, text], index) => {
        const option = switcher.options[index];
        if (option?.value !== value) switcher.add(new Option(text, value), index);
        else if (option.text !== text) option.text = text;
      });
      while (switcher.options.length > entries.length) switcher.remove(entries.length);
      const shown = shownAgent()?.agent ?? "";
      if (switcher.value !== shown) switcher.value = shown;
    };
    const render = () => {
      const { items, turns, citations: cites, queued, pending, subagents, threads } = this.#thread;
      const agent = shownAgent();
      nameTargets(subagents);
      let own: Transcript = { items, citations: cites };
      if (agent !== undefined) {
        const live = threads[agent.agent];
        const read = this.#transcripts.get(agent.agent);
        if (streaming && live !== undefined) own = live;
        else {
          if (!this.#transcripts.has(agent.agent)) readTranscript(agent.agent);
          own = read ?? live ?? NO_TRANSCRIPT;
        }
      }
      const at = agent?.target ?? context;
      const href = (item: string) => itemHref(at, item);
      thread.items = linkedItems(
        shownItems(own.items, itemHref, this.#resultNames),
        own.citations,
        href,
      );
      this.#nameResults(own.items, render, listening.signal);
      saves.answers = agent === undefined ? savableAnswers(items, turns) : [];
      saves.saved = this.#analyses;
      answersTitle.autofocus = saves.answers.every(({ seq }) => seq in saves.saved);
      answering.hidden = saves.answers.length === 0;
      analysis.hidden = agent?.item_id === undefined;
      if (agent?.item_id !== undefined) {
        analysisLink.href = itemHref(agent.target, agent.item_id);
        analysisLink.textContent = agent.name;
      }
      ended.hidden = agent === undefined || !hasEnded(agent.status);
      const names = new Map(subagents.map(({ agent: id, name }) => [id, name]));
      queuedList.replaceChildren(...queued.map((message) => queuedEntry(message, names)));
      waiting.hidden = queued.length === 0;
      showNotSent(names);
      waitingAgents = this.#decide(
        context,
        session,
        agent,
        subagents,
        pending,
        streaming,
        decisions,
      );
      showAgents();
      asking.hidden =
        decisions.calls.length === 0 && decisions.waiting.length === 0 && decisions.total === 0;
      citations.itemHref = href;
      citations.citations = own.citations;
      citing.hidden = own.citations.length === 0;
      this.#name(citations, own.citations, listening.signal);
      sendable();
    };
    const display: Display = (shown, now = false) => {
      if (streaming && !now) {
        generation += 1;
        this.#transcripts = new Map();
      }
      streaming = now;
      this.#thread = shown;
      render();
    };
    navigation.addEventListener(
      "currententrychange",
      () => {
        const agent = queryParam(AGENT_PARAM) ?? "";
        if (agent === this.#agent) return;
        this.#agent = agent;
        render();
      },
      { signal: listening.signal },
    );
    switcher.addEventListener(
      "change",
      () => {
        this.#agent = switcher.value;
        setQuery({ [AGENT_PARAM]: this.#agent === "" ? undefined : this.#agent });
        render();
      },
      { signal: listening.signal },
    );
    const shared = answers();
    const stop = () => shared.abort(session);
    const opened = (saved: boolean) => {
      ready = true;
      showKept(saved);
      sendable();
    };
    const read = () => void this.#show(context, session, thread, status, alert, display, opened);
    let following = false;
    const show = () => {
      const answer = shared.answer(session);
      if (!answer) return;
      if (answer.status === "streaming") following = true;
      if (!following) return;
      this.#read?.abort();
      thread.removeAttribute("aria-busy");
      const now = answer.status === "streaming";
      ready = true;
      display(answer, now);
      composer.busy = now;
      composer.placeholder = now ? STREAMING_PLACEHOLDER : FOLLOW_UP;
      sendable();
      status.textContent = now
        ? ANSWERING
        : answer.status === "stopped" && answer.begun
          ? STOPPED
          : answer.pending.length > 0
            ? ASKING
            : "";
      alert.textContent = answer.begun ? (answer.error?.message ?? "") : "";
      if (now) this.#unbind ??= register("Escape", STOP_LABEL, stop);
      else this.#release();
    };
    chatReads.addEventListener(
      "read",
      (event) => {
        const { session: of, transcript } = (event as CustomEvent<ChatReadDetail>).detail;
        if (of !== session || isOlder(transcript, this.#latest)) return;
        this.#latest = transcript;
        if (!ready) return;
        const answer = shared.answer(session);
        if (answer?.status === "streaming") return;
        const isWhole = answer?.status === "done" || answer?.status === "asking";
        if (following && isWhole && !untold(answer.items)) return;
        this.#read?.abort();
        display(this.#shownOf(context, session, transcript));
      },
      { signal: listening.signal },
    );
    shared.addEventListener(
      "change",
      (event) => {
        if ((event as CustomEvent<AnswerChangeDetail>).detail.session === session) show();
      },
      { signal: listening.signal },
    );
    const startingFrom = (): Shown => {
      const read = [...this.#transcripts].flatMap(([agent, transcript]) =>
        transcript === undefined ? [] : [[agent, transcript] as const],
      );
      return { ...this.#thread, threads: { ...this.#thread.threads, ...Object.fromEntries(read) } };
    };
    const send = async (message: Message) => {
      alert.textContent = "";
      const to = shownAgent()?.agent;
      const sent = { ...message, ...(to !== undefined && { to }) };
      await sendMessage(context, session, sent, startingFrom());
    };
    const sendDraft = (asInterrupt: boolean) => {
      const text = composer.value;
      if (composer.disabled || text.trim() === "") return;
      composer.value = "";
      void send({ text, interrupt: asInterrupt });
    };
    composer.addEventListener(
      "send",
      (event) => {
        sendable();
        void send({ text: (event as CustomEvent<SendDetail>).detail.text, interrupt: false });
      },
      { signal: listening.signal },
    );
    composer.addEventListener("stop", stop, { signal: listening.signal });
    bindComposerKeys(
      composer,
      {
        streaming: () => shared.streaming(session),
        send: () => composer.send(),
        queue: () => sendDraft(false),
        interrupt: () => sendDraft(true),
        stop,
      },
      listening.signal,
    );
    decisions.addEventListener(
      "choose",
      (event) => {
        chooseDecision(session, event.detail.call_id, event.detail.choice);
        render();
      },
      { signal: listening.signal },
    );
    decisions.addEventListener(
      "decide",
      async () => {
        const decided = decisionsOf(this.#thread.pending, decisionDraft(session));
        if (decided === undefined) return;
        alert.textContent = "";
        decisions.busy = true;
        const refused = await sendDecisions(context, session, decided, startingFrom());
        if (listening.signal.aborted) return;
        decisions.busy = false;
        if (refused !== undefined) alert.textContent = refused;
        render();
      },
      { signal: listening.signal },
    );
    saves.addEventListener(
      "save",
      async (event) => {
        savesProblem.textContent = "";
        saves.busy = true;
        const { seq } = event.detail;
        const result = await chat(api()).saveAnswer(context, session, event.detail);
        if (listening.signal.aborted) return;
        saves.busy = false;
        if (!result.ok) {
          savesProblem.textContent = problemText(result.problem);
          return;
        }
        const { id, name } = result.data;
        this.#analyses = { ...this.#analyses, [seq]: { name, href: itemHref(context, id) } };
        render();
      },
      { signal: listening.signal },
    );
    keep.addEventListener(
      "click",
      async () => {
        const saved = keep.getAttribute("aria-pressed") !== "true";
        alert.textContent = "";
        keep.disabled = true;
        const result = await chat(api()).keep(context, session, saved);
        if (listening.signal.aborted) return;
        keep.disabled = false;
        if (!result.ok) {
          alert.textContent = problemText(result.problem);
          return;
        }
        showKept(saved);
      },
      { signal: listening.signal },
    );
    sendable();
    if (shared.streaming(session)) {
      show();
      void chat(api())
        .find(context, session, listening.signal)
        .then((result) => {
          if (listening.signal.aborted) return;
          if (result.ok) showKept(result.data.saved);
          else alert.textContent = problemText(result.problem);
        });
    } else read();
  }

  disconnectedCallback() {
    this.#read?.abort();
    this.#listening?.abort();
    this.#release();
  }

  #release(): void {
    this.#unbind?.();
    this.#unbind = undefined;
  }

  async #show(
    context: string,
    session: string,
    thread: HTMLElementTagNameMap["sl-chat-thread"],
    status: HTMLElement,
    alert: HTMLElement,
    display: Display,
    opened: (saved: boolean) => void,
  ): Promise<void> {
    const read = new AbortController();
    this.#read = read;
    thread.setAttribute("aria-busy", "true");
    status.textContent = "Reading the session…";
    const result = await readChat(context, session);
    if (read.signal.aborted) return;
    thread.removeAttribute("aria-busy");
    status.textContent = "";
    if (!result.ok) {
      alert.textContent = result.trouble.text;
      if (result.trouble.status === NOT_FOUND) unsent().lost(session);
      return;
    }
    const latest = this.#latest ?? result.data;
    const shown = this.#shownOf(context, session, latest);
    display(shown);
    if (shown.pending.length > 0) status.textContent = ASKING;
    opened(latest.saved);
  }

  #shownOf(
    context: string,
    session: string,
    { turns, pending, children, queued: waiting }: SessionRead,
  ): Shown {
    const queued = waiting.map(({ id, text, interrupt }) => ({
      id,
      text,
      interrupt,
    }));
    const asked = undecided(pending);
    const subagents = subagentsOf(children);
    const items = threadItems(turns);
    noticeDecisions(context, session, asked, subagents, items);
    return {
      items,
      turns: turnMarks(turns),
      citations: turnCitations(turns),
      queued,
      pending: asked,
      subagents,
      threads: {},
    };
  }

  #decide(
    context: string,
    session: string,
    agent: SubAgent | undefined,
    subagents: readonly SubAgent[],
    pending: readonly PendingCall[],
    streaming: boolean,
    decisions: HTMLElementTagNameMap["sl-call-decisions"],
  ): Set<string> {
    const open = streaming ? [] : pending;
    const draft = decisionDraft(session);
    const hrefOf = (id: string | undefined) => {
      const href = sessionHref(context, session);
      return id === undefined ? href : `${href}?${new URLSearchParams({ [AGENT_PARAM]: id })}`;
    };
    const agentOf = (start: string | undefined): WaitingAgent | undefined => {
      if (start === undefined) return { name: MAIN_AGENT, href: hrefOf(undefined) };
      const sub = subagents.find(({ call_id }) => call_id === start);
      return sub && { name: sub.name, href: hrefOf(sub.agent) };
    };
    const shownStart = agent?.call_id;
    const others = unchosenAgents(open, draft).filter((start) => start !== shownStart);
    decisions.calls = agentCalls(open, shownStart);
    decisions.waiting = streaming ? (agent?.waiting ?? []) : [];
    decisions.agents = agentNames(subagents);
    decisions.choices = draft;
    decisions.chosen = chosenCount(open, draft);
    decisions.total = open.length;
    decisions.elsewhere = others.length === 0 ? undefined : agentOf(others[0]);
    const waiting = new Set<string>();
    for (const { call_id } of open) {
      const start = parentCall(call_id);
      const id = start === undefined ? "" : subagents.find((sub) => sub.call_id === start)?.agent;
      if (id !== undefined) waiting.add(id);
    }
    if (streaming) {
      for (const sub of subagents) if ((sub.waiting?.length ?? 0) > 0) waiting.add(sub.agent);
    }
    return waiting;
  }

  #nameResults(shown: readonly SessionItem[], named: () => void, signal: AbortSignal): void {
    for (const item of shown) {
      if (item.type !== "subagent_result" || item.item_id === undefined) continue;
      const id = item.item_id;
      if (this.#results.has(id)) continue;
      this.#results.add(id);
      void items(api())
        .find(id, signal)
        .then((result) => {
          if (signal.aborted || !result.ok) return;
          this.#resultNames = { ...this.#resultNames, [id]: result.data.name };
          named();
        });
    }
  }

  #name(
    citations: HTMLElementTagNameMap["sl-citations"],
    cited: readonly Citation[],
    signal: AbortSignal,
  ): void {
    const ids = cited.flatMap(({ occurrences }) => occurrences.map(({ item_id }) => item_id));
    for (const id of new Set(ids)) {
      if (this.#named.has(id)) continue;
      this.#named.add(id);
      void items(api())
        .find(id, signal)
        .then((result) => {
          if (signal.aborted || !result.ok) return;
          citations.names = { ...citations.names, [id]: result.data.name };
        });
    }
  }
}

customElements.define(chatTag, AppChat);
customElements.define(sessionTag, AppSession);
