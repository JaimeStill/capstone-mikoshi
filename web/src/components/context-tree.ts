// The context-tree browser, Lit with a shadow root: a WAI-ARIA tree of the nodes a host hands it,
// each row a node's name, a query context marked as one after it, which sends what a person asks
// for, to expand, collapse, or select a node, or to read more of its children, as events. It
// fetches nothing; the host reads the children, sets the nodes, and sets the selected node.
// See https://www.w3.org/WAI/ARIA/apg/patterns/treeview/

import {
  css,
  html,
  LitElement,
  nothing,
  type PropertyDeclarations,
  type PropertyValues,
  type TemplateResult,
} from "lit";
import { repeat } from "lit/directives/repeat.js";
import { styleMap } from "lit/directives/style-map.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import { define, emit } from "@standards-lab/web-foundation/dom.js";
import chevron from "@standards-lab/web-icons/octicon/chevron-right-12";

import { keyAction, visibleRows } from "./tree-rows.ts";
import type { Row, TreeNode } from "./tree-rows.ts";

export type { TreeNode } from "./tree-rows.ts";

/** The tag the element defines. */
export const tagName = "sl-context-tree";

/** What the "more" row closing a node's children says. */
export const MORE_LABEL = "More";

/** What marks a query context, after its name. */
export const QUERY_LABEL = "Query";

const depthOf = ({ level }: Row) => styleMap({ "--depth": String(level - 1) });

/** The detail of each event the element sends: the id of the node it is about. */
export interface TreeEventDetail {
  id: string;
}

const KEYS = new Set([
  "ArrowDown",
  "ArrowUp",
  "ArrowRight",
  "ArrowLeft",
  "Home",
  "End",
  "Enter",
  " ",
]);

/**
 * A tree browser over `nodes`, following the WAI-ARIA tree pattern: a `tree`, labelled `label`
 * ("Contexts" by default), of `treeitem`s, each node's children in a `group` under it while it is
 * expanded, `aria-expanded` on each node that may have children, `aria-selected` true on the node
 * whose id is `selected` and false on the rest, and `aria-busy` on a node while its children are
 * loading. A node that has more children than it holds closes them with a "more" row. One row at a
 * time is in the Tab order, the roving tabindex: the last focused, else the selected, else the
 * first.
 *
 * A name breaks between its words and after a hyphen, and inside a word only where the word alone
 * is longer than the line. The selected row is tinted, a bar at its inline start, in the same
 * weight, and is scrolled into sight once it shows, unless the person has begun to go through the
 * tree.
 *
 * Up and Down move between the rows shown, Home and End to the first and last; Right expands a
 * closed node or moves to an open one's first child, Left collapses an open node or moves to its
 * parent; Enter or Space selects a node, or reads more on a "more" row. A click on a row's chevron
 * expands or collapses it, and on the rest of the row selects it or reads more.
 *
 * It changes neither its nodes nor `selected` itself: it sends `expand`, `collapse`, `select`, and
 * `more`, each a bubbling, composed `CustomEvent` whose detail, a `TreeEventDetail`, names the
 * node, and the host answers by setting `nodes` and `selected`. Focus stays on a row the host
 * redraws, and moves from a "more" row to the first child it read, or, once the row is gone and
 * nothing came, to the last child. The custom
 * state `loading` is set while any row shown is loading.
 *
 * In a dialog that marks nothing `autofocus`, it focuses a row as the dialog opens: the selected
 * node's when it shows, else the first; while the focus stays on that row, untouched, it moves to
 * the selected node's row once the host's nodes show it. While no node is selected, the node whose
 * id is `start` takes that part, unmarked.
 */
export class ContextTree extends LitElement {
  static styles = css`
    :host {
      display: block;
    }

    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      margin: 0;
      outline: none;
    }

    .row {
      position: relative;
      display: flex;
      align-items: baseline;
      gap: var(--space-3xs);
      padding: var(--space-3xs) var(--space-2xs);
      padding-inline-start: calc(var(--space-2xs) + var(--depth) * var(--space-s));
      cursor: pointer;
    }

    .row:hover {
      background: var(--bg-2);
    }

    li:focus-visible > .row {
      outline: var(--line-m) solid var(--color-primary, var(--blue));
      outline-offset: calc(-1 * var(--line-m));
    }

    li[aria-selected="true"] > .row {
      background: color-mix(in srgb, var(--color-accent, var(--magenta)) var(--tint), transparent);
      color: var(--fg);
    }

    li[aria-selected="true"] > .row::before {
      content: "";
      position: absolute;
      inset-block: 0;
      inset-inline-start: 0;
      inline-size: calc(2 * var(--line-m));
      background: var(--color-accent, var(--magenta));
    }

    .toggle {
      display: inline-flex;
      flex: none;
      align-self: center;
      justify-content: center;
      inline-size: 1em;
      color: var(--fg-2);
    }

    .toggle svg {
      transition: rotate 0.1s;
    }

    [aria-expanded="true"] > .row .toggle svg {
      rotate: 90deg;
    }

    :host(:dir(rtl)) .toggle svg {
      scale: -1 1;
    }

    [aria-busy="true"] > .row .toggle {
      color: var(--color-accent, var(--magenta));
    }

    .words {
      flex: 1 1 0;
      min-inline-size: 0;
      overflow-wrap: break-word;
    }

    .kind {
      color: var(--fg-2);
      font-size: var(--text-s);
      white-space: nowrap;
    }

    .kind::before {
      content: "";
      display: inline-block;
      inline-size: 0.6em;
      block-size: 0.6em;
      margin-inline-end: var(--space-3xs);
      border-radius: var(--radius-full);
      background: currentColor;
    }

    .more .name {
      color: var(--color-primary, var(--blue));
    }

    @media (prefers-reduced-motion: reduce) {
      .toggle svg {
        transition: none;
      }
    }
  `;

