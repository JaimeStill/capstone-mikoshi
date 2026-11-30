// The filter editor, Lit with a shadow root: a query context's filter as a list of conditions, each
// a field, an operator its field's type allows, and the value the operator takes, which a person
// adds, edits, and removes. It fetches nothing; the host sets the fields, reads the filter, and
// marks the conditions a server refused.

import { css, html, LitElement, nothing, type PropertyDeclarations } from "lit";
import { live } from "lit/directives/live.js";

import elements from "@standards-lab/web-foundation/baseline/elements.css" with { type: "css" };
import reset from "@standards-lab/web-foundation/baseline/reset.css" with { type: "css" };
import utilities from "@standards-lab/web-foundation/utilities.css" with { type: "css" };
import { define } from "@standards-lab/web-foundation/dom.js";

import { arity, newDraft, operatorsFor, serialize, withField } from "./filter-conditions.ts";
import type { Condition, Draft, FilterField, Operator } from "./filter-conditions.ts";

export type { Condition, Draft, FilterField, Operator } from "./filter-conditions.ts";

/** The tag the element defines. */
export const tagName = "sl-filter-editor";

/** What a condition the host marks refused says beside it. */
export const REFUSED_LABEL = "Refused";

/**
 * A filter's conditions, labelled `label` ("Filter" by default), over `fields`: each condition a
 * row of a field select, an operator select offering only the operators the field's type allows (a
 * number field has no `like`), a value field, absent for `null` and `notnull`, a number field for a
 * number's one value and a text field, comma-separated, for `in`'s list, and a Remove button; then
 * an Add condition button. It starts with one condition over the first field.
 *
 * `drafts` is the conditions as edited, and `filter` the filter they send (filter-conditions.ts's
 * `serialize`). `refused` holds the indexes of the conditions a server refused: each such row is
 * marked `aria-invalid` and says "Refused", until the host clears it. Each edit fires a bubbling,
 * composed `change` at the host.
 */
export class FilterEditor extends LitElement {
  static styles = [
    reset,
    elements,
    utilities,
    css`
      :host {
        display: block;
      }

      fieldset {
        margin: 0;
      }

      ol {
        display: grid;
        gap: var(--space-2xs);
        margin: 0 0 var(--space-2xs);
        padding: 0;
        list-style: none;
      }

      li {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-3xs) var(--space-2xs);
        margin: 0;
      }

      li[aria-invalid="true"] {
        box-shadow: inset var(--line-m) 0 0 var(--color-danger, var(--red));
        padding-inline-start: var(--space-2xs);
      }

      .number {
        color: var(--fg-2);
        font-size: var(--text-s);
      }

      .refused {
        color: var(--color-danger, var(--red));
        font-size: var(--text-s);
      }

      input {
        min-inline-size: 0;
        inline-size: 12ch;
        flex: 1 1 8ch;
      }
    `,
  ];

  static properties = {
    fields: { attribute: false },
    drafts: { attribute: false },
    refused: { attribute: false },
    label: { type: String },
  } satisfies PropertyDeclarations;

  declare fields: readonly FilterField[];
  declare drafts: readonly Draft[];
  declare refused: readonly number[];
  declare label: string;

  constructor() {
    super();
    this.fields = [];
    this.drafts = [];
    this.refused = [];
    this.label = "Filter";
  }

  /** The filter the conditions send. */
  get filter(): Condition[] {
    return serialize(this.drafts, this.fields);
  }

  /** Starts over with one condition over the first field, none refused. */
  reset(): void {
    this.drafts = [newDraft(this.fields)];
    this.refused = [];
  }

  protected willUpdate(): void {
    if (this.drafts.length === 0 && this.fields.length > 0) this.drafts = [newDraft(this.fields)];
  }

  render() {
    return html`<fieldset>
      <legend>${this.label}</legend>
      <ol>
        ${this.drafts.map((draft, index) => this.#row(draft, index))}
      </ol>
      <button type="button" class="add" @click=${this.#add}>Add condition</button>
    </fieldset>`;
  }

  #row(draft: Draft, index: number) {
    const n = index + 1;
    const type = this.fields.find(({ name }) => name === draft.field)?.type ?? "text";
    const refused = this.refused.includes(index);
    const values = arity(draft.op);
    return html`<li
      data-index=${index}
      aria-invalid=${refused ? "true" : nothing}
      aria-label=${`Condition ${n}`}
    >
      <span class="number" aria-hidden="true">${n}.</span>
      <select
        class="field"
        aria-label=${`Field, condition ${n}`}
        .value=${live(draft.field)}
        @change=${(event: Event) =>
          this.#edit(
            index,
            withField(draft, (event.target as HTMLSelectElement).value, this.fields),
          )}
      >
        ${this.fields.map(
          ({ name }) =>
            html`<option value=${name} ?selected=${name === draft.field}>${name}</option>`,
        )}
      </select>
      <select
        class="op"
        aria-label=${`Operator, condition ${n}`}
        .value=${live(draft.op)}
        @change=${(event: Event) =>
          this.#edit(index, {
            ...draft,
            op: (event.target as HTMLSelectElement).value as Operator,
          })}
      >
        ${operatorsFor(type).map(
          (op) => html`<option value=${op} ?selected=${op === draft.op}>${op}</option>`,
        )}
      </select>
      ${
        values === "none"
          ? nothing
          : html`<input
              class="value"
              type=${type === "number" && values === "one" ? "number" : "text"}
              step="any"
              aria-label=${values === "list" ? `Values, comma-separated, condition ${n}` : `Value, condition ${n}`}
              .value=${live(draft.value)}
              @input=${(event: Event) =>
                this.#edit(index, { ...draft, value: (event.target as HTMLInputElement).value })}
            />`
      }
      ${refused ? html`<span class="refused">${REFUSED_LABEL}</span>` : nothing}
      <button
        type="button"
        class="remove"
        aria-label=${`Remove condition ${n}`}
        ?disabled=${this.drafts.length === 1}
        @click=${() => this.#remove(index)}
      >
        Remove
      </button>
    </li>`;
  }

  #edit(index: number, draft: Draft): void {
    this.drafts = this.drafts.map((at, i) => (i === index ? draft : at));
    this.#changed();
  }

  #add = (): void => {
    this.drafts = [...this.drafts, newDraft(this.fields)];
    this.#changed();
  };

  #remove(index: number): void {
    this.drafts = this.drafts.filter((_, i) => i !== index);
    this.refused = this.refused.filter((i) => i !== index).map((i) => (i > index ? i - 1 : i));
    this.#changed();
  }

  #changed(): void {
    this.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  }
}

define(tagName, FilterEditor);

declare global {
  interface HTMLElementTagNameMap {
    "sl-filter-editor": FilterEditor;
  }
}
