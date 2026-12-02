// A context's tool rules, Lit with a shadow root: its own rules, in the order they were added, each
// with a Remove button, then, read-only, the rules it inherits, under each ancestor's path, nearest
// first. It fetches nothing; the host sets the rules, the tools, and the paths of the contexts the
// rules' keys name, and removes the rule a Remove's event names.
// See ../../../docs/chat.md

import { css, html, LitElement, nothing, type PropertyDeclarations } from "lit";
import type { TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import trash from "@standards-lab/web-icons/octicon/trash-16";
import elements from "@standards-lab/web-foundation/baseline/elements.css" with { type: "css" };
import reset from "@standards-lab/web-foundation/baseline/reset.css" with { type: "css" };
import glyph from "@standards-lab/web-foundation/glyph-button.css" with { type: "css" };
import utilities from "@standards-lab/web-foundation/utilities.css" with { type: "css" };
import { define, emit } from "@standards-lab/web-foundation/dom.js";

import "./context-path.ts";
import { ROOT_LABEL } from "./context-path.ts";
import { isTargeted, ruleLabel } from "./rule-lists.ts";
import type { Rule, RuleGroup, Tool } from "./rule-lists.ts";

export type { Effect, Rule, RuleGroup, Tool } from "./rule-lists.ts";

/** The tag the element defines. */
export const tagName = "sl-tool-rules";

/** `remove`'s detail: the id of the rule to remove. */
export interface RemoveDetail {
  rule: string;
}

/** What the element says when the context has no rule of its own. */
export const NO_RULES = "No rules on this context.";

/** What the element says when no ancestor of the context has a rule. */
export const NO_INHERITED = "No rules are inherited from its ancestors.";

/**
 * A context's tool rules, once `rules` is set; while it is undefined, nothing. First its own,
 * `rules`, in the order given, each entry's `data-rule` its id: the rule's effect and tool, and on
 * a rule with an argument, the argument and its values, a value of a rule keyed by its tool's
 * permission key, as `tools` declares it, shown as the path `targets` names for it, else as the
 * context's id; then a Remove glyph button, named by the rule's words, which fires a bubbling,
 * composed `remove` CustomEvent whose detail, a RemoveDetail, names the rule. While `busy`, no
 * rule can be removed. With none, it says NO_RULES. Then the inherited rules, `groups`, each
 * under its ancestor's path, or the ancestor's id when the group has no names, its entries as the
 * own rules' but without Remove; with none, it says NO_INHERITED. A path breaks only after a "/",
 * unless one name alone is longer than the line.
 */
export class ToolRules extends LitElement {
  static styles = [
    reset,
    elements,
    glyph,
    utilities,
    css`
      :host {
        display: block;
      }

      h3,
      h4 {
        margin-block: 0 var(--space-2xs);
        font-size: var(--text-m);
      }

      section + section {
        margin-block-start: var(--space-m);
      }

      .group + .group {
        margin-block-start: var(--space-s);
      }

      .group h4 {
        font-weight: normal;
        color: var(--fg-2);
        overflow-wrap: anywhere;
      }

      ol {
        margin: 0;
      }

      .rule {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: center;
        gap: var(--space-2xs);
        padding-block: var(--space-3xs);
      }

      .rule + .rule {
        border-block-start: var(--line-s) solid var(--border);
      }

      .words {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        column-gap: var(--space-2xs);
        min-inline-size: 0;
      }

      .effect {
        font-weight: bold;
      }

      .tool,
      .argument {
        font-family: var(--font-mono);
      }

      .argument {
        color: var(--fg-2);
      }

      .values {
        min-inline-size: 0;
        overflow-wrap: anywhere;
      }

      .empty {
        margin: 0;
        color: var(--fg-2);
      }
    `,
  ];

  static properties = {
    rules: { attribute: false },
    groups: { attribute: false },
    tools: { attribute: false },
    targets: { attribute: false },
    busy: { type: Boolean },
  } satisfies PropertyDeclarations;

  /** The context's own rules, in the order they were added; undefined until read. */
  declare rules: readonly Rule[] | undefined;
  /** The inherited rules, under each ancestor, nearest first. */
  declare groups: readonly RuleGroup[];
  /** The agent's tools, which name each tool's permission key. */
  declare tools: readonly Tool[];
  /** The path of names below the root of each context a keyed rule names, by its id; a context
   * missing shows as its id. */
  declare targets: Readonly<Record<string, readonly string[]>>;
  /** Whether the host is changing the rules, which disables every Remove. */
  declare busy: boolean;

  constructor() {
    super();
    this.rules = undefined;
    this.groups = [];
    this.tools = [];
    this.targets = {};
    this.busy = false;
  }

  #shown = (value: string): string => {
    const names = this.targets[value];
    if (names === undefined) return value;
    return names.length === 0 ? ROOT_LABEL : names.join("/");
  };

  #rule(rule: Rule, own: boolean): TemplateResult {
    const targeted = isTargeted(rule, this.tools);
    const values = (rule.values ?? []).map((value, index) => {
      const shown = targeted
        ? html`<sl-context-path .names=${this.targets[value]} fallback=${value}></sl-context-path>`
        : value;
      return index === 0 ? shown : html`, ${shown}`;
    });
    const label = ruleLabel(rule, targeted ? this.#shown : undefined);
    const hint = `remove-${rule.id}-hint`;
    return html`<li class="rule" data-rule=${rule.id}>
      <span class="words">
        <span class="effect">${rule.effect}</span>
        <span class="tool">${rule.tool}</span>
        ${
          rule.argument === undefined
            ? nothing
            : html`<span class="argument">${rule.argument}</span>
              <span class="values">${values}</span>`
        }
      </span>
      ${
        own
          ? html`<button
              type="button"
              class="glyph-button remove"
              aria-label=${`Remove ${label}`}
              aria-description=""
              interestfor=${hint}
              ?disabled=${this.busy}
              @click=${() => emit<RemoveDetail>(this, "remove", { rule: rule.id })}
            >
              ${unsafeHTML(trash)}
            </button>
            <div id=${hint} class="glyph-hint" popover="hint" aria-hidden="true">Remove</div>`
          : nothing
      }
    </li>`;
  }

  render() {
    if (this.rules === undefined) return nothing;
    return html`<section class="own" aria-labelledby="own-title">
        <h3 id="own-title">On this context</h3>
        ${
          this.rules.length === 0
            ? html`<p class="empty">${NO_RULES}</p>`
            : html`<ol class="list-bare">
              ${this.rules.map((rule) => this.#rule(rule, true))}
            </ol>`
        }
      </section>
      <section class="inherited" aria-labelledby="inherited-title">
        <h3 id="inherited-title">Inherited</h3>
        ${
          this.groups.length === 0
            ? html`<p class="empty">${NO_INHERITED}</p>`
            : this.groups.map(
                ({ context_id, names, rules }) =>
                  html`<section class="group" data-context=${context_id}>
                  <h4>
                    From
                    <sl-context-path .names=${names} fallback=${context_id}></sl-context-path>
                  </h4>
                  <ol class="list-bare">
                    ${rules.map((rule) => this.#rule(rule, false))}
                  </ol>
                </section>`,
              )
        }
      </section>`;
  }
}

define(tagName, ToolRules);

declare global {
  interface HTMLElementTagNameMap {
    "sl-tool-rules": ToolRules;
  }
  interface HTMLElementEventMap {
    remove: CustomEvent<RemoveDetail>;
  }
}
