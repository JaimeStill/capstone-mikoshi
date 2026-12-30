// The list of all chats with the field that finds one, Lit, drawn into the page's own tree rather
// than a shadow root: its rows are web-components' row, whose sheet, row.css, a page links to give
// a list of its own the same row, and this layer imports no sheet of web-components. The page's
// sheet lays out the rest, by the classes that start with chat-list. It fetches nothing and knows
// no page or address: it takes the chats, the words, and the context it shows, and tells what was
// pressed, so a view or a side pane can hold it.
// See ../../../docs/client.md

import { html, LitElement, nothing, type PropertyDeclarations } from "lit";
import type { TemplateResult } from "lit";
import { live } from "lit/directives/live.js";
import { repeat } from "lit/directives/repeat.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import plus from "@standards-lab/web-icons/octicon/plus-16";
import x from "@standards-lab/web-icons/octicon/x-16";
import { define, emit } from "@standards-lab/web-foundation/dom.js";

import type { ChatRow } from "./chat-row.ts";
import "./context-path.ts";

/** The tag the element defines. */
export const tagName = "sl-chat-list";

/** Where the chats' first page stands. */
export type ChatListState = "reading" | "ready" | "failed";

/** Where the page after the chats shown stands. */
export type ChatListRest = "none" | "more" | "reading" | "failed";

/** `find`'s detail: the words the field holds. */
export interface FindDetail {
  words: string;
}

/** `open`'s detail: the id of the chat that was pressed. */
export interface OpenChatDetail {
  id: string;
}

/** The most characters the field takes, the service's own limit. */
export const WORDS_LENGTH = 200;

/** What marks a chat in which a decision waits. */
export const WAITING = "Waiting for you";

const ROWS = "button.row-main";

/**
 * The list of all chats. Over the rows, the field that finds one by its name and its context,
 * holding `words`; New chat; and the context that narrows the list, `within`, its path of names
 * below the root, or all contexts while it is undefined, with a button beside it that goes back to
 * all. While `within` is empty, the path still being read, it says so there and keeps its region
 * out of sight, so that a path of many lines moves nothing in sight. Then its one region: `chats`
 * in the order given, each its name, WAITING where a decision waits, its context's path, and when
 * it was last active, and under them More chats while `rest` says that more follow. While `state`
 * is `reading` it says so, and once `failed` it says why, by `problem`, and offers to try again;
 * `ready` with no chats, it says what was looked for, by `found`, the words that `chats` answers,
 * and offers the next step. `total` is how many were found, which it announces while words or a
 * context narrow the list.
 *
 * It fires, each bubbling and composed: `find`, a FindDetail, as the field changes; `open`, an
 * OpenChatDetail, for a chat pressed; `choose-context`, to choose what narrows the list;
 * `all-contexts`, to narrow it no more; `new-chat`; `more`, for the next page; and `again`, after a
 * failure.
 *
 * The rows are one stop in the Tab order. The down arrow goes from the field to the first row, the
 * arrows, Home, and End between the rows, and the up arrow from the first row back to the field,
 * where Enter opens the first chat found and Escape clears the words. Where the control pressed
 * goes away, the focus goes to the field, and after More chats to the first chat added.
 */
export class ChatList extends LitElement {
  static properties = {
    chats: { attribute: false },
    total: { attribute: false },
    words: { attribute: false },
    found: { attribute: false },
    within: { attribute: false },
    state: { attribute: false },
    rest: { attribute: false },
    problem: { attribute: false },
    _stop: { state: true },
  } satisfies PropertyDeclarations;

  declare chats: readonly ChatRow[];
  declare total: number | undefined;
  declare words: string;
  declare found: string;
  declare within: readonly string[] | undefined;
  declare state: ChatListState;
  declare rest: ChatListRest;
  declare problem: string;
  declare _stop: string | undefined;

  #added: number | undefined;

  constructor() {
    super();
    this.chats = [];
    this.total = undefined;
    this.words = "";
    this.found = "";
    this.within = undefined;
    this.state = "reading";
    this.rest = "none";
    this.problem = "";
    this._stop = undefined;
  }

  protected createRenderRoot(): HTMLElement {
    return this;
  }

