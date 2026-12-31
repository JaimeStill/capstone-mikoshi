// The bar of a view about one thing: the thing's name as the view's heading, and beside it what can
// be done with it, a destructive action apart. The room it has decides how the actions show: with
// their words and keys, with their words, the main action alone with its word, as glyphs with a
// hint, or with those that fold in a menu, the first of these that leaves the name on two lines at
// most; a name longer than that has a line of its own over them. Something else can lead the bar in
// the name's place, as a context's tabs do, and says itself whether it has its room. An action that
// can't be used stays, and says why: in its hint, which a press on it shows too, in its
// description, and in the menu under its word. The arrows, Home, and End go through the menu, and
// Escape closes it alone.

import kebab from "@standards-lab/web-icons/octicon/kebab-horizontal-16";

import { glyphButton } from "./glyph-button.ts";

/** One thing to do, called `id` in the bar: its word, its glyph's markup, and what a press does. */
export interface BarAction<Id extends string> {
  id: Id;
  word: string;
  glyph: string;
  press: () => void;
  /** The key that does the same, which the view binds and the bar shows where there is room. */
  key?: string;
  /** Whether it is the main one, which keeps its word longest. */
  isMain?: boolean;
  /** Whether it goes into the menu where there is little room. */
  folds?: boolean;
  /** Whether it destroys the thing, and so stands apart, the last of all. */
  destroys?: boolean;
}

/** What stands in the name's place: its parts, whether they have their room beside the actions, and
 * the one whose size says that this may have changed. */
export interface BarLead {
  parts: readonly HTMLElement[];
  hasRoom(): boolean;
  sized: Element;
}

/** What a bar holds: `id`, which starts the ids of its parts in the page, `label`, what its actions
 * are called together, the actions in their order, and what leads it where that isn't a name. */
export interface BarParts<Id extends string> {
  id: string;
  label: string;
  actions: readonly BarAction<Id>[];
  lead?: BarLead;
}

/** Why each action can't be used, undefined for one that can. */
export type Refusals<Id extends string> = Readonly<Record<Id, string | undefined>>;

type Form = "keys" | "words" | "main" | "glyphs" | "menu";

const MENU_LABEL = "More actions";

const LINES = 2;

const NAME_ROOM = 11;

const linesOf = (name: HTMLElement): number => {
  const { lineHeight, paddingTop, paddingBottom } = getComputedStyle(name);
  const height = name.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom);
  return Math.round(height / parseFloat(lineHeight));
};

/** Whether `name` has its room beside the actions: a word's at least, and two lines at most. */
export const nameHasRoom = (name: HTMLElement): boolean => {
  const { fontSize } = getComputedStyle(document.documentElement);
  return name.clientWidth >= NAME_ROOM * parseFloat(fontSize) && linesOf(name) <= LINES;
};

const span = (className: string, text = ""): HTMLElement => {
  const element = document.createElement("span");
  element.className = className;
  element.textContent = text;
  return element;
};

const keyCap = (key: string): HTMLElement => {
  const cap = document.createElement("kbd");
  cap.setAttribute("aria-hidden", "true");
  cap.textContent = key;
  return cap;
};

const formsOf = (actions: readonly BarAction<string>[]): Form[] => [
  ...(actions.some(({ key }) => key !== undefined) ? ["keys" as const] : []),
  "words",
  ...(actions.some(({ isMain }) => isMain) ? ["main" as const] : []),
  "glyphs",
  ...(actions.some(({ folds }) => folds) ? ["menu" as const] : []),
];

/** The bar as `element`, until `signal` aborts. */
export class ActionBar<Id extends string> {
  /** The name and the actions, to stand in the view. */
  readonly element = document.createElement("div");
  readonly #id: string;
  readonly #ids: readonly Id[];
  readonly #forms: readonly Form[];
  readonly #lead: BarLead | undefined;
  readonly #name = document.createElement("h2");
  readonly #actions = document.createElement("div");
  readonly #menu = document.createElement("div");
  readonly #buttons = new Map<Id, [HTMLButtonElement, HTMLElement, string]>();
  readonly #items = new Map<Id, [HTMLButtonElement, HTMLElement]>();

