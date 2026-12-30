// The messages a person wrote that weren't sent, or may not have been, Lit with a shadow root, each
// with its reason and what a person can do about it. It sends, stores, and reads nothing; the host
// sets the messages, and does what the element's events ask.
// See ../../../docs/client.md

import { css, html, LitElement, nothing, type PropertyDeclarations } from "lit";
import type { TemplateResult } from "lit";
import { repeat } from "lit/directives/repeat.js";

import elements from "@standards-lab/web-foundation/baseline/elements.css" with { type: "css" };
import reset from "@standards-lab/web-foundation/baseline/reset.css" with { type: "css" };
import utilities from "@standards-lab/web-foundation/utilities.css" with { type: "css" };
import { define, emit } from "@standards-lab/web-foundation/dom.js";

/** The tag the element defines. */
export const tagName = "sl-unsent-messages";

/** What the button that sends a message again says. */
export const AGAIN_LABEL = "Send again";

/** What it says once the message may have arrived. */
export const DOUBT_LABEL = "Send again, though it may have arrived";

/** What the button that puts a discarded message back says. */
export const RESTORE_LABEL = "Put back";

/** What stands in place of a discarded message's reason. */
export const DISCARDED = "Discarded. It goes for good once you send a message or leave this place.";

/** How long Copy says how it went, in milliseconds. */
export const COPY_SAYS = 2000;

/** A message that wasn't sent: its id, its text, the name of the sub-agent it was sent to, absent
 * for the main agent, why it stands there, whether it may have arrived, whether its place is gone,
 * so it can't be sent again, whether it is being looked for, and whether it was discarded. */
export interface MessageNotSent {
  id: string;
  text: string;
  to?: string;
  reason: string;
  doubt: boolean;
  gone: boolean;
  looking: boolean;
  discarded: boolean;
}

/** The detail of the element's events: the message's id. */
export interface UnsentDetail {
  id: string;
}

const COPY_WORDS = ["Copy", "Copied", "Not copied"];

const oneOf = (words: string, all: readonly string[]): TemplateResult =>
  html`<span class="alternatives"
    >${all.map((it) => html`<span aria-hidden=${it === words ? nothing : "true"}>${it}</span>`)}</span
  >`;

/** The messages `messages`, in order, each an entry whose `data-id` is its id: its text, its line
 * breaks kept, cut to four lines; the sub-agent it was sent to, if any; its reason, a status; and
 * its buttons. Send again, which says so when the message may have arrived, fires `again`; Copy
 * puts the whole text on the clipboard; and Discard fires `discard`, after which the entry stands
 * muted and its first button, Put back, fires `restore`. Each event is a bubbling, composed
 * CustomEvent whose detail, an UnsentDetail, names the message. A message whose place is gone has
 * no Send again. While one is looked for, Send again and Discard are aria-disabled and do nothing,
 * so the focus stays. A reason or a label that changes for the discarded one holds the room of
 * both. With no messages it shows nothing. */
export class UnsentMessages extends LitElement {
  static styles = [
    reset,
    elements,
    utilities,
    css`
      :host {
        display: block;
      }

      ul {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-2xs);
        margin: 0;
        padding: 0;
        list-style: none;
      }

      li {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-2xs);
        padding: var(--space-2xs) var(--space-xs);
        border: var(--line-s) solid var(--color-danger, var(--red));
        border-radius: var(--radius-sm);
      }

      p {
        margin: 0;
        overflow-wrap: anywhere;
      }

      .text {
        display: -webkit-box;
        overflow: hidden;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 4;
        line-clamp: 4;
        white-space: pre-line;
      }

      .to {
        color: var(--fg-2);
        font-size: var(--text-s);
      }

      .reason {
        color: var(--color-danger, var(--red));
        font-size: var(--text-s);
      }

      li[data-discarded] {
        border-color: var(--border);
      }

      li[data-discarded] :is(.text, .reason) {
        color: var(--fg-2);
      }

      .acts {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2xs);
      }

      button {
        max-inline-size: 100%;
      }

      button .alternatives {
        justify-items: center;
      }

      button[aria-disabled="true"] {
        color: var(--fg-2);
      }

      button[inert] {
        visibility: hidden;
      }
    `,
  ];

