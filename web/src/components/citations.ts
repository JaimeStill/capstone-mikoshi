// The citations of a chat session's answers, Lit, drawn into the page's own tree rather than a
// shadow root, so its rows are web-components' row, whose sheet, row.css, the page links: each
// handle the answers cite, a row for every occurrence it stands for, which opens the item. The
// page's sheet lays out the rest, by the classes that start with citations. It fetches nothing;
// the host sets the citations, the names it read for the items, and how to link them.
// See ../../../docs/chat.md

import { html, LitElement, nothing, type PropertyDeclarations } from "lit";
import type { TemplateResult } from "lit";

import { define } from "@standards-lab/web-foundation/dom.js";

import { spanText } from "./origin-fields.ts";
import type { Citation, Occurrence } from "./origin-fields.ts";
import { RowKeys } from "./row-keys.ts";

export type { Citation, Occurrence } from "./origin-fields.ts";

/** The tag the element defines. */
export const tagName = "sl-citations";

/** What the element says while it waits for the names of the items cited. */
export const READING = "Reading the names of what is cited…";

/**
 * The occurrences of the handles an answer cites, in the order given, each a row whose
 * `data-handle` is its handle and `data-item` its item: the item's name, as `names` has it by the
 * item's id, the handle after it, and beneath, the kind of the source its chunk comes from, and the
 * span. With `itemHref` set a row is a link to the href it makes, the rows one stop of Tab, and
 * without, plain text. Until an item's name comes, READING stands in its row's place and in that of
 * the rows after it, so a name that comes moves none in sight. With no citations it shows nothing,
 * and the custom state `cited` is set while it holds any. It sends no event.
 */
export class Citations extends LitElement {
  static properties = {
    citations: { attribute: false },
    names: { attribute: false },
    itemHref: { attribute: false },
  } satisfies PropertyDeclarations;

  /** The handles shown, each with its occurrences. */
  declare citations: readonly Citation[];
  /** What each item id shows as: its name, or the id itself for one that couldn't be read. */
  declare names: Readonly<Record<string, string>>;
  /** The href of an item's view, relative to the document's base; unset, items show as text. */
  declare itemHref: ((item: string) => string) | undefined;

  #internals = this.attachInternals();

  constructor() {
    super();
    this.citations = [];
    this.names = {};
    this.itemHref = undefined;
    new RowKeys(this);
  }

  protected createRenderRoot(): HTMLElement {
    return this;
  }

  #row(handle: string, { item_id, source, span }: Occurrence, at: number): TemplateResult {
    const href = this.itemHref?.(item_id);
    const words = html`<span class="row-words"
      ><span class="row-name">${this.names[item_id]}</span>
      <span class="row-status">${handle}</span>
      <span class="row-quiet"
        ><span class="row-part">${source}</span> <span class="row-part">${spanText(span)}</span></span
      ></span
    >`;
    return html`<li class="row" data-handle=${handle} data-item=${item_id}>
      ${
        href === undefined
          ? html`<div class="row-main">${words}</div>`
          : html`<a class="row-main" data-key=${at} href=${href}>${words}</a>`
      }
    </li>`;
  }

  render() {
    if (this.citations.length === 0) return nothing;
    const all = this.citations.flatMap(({ handle, occurrences }) =>
      occurrences.map((occurrence) => ({ handle, occurrence })),
    );
    const unnamed = all.findIndex(({ occurrence }) => !(occurrence.item_id in this.names));
    const named = unnamed === -1 ? all : all.slice(0, unnamed);
    return html`<p class="visually-hidden" role="status">${unnamed === -1 ? nothing : READING}</p>
      <ol class="list-bare" aria-label="Citations">
        ${named.map(({ handle, occurrence }, at) => this.#row(handle, occurrence, at))}
      </ol>
      ${
        unnamed === -1
          ? nothing
          : html`<p class="citations-reading">
              <span class="citations-dot motion-pulse"></span>${READING}
            </p>`
      }`;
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
