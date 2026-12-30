// The page's list of all chats, sl-chat-list, which no one context holds. There is one, for as long
// as the page lives, and it stands in one place at a time: in the side pane, in the tree's place,
// or in the view at its own address (views/chats.ts), or out of sight in the side pane; the entry
// says which (main.ts). It is moved, not drawn anew, so its words, context, pages, scroll, and
// focus stay. Where the layout doesn't keep it, each visit to its address begins a new one.
//
// A ChatSearch (sdk/chat-finder.ts) reads the chats through the sessions service
// (domains/sessions.ts), the latest active first, a page at a time, and, while words are looked
// for, the turns in which they were said, the latest first. At its own address the words looked for
// and the context that narrows the list are the address's `q` and `context`, so a reload and Back
// find them again: words replace the history's entry as they are typed, and a context adds one.
// Beside a chat the list alone has them, and the chat's address stays. A context shows by its path
// once that is read, the chats waiting for it, or by its id when it can't be read. It is chosen in
// the page's dialog chats-context, over a tree of its own.
//
// A chat pressed opens its session's view, something said the same view at its turn, and the row
// pressed in the side pane keeps the focus; New chat opens the chat view of the context that
// narrows the list, or else of the selected context, with the cursor in its field. The row of the
// chat the address names is marked. What a person changes here (chat-changes.ts) is in the list at
// once or as soon as the service answers, the rows staying meanwhile; an answer that ends or waits
// changes its chat's row where it stands. The list is read again as it comes in sight.
// See ../../docs/client.md

import { actionDialog } from "./action-dialog.ts";
import { answers } from "./answers.ts";
import { api, problemText } from "./api.ts";
import { chatChanges } from "./chat-changes.ts";
import type { ChatChange } from "./chat-changes.ts";
import "./components/chat-list.ts";
import type { FindDetail, OpenChatDetail } from "./components/chat-list.ts";
import type { TreeEventDetail } from "./components/context-tree.ts";
import { ContextTreeModel } from "./context-tree.ts";
import { TURN_PARAM, undecided } from "./domains/chat.ts";
import { pathNames } from "./domains/contexts.ts";
import { SAID_SIZE, chatRow, saidRow, sessions } from "./domains/sessions.ts";
import type { ListedSession, SaidTurn } from "./domains/sessions.ts";
import { find } from "./find.ts";
import { KeptPlace } from "./kept-place.ts";
import { go } from "./navigate.ts";
import { contextPaths, contextsService } from "./page-contexts.ts";
import { queryParam, setQuery } from "./route-query.ts";
import { ChatSearch } from "./sdk/chat-finder.ts";
import type { AnswerChangeDetail } from "./sdk/session-streams.ts";
import { ROOT } from "./selection.ts";
import { BESIDE_CLASS } from "./side-pane.ts";
import { chatReads } from "./unsent.ts";
import type { ChatReadDetail } from "./unsent.ts";
import {
  CHATS_HREF,
  CONTEXT_PARAM,
  QUERY_PARAM,
  contextHref,
  sessionHref,
  turnHref,
} from "./views/context-tabs.ts";

/** Where the list stands: `isBeside`, in the side pane, in the tree's place; `isKept`, whether the
 * layout keeps it between two visits to its address; and `selected`, the selected context's id. */
export interface ChatsStanding {
  isBeside: boolean;
  isKept: boolean;
  selected: string;
}

const TOO_LONG = 504;

const REGION = ".chat-list-region";

const CHAT_PATH = new URLPattern({ pathname: "*/contexts/:context/chat/:session" });

const isAtList = (): boolean =>
  location.pathname === new URL(CHATS_HREF, document.baseURI).pathname;

const wait = (ms: number, work: () => void): (() => void) => {
  const timer = setTimeout(work, ms);
  return () => clearTimeout(timer);
};

const makeSearch = () =>
  new ChatSearch(
    sessions(api()).all,
    (query, signal) => sessions(api()).said({ ...query, size: SAID_SIZE }, signal),
    wait,
  );

function openChat(): OpenChatDetail | undefined {
  const id = CHAT_PATH.exec(location.href)?.pathname.groups.session;
  if (!id) return undefined;
  const turn = queryParam(TURN_PARAM);
  return { id, ...(turn !== undefined && { turn: Number(turn) }) };
}

/** The page's list of all chats, in the side pane's content `pane` until a view takes it.
 * Dispatches `change` each time `href` may differ. */
export class AllChats extends EventTarget {
  readonly #pane: HTMLElement;
  readonly #dialog = actionDialog("chats-context");
  #list = document.createElement("sl-chat-list");
  #search = makeSearch();
  #standing: ChatsStanding = { isBeside: false, isKept: false, selected: ROOT };
  #view: HTMLElement | undefined;
  #shows: ((isHere: boolean) => void) | undefined;
  #isSeen = false;
  #isSought = false;
  #within: string | undefined;
  #path: string[] | undefined;
  #reading?: AbortController;
  #listening?: AbortController;
  #kept?: KeptPlace;

