// The agents of a chat session, Lit with a shadow root: the main agent, then each sub-agent with
// its name, its target, and its status, one of them shown at a time, each with a decision waiting
// marked. It fetches nothing; the host sets the agents, the names it read for their targets, which
// ones have a decision waiting, and which one is shown, and shows the thread the element's `select`
// event names.
// See ../../../docs/chat.md

import { css, html, LitElement, nothing, type PropertyDeclarations } from "lit";
import type { TemplateResult } from "lit";

import elements from "@standards-lab/web-foundation/baseline/elements.css" with { type: "css" };
import reset from "@standards-lab/web-foundation/baseline/reset.css" with { type: "css" };
import utilities from "@standards-lab/web-foundation/utilities.css" with { type: "css" };
import { define, emit } from "@standards-lab/web-foundation/dom.js";

/** The tag the element defines. */
export const tagName = "sl-agent-switch";

/** What the main agent's entry says. */
export const MAIN_AGENT = "Main agent";

/** What an agent's entry adds while a decision of its waits. */
export const DECISION_WAITING = " · decision waiting";

/** A sub-agent the switch names: its id, its name, its target's id, and its status. */
export interface AgentEntry {
  agent: string;
  name: string;
  target: string;
  status: string;
}

/** `select`'s detail: the id of the agent chosen, empty for the main agent. */
export interface AgentSelectDetail {
  agent: string;
}

const ENDED = new Set(["finished", "stopped", "failed"]);

/** Whether a sub-agent of status `status` has ended: finished, stopped, or failed. */
export const hasEnded = (status: string): boolean => ENDED.has(status);

/**
 * A group of toggle buttons, one pressed at a time: the main agent's first, its `data-agent`
 * empty, then one for each of `agents`, in order, its `data-agent` the sub-agent's id, showing its
 * name, its target as `targets` names its id, or as the id, and its status, whose `data-status`
 * it is. An agent whose id `waiting` holds, empty for the main agent, has DECISION_WAITING after
 * its name, in a span of class `waiting`. The button of `selected`, empty for the main agent, is
 * pressed, the main agent's when no
 * sub-agent has that id. Pressing another selects it and fires a bubbling, composed `select`
 * CustomEvent whose detail, an AgentSelectDetail, names it. With no sub-agents it shows nothing.
 */
export class AgentSwitch extends LitElement {
  static styles = [
    reset,
    elements,
    utilities,
    css`
      :host {
        display: block;
      }

      ul {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2xs);
        margin: 0;
        padding: 0;
        list-style: none;
      }

      li,
      button {
        max-inline-size: 100%;
      }

      button {
        display: grid;
        justify-items: start;
        gap: var(--space-3xs);
        text-align: start;
      }

      button[aria-pressed="true"] {
        border-block-end: var(--line-m) solid var(--color-accent, var(--magenta));
      }

      .name,
      .target {
        overflow-wrap: anywhere;
      }

      .target,
      .status,
      .waiting {
        color: var(--fg-2);
        font-size: var(--text-s);
      }
    `,
  ];

  static properties = {
    agents: { attribute: false },
    targets: { attribute: false },
    waiting: { attribute: false },
    selected: { type: String },
  } satisfies PropertyDeclarations;

  /** The sub-agents, in the order they first started. */
  declare agents: readonly AgentEntry[];
  /** What each target's id shows as, its name or path. */
  declare targets: Readonly<Record<string, string>>;
  /** The ids of the agents with a decision waiting, empty for the main agent. */
  declare waiting: ReadonlySet<string>;
  /** The id of the agent shown, empty for the main agent. */
  declare selected: string;

  constructor() {
    super();
    this.agents = [];
    this.targets = {};
    this.waiting = new Set();
    this.selected = "";
  }

  #select(agent: string): void {
    if (agent === this.#shown()) return;
    this.selected = agent;
    emit<AgentSelectDetail>(this, "select", { agent });
  }

  #shown(): string {
    return this.agents.some(({ agent }) => agent === this.selected) ? this.selected : "";
  }

  #mark(agent: string): TemplateResult | typeof nothing {
    return this.waiting.has(agent)
      ? html`<span class="waiting">${DECISION_WAITING}</span>`
      : nothing;
  }

  #entry({ agent, name, target, status }: AgentEntry, shown: string): TemplateResult {
    return html`<li>
      <button
        type="button"
        data-agent=${agent}
        aria-pressed=${agent === shown ? "true" : "false"}
        @click=${() => this.#select(agent)}
      >
        <span class="name">${name}${this.#mark(agent)}</span>
        <span class="target">${this.targets[target] ?? target}</span>
        <span class="status" data-status=${status}>${status}</span>
      </button>
    </li>`;
  }

  render() {
    if (this.agents.length === 0) return nothing;
    const shown = this.#shown();
    return html`<ul role="group" aria-label="Agents">
      <li>
        <button
          type="button"
          data-agent=""
          aria-pressed=${shown === "" ? "true" : "false"}
          @click=${() => this.#select("")}
        >
          <span class="name">${MAIN_AGENT}${this.#mark("")}</span>
        </button>
      </li>
      ${this.agents.map((entry) => this.#entry(entry, shown))}
    </ul>`;
  }
}

define(tagName, AgentSwitch);

declare global {
  interface HTMLElementTagNameMap {
    "sl-agent-switch": AgentSwitch;
  }
}
