// The chat views, each a context's path and tab row, the chat link current. The chat sessions view
// holds the way to the list of all chats, then the context's own chats, the latest active first, a
// page at a time, in the rows of that list without the path (sl-chat-list, `own`), the view's one
// region, read by a ChatFinder (sdk/chat-finder.ts) through the sessions service
// (domains/sessions.ts), each opening its session's view, and at its foot a composer that starts a
// session. The first message sent creates a session, sends the message through the page's answers
// (answers.ts), and opens the session's view, where its answer streams. In both views the messages
// that weren't sent, or may not have been, stand directly over the composer, whose text they never
// touch (sl-unsent-messages, unsent.ts), each to send again, to copy, or to discard: in the
// sessions view the first messages whose session was never made, and in a session's view its own.
// What is typed in a composer and not sent yet is there again when the person comes back to it, a
// session's own and one for a new session of the context (page-texts.ts), until it is sent. The
// sessions view has as well what stands where it isn't a context's tab (arrangement.css): the
// heading New chat and a line that says what to do. Each view is a column filling the main pane:
// its rows, in a frame that scrolls once there is no room for them (rowsOver), then the messages
// that weren't sent, then the composer. A session's rows, .session-work, are the path and tab row,
// then its heading, its name with what can be done with it (action-bar.ts), then a toolbar, the
// agent select at its start and a sub-agent's saved analysis at its end, then the session's turns
// in sl-chat-thread, verbose, so each tool call and its output shows, taking the rest of the
// pane's height, its frame the view's one region, which the thread follows while the reader is at
// its end and brings there for a message sent, and which keeps its end, or the line being read, as
// its room changes (kept-place.ts), the agent's calls waiting on decisions slotted after its
// items, and each sub-agent's result its line, its analysis linked under its target by the
// analysis's name once read, and its content or error as the session's read gives it, read again
// once an answer that ends holds a result with neither; under the thread the status bar,
// .session-bar, one line tall in every state, the answer's state at its start, in the status line,
// cut to the line with the whole text announced, and at its end the slot for the context's usage,
// .session-usage, empty for now; and at the view's foot the composer, which sends a message whose
// answer streams after them. The views bind a composer's keys, since sl-composer binds none: in
// either, Enter sends and Shift+Enter adds a newline, and a key pressed while an input method
// composes does neither. While a session's answer streams, the composer's control is Stop and its
// placeholder names the keys: Enter queues the composer's text as a plain message, Ctrl+Enter,
// ⌘+Enter on macOS, sends it as an interrupting one, and Escape cancels the answer. A message the
// service queues shows in the strip of queued messages, the last of the rows, an interrupting one
// marked, until the answer's `message_started` takes it into the thread; the session's read lists
// its queued messages the same way, so they show after a reload. Each `[hN]` an answer cites links
// to the view of the item of the handle's first occurrence, under the session's context. The
// heading's actions are Citations, Answers, Rename, and, apart, Delete, each of which stays and
// says why while it can't be used: Citations while the agent shown cites nothing, Answers while
// the main agent has committed no answer text or a sub-agent shows, Delete while an answer
// streams, and all of them until the session is read. Rename and Delete open the page's dialogs
// (chat-actions.ts); a rename shows at once, and a deleted session's view gives way to its
// context's chat sessions. The name is the session's as last read, or, while its first message
// goes, the beginning of that message, which will name it, or its time while it has none. Until the
// first read ends, the heading, the toolbar, the thread, and the messages that weren't sent keep
// out of sight, so nothing in sight moves as the name arrives and takes room from them. The `turn`
// query parameter, which a press on something said in the list of all chats gives, opens the main
// agent's thread at that turn in place of its end, once what stands under its items is drawn, and
// any navigation to a turn shows it, one to the turn already in the address too; a turn that the
// session doesn't hold, read again when the view was open before, and one looked for while a
// sub-agent shows, is said in the alert, the thread at its end. A message sent and another agent
// chosen drop the parameter, so a reload doesn't go back to the turn. Where the first read finds no
// session, a note stands in the place of the toolbar and the thread, over the way to the context's
// chats. Citations opens a modal dialog where sl-citations lists each handle the agent's answers
// cite with its occurrences, each item named as its read arrives and linked to its view, from the
// turns' citations once the session is read and from each committed turn's as the answer streams,
// in a frame of its own, so the dialog holds its height, over the placeholder that stands for what
// lineage adds. Following a link in either dialog closes it and navigates. The answer belongs to
// the page: a session's view that mounts while the session's answer streams shows the answer as it
// stands, and follows it, in place of reading the session. While the answer streams, the status
// line says so; the stop control, and Escape while no modal dialog or drawer is open, cancel the
// answer, the thread keeping what was committed and the messages the answer took back in the queued
// strip, which a read that comes before the service has them back leaves as it is. When the answer
// stops for a person's decisions (`interaction_required`), or the session's read lists calls with
// no decision yet, sl-waiting-calls, slotted after the thread's items, inside its frame, asks for a
// decision on each call of the agent shown, the main agent's in its thread and a sub-agent's in the
// sub-agent's: its tool, who asks, named from the sub-agents the answer started or the read lists,
// where it acts, as the paths have it that the view reads anew for each call it shows
// (call-places.ts), and its arguments. Every choice, in any agent's thread, goes into the session's
// one draft, the page's (answers.ts), so switching agents or views keeps it, and links lead to the
// other agents whose calls wait. The press on the last call without a choice sends every decision
// together, as the line over it counted them, their resumed answer streaming through the page's
// answers as a message's does. A press is taken only while every call acts where it was shown to;
// else the calls are shown anew. An approval that no longer counts as one is pressed is dropped, so
// the call stays open. After a refusal, or when no answer comes, the session is read again, the
// choices kept but the one pressed last, as they are for each call that still waits once an answer
// stops, and that call says why it is asked again; it stays so when the view is opened again. A
// call that another tab decided keeps its room until an answer streams, and says so. As the page
// comes back into sight the session and the path of each context that the calls act on are read
// again, and until they are nothing can be pressed. A message sent while calls wait is queued, and
// the status line says so. While the answer streams, a paused sub-agent's calls (`subagent_paused`)
// show in its thread as waiting, not yet decidable. The view notes the calls its read finds
// undecided, and those it finds none, to the page's notices of decisions waiting (answers.ts), and
// follows the `agent` query parameter as the location changes, as a notice's link or the link to an
// agent still waiting changes it. An answer that fails once it began shows its message in the alert
// above the composer; a message the service refuses stands among those that weren't sent. The agent
// select, a native select labelled Agent, always shown, has an option for the main agent, then one
// for each sub-agent with its name, its target's path, and its status, as the answer's events or
// the session's read give them, each agent with a decision waiting marked; its options change in
// place as events arrive, so the one chosen and focus stay. The view shows one agent's thread at a
// time, the one chosen kept in the `agent` query parameter so a reload shows it again. A
// sub-agent's thread is built from its tagged events while the session's answer streams and,
// otherwise, from its transcript, read again once the answer ends; its `[hN]` links and its
// citations point at items under its target, and its saved analysis links to its item view under
// the target, at the toolbar's end. The composer sends to the agent shown, a sub-agent's id as the
// message's `to`; while the sub-agent shown has ended, the composer is disabled and a note says so.
// A queued message sent to a sub-agent names it. Answers opens a modal dialog where sl-answer-saves
// lists each turn the main agent committed with answer text, previewed as plain text, the turns
// numbered from the session's read and from each committed turn the answer streams, and saves one
// as an analysis under the name given or the service's default, then links to the analysis's item
// view under the session's context; a refused save shows its problem in the dialog's alert. It
// opens on the first unsaved answer's name field, or on its heading once every answer is saved;
// Citations opens on its heading. Each dialog's header stays fixed over its body, which scrolls.
// Their routes set the context's id as the `context` attribute, and a session's route its id as
// `session`. They render into light DOM, as the context view does. Loaded on the first visit to
// either.
// See ../../../docs/chat.md

