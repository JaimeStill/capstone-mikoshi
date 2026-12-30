// The list of all chats with the field that finds one, or one context's own chats alone, Lit, drawn
// into the page's own tree rather than a shadow root: its rows are web-components' row, whose
// sheet, row.css, a page links to give a list of its own the same row, and this layer imports no
// sheet of web-components. The page's sheet lays out the rest, by the classes that start with
// chat-list. It fetches nothing and knows no page or address: it takes the chats, the words, and
// the context it shows, and tells what was pressed, so a view or a side pane can hold it.
// See ../../../docs/client.md

import { html, LitElement, nothing, type PropertyDeclarations } from "lit";
import type { TemplateResult } from "lit";
import { live } from "lit/directives/live.js";
import { repeat } from "lit/directives/repeat.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import plus from "@standards-lab/web-icons/octicon/plus-16";
import x from "@standards-lab/web-icons/octicon/x-16";
import { define, emit } from "@standards-lab/web-foundation/dom.js";

import type { ChatRow, SaidRow } from "./chat-row.ts";
import "./context-path.ts";

/** The tag the element defines. */
export const tagName = "sl-chat-list";

/** Where the chats' first page stands. */
export type ChatListState = "reading" | "ready" | "failed";

/** Where the search of what was said stands: `none` while there is none, and `short` for words too
 * short for it. */
export type ChatListSaid = "none" | "short" | "reading" | "ready" | "failed";

/** Where the page after the rows shown stands. */
export type ChatListRest = "none" | "more" | "reading" | "failed";

/** `find`'s detail: the words the field holds. */
export interface FindDetail {
  words: string;
}

/** `open`'s detail: the id of the chat that was pressed, and for something said the number of the
 * turn that holds it. */
export interface OpenChatDetail {
  id: string;
  turn?: number;
}

/** The most characters the field takes, the service's own limit. */
export const WORDS_LENGTH = 200;

/** What marks a chat in which a decision waits. */
export const WAITING = "Waiting for you";

/** Who said a passage, as a row names them. */
export const SPEAKERS = { user: "User", assistant: "Assistant" } as const;

type Half = "chats" | "said";

const ROWS = "button.row-main";

const keyOf = (id: string, turn?: number): string => (turn === undefined ? id : `${id} ${turn}`);

/**
 * The list of all chats. Over the rows, the field that finds one by its name, its context, and what
 * was said in it, holding `words`; New chat; and the context that narrows the list, `within`, its
 * path of names below the root, or all contexts while it is undefined, with a button beside it that
 * goes back to all. While `within` is empty, the path still being read, it says so there and keeps
 * its region out of sight, so that a path of many lines moves nothing in sight. Then its one
 * region: `chats` in the order given, each its name, WAITING where a decision waits, its context's
 * path, and when it was last active, and under them More chats while `rest` says that more follow.
 * While `state` is `reading` it says so, and once `failed` it says why, by `problem`, and offers to
 * try again; `ready` with no chats, it says what was looked for, by `found`, the words that `chats`
 * answers, and offers the next step. `total` is how many were found, which it announces while words
 * or a context narrow the list.
 *
 * While `chats` answers words, they stand under a heading, and what was said beneath, under
 * another, as `saidState` says: `none`, with no such part; `short`, that a word takes two letters;
 * `reading`; `failed`, why, by `saidProblem`, with a way to try again, the chats staying; or
 * `ready`, `said` in the order given, each its chat's name, its context's path, when it was said,
 * and who said the passage, and under them More messages and answers while `saidRest` says that
 * more follow. Nothing found by either, it says so once.
 *
 * `chosen` is the chat that is open, by its id, and the turn it was opened at, if any: the row of
 * the chat, and of what was said in that turn, is marked, which moves nothing.
 *
 * With `own` it is a context's own chats: the rows alone, without the field and all over them, and
 * without the path, which would be the same in each.
 *
 * It fires, each bubbling and composed: `find`, a FindDetail, as the field changes; `open`, an
 * OpenChatDetail, for a row pressed; `choose-context`, to choose what narrows the list;
 * `all-contexts`, to narrow it no more; `new-chat`; `more`, for the next page; `again`, after a
 * failure; and `more-said` and `again-said`, the same for what was said.
 *
 * The rows of both parts are one stop in the Tab order. The down arrow goes from the field to the
 * first row, the arrows, Home, and End between the rows, and the up arrow from the first row back
 * to the field, where Enter opens the first row found and Escape clears the words. Where the
 * control pressed goes away, the focus goes to the field, or to the rows' region without one, and
 * after a page more to the first row added. A row pressed takes the focus, and keeps it as the rows
 * change, or, once it is gone, gives it to the field.
 */