  static properties = {
    messages: { attribute: false },
    copied: { state: true },
  } satisfies PropertyDeclarations;

  /** The messages that weren't sent, the oldest first. */
  declare messages: readonly MessageNotSent[];
  declare protected copied: { id: string; words: string } | undefined;

  #said?: ReturnType<typeof setTimeout>;

  constructor() {
    super();
    this.messages = [];
    this.copied = undefined;
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    clearTimeout(this.#said);
    this.copied = undefined;
  }

  #first({ id, looking, discarded }: MessageNotSent): void {
    if (!looking) emit<UnsentDetail>(this, discarded ? "restore" : "again", { id });
  }

  #discard(event: Event, { id, looking }: MessageNotSent): void {
    if (looking) return;
    const first = (event.currentTarget as HTMLElement).parentElement?.querySelector("button");
    emit<UnsentDetail>(this, "discard", { id });
    first?.focus();
  }

  async #copy({ id, text }: MessageNotSent): Promise<void> {
    const isCopied = await this.#write(text);
    clearTimeout(this.#said);
    this.copied = { id, words: isCopied ? "Copied" : "Not copied" };
    this.#said = setTimeout(() => (this.copied = undefined), COPY_SAYS);
  }

  async #write(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return this.#writeSelected(text);
    }
  }

  #writeSelected(text: string): boolean {
    const focused = this.shadowRoot?.activeElement;
    const field = document.createElement("textarea");
    field.className = "visually-hidden";
    field.value = text;
    this.renderRoot.append(field);
    field.select();
    const isCopied = document.execCommand("copy");
    field.remove();
    if (focused instanceof HTMLElement) focused.focus();
    return isCopied;
  }

  #entry(message: MessageNotSent): TemplateResult {
    const { id, text, to, reason, doubt, gone, looking, discarded } = message;
    const again = doubt ? DOUBT_LABEL : AGAIN_LABEL;
    const words = this.copied?.id === id ? this.copied.words : "Copy";
    const isIdle = looking ? "true" : nothing;
    const first = gone && !discarded;
    return html`<li data-id=${id} ?data-discarded=${discarded}>
      <p class="text">${text}</p>
      ${to === undefined ? nothing : html`<p class="to">To ${to}</p>`}
      <p class="reason" role="status">${oneOf(discarded ? DISCARDED : reason, [reason, DISCARDED])}</p>
      <div class="acts">
        <button
          type="button"
          class="first"
          aria-disabled=${isIdle}
          ?hidden=${first}
          @click=${() => this.#first(message)}
        >
          ${oneOf(discarded ? RESTORE_LABEL : again, [again, RESTORE_LABEL])}
        </button>
        <button
          type="button"
          class="copy"
          ?inert=${discarded}
          @click=${() => void this.#copy(message)}
        >
          ${oneOf(words, COPY_WORDS)}
        </button>
        <button
          type="button"
          class="discard"
          aria-disabled=${isIdle}
          ?inert=${discarded}
          @click=${(event: Event) => this.#discard(event, message)}
        >
          Discard
        </button>
      </div>
    </li>`;
  }

  render() {
    if (this.messages.length === 0) return nothing;
    return html`<ul aria-label="Not sent">
      ${repeat(
        this.messages,
        ({ id }) => id,
        (message) => this.#entry(message),
      )}
    </ul>`;
  }
}

define(tagName, UnsentMessages);

declare global {
  interface HTMLElementTagNameMap {
    "sl-unsent-messages": UnsentMessages;
  }
  interface HTMLElementEventMap {
    again: CustomEvent<UnsentDetail>;
    discard: CustomEvent<UnsentDetail>;
    restore: CustomEvent<UnsentDetail>;
  }
}
