// The list of all chats, which no one context holds: its heading, then the list itself,
// sl-chat-list, whose head is fixed over its one region. A ChatSearch (sdk/chat-finder.ts) reads
// the chats through the sessions service (domains/sessions.ts), the latest active first, a page at
// a time, and, while words are looked for, the turns in which they were said, the latest first. The
// words looked for and the context that narrows the list are the address's `q` and
// `context`, so a reload and Back find them again: words replace the history's entry as they are
// typed, and a context adds one. A context in the address shows by its path once that is read, the
// chats waiting for it, or by its id when it can't be read. The context is chosen in a dialog of
// the view's own, over a context tree of its own. A chat pressed opens its session's view,
// something said the same view at its turn, and New chat opens the chat view of the context that
// narrows the list, or else of the selected context, which the entry sets as the `selected`
// attribute, with the cursor in its field. It renders into light DOM, as the context view does.
// Loaded on its first visit.
// See ../../../docs/chat.md

import x from "@standards-lab/web-icons/octicon/x-16";

import { api, problemText } from "../api.ts";
import "../components/chat-list.ts";
import type { FindDetail, OpenChatDetail } from "../components/chat-list.ts";
import "../components/context-tree.ts";
import type { TreeEventDetail } from "../components/context-tree.ts";
import { ContextTreeModel } from "../context-tree.ts";
import { contextPaths, contextsService } from "../page-contexts.ts";
import { pathNames } from "../domains/contexts.ts";
import { SAID_SIZE, chatRow, saidRow, sessions } from "../domains/sessions.ts";
import { go } from "../navigate.ts";
import { queryParam, setQuery } from "../route-query.ts";
import { ChatSearch } from "../sdk/chat-finder.ts";
import { ROOT } from "../selection.ts";
import { CONTEXT_PARAM, QUERY_PARAM, contextHref, sessionHref, turnHref } from "./context-tabs.ts";

/** The view's tag, which the router mounts. */
export const chatsTag = "app-chats";

const DIALOG_ID = "chats-context";

const TOO_LONG = 504;

const wait = (ms: number, work: () => void): (() => void) => {
  const timer = setTimeout(work, ms);
  return () => clearTimeout(timer);
};

