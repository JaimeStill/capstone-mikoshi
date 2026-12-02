// A context's path of names, Lit with a shadow root: the names below the root joined by "/", as
// share/psyops, or "root" for the root itself, a line breaking after a "/" rather than inside a
// name, a hyphen's included. It fetches nothing; the app sets the names it read.

import { css, html, LitElement, type PropertyDeclarations } from "lit";
import type { TemplateResult } from "lit";

import { define } from "@standards-lab/web-foundation/dom.js";

/** The tag the element defines. */
export const tagName = "sl-context-path";

/** What the element shows for the root context, whose path has no names below the root. */
export const ROOT_LABEL = "root";

const whole = (value: string): TemplateResult => {
  const [first, ...rest] = value.split("-");
  return html`${first}${rest.map(
    (part) => html`<span class="joined">-${part.slice(0, 1)}</span>${part.slice(1)}`,
  )}`;
};

/**
 * Shows a context's path of names. `names` is the names of the context's ancestors below the root
 * and then its own, root first, so the root context's is empty and shows "root". While `names` is
 * unset, it shows `fallback`, empty by default, which an app sets to say what it shows in place of
 * a path it couldn't read, as the context's id. A narrow line breaks the path after a "/", so each
 * name, and the fallback, stays whole, a hyphen in it no break, unless it alone is longer than the
 * line. The custom state `named` is set while it shows anything, so a page may hold the element's
 * room until it does.
 */
export class ContextPath extends LitElement {
  static styles = css`
    :host {
      display: inline;
    }

    .joined {
      white-space: nowrap;
    }
  `;

  static properties = {
    names: { attribute: false },
    fallback: { type: String },
  } satisfies PropertyDeclarations;

  declare names: readonly string[] | undefined;
  declare fallback: string;

  #internals = this.attachInternals();

  constructor() {
    super();
    this.names = undefined;
    this.fallback = "";
  }

  /**
   * What the element shows: the path, "root" for the root, or `fallback` while `names` is unset.
   */
  get text(): string {
    if (this.names === undefined) return this.fallback;
    return this.names.length === 0 ? ROOT_LABEL : this.names.join("/");
  }

  render() {
    if (this.names === undefined || this.names.length === 0) return whole(this.text);
    return this.names.map((name, index) =>
      index === 0 ? whole(name) : html`/<wbr />${whole(name)}`,
    );
  }

  protected updated(): void {
    if (this.text === "") this.#internals.states.delete("named");
    else this.#internals.states.add("named");
  }
}

define(tagName, ContextPath);

declare global {
  interface HTMLElementTagNameMap {
    "sl-context-path": ContextPath;
  }
}