export class ChatList extends LitElement {
  static properties = {
    own: { type: Boolean },
    chats: { attribute: false },
    total: { attribute: false },
    words: { attribute: false },
    found: { attribute: false },
    within: { attribute: false },
    state: { attribute: false },
    rest: { attribute: false },
    problem: { attribute: false },
    said: { attribute: false },
    saidState: { attribute: false },
    saidRest: { attribute: false },
    saidProblem: { attribute: false },
    chosen: { attribute: false },
    _stop: { state: true },
  } satisfies PropertyDeclarations;

  declare own: boolean;
  declare chats: readonly ChatRow[];
  declare total: number | undefined;
  declare words: string;
  declare found: string;
  declare within: readonly string[] | undefined;
  declare state: ChatListState;
  declare rest: ChatListRest;
  declare problem: string;
  declare said: readonly SaidRow[];
  declare saidState: ChatListSaid;
  declare saidRest: ChatListRest;
  declare saidProblem: string;
  declare chosen: OpenChatDetail | undefined;
  declare _stop: string | undefined;

  #added: { half: Half; from: number } | undefined;
  #held: string | undefined;

  constructor() {
    super();
    this.own = false;
    this.chats = [];
    this.total = undefined;
    this.words = "";
    this.found = "";
    this.within = undefined;
    this.state = "reading";
    this.rest = "none";
    this.problem = "";
    this.said = [];
    this.saidState = "none";
    this.saidRest = "none";
    this.saidProblem = "";
    this.chosen = undefined;
    this._stop = undefined;
  }

  protected createRenderRoot(): HTMLElement {
    return this;
  }

  /** Puts the cursor in the field, or without one the focus on the rows' region. */
  focus(options?: FocusOptions): void {
    const target = this.own ? ".chat-list-region" : ".chat-list-find > input";
    this.querySelector<HTMLElement>(target)?.focus(options);
  }

  render() {
    return html`
      ${this.own ? nothing : this.#head()}
      <p class="visually-hidden" role="status">${this.#told()}</p>
      <div
        class="chat-list-region scroll-frame scroll-y${this.#unplaced ? " chat-list-unplaced" : ""}"
        tabindex=${this.own ? -1 : nothing}
        @keydown=${this.#inRows}
        @focusin=${this.#stopped}
      >
        ${this.#content()}
      </div>
    `;
  }

