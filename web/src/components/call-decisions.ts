// The calls a chat session waits on a person's decision for, Lit with a shadow root: each call's
// tool, whose call it is, and its arguments, approved, "always allow" among the approvals, or
// denied with an optional note, then sent together. It fetches nothing; the host sets the calls and
// the sub-agents' names, and sends the decisions the element's `decide` event carries.
// See ../../../docs/chat.md

import { css, html, LitElement, nothing, type PropertyDeclarations } from "lit";
import type { PropertyValues, TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import elements from "@standards-lab/web-foundation/baseline/elements.css" with { type: "css" };
import reset from "@standards-lab/web-foundation/baseline/reset.css" with { type: "css" };
import utilities from "@standards-lab/web-foundation/utilities.css" with { type: "css" };
import { define, emit } from "@standards-lab/web-foundation/dom.js";

import { alwaysLabel, argumentsText, decisionsOf, whoseCall } from "./pending-calls.ts";
import type { Choice, Decision, PendingCall } from "./pending-calls.ts";

export type { Choice, Decision, PendingCall } from "./pending-calls.ts";

/** The tag the element defines. */
export const tagName = "sl-call-decisions";

/** What the button that sends the decisions says. */
export const SEND_LABEL = "Send decisions";

/** `decide`'s detail: one decision for each call, in the calls' order. */
export interface DecideDetail {
  decisions: Decision[];
}

const UNCHOSEN: Choice = { note: "", always: false };

/**
 * The calls `calls`, in order, each an entry whose `data-call` is its call's id: the tool, whose
 * call it is (pending-calls.ts's `whoseCall`, the sub-agents named by `agents`, a start call's id
 * to its sub-agent's name), its arguments, indented, and Approve and Deny. An approval offers
 * "always allow", labelled with what it allows (`alwaysLabel`); a denial offers a note. Once each
 * call has its choice, the Send decisions button fires a bubbling, composed `decide` CustomEvent
 * whose detail, a DecideDetail, holds every decision. While `busy`, nothing can be changed or sent.
 * The choices stay until the calls change, so a host that was refused shows them as they were. With
 * no calls it shows nothing.
 */
export class CallDecisions extends LitElement {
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
        gap: var(--space-s);
        margin: 0 0 var(--space-s);
        padding: 0;
        list-style: none;
      }

      fieldset {
        display: grid;
        gap: var(--space-2xs);
        min-inline-size: 0;
        margin: 0;
      }

      legend {
        overflow-wrap: anywhere;
      }

      .tool {
        font-family: var(--font-mono);
      }

      .whose {
        color: var(--fg-2);
      }

      pre {
        margin: 0;
        font-size: var(--text-s);
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }

      .choices {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-s);
      }

      .note {
        display: grid;
        gap: var(--space-3xs);
      }
    `,
  ];

  static properties = {
    calls: { attribute: false },
    agents: { attribute: false },
    busy: { type: Boolean, reflect: true },
    choices: { state: true },
  } satisfies PropertyDeclarations;

  /** The calls to decide. */
  declare calls: readonly PendingCall[];
  /** Each sub-agent's name, by the id of the main agent's call that started it. */
  declare agents: Readonly<Record<string, string>>;
  /** Whether the decisions are being sent, which holds every control. */
  declare busy: boolean;
  declare protected choices: ReadonlyMap<string, Choice>;

  constructor() {
    super();
    this.calls = [];
    this.agents = {};
    this.busy = false;
    this.choices = new Map();
  }

  protected willUpdate(changed: PropertyValues<this>): void {
    if (!changed.has("calls")) return;
    const ids = new Set(this.calls.map(({ call_id }) => call_id));
    this.choices = new Map([...this.choices].filter(([id]) => ids.has(id)));
  }

  #choose(callId: string, choice: Partial<Choice>): void {
    const choices = new Map(this.choices);
    choices.set(callId, { ...(this.choices.get(callId) ?? UNCHOSEN), ...choice });
    this.choices = choices;
  }

  #call(call: PendingCall, index: number): TemplateResult {
    const { call_id, name } = call;
    const choice = this.choices.get(call_id) ?? UNCHOSEN;
    const group = `decision-${index}`;
    return html`<li data-call=${call_id}>
      <fieldset ?disabled=${this.busy}>
        <legend>
          <code class="tool">${name}</code>
          <span class="whose">${whoseCall(call_id, this.agents)}</span>
        </legend>
        <pre class="arguments">${argumentsText(call.arguments)}</pre>
        <div class="choices">
          <label>
            <input
              type="radio"
              class="approve"
              name=${group}
              .checked=${live(choice.decision === "approve")}
              @change=${() => this.#choose(call_id, { decision: "approve" })}
            />
            Approve
          </label>
          <label>
            <input
              type="radio"
              class="deny"
              name=${group}
              .checked=${live(choice.decision === "deny")}
              @change=${() => this.#choose(call_id, { decision: "deny" })}
            />
            Deny
          </label>
        </div>
        ${
          choice.decision === "approve"
            ? html`<label>
              <input
                type="checkbox"
                class="always"
                .checked=${live(choice.always)}
                @change=${(event: Event) =>
                  this.#choose(call_id, { always: (event.target as HTMLInputElement).checked })}
              />
              ${alwaysLabel(call)}
            </label>`
            : nothing
        }
        ${
          choice.decision === "deny"
            ? html`<label class="note">
              Note to the model (optional)
              <textarea
                class="note-text"
                rows="2"
                .value=${live(choice.note)}
                @input=${(event: Event) =>
                  this.#choose(call_id, { note: (event.target as HTMLTextAreaElement).value })}
              ></textarea>
            </label>`
            : nothing
        }
      </fieldset>
    </li>`;
  }

  #send = (event: SubmitEvent): void => {
    event.preventDefault();
    const decisions = decisionsOf(this.calls, this.choices);
    if (this.busy || decisions === undefined) return;
    emit<DecideDetail>(this, "decide", { decisions });
  };

  render() {
    if (this.calls.length === 0) return nothing;
    const complete = decisionsOf(this.calls, this.choices) !== undefined;
    return html`<form @submit=${this.#send}>
      <ol class="calls">
        ${this.calls.map((call, index) => this.#call(call, index))}
      </ol>
      <button type="submit" class="send" ?disabled=${this.busy || !complete}>${SEND_LABEL}</button>
    </form>`;
  }
}

define(tagName, CallDecisions);

declare global {
  interface HTMLElementTagNameMap {
    "sl-call-decisions": CallDecisions;
  }
  interface HTMLElementEventMap {
    decide: CustomEvent<DecideDetail>;
  }
}
