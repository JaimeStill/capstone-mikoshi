// The analysis origin, Lit with a shadow root: what produced an analysis's content, as a list of
// its fields, each context and item it names a link the host makes. It fetches nothing; the host
// sets the origin, the labels it read for the ids, and how to link them.

import { css, html, LitElement, nothing, type PropertyDeclarations } from "lit";
import type { TemplateResult } from "lit";

import elements from "@standards-lab/web-foundation/baseline/elements.css" with { type: "css" };
import reset from "@standards-lab/web-foundation/baseline/reset.css" with { type: "css" };
import utilities from "@standards-lab/web-foundation/utilities.css" with { type: "css" };
import { define } from "@standards-lab/web-foundation/dom.js";
import { formatDateTime } from "@standards-lab/web-foundation/format.js";

import { CodeLines } from "./code-lines.ts";
import { chunkText, KIND_LABELS, originKind, spanText } from "./origin-fields.ts";
import type { Approval, Citation, Origin, OriginKind } from "./origin-fields.ts";

export type {
  Approval,
  ChunkKey,
  Citation,
  Occurrence,
  Origin,
  OriginKind,
  Span,
} from "./origin-fields.ts";

/** The tag the element defines. */
export const tagName = "sl-analysis-origin";

/** What a bound analysis with no approval says in its place. */
export const NO_APPROVAL = "None: a stored rule allowed the call.";

/** What an origin that cites nothing says in place of its citations. */
export const NO_CITATIONS = "None.";

/** How the host links the ids an origin names: `context`, the href of a context's view, and
 * `item`, the href of an item's view, each relative to the document's base. */
export interface OriginLinks {
  context(id: string): string;
  item(id: string): string;
}

/**
 * An analysis's origin as a description list, one field a row, each row's `data-field` its name:
 * `kind`, a saved answer, an extraction, or a bound analysis; `context`, and a bound analysis's
 * `target-context`; `session`, a saved answer's `turn`, and a bound analysis's `subagent-session`;
 * `model`; a saved answer's `messages`; an extraction's or a bound analysis's `instruction`; an
 * extraction's `schema`, as indented JSON, whose long lines wrap, or while the root's
 * `data-code-lines` is `scroll` stay whole and scroll sideways in the schema's own box; the
 * `system-prompt`, collapsed, where the origin keeps one; a bound analysis's `approval`, or that a
 * stored rule allowed it; the analysis it `continues`, when it resumed one; and the `citations`,
 * each handle with its occurrences: the cited item, the source's kind, the chunk's key, and the
 * span.
 *
 * Each context and item shows as `labels` names its id, or as the id; with `links` set, each is a
 * link to the href `links` makes, and without, plain text. The custom state of the origin's kind,
 * `saved-answer`, `extraction`, or `bound-analysis`, is set while it shows one. Display-only: it
 * sends no event.
 */
export class AnalysisOrigin extends LitElement {
  static styles = [
    reset,
    elements,
    utilities,
    css`
      :host {
        display: block;
        container-type: inline-size;
      }

      dl {
        display: grid;
        grid-template-columns: max-content minmax(0, 1fr);
        gap: var(--space-2xs) var(--space-s);
        margin: 0;
      }

      .field {
        display: contents;
      }

      dt {
        color: var(--fg-2);
      }

      dd {
        margin: 0;
        overflow-wrap: anywhere;
      }

      @container (width < 32rem) {
        dl {
          grid-template-columns: minmax(0, 1fr);
          row-gap: 0;
        }

        dd {
          margin-block-end: var(--space-2xs);
        }
      }

      ol,
      ul {
        margin: 0;
        padding-inline-start: var(--space-m);
      }

      .text {
        margin: 0;
        white-space: pre-wrap;
      }

      pre {
        margin: 0;
      }

      details > summary {
        cursor: pointer;
      }

      .citations > li + li {
        margin-block-start: var(--space-2xs);
      }

      .handle {
        font-family: var(--font-mono);
      }

      .occurrence-meta {
        color: var(--fg-2);
        font-size: var(--text-s);
      }
    `,
  ];

  static properties = {
    origin: { attribute: false },
    labels: { attribute: false },
    links: { attribute: false },
  } satisfies PropertyDeclarations;

  /** The origin shown; nothing shows while it is unset. */
  declare origin: Origin | undefined;
  /** What each context or item id shows as, as a context's path or an item's name. */
  declare labels: Readonly<Record<string, string>>;
  /** How each context and item links; unset, they show as text. */
  declare links: OriginLinks | undefined;

  #internals = this.attachInternals();