  constructor({ id, label, actions, lead }: BarParts<Id>, signal: AbortSignal) {
    this.#id = id;
    this.#ids = actions.map((action) => action.id);
    this.#forms = formsOf(actions);
    this.#lead = lead;
    this.element.className = "action-bar";
    this.element.dataset.form = "glyphs";
    this.#name.className = "action-bar-name";
    this.#name.tabIndex = -1;
    this.#actions.className = "action-bar-actions";
    this.#actions.setAttribute("role", "group");
    this.#actions.setAttribute("aria-label", label);
    for (const action of actions) this.#actions.append(...this.#button(action));
    const folding = actions.filter(({ folds }) => folds);
    if (folding.length > 0) this.#actions.append(...this.#more(folding));
    this.element.append(...(lead?.parts ?? [this.#name]), this.#actions);
    const sized = new ResizeObserver(() => this.fit());
    sized.observe(this.element);
    if (lead) sized.observe(lead.sized);
    signal.addEventListener("abort", () => sized.disconnect());
  }

  /** Shows `name`, and why each action can't be used, by `refusals`. */
  show(name: string, refusals: Refusals<Id>): void {
    this.allow(refusals);
    if (this.#name.textContent === name) return;
    this.#name.textContent = name;
    this.fit();
  }

  /** Shows why each action can't be used, by `refusals`. */
  allow(refusals: Refusals<Id>): void {
    for (const id of this.#ids) this.#refuse(id, refusals[id]);
  }

  /** Marks `id`, an action that shows something and puts it away, as on or off. */
  turn(id: Id, isOn: boolean): void {
    this.#buttons.get(id)?.[0].setAttribute("aria-pressed", String(isOn));
  }

  #button(action: BarAction<Id>): [HTMLButtonElement, HTMLElement] {
    const { id, word, glyph, key, isMain = false, folds = false, destroys = false } = action;
    const [button, hint] = glyphButton(word, glyph, `${this.#id}-${id}-hint`);
    button.dataset.action = id;
    button.classList.toggle("button-blue", isMain);
    button.classList.toggle("button-red", destroys);
    button.classList.toggle("is-main", isMain);
    button.classList.toggle("folds", folds);
    button.classList.toggle("destroys", destroys);
    button.append(span("action-word", word));
    if (key !== undefined) button.append(keyCap(key));
    button.addEventListener("click", () => {
      if (button.ariaDisabled !== "true") action.press();
      else if (!hint.matches(":popover-open")) hint.showPopover({ source: button });
    });
    this.#buttons.set(id, [button, hint, word]);
    return [button, hint];
  }

  #more(folding: readonly BarAction<Id>[]): [HTMLButtonElement, HTMLElement, HTMLElement] {
    const [button, hint] = glyphButton(MENU_LABEL, kebab, `${this.#id}-more-hint`);
    const menu = this.#menu;
    menu.id = `${this.#id}-menu`;
    button.classList.add("action-more");
    button.setAttribute("popovertarget", menu.id);
    button.setAttribute("aria-haspopup", "menu");
    menu.className = "action-menu";
    menu.setAttribute("popover", "");
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", MENU_LABEL);
    menu.append(...folding.map((action) => this.#item(action)));
    menu.querySelector("button")?.setAttribute("autofocus", "");
    menu.addEventListener("keydown", (event) => this.#step(event));
    return [button, hint, menu];
  }

  #item({ id, word, glyph, press, destroys = false }: BarAction<Id>): HTMLButtonElement {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "action-menu-item";
    item.classList.toggle("destroys", destroys);
    item.dataset.action = id;
    item.tabIndex = -1;
    item.setAttribute("role", "menuitem");
    item.innerHTML = glyph;
    const words = span("action-menu-words", word);
    const why = span("action-menu-why");
    words.append(why);
    item.append(words);
    item.addEventListener("click", () => {
      if (item.ariaDisabled === "true") return;
      this.#menu.hidePopover();
      press();
    });
    this.#items.set(id, [item, why]);
    return item;
  }

  #step(event: KeyboardEvent): void {
    if (event.key === "Escape") event.stopPropagation();
    if (event.key === "Tab") this.#menu.hidePopover();
    const items = [...this.#items.values()].map(([item]) => item);
    const at = items.findIndex((item) => item === document.activeElement);
    const last = items.length - 1;
    const to = {
      ArrowDown: Math.min(at + 1, last),
      ArrowUp: Math.max(at - 1, 0),
      Home: 0,
      End: last,
    }[event.key];
    if (to === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    items[to].focus();
  }

  #refuse(id: Id, why: string | undefined): void {
    const [button, hint, word] = this.#buttons.get(id) ?? [];
    const [item, reason] = this.#items.get(id) ?? [];
    for (const control of [button, item]) {
      if (!control) continue;
      control.ariaDisabled = why === undefined ? null : "true";
    }
    button?.setAttribute("aria-description", why ?? "");
    if (hint && word) hint.textContent = why === undefined ? word : `${word}. ${why}`;
    if (reason) reason.textContent = why ?? "";
  }

  /** Gives the actions the form their room allows, as the bar does by itself whenever its size or
   * its lead's changes. */
  fit(): void {
    const { element } = this;
    const lead = this.#lead;
    if (element.clientWidth === 0) return;
    const focused = this.#actions.contains(document.activeElement);
    const isOne = (isRight: () => boolean) =>
      this.#forms.some((form) => {
        element.dataset.form = form;
        return isRight();
      });
    delete element.dataset.beneath;
    const isBeside = isOne(() => {
      const isInside = this.#actions.offsetWidth <= element.clientWidth;
      return isInside && (lead ? lead.hasRoom() : nameHasRoom(this.#name));
    });
    if (!isBeside) {
      element.dataset.beneath = "";
      isOne(() => this.#actions.scrollWidth <= element.clientWidth);
    }
    if (focused && !document.activeElement?.checkVisibility()) {
      this.#actions.querySelector<HTMLElement>(".action-more")?.focus();
    }
  }
}