import "@standards-lab/web-components/chat-thread.js";
import "@standards-lab/web-components/composer.js";
import type { Problem } from "@standards-lab/web-app-sdk/api.js";
import type { SendDetail } from "@standards-lab/web-components/composer.js";
import { register } from "@standards-lab/web-foundation/keys.js";
import note from "@standards-lab/web-icons/octicon/note-16";
import pencil from "@standards-lab/web-icons/octicon/pencil-16";
import quote from "@standards-lab/web-icons/octicon/quote-16";
import trash from "@standards-lab/web-icons/octicon/trash-16";
import x from "@standards-lab/web-icons/octicon/x-16";

import {
  answers,
  chooseDecision,
  decisionDraft,
  decisionSends,
  dropDecision,
  beginSession,
  isBeforeReturn,
  isSending,
  keepChoices,
  noticeDecisions,
  sendAgain,
  sendDecisions,
  sendMessage,
  sendOutcome,
} from "../answers.ts";
import { api, problemText } from "../api.ts";
import { ChatActions, UNDER_WAY } from "../chat-actions.ts";
import "../components/answer-saves.ts";
import type { SavedAnalysis } from "../components/answer-saves.ts";
import { choicesNow, placesOf, reachOf } from "../components/call-places.ts";
import type { PathRead, Reach } from "../components/call-places.ts";
import "../components/chat-list.ts";
import type { OpenChatDetail } from "../components/chat-list.ts";
import "../components/citations.ts";
import "../components/unsent-messages.ts";
import type { Citation } from "../components/origin-fields.ts";
import { agentCalls, chosenCount, onlyDenied, threadOf } from "../components/pending-calls.ts";
import type { CallThread, PendingCall } from "../components/pending-calls.ts";
import "../components/waiting-calls.ts";
import type { ChooseDetail, OtherAgent } from "../components/waiting-calls.ts";
import {
  AGENT_PARAM,
  MAIN_AGENT,
  TURN_PARAM,
  agentOption,
  chat,
  chatName,
  linkedItems,
  hasEnded,
  openingName,
  savableAnswers,
  shownItems,
  subagentsOf,
  threadItems,
  turnCitations,
  turnMarks,
  turnSpan,
  undecided,
} from "../domains/chat.ts";
import type { Message, Session, SessionItem, Transcript as SessionRead } from "../domains/chat.ts";
import { NOWHERE, contextPaths, contextsService, goneText } from "../page-contexts.ts";
import { typedTexts } from "../page-texts.ts";
import { pathNames } from "../domains/contexts.ts";
import { items } from "../domains/items.ts";
import { chatRow, ownSessions } from "../domains/sessions.ts";
import type { ListedSession } from "../domains/sessions.ts";
import { KeptPlace } from "../kept-place.ts";
import { go } from "../navigate.ts";
import { placeholder } from "../placeholder.ts";
import { queryParam, setQuery } from "../route-query.ts";
import type { AgentThread, QueuedMessage, SubAgent, Thread, TurnMark } from "../sdk/answer.ts";
import { ChatFinder } from "../sdk/chat-finder.ts";
import type { AnswerChangeDetail } from "../sdk/session-streams.ts";
import type { Home } from "../sdk/unsent-messages.ts";
import { ROOT } from "../selection.ts";
import { chatReads, notSentAt, readChat, unsent } from "../unsent.ts";
import type { ChatReadDetail } from "../unsent.ts";
import { ActionBar } from "./action-bar.ts";
import { contextHead } from "./context-head.ts";
import {
  contextHref,
  contextTabs,
  goneNote,
  itemHref,
  nothingAt,
  sessionHref,
  wayToChats,
  whileShown,
} from "./context-tabs.ts";
import { glyphButton } from "./glyph-button.ts";