  /** Puts the cursor in the field. */
  focus(options?: FocusOptions): void {
    this.querySelector<HTMLInputElement>(".chat-list-find > input")?.focus(options);
  }

  render() {
    return html`
      <div class="chat-list-head">
        <div class="chat-list-field">
          <div class="chat-list-find">
            <input
              type="search"
              aria-label="Find a chat by its name or its context"
              placeholder="Name or context"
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
      </div>
      <p class="visually-hidden" role="status">${this.#said()}</p>
      <div class="chat-list-region scroll-frame${this.#unplaced ? " chat-list-unplaced" : ""}">
        ${this.#content()}
      </div>
    `;
  }

  protected updated(): void {
    const from = this.#added;
    if (from === undefined || this.rest === "reading") return;
    this.#added = undefined;
    const held = document.activeElement;
    const added = this.#rows()[from];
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

  #said(): string {
    if (this.state === "reading") return "Reading the chats…";
    if (this.state === "failed" || (this.found === "" && this.within === undefined)) return "";
    const count = this.total ?? this.chats.length;
    if (count === 0) return "No chats found";
    return count === 1 ? "1 chat found" : `${count} chats found`;
  }

  #content(): TemplateResult {
    if (this.state === "reading") {
      return html`<p class="chat-list-waiting">
        <span class="chat-list-dot motion-pulse"></span>Reading the chats…
      </p>`;
    }
    if (this.state === "failed") {
      return html`<div class="chat-list-failure" role="alert">
        <p><strong>Couldn't read the chats.</strong> ${this.problem}</p>
        ${this.#next("Try again", () => emit(this, "again", undefined))}
        ${this.within === undefined ? nothing : this.#next("Look in all contexts", this.#everywhere)}
      </div>`;
    }
    if (this.chats.length === 0) return this.#empty();
    const stop = this.chats.some(({ id }) => id === this._stop) ? this._stop : this.chats[0]?.id;
    return html`<section>
      <ul class="list-bare" aria-label="Chats" @keydown=${this.#inRows} @focusin=${this.#stopped}>
        ${repeat(
          this.chats,
          ({ id }) => id,
          (chat) => this.#row(chat, chat.id === stop),
        )}
      </ul>
      ${this.rest === "none" ? nothing : this.#more()}
    </section>`;
  }

  #row({ id, name, waits, path, active, when }: ChatRow, stop: boolean): TemplateResult {
    return html`<li class="row">
      <button
        type="button"
        class="row-main"
        data-chat=${id}
        tabindex=${stop ? 0 : -1}
        @click=${() => this.#open(id)}
      >
        <span class="row-words"
          ><span class="row-name">${name}</span>${
            waits
              ? html` <span class="row-status row-status-incomplete">${WAITING}</span>`
              : nothing
          }
          <span class="row-quiet"
            ><span class="row-part"><sl-context-path .names=${path}></sl-context-path></span
            ><span class="row-part"><time datetime=${active}>${when}</time></span></span
          ></span
        >
      </button>
    </li>`;
  }

  #more(): TemplateResult {
    const reading = this.rest === "reading";
    return html`<button
        type="button"
        class="button chat-list-more"
        aria-disabled=${reading ? "true" : nothing}
        @click=${() => {
          if (reading) return;
          this.#added = this.chats.length;
          emit(this, "more", undefined);
        }}
      >
        ${reading ? "Reading more chats…" : "More chats"}
      </button>
      ${
        this.rest === "failed"
          ? html`<p class="chat-list-problem" role="alert">
            <strong>Couldn't read more chats.</strong> ${this.problem} Press More chats to try again.
          </p>`
          : nothing
      }`;
  }

  #empty(): TemplateResult {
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

  #open(id: string): void {
    emit<OpenChatDetail>(this, "open", { id });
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
      if (answers && this.chats[0]) this.#open(this.chats[0].id);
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
    if (to < 0) this.focus();
    else rows[to]?.focus();
  };

  #stopped = (event: FocusEvent): void => {
    this._stop = (event.target as Element).closest<HTMLElement>(ROWS)?.dataset.chat ?? this._stop;
  };
}

define(tagName, ChatList);

declare global {
  interface HTMLElementTagNameMap {
    "sl-chat-list": ChatList;
  }
}
