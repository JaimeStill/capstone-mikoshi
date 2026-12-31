// The answers a chat session's main agent committed, Lit, drawn into the page's own tree rather
// than a shadow root, so its rows are web-components' row, whose sheet, row.css, the page links:
// each previewed as plain text and saved as an analysis under a name a person gives or the
// service's default, then linked to the analysis. The page's sheet lays out the rest, by the
// classes that start with answer. It fetches nothing; the host sets the answers and the analyses
// saved from them, and saves the answer the element's `save` event names.
// See ../../../docs/chat.md

import { html, LitElement, nothing, type PropertyDeclarations } from "lit";
import type { PropertyValues, TemplateResult } from "lit";
import { live } from "lit/directives/live.js";
import { repeat } from "lit/directives/repeat.js";

import { define, emit } from "@standards-lab/web-foundation/dom.js";

import { plainText } from "./plain-text.ts";

/** The tag the element defines. */
export const tagName = "sl-answer-saves";

/** What marks an answer saved as an analysis. */
export const SAVED = "Saved";

/** What the button that saves an answer says. */
export const SAVE_LABEL = "Save as analysis";

/** A committed answer that can be saved: its turn's number and its text, as Markdown. */
export interface SavableAnswer {
  seq: number;
  text: string;
}

/** An analysis saved from an answer: its name and the href of its view. */
export interface SavedAnalysis {
  name: string;
  href: string;
}

/** `save`'s detail: the turn whose answer to save, and the name given, absent for the service's
 * default. */
export interface SaveDetail {
  seq: number;
  name?: string;
}

/** The name the service gives the analysis of turn `seq`'s answer when none is given. */
export const defaultName = (seq: number): string => `answer-${seq}.md`;

/**
 * The answers `answers`, in order, each a row whose `data-seq` is its turn's number: the turn,
 * SAVED after it once `saved` holds an analysis for it, its text beneath as plain text, its
 * Markdown's marks dropped (plainText), cut to two lines, and under that a form labelled with the
 * turn, a name field whose placeholder is the default name, and the Save as analysis button, which
 * fires a bubbling, composed `save` CustomEvent whose detail, a SaveDetail, names the turn and the
 * name given, trimmed, absent when blank. Once saved, a link to the analysis stands in the form's
 * room, so nothing moves. While `busy`, no answer can be saved. The names given stay until their
 * answer leaves `answers`, so a host that was refused shows them as they were. With no answers it
 * shows nothing.
 *
 * No row opens anything, so what each holds is a stop of Tab. The first unsaved answer's name field
 * is marked `autofocus`, so a dialog that marks nothing before it opens there. A save that had the
 * focus gives it to the link, or, refused, back to what was pressed.
 */
export class AnswerSaves extends LitElement {
  static properties = {
    answers: { attribute: false },
    saved: { attribute: false },
    busy: { type: Boolean, reflect: true },
    names: { state: true },
  } satisfies PropertyDeclarations;

  /** The answers that can be saved, oldest first. */
  declare answers: readonly SavableAnswer[];
  /** The analyses saved, by the number of the turn whose answer each holds. */
  declare saved: Readonly<Record<number, SavedAnalysis>>;
  /** Whether an answer is being saved, which holds every form. */
  declare busy: boolean;
  declare protected names: ReadonlyMap<number, string>;

  #pressed: { seq: number; from: HTMLElement } | undefined;

  constructor() {
    super();
    this.answers = [];
    this.saved = {};
    this.busy = false;
    this.names = new Map();
  }

  protected createRenderRoot(): HTMLElement {
    return this;
  }

  protected willUpdate(changed: PropertyValues<this>): void {
    if (!changed.has("answers")) return;
    const seqs = new Set(this.answers.map(({ seq }) => seq));
    this.names = new Map([...this.names].filter(([seq]) => seqs.has(seq)));
  }

  #name(seq: number, name: string): void {
    this.names = new Map(this.names).set(seq, name);
  }

  #save(event: SubmitEvent, seq: number): void {
    event.preventDefault();
    if (this.busy) return;
    const { activeElement } = document;
    const form = event.currentTarget as HTMLElement;
    this.#pressed =
      activeElement instanceof HTMLElement && form.contains(activeElement)
        ? { seq, from: activeElement }
        : undefined;
    const name = (this.names.get(seq) ?? "").trim();
    emit<SaveDetail>(this, "save", { seq, ...(name !== "" && { name }) });
  }

  protected updated(): void {
    if (this.busy || this.#pressed === undefined) return;
    const { seq, from } = this.#pressed;
    this.#pressed = undefined;
    const { activeElement } = document;
    if (activeElement !== document.body && activeElement !== from) return;
    if (this.saved[seq]) this.querySelector<HTMLElement>(`[data-seq="${seq}"] a`)?.focus();
    else from.focus();
  }

  #entry({ seq, text }: SavableAnswer, isFirst: boolean): TemplateResult {
    const saved = this.saved[seq];
    return html`<li class="row" data-seq=${seq}>
      <div class="row-main">
        <span class="row-words"
          ><span class="row-name">Turn ${seq}</span>${
            saved ? html` <span class="row-status row-status-complete">${SAVED}</span>` : nothing
          }<span class="answer-text">${plainText(text)}</span></span
        >
      </div>
      <div class="row-under">
        <div class="answer-save alternatives">
          <form
            aria-label=${`Save turn ${seq}'s answer`}
            aria-hidden=${saved ? "true" : nothing}
            @submit=${(event: SubmitEvent) => this.#save(event, seq)}
          >
            <label>
              Analysis name
              <input
                class="answer-name"
                placeholder=${defaultName(seq)}
                ?autofocus=${isFirst}
                ?disabled=${this.busy}
                .value=${live(this.names.get(seq) ?? "")}
                @input=${(event: Event) => this.#name(seq, (event.target as HTMLInputElement).value)}
              />
            </label>
            <button type="submit" ?disabled=${this.busy}>${SAVE_LABEL}</button>
          </form>
          ${saved ? html`<p class="answer-saved"><a href=${saved.href}>${saved.name}</a></p>` : nothing}
        </div>
      </div>
    </li>`;
  }

  render() {
    if (this.answers.length === 0) return nothing;
    const first = this.answers.find(({ seq }) => !this.saved[seq])?.seq;
    return html`<ol class="list-bare">
      ${repeat(
        this.answers,
        ({ seq }) => seq,
        (answer) => this.#entry(answer, answer.seq === first),
      )}
    </ol>`;
  }
}

define(tagName, AnswerSaves);

declare global {
  interface HTMLElementTagNameMap {
    "sl-answer-saves": AnswerSaves;
  }
  interface HTMLElementEventMap {
    save: CustomEvent<SaveDetail>;
  }
}