const MAC = /mac|iphone|ipad/i.test(
  (navigator as Navigator & { userAgentData?: { platform: string } }).userAgentData?.platform ??
    navigator.platform,
);

/** The chat sessions view's tag, which the router mounts. */
export const chatTag = "app-chat";

/** One chat session's view's tag, which the router mounts. */
export const sessionTag = "app-session";

/** What the heading of a view that begins a chat says. */
export const NEW_CHAT = "New chat";

/** What it says under the heading. */
export const NEW_CHAT_ASK = "Ask below about what this context holds.";

/** What a session's status line says while its answer streams. */
export const ANSWERING = "Answering…";

/** What a session's status line says once its answer has stopped before it ended. */
export const STOPPED = "The answer stopped before it ended.";

/** What a session's status line says while it waits on a person's decisions. */
export const ASKING = "The answer waits for your decisions.";

/** What the status line says then, with a message queued. */
export const QUEUED_ASKING = "Your message is queued until you decide.";

/** What the status line says once calls that waited were decided elsewhere, and none is left. */
export const NO_LONGER = "The calls no longer wait for you.";

/** What a session's view says while it shows a sub-agent that has ended. */
export const AGENT_ENDED =
  "This sub-agent has ended, so it takes no more messages: switch to the main agent to send one.";

/** What a session's view says when the turn it was to open at isn't in the session. */
export const TURN_GONE = "What you looked for is no longer in this chat. This is its end.";

/** What it says when a sub-agent shows, whose thread the turn isn't in. */
export const TURN_ELSEWHERE =
  "What you looked for is in the main agent's part of this chat: switch to the main agent to read it.";

/** What the toolbar's agent select is labelled. */
export const AGENT_LABEL = "Agent";

/** What the dialog of a session's citations is called. */
export const CITATIONS_LABEL = "Citations";

/** What the dialog of a session's answers to save is called. */
export const ANSWERS_LABEL = "Answers";

/** Why the chat's actions can't be used while its session is read. */
export const READING = "The chat is being read.";

/** Why they can't be used when its session couldn't be read. */
export const NOT_READ = "The chat couldn't be read.";

/** Why they can't be used when its session is gone. */
export const NO_CHAT = "This chat is gone.";

/** What the way from a chat that isn't there to its context's chats is called. */
export const TO_CHATS = "Open its context's chats";

/** Why Citations can't be used while the agent shown cites nothing. */
export const NOTHING_CITED = "No answer here cites anything.";

/** Why Answers can't be used while the main agent shows and no answer has ended. */
export const NO_ANSWERS = "This chat has no finished answer yet.";

/** Why Answers can't be used while a sub-agent shows. */
export const AGENT_SHOWN = "Choose the main agent to save its answers.";

/** What a session's heading says when its name couldn't be read. */
export const UNNAMED = "Chat";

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
  const [close, hint] = glyphButton("Close", x, `${id}-close-hint`);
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

const names = new Map<string, string>();

function keepTyped(
  home: Home,
  composer: HTMLElementTagNameMap["sl-composer"],
  signal: AbortSignal,
): void {
  composer.value = typedTexts.at(home);
  composer.addEventListener("input", () => typedTexts.keep(home, composer.value), { signal });
}

function rowsOver(...rows: Node[]): [HTMLElement, HTMLElement] {
  const over = document.createElement("div");
  over.className = "chat-over scroll-frame scroll-y";
  const column = document.createElement("div");
  column.className = "chat-rows fixed-rows";
  column.append(...rows);
  over.append(column);
  return [over, column];
}

type NotSent = HTMLElementTagNameMap["sl-unsent-messages"];