  constructor() {
    super();
    new CodeLines(this);
    this.origin = undefined;
    this.labels = {};
    this.links = undefined;
  }

  #named(id: string, href: string | undefined): TemplateResult {
    const label = this.labels[id] ?? id;
    return href === undefined ? html`<span>${label}</span>` : html`<a href=${href}>${label}</a>`;
  }

  #context(id: string): TemplateResult {
    return this.#named(id, this.links?.context(id));
  }

  #item(id: string): TemplateResult {
    return this.#named(id, this.links?.item(id));
  }

  #row(field: string, label: string, value: unknown): TemplateResult {
    return html`<div class="field" data-field=${field}><dt>${label}</dt><dd>${value}</dd></div>`;
  }

  #approval(approval: Approval | undefined): unknown {
    if (!approval) return NO_APPROVAL;
    const { decision_id, decided_at, request_id } = approval;
    return html`Approved
      <time datetime=${decided_at}>${formatDateTime(new Date(decided_at))}</time>, decision
      <code>${decision_id}</code>${
        request_id ? html`, request <code>${request_id}</code>` : nothing
      }`;
  }

  #citations(citations: readonly Citation[]): unknown {
    if (citations.length === 0) return NO_CITATIONS;
    return html`<ol class="citations">
      ${citations.map(
        ({ handle, occurrences }) =>
          html`<li>
            <span class="handle">${handle}</span>
            <ul class="occurrences">
              ${occurrences.map(
                ({ item_id, source, chunk, span }) =>
                  html`<li>
                    ${this.#item(item_id)}
                    <span class="occurrence-meta"
                      >${source}, ${chunkText(chunk)}, ${spanText(span)}</span
                    >
                  </li>`,
              )}
            </ul>
          </li>`,
      )}
    </ol>`;
  }

  render() {
    const origin = this.origin;
    if (!origin) return nothing;
    const kind = originKind(origin);
    const has = <T>(value: T | null | undefined): value is T =>
      value !== undefined && value !== null;
    return html`<dl>
      ${this.#row("kind", "Kind", KIND_LABELS[kind])}
      ${this.#row("context", "Context", this.#context(origin.context_id))}
      ${
        origin.target_context_id
          ? this.#row("target-context", "Target context", this.#context(origin.target_context_id))
          : nothing
      }
      ${this.#row("session", "Session", html`<code>${origin.session_id}</code>`)}
      ${has(origin.turn_seq) ? this.#row("turn", "Turn", String(origin.turn_seq)) : nothing}
      ${
        origin.subagent_session_id
          ? this.#row(
              "subagent-session",
              "Sub-agent session",
              html`<code>${origin.subagent_session_id}</code>`,
            )
          : nothing
      }
      ${this.#row("model", "Model", html`<code>${origin.model}</code>`)}
      ${
        has(origin.messages)
          ? this.#row(
              "messages",
              "Messages",
              html`<ol class="messages">
              ${origin.messages.map((message) => html`<li><p class="text">${message}</p></li>`)}
            </ol>`,
            )
          : nothing
      }
      ${
        has(origin.instruction)
          ? this.#row("instruction", "Instruction", html`<p class="text">${origin.instruction}</p>`)
          : nothing
      }
      ${
        has(origin.schema)
          ? this.#row(
              "schema",
              "Schema",
              html`<pre class="code-lines" tabindex="0"><code>${JSON.stringify(origin.schema, null, 2)}</code></pre>`,
            )
          : nothing
      }
      ${
        has(origin.system_prompt)
          ? this.#row(
              "system-prompt",
              "System prompt",
              html`<details>
              <summary>Show the system prompt</summary>
              <pre class="text">${origin.system_prompt}</pre>
            </details>`,
            )
          : nothing
      }
      ${
        kind === "bound-analysis"
          ? this.#row("approval", "Approval", this.#approval(origin.approval))
          : nothing
      }
      ${
        origin.continues
          ? this.#row("continues", "Continues", this.#item(origin.continues))
          : nothing
      }
      ${this.#row("citations", "Citations", this.#citations(origin.citations))}
    </dl>`;
  }

  protected updated(): void {
    const shown = this.origin ? originKind(this.origin) : undefined;
    for (const kind of Object.keys(KIND_LABELS) as OriginKind[]) {
      if (kind === shown) this.#internals.states.add(kind);
      else this.#internals.states.delete(kind);
    }
  }
}

define(tagName, AnalysisOrigin);

declare global {
  interface HTMLElementTagNameMap {
    "sl-analysis-origin": AnalysisOrigin;
  }
}