  static properties = {
    nodes: { attribute: false },
    selected: { type: String },
    start: { type: String },
    label: { type: String },
  } satisfies PropertyDeclarations;

  declare nodes: readonly TreeNode[];
  declare selected: string | undefined;
  declare start: string | undefined;
  declare label: string;

  #internals = this.attachInternals();
  #active: string | undefined;
  #focusActive = false;
  #moreFrom: { parent: string; index: number } | undefined;
  #rows: Row[] = [];
  #dialog: HTMLDialogElement | null = null;
  #seekSelected = false;
  #isUnseen = false;

  constructor() {
    super();
    this.addEventListener("wheel", () => (this.#isUnseen = false), { passive: true });
    this.nodes = [];
    this.selected = undefined;
    this.start = undefined;
    this.label = "Contexts";
  }

  get #sought(): string | undefined {
    return this.selected ?? this.start;
  }

  get #current(): string | undefined {
    const shown = (key: string | undefined) =>
      key !== undefined && this.#rows.some((row) => row.key === key);
    if (shown(this.#active)) return this.#active;
    if (shown(this.#sought)) return this.#sought;
    return this.#rows[0]?.key;
  }

  connectedCallback(): void {
    super.connectedCallback();
    this.#dialog = this.closest("dialog");
    this.#dialog?.addEventListener("toggle", this.#toggled);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#dialog?.removeEventListener("toggle", this.#toggled);
    this.#dialog = null;
  }

  /** Focuses the row in the Tab order: the last focused, else the selected, else the first. */
  focus(options?: FocusOptions): void {
    this.#rowElement(this.#current)?.focus(options);
  }

  protected willUpdate(changed: PropertyValues<this>): void {
    if (changed.has("selected") || changed.has("start")) this.#isUnseen = true;
    this.#rows = visibleRows(this.nodes);
    const from = this.#moreFrom;
    if (from && this.#active === `more:${from.parent}`) {
      const parent = this.#rows.find((row) => row.key === from.parent && !row.more)?.node;
      const isRead = !this.#rows.some((row) => row.key === this.#active);
      const read =
        parent?.children?.[from.index] ??
        (isRead ? (parent?.children?.at(-1) ?? parent) : undefined);
      if (read) {
        this.#active = read.id;
        this.#moreFrom = undefined;
        this.#focusActive ||= this.#hasFocus;
      }
    }
  }

  render() {
    const byKey = new Map(this.#rows.map((row) => [row.key, row]));
    const current = this.#current;
    const item = (row: Row | undefined): TemplateResult | typeof nothing => {
      if (!row) return nothing;
      const { node } = row;
      const children = node.expanded && node.children ? node.children : undefined;
      const more = children && node.more ? byKey.get(`more:${node.id}`) : undefined;
      return html`<li
        role="treeitem"
        data-key=${row.key}
        tabindex=${row.key === current ? 0 : -1}
        aria-labelledby=${`row-${row.key}`}
        aria-level=${row.level}
        aria-posinset=${row.position}
        aria-setsize=${row.size}
        aria-selected=${row.key === this.selected ? "true" : "false"}
        aria-expanded=${node.expandable ? (node.expanded ? "true" : "false") : nothing}
        aria-busy=${node.loading ? "true" : nothing}
      >
        <span class="row" id=${`row-${row.key}`} style=${depthOf(row)}>
          <span class="toggle" aria-hidden="true"
            >${node.expandable ? unsafeHTML(chevron) : nothing}</span
          >
          <span class="words"
            ><span class="name">${node.name}</span>${
              node.kind === "query" ? html` <span class="kind">${QUERY_LABEL}</span>` : nothing
            }</span
          >
        </span>
        ${
          children
            ? html`<ul role="group">
              ${repeat(
                children,
                (child) => child.id,
                (child) => item(byKey.get(child.id)),
              )}
              ${more ? this.#moreItem(more, current) : nothing}
            </ul>`
            : nothing
        }
      </li>`;
    };
    return html`<ul
      role="tree"
      aria-label=${this.label}
      @keydown=${this.#keydown}
      @click=${this.#click}
      @focusin=${this.#focusin}
    >
      ${repeat(
        this.nodes,
        (node) => node.id,
        (node) => item(byKey.get(node.id)),
      )}
    </ul>`;
  }

  #moreItem(row: Row, current: string | undefined) {
    return html`<li
      role="treeitem"
      class="more"
      data-key=${row.key}
      tabindex=${row.key === current ? 0 : -1}
      aria-labelledby=${`row-${row.key}`}
      aria-level=${row.level}
      aria-posinset=${row.position}
      aria-setsize=${row.size}
    >
      <span class="row" id=${`row-${row.key}`} style=${depthOf(row)}>
        <span class="toggle" aria-hidden="true"></span>
        <span class="words"><span class="name">${MORE_LABEL}</span></span>
      </span>
    </li>`;
  }

  protected updated(): void {
    if (this.#rows.some((row) => row.node.loading && !row.more)) {
      this.#internals.states.add("loading");
    } else {
      this.#internals.states.delete("loading");
    }
    if (this.#focusActive) {
      this.#focusActive = false;
      this.#rowElement(this.#current)?.focus();
    }
    const sought = this.#rowElement(this.#sought);
    if (this.#isUnseen && sought?.checkVisibility()) {
      this.#isUnseen = false;
      sought.querySelector(".row")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    if (this.#seekSelected && sought && this.#hasFocus) {
      this.#seekSelected = false;
      this.#active = this.#sought;
      sought.focus();
      this.requestUpdate();
    }
  }

  #toggled = async (event: Event): Promise<void> => {
    this.#seekSelected = false;
    if ((event as ToggleEvent).newState !== "open") return;
    if (this.#dialog?.querySelector("[autofocus]")) return;
    this.#active = undefined;
    this.requestUpdate();
    await this.updateComplete;
    this.focus();
    this.#seekSelected = this.#current !== this.#sought;
  };

  get #hasFocus(): boolean {
    return this.shadowRoot?.activeElement != null;
  }

  #rowElement(key: string | undefined): HTMLElement | null | undefined {
    if (key === undefined) return undefined;
    return this.shadowRoot?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
  }

  #rowOf(event: Event): Row | undefined {
    const element = (event.target as Element).closest<HTMLElement>("[role=treeitem]");
    return this.#rows.find((row) => row.key === element?.dataset.key);
  }

  #focusin = (event: FocusEvent): void => {
    const row = this.#rowOf(event);
    if (row && row.key !== this.#active) {
      this.#active = row.key;
      this.requestUpdate();
    }
  };

  #keydown = (event: KeyboardEvent): void => {
    this.#seekSelected = false;
    this.#isUnseen = false;
    if (!KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    const row = this.#rowOf(event);
    if (!row) return;
    event.preventDefault();
    this.#act(keyAction(this.#rows, row.key, event.key), row);
  };

  #click = (event: MouseEvent): void => {
    this.#seekSelected = false;
    this.#isUnseen = false;
    const row = this.#rowOf(event);
    if (!row) return;
    this.#active = row.key;
    const toggle = (event.target as Element).closest(".toggle") !== null;
    if (row.more) this.#act({ more: row.id }, row);
    else if (toggle && row.node.expandable) {
      this.#act(row.node.expanded ? { collapse: row.id } : { expand: row.id }, row);
    } else this.#act({ select: row.id }, row);
  };

  #act(action: ReturnType<typeof keyAction>, row: Row): void {
    if (!action) return;
    if ("focus" in action) {
      this.#active = action.focus;
      this.#focusActive = true;
      this.requestUpdate();
      return;
    }
    if ("more" in action) {
      this.#moreFrom = { parent: action.more, index: row.node.children?.length ?? 0 };
      emit<TreeEventDetail>(this, "more", { id: action.more });
      return;
    }
    if ("expand" in action) emit<TreeEventDetail>(this, "expand", { id: action.expand });
    else if ("collapse" in action) emit<TreeEventDetail>(this, "collapse", { id: action.collapse });
    else emit<TreeEventDetail>(this, "select", { id: action.select });
  }
}

define(tagName, ContextTree);

declare global {
  interface HTMLElementTagNameMap {
    "sl-context-tree": ContextTree;
  }
  interface HTMLElementEventMap {
    expand: CustomEvent<TreeEventDetail>;
    collapse: CustomEvent<TreeEventDetail>;
    more: CustomEvent<TreeEventDetail>;
  }
}