function notSentStrip(
  home: Home,
  composer: HTMLElementTagNameMap["sl-composer"],
  again: (id: string) => void,
  signal: AbortSignal,
): [NotSent, (names?: ReadonlyMap<string, string>) => void] {
  const strip = document.createElement("sl-unsent-messages");
  strip.className = "chat-unsent scroll-frame scroll-y";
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
  #finder?: ChatFinder<ListedSession, Problem>;
  #listening?: AbortController;

  connectedCallback() {
    const id = this.getAttribute("context") ?? ROOT;
    const heading = document.createElement("h2");
    heading.className = "visually-hidden chat-tab-title";
    heading.tabIndex = -1;
    heading.textContent = "Chat";
    const title = document.createElement("h2");
    title.className = "action-bar-name";
    title.tabIndex = -1;
    title.textContent = NEW_CHAT;
    const head = document.createElement("div");
    head.className = "action-bar chat-new";
    head.append(title);
    const ask = document.createElement("p");
    ask.textContent = NEW_CHAT_ASK;
    const region = document.createElement("div");
    region.className = "chat-new chat-new-ask";
    region.append(ask);
    const composer = document.createElement("sl-composer");
    composer.className = "chat-composer scroll-y";
    composer.label = "Message";
    composer.placeholder = "Ask about this context";
    const listening = new AbortController();
    this.#listening = listening;
    keepTyped({ context: id }, composer, listening.signal);
    composer.addEventListener(
      "send",
      (event) => {
        const { text } = (event as CustomEvent<SendDetail>).detail;
        typedTexts.clear({ context: id });
        void this.#start(id, composer, text, listening.signal);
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
        void sendAgain(message, () => ({ items: [] })).then((session) =>
          this.#open(id, session, listening.signal),
        ),
      listening.signal,
    );
    const list = document.createElement("sl-chat-list");
    list.own = true;
    list.className = "own-chats";
    const finder = new ChatFinder(ownSessions(api(), id), () => () => {});
    this.#finder = finder;
    const on = (type: string, answer: (event: Event) => void) =>
      list.addEventListener(type, answer, { signal: listening.signal });
    finder.addEventListener(
      "change",
      () => {
        const { items, state, rest, problem } = finder;
        const now = new Date();
        list.chats = items.map((session) => chatRow(session, now));
        list.state = state === "idle" ? "reading" : state;
        list.rest = rest;
        list.problem = problem ? problemText(problem) : "";
      },
      { signal: listening.signal },
    );
    on("open", (event) =>
      this.#open(id, (event as CustomEvent<OpenChatDetail>).detail.id, listening.signal),
    );
    on("more", () => void finder.more());
    on("again", () => finder.again());
    const [over] = rowsOver(
      contextHead(id, "chat", listening.signal),
      heading,
      head,
      region,
      wayToChats(),
      list,
    );
    const miss = () => {
      if (!contextPaths.isGone(id) || !list.isConnected) return;
      const gone = document.createElement("div");
      gone.className = "own-chats list-empty";
      gone.append(...nothingAt(goneText(id)));
      const isHeld = list.contains(document.activeElement);
      list.replaceWith(gone);
      region.replaceChildren(...nothingAt(goneText(id)));
      if (isHeld) [title, heading].find((it) => it.checkVisibility())?.focus();
    };
    whileShown(this, miss);
    this.classList.add("fixed-rows", "chat-view");
    this.replaceChildren(over, notSent, composer);
    finder.look({ words: "", within: id });
  }

  disconnectedCallback() {
    this.#finder?.stop();
    this.#listening?.abort();
  }

  async #start(
    context: string,
    composer: HTMLElementTagNameMap["sl-composer"],
    text: string,
    left: AbortSignal,
  ): Promise<void> {
    composer.disabled = true;
    const session = await beginSession(context, text);
    composer.disabled = false;
    if (session !== undefined) names.set(session, openingName(text));
    this.#open(context, session, left);
    if (session !== undefined) return;
    await composer.updateComplete;
    composer.focus();
  }

  #open(context: string, session: string | undefined, left: AbortSignal): void {
    if (session !== undefined && !left.aborted) void go(sessionHref(context, session));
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

const lastSeq = (turns: readonly { seq: number }[]): number => turns.at(-1)?.seq ?? 0;

const waitsAlike = (calls: readonly PendingCall[], others: readonly PendingCall[]): boolean =>
  calls.length === others.length && calls.every(({ id }) => others.some((it) => it.id === id));

const untold = (items: readonly SessionItem[]): boolean =>
  items.some(
    (item) =>
      item.type === "subagent_result" && item.content === undefined && item.error === undefined,
  );

type Display = (shown: Shown, streaming?: boolean) => void;

interface Transcript extends AgentThread<SessionItem> {
  turns?: readonly TurnMark[];
}

const READ_LASTS_MS = 10_000;

// How long waiting calls are held back for their places' paths before they first show.
const PATHS_FIRST_MS = 300;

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
  #stood: readonly PendingCall[] = [];
  #named = new Set<string>();
  #agent = "";
  #transcripts = new Map<string, Transcript | undefined>();
  #targets = new Map<string, PathRead>();
  #targetNames: Record<string, string> = {};
  #analyses: Record<number, SavedAnalysis> = {};
  #results = new Set<string>();
  #resultNames: Record<string, string> = {};

  connectedCallback() {
    const context = this.getAttribute("context") ?? ROOT;
    const session = this.getAttribute("session") ?? "";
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
    citations.className = "scroll-frame";
    citations.itemHref = (item) => itemHref(context, item);
    const [cited] = sessionDialog(
      "session-citations",
      CITATIONS_LABEL,
      citations,
      placeholder({
        view: "a chat's lineage walk",
        fills: [
          { task: "lineage", uses: ["the lineage walk, a new element in web/src/components"] },
        ],
      }),
    );
    const toolbar = document.createElement("div");
    toolbar.className = "session-toolbar";
    toolbar.append(toolbarStart, analysis);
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
    const decisions = document.createElement("sl-waiting-calls");
    asking.append(askingHeading, decisions);
    thread.append(asking);
    const status = document.createElement("p");
    status.className = "session-status status-line";
    status.setAttribute("role", "status");
    const usage = document.createElement("span");
    usage.className = "session-usage";
    const bar = document.createElement("div");
    bar.className = "session-bar";
    const reading = document.createElement("p");
    reading.className = "session-reading";
    reading.setAttribute("role", "status");
    bar.append(status, usage, reading);
    const alert = document.createElement("p");
    alert.className = "session-problem";
    alert.setAttribute("role", "alert");
    const ended = document.createElement("p");
    ended.className = "agent-ended";
    ended.textContent = AGENT_ENDED;
    ended.hidden = true;
    const composer = document.createElement("sl-composer");
    composer.className = "session-composer scroll-y";
    composer.label = "Message";
    composer.placeholder = FOLLOW_UP;
    composer.disabled = true;
    const listening = new AbortController();
    this.#listening = listening;
    keepTyped({ context, chat: session }, composer, listening.signal);
    const shared = answers();
    const actions = new ChatActions(
      context,
      session,
      {
        answering: () => shared.streaming(session),
        renamed: (renamed) => know(renamed, performance.now()),
        deleted: () => void go(contextHref(context, "chat"), "replace"),
      },
      listening.signal,
    );
    const head = new ActionBar(
      {
        id: "chat",
        label: "Chat actions",
        actions: [
          {
            id: "citations",
            word: CITATIONS_LABEL,
            glyph: quote,
            press: () => cited.showModal(),
          },
          { id: "answers", word: ANSWERS_LABEL, glyph: note, press: () => answered.showModal() },
          {
            id: "rename",
            word: "Rename",
            glyph: pencil,
            folds: true,
            press: () => {
              if (known) actions.rename(known.name);
            },
          },
          {
            id: "delete",
            word: "Delete",
            glyph: trash,
            folds: true,
            destroys: true,
            press: () => {
              if (known) actions.delete(chatName(known));
            },
          },
        ],
      },
      listening.signal,
    );
    let kept: KeptPlace | undefined;
    void thread.updateComplete.then(() => {
      const frame = thread.renderRoot.firstElementChild;
      if (listening.signal.aborted || !frame) return;
      kept = new KeptPlace(frame, { followsEnd: true }, listening.signal);
    });
    const [notSent, showNotSent] = notSentStrip(
      { context, chat: session },
      composer,
      (message) => void sendAgain(message, startingFrom),
      listening.signal,
    );
    const [over, work] = rowsOver(
      contextTabs(context, "chat"),
      head.element,
      toolbar,
      thread,
      bar,
      alert,
      ended,
      waiting,
    );
    work.classList.add("session-work");
    this.classList.add("fixed-rows", "chat-view");
    this.replaceChildren(over, notSent, composer, cited, answered);
    this.#thread = EMPTY;
    this.#stood = [];
    this.#latest = undefined;
    this.#named = new Set();
    this.#agent = queryParam(AGENT_PARAM) ?? "";
    this.#transcripts = new Map();
    this.#targets = new Map();
    this.#targetNames = {};
    this.#analyses = {};
    this.#results = new Set();
    this.#resultNames = {};
    let known: Session | undefined;
    let knownAt = 0;
    let unread = READING;
    let isNaming = false;
    let turn = queryParam(TURN_PARAM);
    let missed = "";
    let ready = false;
    let streaming = false;
    let generation = 0;
    let waitingAgents = new Set<string>();
    let looking: object | undefined;
    let following = false;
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
            turns: turnMarks(turns),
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
    const pathReads = new Map<string, AbortController>();
    const readPath = async (target: string) => {
      pathReads.get(target)?.abort();
      const reading = new AbortController();
      pathReads.set(target, reading);
      const lasts = AbortSignal.timeout(READ_LASTS_MS);
      const until = AbortSignal.any([listening.signal, reading.signal, lasts]);
      const result = await contextsService().path(target, until);
      if (listening.signal.aborted || reading.signal.aborted) return;
      this.#targets.set(target, result.ok ? "read" : "unread");
      if (!result.ok) return;
      const named = pathNames(result.data).join("/") || (result.data.at(-1)?.name ?? target);
      this.#targetNames = { ...this.#targetNames, [target]: named };
    };
    const nameTargets = (targets: readonly string[]) => {
      for (const target of targets) {
        if (this.#targets.has(target)) continue;
        this.#targets.set(target, "reading");
        void readPath(target).then(() => {
          if (!listening.signal.aborted) showCalls();
        });
      }
    };
    const showHead = () => {
      const isRunning = shared.streaming(session);
      const awaited = known === undefined || isRunning ? names.get(session) : undefined;
      const name = known?.name ?? awaited ?? (known && chatName(known));
      const isPlaced = name !== undefined || unread !== READING;
      head.element.classList.toggle("view-unplaced", !isPlaced);
      const notRead = known === undefined ? unread : undefined;
      head.show(name ?? UNNAMED, {
        citations: ready ? (citations.citations.length > 0 ? undefined : NOTHING_CITED) : unread,
        answers: ready
          ? saves.answers.length > 0
            ? undefined
            : shownAgent() === undefined
              ? NO_ANSWERS
              : AGENT_SHOWN
          : unread,
        rename: notRead,
        delete: notRead ?? (isRunning ? UNDER_WAY : undefined),
      });
    };
    const know = (read: Session, asked: number) => {
      if (asked < knownAt) return;
      knownAt = asked;
      known = read;
      if (read.name !== null) names.set(session, read.name);
      showHead();
    };
    const learnName = () => {
      const asked = performance.now();
      void chat(api())
        .find(context, session, listening.signal)
        .then((result) => {
          if (listening.signal.aborted) return;
          if (result.ok) return know(result.data, asked);
          if (known !== undefined) return;
          const isGone = result.problem.status === NOT_FOUND;
          unread = isGone ? NO_CHAT : NOT_READ;
          alert.textContent = isGone ? NO_CHAT : problemText(result.problem);
          showHead();
        });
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
    const reaches = (): Map<string, Reach> => {
      const { pending, subagents } = this.#thread;
      const calls = [
        ...pending,
        ...this.#stood,
        ...subagents.flatMap(({ waiting = [] }) => waiting),
      ];
      nameTargets(placesOf(calls, { context, agents: subagents }));
      const at = {
        context,
        agents: subagents,
        paths: contextPaths,
        readOf: (id: string) => this.#targets.get(id) ?? "reading",
      };
      return new Map(calls.map((call) => [call.id, reachOf(call, at)]));
    };
    let drawing: "waits" | "goes" | undefined;
    const waitsForPaths = (calls: readonly PendingCall[]): boolean => {
      const { subagents } = this.#thread;
      const isReading = placesOf(calls, { context, agents: subagents }).some(
        (id) => this.#targets.get(id) === "reading",
      );
      if (calls.length === 0) drawing = undefined;
      else if (!isReading || !asking.hidden) drawing = "goes";
      else if (drawing === undefined) {
        drawing = "waits";
        setTimeout(() => {
          if (listening.signal.aborted || drawing !== "waits") return;
          drawing = "goes";
          showCalls();
        }, PATHS_FIRST_MS);
      }
      return drawing === "waits";
    };
    const showCalls = () => {
      waitingAgents = this.#decide(
        context,
        session,
        shownAgent(),
        this.#thread,
        streaming,
        reaches(),
        decisions,
      );
      decisions.busy = isSending(session) || looking !== undefined;
      const { calls, waiting: held, all } = decisions;
      if (waitsForPaths([...calls, ...held, ...all])) {
        decisions.calls = [];
        decisions.waiting = [];
        decisions.all = [];
      }
      const isShown = decisions.calls.length + decisions.waiting.length + decisions.all.length > 0;
      const hadFocus = document.activeElement === decisions;
      asking.hidden = !isShown;
      if (hadFocus && !isShown)
        thread.renderRoot.querySelector<HTMLElement>(".frame")?.focus({ preventScroll: true });
      showAgents();
      void bringCall();
    };
    let brought = "";
    const bringCall = async () => {
      const ids = decisions.calls.map(({ id }) => id).join();
      const isRead = this.#agent === "" || this.#transcripts.get(this.#agent) !== undefined;
      const now = `${ids} ${isRead}`;
      if (now === brought) return;
      brought = now;
      const frame = thread.renderRoot.querySelector(".frame");
      if (ids === "" || !frame) return;
      await thread.updateComplete;
      await new Promise((drawn) => requestAnimationFrame(drawn));
      await new Promise((drawn) => requestAnimationFrame(drawn));
      const isAtEnd = frame.scrollHeight - frame.clientHeight - frame.scrollTop <= 2;
      const place = await decisions.firstOpen();
      if (!place || !isAtEnd || turn !== undefined || brought !== now) return;
      const above = frame.getBoundingClientRect().top + frame.clientTop - place.top;
      if (above <= 0) return;
      frame.scrollTop -= above;
      kept?.moved();
    };
    const isAsShown = () =>
      JSON.stringify([...reaches()]) === JSON.stringify([...decisions.reaches]);
    const render = () => {
      const { items, turns, citations: cites, queued, subagents, threads } = this.#thread;
      const agent = shownAgent();
      nameTargets(subagents.map(({ target }) => target));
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
      showCalls();
      citations.itemHref = href;
      citations.citations = own.citations;
      this.#name(citations, own.citations, listening.signal);
      sendable();
      showHead();
      const said = statusText();
      if (status.textContent !== said) status.textContent = said;
    };
    const statusText = (): string => {
      const { pending, queued } = this.#thread;
      if (streaming) return ANSWERING;
      if (pending.length > 0) return queued.length > 0 ? QUEUED_ASKING : ASKING;
      const answer = following ? shared.answer(session) : undefined;
      if (answer?.status === "stopped" && answer.begun) return STOPPED;
      return this.#stood.length > 0 ? NO_LONGER : "";
    };
    const miss = (text: string) => {
      if (alert.textContent === missed) alert.textContent = text;
      missed = text;
    };
    const toTurn = async (isOpen = false) => {
      miss("");
      if (turn === undefined) return;
      if (shownAgent() !== undefined) return miss(TURN_ELSEWHERE);
      const sought = turn;
      const isLeft = () =>
        listening.signal.aborted || turn !== sought || shownAgent() !== undefined;
      if (isOpen && turnSpan(this.#thread.turns, Number(sought)) === undefined) {
        const read = await readChat(context, session);
        if (isLeft()) return;
        if (!read.ok) {
          return miss(read.trouble.status === NOT_FOUND ? NO_CHAT : read.trouble.text);
        }
      }
      const span = turnSpan(this.#thread.turns, Number(sought));
      if (span === undefined) return miss(TURN_GONE);
      await Promise.all([decisions.updateComplete, notSent.updateComplete]);
      if (isLeft()) return;
      for (let index = span.start; index < span.end; index += 1) {
        if (thread.showItem(index)) return kept?.moved();
      }
    };
    const display: Display = (shown, now = false) => {
      if (streaming && !now) {
        generation += 1;
        this.#transcripts = new Map();
      }
      streaming = now;
      const waits = new Set(shown.pending.map(({ id }) => id));
      const stood = new Set(this.#stood.map(({ id }) => id));
      if (!now && this.#thread.pending.some(({ id }) => !waits.has(id))) {
        generation += 1;
        this.#transcripts = new Map();
      }
      this.#stood = now
        ? []
        : [...this.#stood, ...shown.pending.filter(({ id }) => !stood.has(id))];
      this.#thread = shown;
      render();
    };
    navigation.addEventListener(
      "currententrychange",
      ({ navigationType }) => {
        if (navigationType === null) return;
        const agent = queryParam(AGENT_PARAM) ?? "";
        turn = queryParam(TURN_PARAM);
        if (agent !== this.#agent) {
          this.#agent = agent;
          render();
        }
        if (ready) void toTurn(true);
      },
      { signal: listening.signal },
    );
    switcher.addEventListener(
      "change",
      () => {
        this.#agent = switcher.value;
        setQuery({
          [AGENT_PARAM]: this.#agent === "" ? undefined : this.#agent,
          [TURN_PARAM]: undefined,
        });
        render();
      },
      { signal: listening.signal },
    );
    const stop = () => shared.abort(session);
    const place = (isPlaced: boolean) => {
      for (const part of [toolbar, thread, bar, notSent]) {
        part.classList.toggle("view-unplaced", !isPlaced);
      }
      reading.textContent = isPlaced ? "" : "Reading the chat…";
    };
    const opened = (failed?: string) => {
      ready = failed === undefined;
      unread = failed ?? unread;
      place(true);
      sendable();
      showHead();
      if (ready) void toTurn();
    };
    const missing = () => {
      unsent().lost(session);
      toolbar.remove();
      thread.replaceWith(goneNote(NOWHERE, context, "chat", TO_CHATS));
      opened(NO_CHAT);
    };
    const read = () => {
      place(false);
      showHead();
      void this.#show(context, session, thread, alert, display, opened, missing);
    };
    const show = () => {
      const answer = shared.answer(session);
      if (!answer) return;
      if (answer.status === "streaming") following = true;
      if (!following) return;
      this.#read?.abort();
      thread.removeAttribute("aria-busy");
      place(true);
      const now = answer.status === "streaming";
      ready = true;
      if (!now) isNaming = false;
      else if (answer.begun && !isNaming && known?.name === null) {
        isNaming = true;
        learnName();
      }
      display(answer, now);
      composer.busy = now;
      composer.placeholder = now ? STREAMING_PLACEHOLDER : FOLLOW_UP;
      sendable();
      alert.textContent = (answer.begun && answer.error?.message) || missed;
      actions.answered();
      if (now) this.#unbind ??= register("Escape", STOP_LABEL, stop);
      else this.#release();
    };
    chatReads.addEventListener(
      "read",
      (event) => {
        const { session: of, asked, transcript } = (event as CustomEvent<ChatReadDetail>).detail;
        if (of !== session) return;
        know(transcript, asked);
        for (const [id, how] of this.#targets) if (how === "unread") this.#targets.delete(id);
        if (isOlder(transcript, this.#latest)) return;
        this.#latest = transcript;
        if (!ready) return;
        const answer = shared.answer(session);
        if (answer?.status === "streaming") return;
        if (following && answer && isBeforeReturn(transcript, answer)) return;
        const isWhole = answer?.status === "done" || answer?.status === "asking";
        const isBehind = lastSeq(transcript.turns) > lastSeq(this.#thread.turns);
        const isSame = lastSeq(transcript.turns) === lastSeq(this.#thread.turns);
        const { pending, queued } = this.#thread;
        const isMoved =
          isSame &&
          (!waitsAlike(undecided(transcript.pending), pending) ||
            transcript.queued.length !== queued.length);
        if (following && isWhole && !isBehind && !isMoved && !untold(answer.items)) return;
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
      typedTexts.clear({ context, chat: session });
      alert.textContent = missed = "";
      if (turn !== undefined) setQuery({ [TURN_PARAM]: undefined });
      const to = shownAgent()?.agent;
      if (known?.name === null && to === undefined) names.set(session, openingName(message.text));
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
    const take = ({ id, choice }: ChooseDetail): boolean => {
      const isMeant = !isSending(session) && isAsShown();
      const draft = decisionDraft(session);
      if (isMeant) {
        const now = choicesNow(decisions.all, draft, decisions.reaches, decisions.denied);
        for (const [other, { decision }] of now) {
          if (decision === undefined) dropDecision(session, other);
        }
        chooseDecision(session, id, choice);
      } else {
        chooseDecision(session, id, { always: false, ...draft.get(id), note: choice.note });
      }
      showCalls();
      return isMeant;
    };
    decisions.addEventListener("choose", (event) => void take(event.detail), {
      signal: listening.signal,
    });
    decisions.addEventListener(
      "decide",
      async ({ detail }) => {
        if (!take(detail)) return;
        alert.textContent = "";
        const { id, decisions: decided } = detail;
        const refused = await sendDecisions(context, session, decided, id, startingFrom());
        if (listening.signal.aborted) return;
        if (refused !== undefined && !this.#thread.pending.some((call) => call.id === id)) {
          alert.textContent = refused;
        }
      },
      { signal: listening.signal },
    );
    decisionSends.addEventListener(
      "change",
      (event) => {
        if ((event as CustomEvent<AnswerChangeDetail>).detail.session === session) showCalls();
      },
      { signal: listening.signal },
    );
    const lookAnew = async () => {
      if (document.visibilityState === "hidden" || !ready) return;
      const look = (looking = {});
      showCalls();
      await Promise.all([
        shared.streaming(session) ? undefined : readChat(context, session),
        ...[...this.#targets.keys()].map(readPath),
      ]);
      if (listening.signal.aborted || looking !== look) return;
      looking = undefined;
      showCalls();
    };
    document.addEventListener("visibilitychange", () => void lookAnew(), {
      signal: listening.signal,
    });
    document.addEventListener(
      "close",
      () => {
        if (decisions.reaches.size > 0 && !isAsShown()) showCalls();
      },
      { capture: true, signal: listening.signal },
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
          const isGone = result.problem.status === NOT_FOUND;
          savesProblem.textContent = isGone ? NO_CHAT : problemText(result.problem);
          return;
        }
        const { id, name } = result.data;
        this.#analyses = { ...this.#analyses, [seq]: { name, href: itemHref(context, id) } };
        render();
      },
      { signal: listening.signal },
    );
    sendable();
    if (shared.streaming(session)) {
      show();
      learnName();
      void toTurn();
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
    alert: HTMLElement,
    display: Display,
    opened: (failed?: string) => void,
    missing: () => void,
  ): Promise<void> {
    const read = new AbortController();
    this.#read = read;
    thread.setAttribute("aria-busy", "true");
    const result = await readChat(context, session);
    if (read.signal.aborted) return;
    thread.removeAttribute("aria-busy");
    if (!result.ok) {
      if (result.trouble.status === NOT_FOUND) return missing();
      alert.textContent = result.trouble.text;
      return opened(NOT_READ);
    }
    const latest = this.#latest ?? result.data;
    const shown = this.#shownOf(context, session, latest);
    display(shown);
    opened();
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
    keepChoices(session, asked);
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
    { pending, subagents }: Shown,
    streaming: boolean,
    reaches: ReadonlyMap<string, Reach>,
    decisions: HTMLElementTagNameMap["sl-waiting-calls"],
  ): Set<string> {
    const open: readonly PendingCall[] = streaming ? [] : pending;
    const draft = decisionDraft(session);
    const href = sessionHref(context, session);
    const threads = new Set(open.map((call) => threadOf(call, subagents)));
    const others = [...threads].filter((id) => id !== agent?.agent);
    const threadOfAgent = (id: string | undefined): CallThread | undefined =>
      id === undefined ? this.#thread : this.#transcripts.get(id);
    const waits = new Set(open.map(({ id }) => id));
    const outcome = sendOutcome(session);
    const denied = new Set([...onlyDenied(open, subagents, threadOfAgent), ...outcome.barred]);
    decisions.calls = agentCalls(streaming ? [] : this.#stood, agent?.agent, subagents);
    decisions.gone = new Set(this.#stood.flatMap(({ id }) => (waits.has(id) ? [] : [id])));
    decisions.denied = denied;
    decisions.again = outcome;
    decisions.waiting = streaming ? (agent?.waiting ?? []) : [];
    decisions.all = open;
    decisions.agents = subagents;
    decisions.reaches = reaches;
    decisions.choices = draft;
    const now = choicesNow(open, draft, reaches, denied);
    decisions.others = others.map((id): OtherAgent => {
      const own = agentCalls(open, id, subagents);
      return {
        name: subagents.find((sub) => sub.agent === id)?.name ?? MAIN_AGENT,
        href: id === undefined ? href : `${href}?${new URLSearchParams({ [AGENT_PARAM]: id })}`,
        chosen: chosenCount(own, now),
        total: own.length,
      };
    });
    const waiting = new Set([...threads].map((id) => id ?? ""));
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
        .find(id, AbortSignal.any([signal, AbortSignal.timeout(READ_LASTS_MS)]))
        .then((result) => {
          if (signal.aborted) return;
          citations.names = { ...citations.names, [id]: result.ok ? result.data.name : id };
        });
    }
  }
}

customElements.define(chatTag, AppChat);
customElements.define(sessionTag, AppSession);
