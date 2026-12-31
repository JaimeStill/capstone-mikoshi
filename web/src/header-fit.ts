// The header's one row, whatever room it has. Its forms, in the order they are tried, are: with the
// caps of its keys; without them; with the search as a button, whose field takes the row until it
// is left; and with actions in a menu, two at least, Signals, Help, Settings, and Upload in that
// order, until all four are in it, when the title is cut as well, and at the last what lies between
// the parts gives way. The first form whose parts end inside the row is the one drawn, by what the
// page measures, so it holds in any font and at any text size, and the same room always gives the
// same form. It is measured anew as the header or its title changes size.
//
// The focus never goes with a part that goes: it moves to what stands in that part's place, the
// menu's button for an action that went into the menu, the action for its menu item, and the field
// for the search's button; and a dialog that closes after what it was opened from went gives the
// focus to what stands for that. A search under way keeps the field, and takes the row, as the room
// for it goes. The row comes back once the focus leaves the field and the button beside it; Escape,
// and that button, lead back to the search's button, and Tab goes on from there.
//
// The keys of the header's buttons are the foundation's, by their data-keys, which bind while the
// button shows; the entry binds the same keys for while it doesn't.
// See ../../docs/client.md

import { rowStep } from "./components/row-steps.ts";

/** A key of one of the header's buttons, what it does, and the press of a button out of sight. */
export interface HeaderKey {
  keys: string;
  label: string;
  press: () => void;
}

interface Form {
  name: "caps" | "field" | "button" | "menu" | "cut" | "tight";
  folded: number;
}

const FORMS: readonly Form[] = [
  { name: "caps", folded: 0 },
  { name: "field", folded: 0 },
  { name: "button", folded: 0 },
  { name: "menu", folded: 2 },
  { name: "menu", folded: 3 },
  { name: "cut", folded: 4 },
  { name: "tight", folded: 4 },
];

const isShown = (element: Element): boolean => element.checkVisibility();

function part<T extends HTMLElement>(of: ParentNode, selector: string): T {
  const found = of.querySelector<T>(selector);
  if (!found) throw new Error(`the page's header has no ${selector}`);
  return found;
}

/** The fit of `header`, the page's own, from its making on. */
export class HeaderFit {
  readonly #header: HTMLElement;
  readonly #actions: HTMLElement;
  readonly #form: HTMLElement;
  readonly #field: HTMLElement;
  readonly #close: HTMLElement;
  readonly #search: HTMLElement;
  readonly #more: HTMLElement;
  readonly #menu: HTMLElement;
  readonly #notices: HTMLElement;
  readonly #items = new Map<HTMLButtonElement, HTMLButtonElement>();
  #opener: HTMLElement | undefined;