  #head(): TemplateResult {
    return html`<div class="chat-list-head">
        <div class="chat-list-field">
          <div class="chat-list-find">
            <input
              type="search"
              aria-label="Find a chat by its name, its context, or words from a message or an answer"
              placeholder="Name, context or words"
              autocomplete="off"
              spellcheck="false"
              maxlength=${WORDS_LENGTH}
              .value=${live(this.words)}
              @input=${this.#typed}
              @keydown=${this.#inField}
            />
            ${
              this.words === ""
                ? nothing
                : this.#cross("chat-list-clear", "Clear the words", () => this.#find(""))
            }
          </div>
          <button
            type="button"
            class="button button-blue chat-list-new"
            aria-label="New chat"
            @click=${() => emit(this, "new-chat", undefined)}
          >
            ${unsafeHTML(plus)}<span>New chat</span>
          </button>
        </div>
        <div class="chat-list-within">
          <button
            type="button"
            class="chat-list-context"
            aria-haspopup="dialog"
            @click=${() => emit(this, "choose-context", undefined)}
          >
            ${this.#place()}
          </button>
          ${
            this.within === undefined
              ? nothing
              : this.#cross("chat-list-everywhere", "Look in all contexts", this.#everywhere)
          }
        </div>
      </div>`;
  }

  protected willUpdate(): void {
    const { activeElement } = document;
    const isHeld = this.contains(activeElement) && activeElement?.matches(ROWS);
    this.#held = isHeld ? (activeElement as HTMLElement).dataset.key : undefined;
  }

  protected updated(): void {
    if (this.#held !== undefined && document.activeElement === document.body) {
      const row = this.#rows().find(({ dataset }) => dataset.key === this.#held);
      (row ?? this).focus({ preventScroll: true });
    }
    if (this.#added === undefined) return;
    const { half, from } = this.#added;
    if ((half === "chats" ? this.rest : this.saidRest) === "reading") return;
    this.#added = undefined;
    const held = document.activeElement;
    const added = this.querySelectorAll<HTMLButtonElement>(`[data-half="${half}"] ${ROWS}`)[from];
    if (added && (held === document.body || held?.matches(".chat-list-more"))) {
      added.focus({ preventScroll: true });
    }
  }

  #rows(): HTMLButtonElement[] {
    return [...this.querySelectorAll<HTMLButtonElement>(ROWS)];
  }

  get #unplaced(): boolean {
    return this.within?.length === 0;
  }

  #place(): TemplateResult | string {
    if (this.within === undefined) return "In all contexts";
    if (this.#unplaced) return "Reading the context…";
    return html`In <sl-context-path .names=${this.within}></sl-context-path>`;
  }

  #cross(name: string, label: string, press: () => void): TemplateResult {
    return html`<button
        type="button"
        class="glyph-button ${name}"
        aria-label=${label}
        aria-description=""
        interestfor="${name}-hint"
        @click=${() => {
          press();
          this.focus();
        }}
      >
        ${unsafeHTML(x)}
      </button>
      <div id="${name}-hint" class="glyph-hint" popover="hint" aria-hidden="true">${label}</div>`;
  }

  #told(): string {
    if (this.state === "reading") return "Reading the chats…";
    if (this.state === "failed" || (this.found === "" && this.within === undefined)) return "";
    const count = this.total ?? this.chats.length;
    const isSaid = this.saidState === "ready" && this.said.length > 0;
    if (count === 0 && this.saidState === "ready" && !isSaid) return "No chats found";
    const chats = `${count === 0 ? "No" : count} ${count === 1 ? "chat" : "chats"} found`;
    if (this.saidState === "none") return chats;
    return `${chats} by name or context${isSaid ? ", and more in messages and answers" : ""}`;
  }

  #content(): TemplateResult {
    if (this.found === "" || this.state === "reading") return this.#listed();
    const { found, chats, said, saidState } = this;
    const isSearched = saidState !== "none";
    const isBare = saidState === "ready" && said.length === 0;
    if (this.state === "ready" && chats.length === 0 && (!isSearched || isBare)) {
      return this.#empty();
    }
    const isNameless = this.state === "ready" && chats.length === 0;
    return html`<section>
        <h3>Names and contexts</h3>
        ${
          isNameless
            ? html`<p class="chat-list-line">No name or context has “${found}”.</p>`
            : this.#listed()
        }
      </section>
      ${
        isSearched
          ? html`<section>
            <h3>Messages and answers</h3>
            ${this.#saying()}
          </section>`
          : nothing
      }`;
  }

  #waiting(what: string): TemplateResult {
    return html`<p class="chat-list-waiting">
      <span class="chat-list-dot motion-pulse"></span>${what}
    </p>`;
  }

  #listed(): TemplateResult {
    if (this.state === "reading") return this.#waiting("Reading the chats…");
    if (this.state === "failed") {
      return html`<div class="chat-list-failure" role="alert">
        <p><strong>Couldn't read the chats.</strong> ${this.problem}</p>
        ${this.#next("Try again", () => emit(this, "again", undefined))}
        ${this.within === undefined ? nothing : this.#next("Look in all contexts", this.#everywhere)}
      </div>`;
    }
    if (this.chats.length === 0) return this.#empty();
    const stop = this.#stop;
    return html`<ul
        class="list-bare"
        data-half="chats"
        aria-label=${this.own ? "Chats of this context" : "Chats"}
      >
        ${repeat(
          this.chats,
          ({ id }) => id,
          (chat) => this.#row(chat, chat.id === stop),
        )}
      </ul>
      ${this.#more("chats", "more chats", this.rest, this.problem)}`;
  }

  #saying(): TemplateResult {
    const { found, said, saidState } = this;
    if (saidState === "short") {
      return html`<p class="chat-list-line">Type two letters of a word to look here too.</p>`;
    }
    if (saidState === "reading") return this.#waiting("Searching messages and answers…");
    if (saidState === "failed") {
      return html`<div class="chat-list-failure" role="alert">
        <p><strong>Couldn't search messages and answers.</strong> ${this.saidProblem}</p>
        ${this.#next("Try again", () => emit(this, "again-said", undefined))}
      </div>`;
    }
    if (said.length === 0)
      return html`<p class="chat-list-line">No message or answer has “${found}”.</p>`;
    const stop = this.#stop;
    return html`<ul class="list-bare" data-half="said" aria-label="Messages and answers">
        ${repeat(
          said,
          ({ id, turn }) => keyOf(id, turn),
          (row) => this.#saidRow(row, keyOf(row.id, row.turn) === stop),
        )}
      </ul>
      ${this.#more("said", "more messages and answers", this.saidRest, this.saidProblem)}`;
  }

  get #stop(): string | undefined {
    const said = this.found !== "" && this.saidState === "ready" ? this.said : [];
    const keys = [
      ...(this.state === "ready" ? this.chats.map(({ id }) => keyOf(id)) : []),
      ...said.map(({ id, turn }) => keyOf(id, turn)),
    ];
    return this._stop !== undefined && keys.includes(this._stop) ? this._stop : keys[0];
  }

  #row({ id, name, waits, path, active, when }: ChatRow, stop: boolean): TemplateResult {
    const isChosen = this.chosen?.id === id;
    return html`<li class="row${isChosen ? " row-selected" : ""}">
      <button
        type="button"
        class="row-main"
        data-key=${keyOf(id)}
        tabindex=${stop ? 0 : -1}
        aria-current=${isChosen ? "true" : nothing}
        @click=${(event: Event) => this.#open(event, { id })}
      >
        <span class="row-words"
          ><span class="row-name">${name}</span>${
            waits
              ? html` <span class="row-status row-status-incomplete">${WAITING}</span>`
              : nothing
          }
          <span class="row-quiet"
            >${this.own ? nothing : this.#pathOf(path)}<span class="row-part"
              ><time datetime=${active}>${when}</time></span
            ></span
          ></span
        >
      </button>
    </li>`;
  }

  #saidRow(
    { id, turn, name, path, at, when, role, passage }: SaidRow,
    stop: boolean,
  ): TemplateResult {
    const isChosen = this.chosen?.id === id && this.chosen.turn === turn;
    return html`<li class="row${isChosen ? " row-selected" : ""}">
      <button
        type="button"
        class="row-main"
        data-key=${keyOf(id, turn)}
        tabindex=${stop ? 0 : -1}
        aria-current=${isChosen ? "true" : nothing}
        @click=${(event: Event) => this.#open(event, { id, turn })}
      >
        <span class="row-words"
          ><span class="row-name">${name}</span>
          <span class="row-quiet"
            >${this.#pathOf(path)}<span class="row-part"><time datetime=${at}>${when}</time></span>
          </span>
          <span class="chat-list-passage"
            ><span class="chat-list-speaker">${SPEAKERS[role]}:</span> ${passage}</span
          ></span
        >
      </button>
    </li>`;
  }

  #pathOf(path: readonly string[]): TemplateResult {
    return html`<span class="row-part"
      ><sl-context-path .names=${path}></sl-context-path
    ></span>`;
  }

  #more(
    half: Half,
    what: string,
    rest: ChatListRest,
    problem: string,
  ): TemplateResult | typeof nothing {
    if (rest === "none") return nothing;
    const reading = rest === "reading";
    const label = `M${what.slice(1)}`;
    return html`<button
        type="button"
        class="button chat-list-more"
        aria-disabled=${reading ? "true" : nothing}
        @click=${() => {
          if (reading) return;
          this.#added = { half, from: this[half].length };
          emit(this, half === "chats" ? "more" : "more-said", undefined);
        }}
      >
        ${reading ? `Reading ${what}…` : label}
      </button>
      ${
        rest === "failed"
          ? html`<p class="chat-list-problem" role="alert">
            <strong>Couldn't read ${what}.</strong> ${problem} Press ${label} to try again.
          </p>`
          : nothing
      }`;
  }

  #empty(): TemplateResult {
    if (this.own) {
      return html`<div class="chat-list-empty">
        <p>No chats in this context yet. Ask below about what it holds.</p>
      </div>`;
    }
    const { found, within } = this;
    const place = within && html`<sl-context-path .names=${within}></sl-context-path>`;
    const says =
      found !== ""
        ? html`No chats found for “${found}”${place ? html` in ${place}` : nothing}.`
        : place
          ? html`There are no chats in ${place}, nor beneath it.`
          : "No chats yet. Start a new chat to ask about what a context holds.";
    return html`<div class="chat-list-empty">
      <p>${says}</p>
      ${within ? this.#next("Look in all contexts", this.#everywhere) : nothing}
      ${found === "" ? nothing : this.#next("Clear the words", () => this.#find(""))}
    </div>`;
  }

  #next(word: string, press: () => void): TemplateResult {
    return html`<button
      type="button"
      class="button"
      @click=${() => {
        press();
        this.focus();
      }}
    >
      ${word}
    </button>`;
  }

  #open(event: Event, detail: OpenChatDetail): void {
    (event.currentTarget as HTMLElement).focus({ preventScroll: true });
    emit<OpenChatDetail>(this, "open", detail);
  }

  #find(words: string): void {
    this.words = words;
    emit<FindDetail>(this, "find", { words });
  }

  #everywhere = (): void => {
    emit(this, "all-contexts", undefined);
  };

  #typed = (event: Event): void => {
    this.#find((event.target as HTMLInputElement).value);
  };

  #inField = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    if (event.key === "Escape" && this.words !== "") {
      event.preventDefault();
      this.#find("");
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      this.#rows()[0]?.focus();
    } else if (event.key === "Enter" && this.words.trim() !== "") {
      const answers = this.found === this.words.trim().split(/\s+/).join(" ");
      if (answers) this.#rows()[0]?.click();
    }
  };

  #inRows = (event: KeyboardEvent): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const rows = this.#rows();
    const at = rows.indexOf((event.target as Element).closest<HTMLButtonElement>(ROWS)!);
    if (at === -1) return;
    const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: rows.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    if (to >= 0) rows[to]?.focus();
    else if (!this.own) this.focus();
  };

  #stopped = (event: FocusEvent): void => {
    this._stop = (event.target as Element).closest<HTMLElement>(ROWS)?.dataset.key ?? this._stop;
  };
}

define(tagName, ChatList);

declare global {
  interface HTMLElementTagNameMap {
    "sl-chat-list": ChatList;
  }
}
