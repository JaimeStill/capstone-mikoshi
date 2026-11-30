// The selected context, which the side pane names: the context of the last context-scoped view
// mounted, the root context before any. It lives outside the router's outlet, so it survives each
// navigation, and a view that spans every context, as the signal-flow view, leaves it as it was.
// The entry drives it from the router's change event, and on its change event shows the selected
// context's path in the side pane and marks it in the context tree.

/** The root context's id, the nil UUID, whose context view is at the base. */
export const ROOT = "00000000-0000-0000-0000-000000000000";

/** The selected context's id, and a `change` event each time it changes. */
export class ContextSelection extends EventTarget {
  #context: string;

  /** A selection of `context`, the root context by default. */
  constructor(context: string = ROOT) {
    super();
    this.#context = context;
  }

  /** The selected context's id; the root's is the nil UUID. */
  get context(): string {
    return this.#context;
  }

  /** Selects `context`, dispatching `change` when it differs from the selected one. */
  select(context: string): void {
    if (context === this.#context) return;
    this.#context = context;
    this.dispatchEvent(new Event("change"));
  }
}
