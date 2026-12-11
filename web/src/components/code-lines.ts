// Long lines in a component's code blocks, following the reader's preference: a Lit controller that
// mirrors the root's `data-code-lines` onto its host while the host is connected and follows each
// change to the root's attribute, so web-foundation's `.code-lines` in the host's shadow root reads
// it from `:host`. One observer on the root serves every connected host, and it disconnects when
// the last host does. It mirrors web-components' `CodeLines` (`./code-lines.js`), and gives way to
// it when these components move into web-components.

import type { ReactiveController, ReactiveControllerHost } from "lit";

/** The root's attribute the controller mirrors, the foundation's preference for long lines. */
export const CODE_LINES_ATTRIBUTE = "data-code-lines";

type Host = ReactiveControllerHost & HTMLElement;

const hosts = new Set<Host>();

function mirror(host: Host): void {
  const value = document.documentElement.getAttribute(CODE_LINES_ATTRIBUTE);
  if (value === null) host.removeAttribute(CODE_LINES_ATTRIBUTE);
  else host.setAttribute(CODE_LINES_ATTRIBUTE, value);
}

const observer = new MutationObserver(() => {
  for (const host of hosts) mirror(host);
});

/**
 * Mirrors the root's `data-code-lines` onto its host from the host's connection to its
 * disconnection, the attribute removed from the host while the root has none.
 */
export class CodeLines implements ReactiveController {
  #host: Host;

  constructor(host: Host) {
    this.#host = host;
    host.addController(this);
  }

  hostConnected(): void {
    mirror(this.#host);
    if (hosts.size === 0) {
      observer.observe(document.documentElement, { attributeFilter: [CODE_LINES_ATTRIBUTE] });
    }
    hosts.add(this.#host);
  }

  hostDisconnected(): void {
    hosts.delete(this.#host);
    if (hosts.size === 0) observer.disconnect();
  }
}