class AppChats extends HTMLElement {
  #list = document.createElement("sl-chat-list");
  #dialog = document.createElement("dialog");
  #search = new ChatSearch(
    sessions(api()).all,
    (query, signal) => sessions(api()).said({ ...query, size: SAID_SIZE }, signal),
    wait,
  );
  #within: string | undefined;
  #path: string[] | undefined;
  #reading?: AbortController;
  #listening?: AbortController;

  connectedCallback() {
    this.classList.add("fixed-rows");
    const listening = new AbortController();
    this.#listening = listening;
    const { signal } = listening;
    const heading = document.createElement("h2");
    heading.className = "chats-title";
    heading.tabIndex = -1;
    heading.autofocus = true;
    heading.textContent = "All chats";
    this.#listen(signal);
    this.#choosing();
    this.replaceChildren(heading, this.#list, this.#dialog);
    const own = location.pathname;
    navigation.addEventListener(
      "currententrychange",
      (event) => {
        if (event.navigationType !== "replace" && location.pathname === own) this.#address();
      },
      { signal },
    );
    this.#address();
  }

  disconnectedCallback() {
    this.#search.stop();
    this.#reading?.abort();
    this.#listening?.abort();
  }

  #listen(signal: AbortSignal): void {
    const list = this.#list;
    const search = this.#search;
    const on = (type: string, answer: (event: Event) => void) =>
      list.addEventListener(type, answer, { signal });
    search.addEventListener("change", () => this.#show(), { signal });
    on("find", (event) => {
      const { words } = (event as CustomEvent<FindDetail>).detail;
      setQuery({ [QUERY_PARAM]: words || undefined });
      search.look({ words, within: this.#within });
    });
    on("choose-context", () => this.#dialog.showModal());
    on("all-contexts", () => this.#narrow(undefined));
    on("more", () => void search.names.more());
    on("again", () => search.names.again());
    on("more-said", () => void search.said.more());
    on("again-said", () => search.said.again());
    on("open", (event) => {
      const { id, turn } = (event as CustomEvent<OpenChatDetail>).detail;
      if (turn === undefined) {
        const chat = search.names.items.find((session) => session.id === id);
        if (chat) void go(sessionHref(chat.context_id, id));
        return;
      }
      const said = search.said.items.find((it) => it.session_id === id && it.seq === turn);
      if (said) void go(turnHref(said.context_id, id, turn));
    });
    on("new-chat", () => void this.#start());
  }

  #address(): void {
    const words = queryParam(QUERY_PARAM) ?? "";
    const within = queryParam(CONTEXT_PARAM) || undefined;
    this.#list.words = words;
    this.#look(words, within === ROOT ? undefined : within);
  }

  #narrow(within: string | undefined): void {
    setQuery({ [CONTEXT_PARAM]: within }, { replace: false });
    this.#look(this.#list.words, within);
  }

  #look(words: string, within: string | undefined): void {
    if (within !== this.#within) {
      this.#within = within;
      this.#path = undefined;
      this.#reading?.abort();
      if (within !== undefined) void this.#name(within);
    }
    this.#search.look({ words, within });
    this.#show();
  }

  async #name(within: string): Promise<void> {
    const reading = new AbortController();
    this.#reading = reading;
    const path = await contextsService().path(within, reading.signal);
    if (reading.signal.aborted) return;
    this.#path = path.ok ? pathNames(path.data) : [within];
    this.#show();
  }

  #show(): void {
    const list = this.#list;
    const { names, said, saidState } = this.#search;
    const { items, total, found, state, rest, problem } = names;
    for (const { path } of [...items, ...said.items]) contextPaths.saw(path);
    const now = new Date();
    const unnamed = this.#within !== undefined && this.#path === undefined;
    list.within = this.#within === undefined ? undefined : (this.#path ?? []);
    list.chats = items.map((session) => chatRow(session, now));
    list.total = total;
    list.found = found.words;
    list.state = unnamed || state === "idle" ? "reading" : state;
    list.rest = rest;
    list.problem = problem ? problemText(problem) : "";
    list.said = said.items.map((turn) => saidRow(turn, now));
    list.saidState = saidState;
    list.saidRest = said.rest;
    list.saidProblem = !said.problem
      ? ""
      : said.problem.status === TOO_LONG
        ? "It took too long."
        : problemText(said.problem);
  }

  async #start(): Promise<void> {
    const context = this.#within ?? this.getAttribute("selected") ?? ROOT;
    await go(contextHref(context, "chat")).finished;
    document.querySelector<HTMLElement>("main sl-composer")?.focus();
  }

  #choosing(): void {
    const dialog = this.#dialog;
    dialog.id = DIALOG_ID;
    dialog.className = "dialog-wide context-dialog";
    dialog.setAttribute("aria-labelledby", `${DIALOG_ID}-title`);
    dialog.innerHTML = `<header class="dialog-header">
        <h2 id="${DIALOG_ID}-title">Choose a context</h2>
        <button
          type="button"
          class="glyph-button"
          commandfor="${DIALOG_ID}"
          command="close"
          aria-label="Close"
          aria-description=""
          interestfor="${DIALOG_ID}-close-hint"
        >
          ${x}
          <span aria-hidden="true"><kbd>Esc</kbd></span>
        </button>
        <div id="${DIALOG_ID}-close-hint" class="glyph-hint" popover="hint" aria-hidden="true">Close</div>
      </header>
      <form>
        <div class="dialog-body">
          <p>The list shows the chats of the context you choose and of those beneath it.</p>
        </div>
        <footer class="dialog-actions">
          <button type="submit" class="button button-blue">Choose</button>
        </footer>
      </form>`;
    const tree = document.createElement("sl-context-tree");
    tree.className = "move-tree scroll-frame";
    tree.label = "Context";
    dialog.querySelector(".dialog-body")?.append(tree);
    const service = contextsService();
    let model: ContextTreeModel | undefined;
    tree.addEventListener("expand", (event) => void model?.expand(event.detail.id));
    tree.addEventListener("collapse", (event) => model?.collapse(event.detail.id));
    tree.addEventListener("more", (event) => void model?.more(event.detail.id));
    tree.addEventListener("select", (event) => {
      tree.selected = (event as CustomEvent<TreeEventDetail>).detail.id;
    });
    dialog.addEventListener("beforetoggle", (event) => {
      if (event.newState !== "open") return;
      const chosen = this.#within ?? this.getAttribute("selected") ?? ROOT;
      const opened = new ContextTreeModel(service, (nodes) => {
        tree.nodes = nodes;
      });
      model = opened;
      tree.selected = chosen;
      void opened.expand(ROOT);
      void service.path(chosen).then((path) => {
        if (path.ok && model === opened) void opened.reveal(path.data);
      });
    });
    dialog.querySelector("form")?.addEventListener("submit", (event) => {
      event.preventDefault();
      dialog.close();
      const within = tree.selected === ROOT ? undefined : tree.selected;
      if (within !== this.#within) this.#narrow(within);
    });
  }
}

customElements.define(chatsTag, AppChats);
