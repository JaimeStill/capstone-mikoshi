// The calls one agent of a chat session waits on a person's decision for, shown at the end of that
// agent's thread, Lit with a shadow root: each call's tool, whose call it is, and its arguments,
// approved, "always allow" among the approvals, or denied with an optional note; the calls a paused
// sub-agent waits on while the answer still streams, not yet decidable; and, while any agent's call
// waits, how many of every agent's calls have a choice, a link to an agent whose calls still have
// none, and the button that sends them all. It fetches nothing and holds no choice: the host holds
// one draft of the choices across every agent's calls, sets the calls, the sub-agents' names, the
// counts, and the link, takes each `choose`, and sends the decisions on `decide`.
// See ../../../docs/chat.md

import { css, html, LitElement, nothing, type PropertyDeclarations } from "lit";
import type { TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import elements from "@standards-lab/web-foundation/baseline/elements.css" with { type: "css" };
import reset from "@standards-lab/web-foundation/baseline/reset.css" with { type: "css" };
import utilities from "@standards-lab/web-foundation/utilities.css" with { type: "css" };
import { define, emit } from "@standards-lab/web-foundation/dom.js";

import { CodeLines } from "./code-lines.ts";
import { alwaysLabel, argumentsText, whoseCall } from "./pending-calls.ts";
import type { Choice, PendingCall } from "./pending-calls.ts";

export type { Choice, PendingCall } from "./pending-calls.ts";

/** The tag the element defines. */
export const tagName = "sl-call-decisions";

/** What the button that sends the decisions says. */
export const SEND_LABEL = "Send decisions";

/** What a call a paused sub-agent waits on says while the answer streams. */
export const WAITING_NOTE = "Decidable once the answer stops.";

/** `choose`'s detail: the call chosen on and its choice as it now stands. */
export interface ChooseDetail {
  call_id: string;
  choice: Choice;
}

/** An agent whose calls still have no choice, as the link to it shows: its name and its href. */
export interface WaitingAgent {
  name: string;
  href: string;
}

const UNCHOSEN: Choice = { note: "", always: false };

/** What the count of chosen calls says: `chosen` of `total` chosen. */
export const chosenText = (chosen: number, total: number): string => `${chosen} of ${total} chosen`;

/** What the link to an agent whose calls still have no choice says. */
export const waitingText = (name: string): string => `${name} still waits for your choices`;

/**
 * The calls `calls`, in order, each an entry whose `data-call` is its call's id: the tool, whose
 * call it is (pending-calls.ts's `whoseCall`, the sub-agents named by `agents`, a start call's id
 * to its sub-agent's name), its arguments, indented, their long lines wrapping, or while the root's
 * `data-code-lines` is `scroll` staying whole and scrolling sideways in their own box, and Approve
 * and Deny, checked as `choices`
 * holds the call's choice. An approval offers "always allow", labelled with what it allows
 * (`alwaysLabel`); a denial offers a note. Each change fires a bubbling, composed `choose`
 * CustomEvent whose detail, a ChooseDetail, holds the call's choice as it now stands; the host sets
 * `choices` again to show it. Then the calls `waiting`, each an entry marked `data-waiting`, its
 * tool, whose call it is, and its arguments, with WAITING_NOTE in place of the choices. While
 * `total`, the calls waiting on a decision across every agent, isn't 0, a footer says how many of
 * them are chosen (`chosen`), links to `elsewhere`, an agent whose calls have no choice yet, when
 * the host names one, and holds the Send decisions button, enabled once every call is chosen, its
 * label wrapping where it would outgrow the footer, which fires a bubbling, composed `decide`
 * CustomEvent. While `busy`, nothing can be changed or sent. With no calls, none waiting, and a
 * total of 0 it shows nothing.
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

      .waiting-note,
      .progress {
        margin: 0;
        color: var(--fg-2);
      }

      footer {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2xs) var(--space-s);
      }

      footer .progress {
        margin-inline-end: auto;
      }

      footer > .send {
        max-inline-size: 100%;
        white-space: normal;
      }
    `,
  ];

  static properties = {
    calls: { attribute: false },
    waiting: { attribute: false },
    agents: { attribute: false },
    choices: { attribute: false },
    chosen: { type: Number },
    total: { type: Number },
    elsewhere: { attribute: false },
    busy: { type: Boolean, reflect: true },
  } satisfies PropertyDeclarations;

  /** The agent's calls to decide. */
  declare calls: readonly PendingCall[];
  /** The calls a paused sub-agent waits on that can't be decided yet. */
  declare waiting: readonly PendingCall[];
  /** Each sub-agent's name, by the id of the main agent's call that started it. */
  declare agents: Readonly<Record<string, string>>;
  /** The draft: each call's choice so far, by its call's id, across every agent's calls. */
  declare choices: ReadonlyMap<string, Choice>;
  /** How many calls, across every agent's, have a choice. */
  declare chosen: number;
  /** How many calls, across every agent's, wait on a decision. */
  declare total: number;
  /** An agent whose calls have no choice yet, to link to, or undefined. */
  declare elsewhere: WaitingAgent | undefined;
  /** Whether the decisions are being sent, which holds every control. */
  declare busy: boolean;

  constructor() {
    super();
    new CodeLines(this);
    this.calls = [];
    this.waiting = [];
    this.agents = {};
    this.choices = new Map();
    this.chosen = 0;
    this.total = 0;
    this.elsewhere = undefined;
    this.busy = false;
  }

  #choose(callId: string, choice: Partial<Choice>): void {
    const chosen = { ...(this.choices.get(callId) ?? UNCHOSEN), ...choice };
    emit<ChooseDetail>(this, "choose", { call_id: callId, choice: chosen });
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
        <pre class="arguments code-lines">${argumentsText(call.arguments)}</pre>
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

  #waiting(call: PendingCall): TemplateResult {
    const { call_id, name } = call;
    return html`<li data-call=${call_id} data-waiting>
      <fieldset disabled>
        <legend>
          <code class="tool">${name}</code>
          <span class="whose">${whoseCall(call_id, this.agents)}</span>
        </legend>
        <pre class="arguments code-lines">${argumentsText(call.arguments)}</pre>
        <p class="waiting-note">${WAITING_NOTE}</p>
      </fieldset>
    </li>`;
  }

  #complete(): boolean {
    return this.total > 0 && this.chosen === this.total;
  }

  #send = (event: SubmitEvent): void => {
    event.preventDefault();
    if (this.busy || !this.#complete()) return;
    emit(this, "decide", null);
  };

  render() {
    if (this.calls.length === 0 && this.waiting.length === 0 && this.total === 0) return nothing;
    const listed = this.calls.length > 0 || this.waiting.length > 0;
    return html`<form @submit=${this.#send}>
      ${
        listed
          ? html`<ol class="calls">
            ${this.calls.map((call, index) => this.#call(call, index))}
            ${this.waiting.map((call) => this.#waiting(call))}
          </ol>`
          : nothing
      }
      ${
        this.total > 0
          ? html`<footer>
            <p class="progress">${chosenText(this.chosen, this.total)}</p>
            ${
              this.elsewhere && !this.#complete()
                ? html`<a class="elsewhere" href=${this.elsewhere.href}
                  >${waitingText(this.elsewhere.name)}</a
                >`
                : nothing
            }
            <button type="submit" class="send" ?disabled=${this.busy || !this.#complete()}>
              ${SEND_LABEL}
            </button>
          </footer>`
          : nothing
      }
    </form>`;
  }
}

define(tagName, CallDecisions);

declare global {
  interface HTMLElementTagNameMap {
    "sl-call-decisions": CallDecisions;
  }
  interface HTMLElementEventMap {
    choose: CustomEvent<ChooseDetail>;
    decide: CustomEvent<null>;
  }
}
