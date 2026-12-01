// The filter editor, Lit with a shadow root: a filter as a list of conditions, each a field, an
// operator its field allows, and the value the operator takes, which a person adds, edits, and
// removes. It fetches nothing; the host sets the fields, reads the filter, and marks the conditions
// a server refused.

import { css, html, LitElement, nothing, type PropertyDeclarations } from "lit";
import { live } from "lit/directives/live.js";

import elements from "@standards-lab/web-foundation/baseline/elements.css" with { type: "css" };
import reset from "@standards-lab/web-foundation/baseline/reset.css" with { type: "css" };
import utilities from "@standards-lab/web-foundation/utilities.css" with { type: "css" };
import { define } from "@standards-lab/web-foundation/dom.js";

import {
  arity,
  DUPLICATE_REASON,
  duplicates,
  entries,
  incomplete,
  INCOMPLETE_REASON,
  newDraft,
  operatorsOf,
  serialize,
  toggled,
  withField,
  withOperator,
} from "./filter-conditions.ts";
import type { Condition, Draft, FilterField, Operator } from "./filter-conditions.ts";
import { localToUTC, utcToLocal } from "./local-time.ts";

export type { Condition, Draft, FilterField, Operator, ValueList } from "./filter-conditions.ts";

/** The tag the element defines. */
export const tagName = "sl-filter-editor";

/** What a condition the host marks refused says beside it. */
export const REFUSED_LABEL = "Refused";

