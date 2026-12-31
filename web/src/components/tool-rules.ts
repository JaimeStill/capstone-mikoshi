// A context's tool rules, Lit, drawn into the page's own tree rather than a shadow root, so its
// rows are web-components' row, whose sheet, row.css, the page links: its own rules, in the order
// they were added, each with a Remove button, then, read-only, the rules it inherits, under each
// ancestor's path, nearest first. The page's sheet lays out the rest, by the classes that start
// with list and tool-rules. It fetches nothing; the host sets the rules, the tools, and the paths
// of the contexts the rules' keys name, and removes the rule a Remove's event names.
// See ../../../docs/client.md

import { html, LitElement, nothing, type PropertyDeclarations } from "lit";
import type { TemplateResult } from "lit";
import { repeat } from "lit/directives/repeat.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import trash from "@standards-lab/web-icons/octicon/trash-16";
import { define, emit } from "@standards-lab/web-foundation/dom.js";

import "./context-path.ts";
import { ROOT_LABEL } from "./context-path.ts";
import { isTargeted, ruleLabel } from "./rule-lists.ts";
import type { Effect, Rule, RuleGroup, Tool } from "./rule-lists.ts";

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

/** What the element says in the rules' place while they are first read. */
export const READING = "Reading the rules…";

const EFFECTS: Readonly<Record<Effect, { word: string; look: string }>> = {
  allow: { word: "Allow", look: "row-status-complete" },
  ask: { word: "Ask", look: "row-status-incomplete" },
  deny: { word: "Deny", look: "row-status-failed" },
};

/**
 * A context's tool rules. While `rules` is undefined it says that they are being read, or, once
 * `problem` says why they couldn't be, that, with Try again, which fires a bubbling, composed
 * `again`. Then first its own, `rules`, in the order given, each entry's `data-rule` its id: the
 * rule's tool, its effect after it, and on a rule with an argument, the argument and its values
 * beneath, a value of a rule keyed by its tool's permission key, as `tools` declares it, shown as
 * the path `targets` names for it, else as the context's id; then a Remove glyph button, named by
 * the rule's words, which fires a bubbling, composed `remove` CustomEvent whose detail, a
 * RemoveDetail, names the rule. Only the first click of several at one place counts, as the row it
 * acts on goes and leaves its place to the next. While `busy`, no rule can be removed. With none,
 * it says NO_RULES. Then the inherited rules, `groups`, each under its ancestor's path, or the
 * ancestor's id when the group has no names, its entries as the own rules' but without Remove; with
 * none, it says NO_INHERITED. A path breaks only after a "/", unless one name alone is longer than
 * the line. No row opens anything, so each Remove is a stop of Tab.
 */
export class ToolRules extends LitElement {
  static properties = {
    rules: { attribute: false },
    problem: { attribute: false },
    groups: { attribute: false },
    tools: { attribute: false },
    targets: { attribute: false },
    busy: { type: Boolean },
  } satisfies PropertyDeclarations;

  /** The context's own rules, in the order they were added; undefined until read. */
  declare rules: readonly Rule[] | undefined;
  /** Why the rules couldn't be read, while `rules` is undefined; empty while they are read. */
  declare problem: string;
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
    this.problem = "";
    this.groups = [];
    this.tools = [];
    this.targets = {};
    this.busy = false;
  }

  protected createRenderRoot(): HTMLElement {
    return this;
  }

  #shown = (value: string): string => {
    const names = this.targets[value];
    if (names === undefined) return value;
    return names.length === 0 ? ROOT_LABEL : names.join("/");
  };

  #remove(event: MouseEvent, { id }: Rule): void {
    if (event.detail < 2) emit<RemoveDetail>(this, "remove", { rule: id });
  }

  #rule(rule: Rule, own: boolean): TemplateResult {
    const isPath = isTargeted(rule, this.tools);
    const { word, look } = EFFECTS[rule.effect];
    const values = (rule.values ?? []).map(
      (value, index) =>
        html` <span class="row-part"
          >${index === 0 ? `${rule.argument} ` : nothing}${
            isPath
              ? html`<sl-context-path
                  .names=${this.targets[value]}
                  fallback=${value}
                ></sl-context-path>`
              : value
          }</span
        >`,
    );
    const hint = `remove-${rule.id}-hint`;
    return html`<li class="row tool-rules-rule" data-rule=${rule.id}>
      <div class="row-main">
        <span class="row-words"
          ><span class="row-name">${rule.tool}</span> <span class="row-status ${look}">${word}</span
          >${rule.argument === undefined ? nothing : html`<span class="row-quiet">${values}</span>`}</span
        >
      </div>
      ${
        own
          ? html`<div class="row-actions">
              <button
                type="button"
                class="glyph-button tool-rules-remove"
                aria-label=${`Remove ${ruleLabel(rule, isPath ? this.#shown : undefined)}`}
                aria-description=""
                interestfor=${hint}
                ?disabled=${this.busy}
                @click=${(event: MouseEvent) => this.#remove(event, rule)}
              >
                ${unsafeHTML(trash)}
              </button>
              <div id=${hint} class="glyph-hint" popover="hint" aria-hidden="true">Remove</div>
            </div>`
          : nothing
      }
    </li>`;
  }

  #rules(rules: readonly Rule[], own: boolean): TemplateResult {
    return html`<ol class="list-bare">
      ${repeat(
        rules,
        ({ id }) => id,
        (rule) => this.#rule(rule, own),
      )}
    </ol>`;
  }

  #unread(): TemplateResult {
    if (this.problem === "") {
      return html`<p class="list-waiting">
        <span class="list-dot motion-pulse"></span>${READING}
      </p>`;
    }
    return html`<div class="list-failure" role="alert">
      <p><strong>Couldn't read the rules.</strong> ${this.problem}</p>
      <button type="button" class="button" @click=${() => emit(this, "again", undefined)}>
        Try again
      </button>
    </div>`;
  }

  #listed(rules: readonly Rule[]): TemplateResult {
    return html`<section class="tool-rules-own" aria-labelledby="tool-rules-own-title">
        <h3 id="tool-rules-own-title">On this context</h3>
        ${
          rules.length === 0 ? html`<p class="list-line">${NO_RULES}</p>` : this.#rules(rules, true)
        }
      </section>
      <section class="tool-rules-inherited" aria-labelledby="tool-rules-inherited-title">
        <h3 id="tool-rules-inherited-title">Inherited</h3>
        ${
          this.groups.length === 0
            ? html`<p class="list-line">${NO_INHERITED}</p>`
            : this.groups.map(
                ({ context_id, names, rules: inherited }) =>
                  html`<section class="tool-rules-group" data-context=${context_id}>
                  <h4>
                    From
                    <sl-context-path .names=${names} fallback=${context_id}></sl-context-path>
                  </h4>
                  ${this.#rules(inherited, false)}
                </section>`,
              )
        }
      </section>`;
  }

  render() {
    const isReading = this.rules === undefined && this.problem === "";
    return html`<p class="visually-hidden" role="status">${isReading ? READING : nothing}</p>
      ${this.rules === undefined ? this.#unread() : this.#listed(this.rules)}`;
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