  constructor(header: HTMLElement) {
    this.#header = header;
    this.#actions = part(header, ".header-actions");
    this.#form = part(header, ".header-search");
    this.#field = part(this.#form, "input");
    this.#close = part(this.#form, ".header-search-close");
    this.#search = part(header, ".header-search-open");
    this.#more = part(header, ".header-more");
    this.#menu = part(header, "#header-menu");
    this.#notices = part(document, "#notices");
    for (const button of header.querySelectorAll<HTMLButtonElement>("[data-folds]")) {
      this.#items.set(button, this.#item(button));
    }
    this.#menu.append(...this.#items.values());
    this.#menu.addEventListener("keydown", (event) => this.#step(event));
    this.#search.addEventListener("click", () => this.#take());
    this.#close.addEventListener("click", () => this.#leave());
    this.#form.addEventListener("keydown", (event) => this.#leaveBy(event));
    this.#form.addEventListener("focusout", ({ relatedTarget }) => {
      if (this.#form.contains(relatedTarget as Node | null)) return;
      if (!this.#form.contains(document.activeElement)) delete header.dataset.searching;
    });
    this.#followDialogs();
    this.#fit();
    const sized = new ResizeObserver(() => this.#fit());
    sized.observe(header);
    sized.observe(part(header, "h1"));
  }

  /** The keys of the header's buttons, in their order, but the search's, whose field or button is
   * always in sight. */
  keys(): HeaderKey[] {
    return [...this.#header.querySelectorAll<HTMLButtonElement>("button[data-keys]")]
      .filter((button) => button !== this.#search)
      .map((button) => ({
        keys: button.dataset.keys ?? "",
        label: button.ariaLabel ?? "",
        press: () => this.#press(button),
      }));
  }

  #item(button: HTMLButtonElement): HTMLButtonElement {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "action-menu-item";
    item.tabIndex = -1;
    item.autofocus = true;
    item.setAttribute("role", "menuitem");
    const word = document.createElement("span");
    word.textContent = button.ariaLabel;
    const parts = [...button.querySelectorAll("svg, kbd")].map((it) => it.cloneNode(true));
    item.append(...parts.toSpliced(1, 0, word));
    for (const cap of item.querySelectorAll("kbd")) cap.ariaHidden = "true";
    item.addEventListener("click", () => this.#press(button));
    return item;
  }

  #press(button: HTMLButtonElement): void {
    this.#menu.hidePopover();
    delete this.#header.dataset.searching;
    (isShown(button) ? button : this.#more).focus({ preventScroll: true });
    button.click();
    this.#opener = button;
  }

  #step(event: KeyboardEvent): void {
    if (event.key === "Escape") event.stopPropagation();
    if (event.key === "Tab") this.#menu.hidePopover();
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const items = [...this.#items.values()].filter(({ hidden }) => !hidden);
    const at = items.findIndex((item) => item === document.activeElement);
    const to = rowStep(event.key, at, items.length);
    if (to === undefined) return;
    event.preventDefault();
    items[Math.max(to, 0)].focus();
  }

  #take(): void {
    this.#menu.hidePopover();
    this.#notices.hidePopover();
    this.#header.dataset.searching = "";
    this.#field.focus();
  }

  #leave(): void {
    delete this.#header.dataset.searching;
    this.#search.focus();
  }

  #leaveBy(event: KeyboardEvent): void {
    if (this.#header.dataset.searching === undefined || event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.#leave();
    }
    const edge = event.shiftKey ? this.#field : this.#close;
    if (event.key === "Tab" && event.target === edge) this.#leave();
  }

  #followDialogs(): void {
    const isLast = (target: EventTarget | null) =>
      target instanceof HTMLDialogElement && !document.querySelector("dialog:modal");
    document.addEventListener(
      "beforetoggle",
      ({ target, newState }) => {
        if (newState !== "open" || !isLast(target)) return;
        const { activeElement } = document;
        this.#opener = this.#header.contains(activeElement)
          ? (activeElement as HTMLElement)
          : undefined;
      },
      { capture: true },
    );
    document.addEventListener(
      "close",
      ({ target }) => {
        if (!isLast(target) || !this.#opener) return;
        const { activeElement } = document;
        if (activeElement && activeElement !== document.body && isShown(activeElement)) return;
        this.#standIn(this.#opener).focus();
      },
      { capture: true },
    );
  }

  #standIn(element: HTMLElement): HTMLElement {
    if (isShown(element)) return element;
    for (const [button, item] of this.#items) {
      if (element === this.#more && !button.hidden) return button;
      if (element === item || element === button) return isShown(button) ? button : this.#more;
    }
    return isShown(this.#field) ? this.#field : this.#search;
  }

  #draw({ name, folded }: Form): void {
    this.#header.dataset.form = name;
    for (const [button, item] of this.#items) {
      button.hidden = Number(button.dataset.folds) <= folded;
      item.hidden = !button.hidden;
    }
    this.#more.hidden = folded === 0;
  }

  #isInRow(): boolean {
    const end = parseFloat(getComputedStyle(this.#header).paddingInlineEnd);
    const row = this.#header.getBoundingClientRect().right - end;
    return this.#actions.getBoundingClientRect().right <= row + 0.5;
  }

  #fit(): void {
    if (this.#header.clientWidth === 0) return;
    const held = document.activeElement as HTMLElement | null;
    delete this.#header.dataset.searching;
    const form = FORMS.find((it) => {
      this.#draw(it);
      return this.#isInRow();
    });
    const isField = form?.name === "caps" || form?.name === "field";
    if (!isField && this.#form.contains(held)) this.#header.dataset.searching = "";
    if (!held || !this.#header.contains(held)) return;
    const stands = this.#standIn(held);
    if (this.#menu.contains(held) && stands !== held) this.#menu.hidePopover();
    if (document.activeElement !== stands) stands.focus();
  }
}

let shared: HeaderFit | undefined;

/** The fit of the page's header, made on the first call. */
export function headerFit(): HeaderFit {
  shared ??= new HeaderFit(part(document, "body > header"));
  return shared;
}