  constructor(pane: HTMLElement) {
    super();
    this.#pane = pane;
    this.#begin();
    this.#choosing();
    this.#follow();
  }

  /** The href of the list, relative to the base: with the words and the context it stands with, and
   * its bare address, where it starts, from that address itself, or where it isn't kept. */
  get href(): string {
    if (!this.#standing.isKept || isAtList()) return CHATS_HREF;
    const words = this.#list.words.trim();
    const query = new URLSearchParams({
      ...(words !== "" && { [QUERY_PARAM]: words }),
      ...(this.#within !== undefined && { [CONTEXT_PARAM]: this.#within }),
    }).toString();
    return query === "" ? CHATS_HREF : `${CHATS_HREF}?${query}`;
  }

  /** The list stands as `standing` says from now on. */
  stand(standing: ChatsStanding): void {
    this.#standing = standing;
    const comesInSight = this.#place();
    if (comesInSight && !isAtList()) {
      if (this.#isSought) this.#refresh();
      else this.#look("", undefined);
    }
    this.#told();
  }

  /** The view at the list's address, `view`, is drawn, and takes the list unless it stands in the
   * side pane; `shows` is told which, now and as that changes. */
  enter(view: HTMLElement, shows: (isHere: boolean) => void): void {
    this.#view = view;
    this.#shows = shows;
    if (!this.#standing.isKept && this.#isSought) this.#begin();
    this.#place();
    if (!this.#address()) this.#refresh();
    this.#told();
  }

  /** The view that `enter` was told of is about to go, and gives the list back. */
  leave(): void {
    this.#view = undefined;
    this.#shows = undefined;
    this.#place();
  }

  /** The context `id` was deleted, with the chats in it and beneath it. */
  goneContext(id: string): void {
    const { names, said } = this.#search;
    const isIn = ({ path }: Pick<ListedSession, "path">) =>
      path.some((context) => context.id === id);
    names.edit((session) => (isIn(session) ? undefined : session));
    said.edit((turn) => (isIn(turn) ? undefined : turn));
    if (this.#within === undefined || !contextPaths.isWithin(this.#within, id)) return;
    if (isAtList()) setQuery({ [CONTEXT_PARAM]: undefined });
    this.#look(this.#list.words, undefined);
    this.#told();
  }

  #told(): void {
    this.dispatchEvent(new Event("change"));
  }

  #begin(): void {
    this.#search.stop();
    this.#reading?.abort();
    this.#list.remove();
    this.#list = document.createElement("sl-chat-list");
    this.#search = makeSearch();
    this.#isSought = false;
    this.#within = undefined;
    this.#path = undefined;
    this.#listen();
    (this.#view ?? this.#pane).append(this.#list);
    void this.#keepPlace();
  }

  #place(): boolean {
    const { isBeside } = this.#standing;
    const wasSeen = this.#isSeen;
    this.#isSeen = isBeside || this.#view !== undefined;
    this.#pane.classList.toggle(BESIDE_CLASS, isBeside);
    const comesInSight = this.#isSeen && !wasSeen;
    this.#move((!isBeside && this.#view) || this.#pane, comesInSight);
    this.#shows?.(!isBeside);
    if (!this.#isSeen) this.#dialog.dialog.close();
    return comesInSight;
  }

  #move(home: HTMLElement, comesInSight: boolean): void {
    const list = this.#list;
    if (list.parentNode === home && !comesInSight) return;
    const { activeElement } = document;
    const held = list.contains(activeElement) ? (activeElement as HTMLElement) : undefined;
    if (list.parentNode !== home) {
      if ("moveBefore" in home) home.moveBefore(list, null);
      else (home as HTMLElement).append(list);
    }
    this.#kept?.keep();
    const keep = () => {
      if (document.activeElement === document.body) held?.focus({ preventScroll: true });
    };
    keep();
    if (held && held !== document.activeElement) requestAnimationFrame(keep);
  }

  async #keepPlace(): Promise<void> {
    this.#listening?.abort();
    const listening = new AbortController();
    this.#listening = listening;
    this.#kept = undefined;
    const list = this.#list;
    await list.updateComplete;
    const region = list.querySelector(REGION);
    if (listening.signal.aborted || !region) return;
    this.#kept = new KeptPlace(region, { followsEnd: false }, listening.signal);
  }

  #listen(): void {
    const list = this.#list;
    const search = this.#search;
    const { names, said } = search;
    search.addEventListener("change", () => this.#show());
    list.addEventListener("find", (event) => {
      const { words } = (event as CustomEvent<FindDetail>).detail;
      if (isAtList()) setQuery({ [QUERY_PARAM]: words || undefined });
      search.look({ words, within: this.#within });
      this.#told();
    });
    list.addEventListener("choose-context", () => this.#dialog.dialog.showModal());
    list.addEventListener("all-contexts", () => this.#narrow(undefined));
    list.addEventListener("more", () => void names.more());
    list.addEventListener("again", () => names.again());
    list.addEventListener("more-said", () => void said.more());
    list.addEventListener("again-said", () => said.again());
    list.addEventListener("open", (event) => {
      const { id, turn } = (event as CustomEvent<OpenChatDetail>).detail;
      const session = names.items.find((it) => it.id === id);
      const found = said.items.find((it) => it.session_id === id && it.seq === turn);
      if (found) void this.#open(turnHref(found.context_id, id, found.seq));
      else if (session && turn === undefined) void this.#open(sessionHref(session.context_id, id));
    });
    list.addEventListener("new-chat", () => void this.#start());
  }

  async #open(href: string): Promise<void> {
    const held = this.#standing.isBeside ? document.activeElement : null;
    try {
      await go(href).finished;
    } catch {
      return;
    }
    if (!held || !this.#standing.isBeside) return;
    if (document.activeElement?.matches("body, [autofocus]")) {
      (held as HTMLElement).focus({ preventScroll: true });
    }
  }

  async #start(): Promise<void> {
    await go(contextHref(this.#within ?? this.#standing.selected, "chat")).finished;
    document.querySelector<HTMLElement>("main sl-composer")?.focus();
  }

  #address(): boolean {
    const words = queryParam(QUERY_PARAM) ?? "";
    const within = queryParam(CONTEXT_PARAM) || undefined;
    return this.#look(words, within === ROOT ? undefined : within);
  }

  #narrow(within: string | undefined): void {
    if (isAtList()) setQuery({ [CONTEXT_PARAM]: within }, { replace: false });
    this.#look(this.#list.words, within);
    this.#told();
  }

  #look(words: string, within: string | undefined): boolean {
    const isNew = !this.#isSought || words !== this.#list.words || within !== this.#within;
    this.#isSought = true;
    this.#list.words = words;
    if (within !== this.#within) {
      this.#within = within;
      this.#path = undefined;
      this.#reading?.abort();
      if (within !== undefined) void this.#name(within);
    }
    this.#search.look({ words, within });
    this.#show();
    return isNew;
  }

  #refresh(): void {
    if (this.#within !== undefined) void this.#name(this.#within);
    this.#search.refresh();
  }

  async #name(within: string): Promise<void> {
    this.#reading?.abort();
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
    list.chosen = openChat();
  }

  #follow(): void {
    navigation.addEventListener("currententrychange", (event) => {
      this.#list.chosen = openChat();
      if (this.#view && isAtList() && event.navigationType !== "replace") this.#address();
    });
    chatChanges.addEventListener("change", (event) =>
      this.#changed((event as CustomEvent<ChatChange>).detail),
    );
    const shared = answers();
    shared.addEventListener("change", (event) => {
      const { session } = (event as CustomEvent<AnswerChangeDetail>).detail;
      const answer = shared.answer(session);
      if (!answer || (answer.status === "streaming" && answer.pending.length > 0)) return;
      this.#edit(session, { needs_decision: answer.pending.length > 0 });
    });
    chatReads.addEventListener("read", (event) => {
      const { session, transcript } = (event as CustomEvent<ChatReadDetail>).detail;
      if (shared.streaming(session)) return;
      const { name, active_at, pending } = transcript;
      this.#edit(session, { name, active_at, needs_decision: undecided(pending).length > 0 });
    });
  }

  #changed(told: ChatChange): void {
    const { names, said } = this.#search;
    if (told.change === "deleted") {
      names.edit((session) => (session.id === told.chat ? undefined : session));
      said.edit((turn) => (turn.session_id === told.chat ? undefined : turn));
    } else if (told.change === "renamed") {
      const { chat, name } = told;
      this.#edit(chat, { name });
      const renamed = (turn: SaidTurn) =>
        turn.session_id === chat && turn.name !== name ? { ...turn, name } : turn;
      said.edit(renamed);
    }
    if (this.#isSeen) this.#search.refresh();
  }

  #edit(id: string, now: Partial<ListedSession>): void {
    this.#search.names.edit((session) => {
      if (session.id !== id) return session;
      const { active_at = session.active_at } = now;
      if (Date.parse(active_at) < Date.parse(session.active_at)) return session;
      const isSame = Object.entries(now).every(
        ([name, value]) => session[name as keyof ListedSession] === value,
      );
      return isSame ? session : { ...session, ...now };
    });
  }

  #choosing(): void {
    const { dialog, form } = this.#dialog;
    const tree = find<HTMLElementTagNameMap["sl-context-tree"]>(form, "sl-context-tree");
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
      const chosen = this.#within ?? this.#standing.selected;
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
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      dialog.close();
      const within = tree.selected === ROOT ? undefined : tree.selected;
      if (within !== this.#within) this.#narrow(within);
    });
  }
}

let shared: AllChats | undefined;

/** The page's list of all chats, made on the first call, once the page is drawn and the config
 * read. */
export function allChats(): AllChats {
  return (shared ??= new AllChats(find(document, "sl-drawer .side-pane")));
}