/**
 * A filter's conditions, labelled `label` ("Filter" by default), over `fields`: each condition a
 * row of a field select, an operator select offering only the operators the field allows (its own
 * list, or its type's: a number field has no `like`, a time field no `like` or `in`), a value
 * control, and a Remove button; then an Add condition button. It starts with one condition over the
 * first field, or, with `optional` set, with none, each condition then removable.
 *
 * The value control is absent for `null` and `notnull`. A field whose values are closed takes one
 * value from a select and `in`'s list from a checkbox for each value. Otherwise a time field takes
 * one value from a `datetime-local` field in the browser's zone, holding it as a UTC instant; a
 * number field takes one from a number field; and `in`'s list is a text field, comma-separated. A
 * text field whose values are only suggested offers them to its one value through a datalist.
 *
 * `drafts` is the conditions as edited, and `filter` the filter they send (filter-conditions.ts's
 * `serialize`). `refused` holds the indexes of the conditions a server refused: each such row is
 * marked `aria-invalid` and says "Refused", until the host clears it. With `unique` set, the filter
 * takes one value per field and operator: each condition that repeats an earlier one's field and
 * operator, `in` aside, is marked the same way and says why, and `duplicates` holds their indexes,
 * so the host sends nothing while it has any. `incomplete` holds the indexes of the conditions
 * whose operator takes a value they don't hold; `reportValidity` marks those the same way, saying
 * so, until each holds one. Each edit fires a bubbling, composed `change` at the host.
 *
 * As the dialog holding it opens, it focuses its first control, the first condition's field select
 * or else Add condition, unless the dialog marks something `autofocus` or the editor is hidden.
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

      select.field,
      select.value {
        inline-size: 14ch;
      }

      select.op {
        inline-size: 10ch;
      }

      input.value {
        min-inline-size: 0;
        inline-size: 12ch;
        flex: 1 1 8ch;
      }

      input[type="datetime-local"] {
        flex-basis: 22ch;
      }

      .values {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-3xs) var(--space-2xs);
        border: 0;
        margin: 0;
        padding: 0;
      }

      .values label {
        display: inline-flex;
        align-items: center;
        gap: var(--space-3xs);
      }
    `,
  ];

  static properties = {
    fields: { attribute: false },
    drafts: { attribute: false },
    refused: { attribute: false },
    label: { type: String },
    unique: { type: Boolean },
    optional: { type: Boolean },
    reported: { state: true },
  } satisfies PropertyDeclarations;

  declare fields: readonly FilterField[];
  declare drafts: readonly Draft[];
  declare refused: readonly number[];
  declare label: string;
  declare unique: boolean;
  declare optional: boolean;
  declare protected reported: boolean;

  #dialog: HTMLDialogElement | null = null;

  constructor() {
    super();
    this.fields = [];
    this.drafts = [];
    this.refused = [];
    this.label = "Filter";
    this.unique = false;
    this.optional = false;
    this.reported = false;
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
    if ((event as ToggleEvent).newState !== "open" || this.hidden) return;
    if (this.#dialog?.querySelector("[autofocus]")) return;
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>("select, input, button")?.focus();
  };

  /** The filter the conditions send. */
  get filter(): Condition[] {
    return serialize(this.drafts, this.fields);
  }

  /** The indexes of the conditions `unique` refuses, each repeating an earlier one's field and
   * operator; none while `unique` is unset. */
  get duplicates(): number[] {
    return this.unique ? duplicates(this.drafts) : [];
  }

  /** The indexes of the conditions whose operator takes a value they don't hold. */
  get incomplete(): number[] {
    return incomplete(this.drafts);
  }

  /** Starts over with one condition over the first field, or none when `optional` is set, none
   * refused. */
  reset(): void {
    this.load(this.optional ? [] : [newDraft(this.fields)]);
  }

  /** Starts over from `drafts`, the conditions at the indexes in `refused` marked refused, none
   * marked as needing a value. */
  load(drafts: readonly Draft[], refused: readonly number[] = []): void {
    this.drafts = drafts;
    this.refused = refused;
    this.reported = false;
  }

  /** Whether the filter can be sent, no condition repeated nor lacking its value; when it can't,
   * marks each condition lacking its value and focuses the first condition marked. */
  reportValidity(): boolean {
    this.reported = true;
    const marked = [...this.duplicates, ...this.incomplete].sort((a, b) => a - b);
    if (marked.length === 0) return true;
    void this.updateComplete.then(() => {
      const row = this.renderRoot.querySelector(`li[data-index="${marked[0]}"]`);
      const control = [".value", ".values input", "select.field"]
        .map((selector) => row?.querySelector<HTMLElement>(selector))
        .find((found) => found);
      control?.focus();
    });
    return false;
  }

  protected willUpdate(): void {
    if (this.drafts.length === 0 && this.fields.length > 0 && !this.optional) {
      this.drafts = [newDraft(this.fields)];
    }
  }

  render() {
    const repeated = this.duplicates;
    const lacking = this.reported ? this.incomplete : [];
    return html`<fieldset>
      <legend>${this.label}</legend>
      <ol>
        ${this.drafts.map((draft, index) =>
          this.#row(draft, index, repeated.includes(index), lacking.includes(index)),
        )}
      </ol>
      <button type="button" class="add" @click=${this.#add}>Add condition</button>
    </fieldset>`;
  }

  #row(draft: Draft, index: number, repeated: boolean, lacking: boolean) {
    const n = index + 1;
    const field = this.fields.find(({ name }) => name === draft.field);
    const refused = repeated || this.refused.includes(index);
    return html`<li
      data-index=${index}
      aria-invalid=${refused || lacking ? "true" : nothing}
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
          this.#edit(
            index,
            withOperator(draft, (event.target as HTMLSelectElement).value as Operator, this.fields),
          )}
      >
        ${operatorsOf(field).map(
          (op) => html`<option value=${op} ?selected=${op === draft.op}>${op}</option>`,
        )}
      </select>
      ${this.#value(draft, field, index)}
      ${refused ? html`<span class="refused">${REFUSED_LABEL}</span>` : nothing}
      ${repeated ? html`<span class="reason">${DUPLICATE_REASON}</span>` : nothing}
      ${lacking ? html`<span class="reason">${INCOMPLETE_REASON}</span>` : nothing}
      <button
        type="button"
        class="remove"
        aria-label=${`Remove condition ${n}`}
        ?disabled=${!this.optional && this.drafts.length === 1}
        @click=${() => this.#remove(index)}
      >
        Remove
      </button>
    </li>`;
  }

  #value(draft: Draft, field: FilterField | undefined, index: number) {
    const n = index + 1;
    const values = arity(draft.op);
    if (values === "none") return nothing;
    const type = field?.type ?? "text";
    const list = field?.values;
    const set = (value: string) => this.#edit(index, { ...draft, value });
    const typed = (event: Event) => (event.target as HTMLInputElement).value;
    if (list?.closed && values === "one") {
      return html`<select
        class="value"
        aria-label=${`Value, condition ${n}`}
        .value=${live(draft.value)}
        @change=${(event: Event) => set((event.target as HTMLSelectElement).value)}
      >
        ${list.options.map(
          (option) =>
            html`<option value=${option} ?selected=${option === draft.value}>${option}</option>`,
        )}
      </select>`;
    }
    if (list?.closed) {
      const chosen = entries(draft.value);
      return html`<fieldset class="values" aria-label=${`Values, condition ${n}`}>
        ${list.options.map(
          (option) =>
            html`<label
              ><input
                type="checkbox"
                value=${option}
                .checked=${live(chosen.includes(option))}
                @change=${(event: Event) =>
                  set(
                    toggled(
                      draft.value,
                      option,
                      (event.target as HTMLInputElement).checked,
                      list.options,
                    ),
                  )}
              />${option}</label
            >`,
        )}
      </fieldset>`;
    }
    if (type === "time" && values === "one") {
      return html`<input
        class="value"
        type="datetime-local"
        aria-label=${`Value, local time, condition ${n}`}
        .value=${live(utcToLocal(draft.value))}
        @input=${(event: Event) => set(localToUTC(typed(event)))}
      />`;
    }
    const suggested = list !== undefined && values === "one";
    return html`<input
        class="value"
        type=${type === "number" && values === "one" ? "number" : "text"}
        step="any"
        list=${suggested ? `values-${index}` : nothing}
        aria-label=${values === "list" ? `Values, comma-separated, condition ${n}` : `Value, condition ${n}`}
        .value=${live(draft.value)}
        @input=${(event: Event) => set(typed(event))}
      />${
        suggested
          ? html`<datalist id=${`values-${index}`}>
              ${list.options.map((option) => html`<option value=${option}></option>`)}
            </datalist>`
          : nothing
      }`;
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
