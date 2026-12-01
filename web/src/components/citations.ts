// The citations of a chat session's answers, Lit with a shadow root: each handle the answers cite,
// with every occurrence it stands for, the item a link the host makes. It fetches nothing; the
// host sets the citations, the names it read for the items, and how to link them.

import { css, html, LitElement, nothing, type PropertyDeclarations } from "lit";
import type { TemplateResult } from "lit";

import elements from "@standards-lab/web-foundation/baseline/elements.css" with { type: "css" };
import reset from "@standards-lab/web-foundation/baseline/reset.css" with { type: "css" };
import utilities from "@standards-lab/web-foundation/utilities.css" with { type: "css" };
import { define } from "@standards-lab/web-foundation/dom.js";

import { spanText } from "./origin-fields.ts";
import type { Citation, Occurrence } from "./origin-fields.ts";

export type { Citation, Occurrence } from "./origin-fields.ts";

/** The tag the element defines. */
export const tagName = "sl-citations";

/**
 * The handles an answer cites as an ordered list, in the order given, each entry's `data-handle`
 * its handle, and under it each occurrence: the item, the kind of the source its chunk comes from,
 * and the span. Each item shows as `names` names its id, or as the id; with `itemHref` set, each
 * is a link to the href it makes, and without, plain text. With no citations it shows nothing, and
 * the custom state `cited` is set while it shows any. Display-only: it sends no event.
 */
export class Citations extends LitElement {
  static styles = [
    reset,
    elements,
    utilities,
    css`
      :host {
        display: block;
      }

      ol,
      ul {
        margin: 0;
        padding-inline-start: var(--space-m);
      }

      .citations > li + li {
        margin-block-start: var(--space-2xs);
      }

      .handle {
        font-family: var(--font-mono);
      }

      .occurrence {
        overflow-wrap: anywhere;
      }

      .occurrence-meta {
        color: var(--fg-2);
        font-size: var(--text-s);
      }
    `,
  ];

  static properties = {
    citations: { attribute: false },
    names: { attribute: false },
    itemHref: { attribute: false },
  } satisfies PropertyDeclarations;

  /** The handles shown, each with its occurrences. */
  declare citations: readonly Citation[];
  /** What each item id shows as, its name. */
  declare names: Readonly<Record<string, string>>;
  /** The href of an item's view, relative to the document's base; unset, items show as text. */
  declare itemHref: ((item: string) => string) | undefined;

  #internals = this.attachInternals();

  constructor() {
    super();
    this.citations = [];
    this.names = {};
    this.itemHref = undefined;
  }

  #occurrence({ item_id, source, span }: Occurrence): TemplateResult {
    const name = this.names[item_id] ?? item_id;
    const href = this.itemHref?.(item_id);
    return html`<li class="occurrence" data-item=${item_id}>
      ${href === undefined ? html`<span>${name}</span>` : html`<a href=${href}>${name}</a>`}
      <span class="occurrence-meta">${source}, ${spanText(span)}</span>
    </li>`;
  }

  render() {
    if (this.citations.length === 0) return nothing;
    return html`<ol class="citations">
      ${this.citations.map(
        ({ handle, occurrences }) =>
          html`<li data-handle=${handle}>
            <span class="handle">${handle}</span>
            <ul class="occurrences">
              ${occurrences.map((occurrence) => this.#occurrence(occurrence))}
            </ul>
          </li>`,
      )}
    </ol>`;
  }

  protected updated(): void {
    if (this.citations.length > 0) this.#internals.states.add("cited");
    else this.#internals.states.delete("cited");
  }
}

define(tagName, Citations);

declare global {
  interface HTMLElementTagNameMap {
    "sl-citations": Citations;
  }
}
