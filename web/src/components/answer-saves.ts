// The answers a chat session's main agent committed, Lit with a shadow root, each previewed as
// plain text and saved as an analysis under a name a person gives or the service's default, then
// linked to the analysis. It fetches nothing; the host sets the answers and the analyses saved from
// them, and saves the answer the element's `save` event names.
// See ../../../docs/chat.md

import { css, html, LitElement, nothing, type PropertyDeclarations } from "lit";
import type { PropertyValues, TemplateResult } from "lit";
import { live } from "lit/directives/live.js";
import { repeat } from "lit/directives/repeat.js";

import elements from "@standards-lab/web-foundation/baseline/elements.css" with { type: "css" };
import reset from "@standards-lab/web-foundation/baseline/reset.css" with { type: "css" };
import utilities from "@standards-lab/web-foundation/utilities.css" with { type: "css" };
import { define, emit } from "@standards-lab/web-foundation/dom.js";

import { plainText } from "./plain-text.ts";

/** The tag the element defines. */
export const tagName = "sl-answer-saves";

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
 * The answers `answers`, in order, each an entry whose `data-seq` is its turn's number: its text as
 * plain text, its Markdown's marks dropped (plainText), cut to two lines, then, once `saved` holds
 * an analysis for the turn, a link to it, and otherwise a form labelled with the turn, a name field
 * whose placeholder is the default name, and the Save as analysis button, which fires a bubbling,
 * composed `save` CustomEvent whose detail, a SaveDetail, names the turn and the name given,
 * trimmed, absent when blank. While `busy`, no answer can be saved. The names given stay until
 * their answer leaves `answers`, so a host that was refused shows them as they were. With no
 * answers it shows nothing.
 *
 * In a dialog that marks nothing `autofocus`, it focuses the first unsaved answer's name field as
 * the dialog opens.
 */
export class AnswerSaves extends LitElement {
  static styles = [
    reset,
    elements,
    utilities,
    css`
      :host {
        display: block;
      }

      ol {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-s);
        margin: 0;
        padding: 0;
        list-style: none;
      }

      .text {
        display: -webkit-box;
        margin: 0 0 var(--space-3xs);
        overflow: hidden;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
        line-clamp: 2;
        overflow-wrap: anywhere;
      }

      .turn {
        color: var(--fg-2);
        font-size: var(--text-s);
      }

      form {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2xs) var(--space-s);
        align-items: end;
      }

      label {
        display: grid;
        gap: var(--space-3xs);
        max-inline-size: 100%;
      }

      input {
        inline-size: 100%;
      }

      .saved {
        margin: 0;
        overflow-wrap: anywhere;
      }
    `,
  ];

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

  #dialog: HTMLDialogElement | null = null;

  constructor() {
    super();
    this.answers = [];
    this.saved = {};
    this.busy = false;
    this.names = new Map();
  }

  connectedCallback(): void {
    super.connectedCallback();
    this.#dialog = this.closest("dialog");
    this.#dialog?.addEventListener("toggle", this.#toggled);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#dialog?.removeEventListener("toggle", this.#toggled);
    this.#dialog = null;
  }

  #toggled = async (event: Event): Promise<void> => {
    if ((event as ToggleEvent).newState !== "open") return;
    if (this.#dialog?.querySelector("[autofocus]")) return;
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLInputElement>("input.name")?.focus();
  };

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
    const name = (this.names.get(seq) ?? "").trim();
    emit<SaveDetail>(this, "save", { seq, ...(name !== "" && { name }) });
  }

  #entry({ seq, text }: SavableAnswer): TemplateResult {
    const saved = this.saved[seq];
    return html`<li data-seq=${seq}>
      <p class="text"><span class="turn">Turn ${seq}</span> ${plainText(text)}</p>
      ${
        saved
          ? html`<p class="saved">Saved as <a href=${saved.href}>${saved.name}</a></p>`
          : html`<form aria-label=${`Save turn ${seq}'s answer`} @submit=${(event: SubmitEvent) =>
              this.#save(event, seq)}>
              <label>
                Analysis name
                <input
                  class="name"
                  placeholder=${defaultName(seq)}
                  ?disabled=${this.busy}
                  .value=${live(this.names.get(seq) ?? "")}
                  @input=${(event: Event) =>
                    this.#name(seq, (event.target as HTMLInputElement).value)}
                />
              </label>
              <button type="submit" class="save" ?disabled=${this.busy}>${SAVE_LABEL}</button>
            </form>`
      }
    </li>`;
  }

  render() {
    if (this.answers.length === 0) return nothing;
    return html`<ol>
      ${repeat(
        this.answers,
        ({ seq }) => seq,
        (answer) => this.#entry(answer),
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
