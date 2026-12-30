// A chat's heading: its name, and beside it what can be done with it, Citations, Answers, Rename,
// and, apart, Delete. The room it has decides how the actions show: with their words, as glyphs
// with a hint, or the first two as glyphs and the last two in a menu, the first of these that
// leaves the name on two lines at most; a name longer than that has a line of its own over them. An
// action that can't be used stays, and says why: in its hint, which a press on it shows too, in its
// description, and in the menu under its word. The arrows, Home, and End go through the menu, and
// Escape closes it alone.

import kebab from "@standards-lab/web-icons/octicon/kebab-horizontal-16";
import note from "@standards-lab/web-icons/octicon/note-16";
import pencil from "@standards-lab/web-icons/octicon/pencil-16";
import quote from "@standards-lab/web-icons/octicon/quote-16";
import trash from "@standards-lab/web-icons/octicon/trash-16";

import { glyphButton } from "./glyph-button.ts";

/** The actions, in their order. */
export const CHAT_ACTIONS = ["citations", "answers", "rename", "delete"] as const;

/** One of the actions. */
export type ChatAction = (typeof CHAT_ACTIONS)[number];

/** Why each action can't be used, undefined for one that can. */
export type Refusals = Readonly<Record<ChatAction, string | undefined>>;

const LABELS: Record<ChatAction, string> = {
  citations: "Citations",
  answers: "Answers",
  rename: "Rename",
  delete: "Delete",
};

const GLYPHS: Record<ChatAction, string> = {
  citations: quote,
  answers: note,
  rename: pencil,
  delete: trash,
};

const IN_MENU: readonly ChatAction[] = ["rename", "delete"];

const MENU_LABEL = "More actions";

const FORMS = ["words", "glyphs", "menu"] as const;

const LINES = 2;

const NAME_ROOM = 11;

const linesOf = (name: HTMLElement): number => {
  const { lineHeight, paddingTop, paddingBottom } = getComputedStyle(name);
  const height = name.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom);
  return Math.round(height / parseFloat(lineHeight));
};

const span = (className: string, text = ""): HTMLElement => {
  const element = document.createElement("span");
  element.className = className;
  element.textContent = text;
  return element;
};

/** The heading as `element`, whose actions call `press`, until `signal` aborts. */
export class ChatHead {
  /** The heading and its actions, to stand in the view. */
  readonly element = document.createElement("div");
  readonly #name = document.createElement("h2");
  readonly #actions = document.createElement("div");
  readonly #menu = document.createElement("div");
  readonly #buttons = new Map<ChatAction, [HTMLButtonElement, HTMLElement]>();
  readonly #items = new Map<ChatAction, [HTMLButtonElement, HTMLElement]>();
  readonly #press: (action: ChatAction) => void;

  constructor(press: (action: ChatAction) => void, signal: AbortSignal) {
    this.#press = press;
    this.element.className = "chat-head";
    this.#name.className = "chat-name";
    this.#name.tabIndex = -1;
    this.#actions.className = "chat-actions";
    this.#actions.setAttribute("role", "group");
    this.#actions.setAttribute("aria-label", "Chat actions");
    for (const action of CHAT_ACTIONS) this.#actions.append(...this.#button(action));
    this.#actions.append(...this.#more());
    this.element.append(this.#name, this.#actions);
    const sized = new ResizeObserver(() => this.#fit());
    sized.observe(this.element);
    signal.addEventListener("abort", () => sized.disconnect());
  }

  /** Shows `name`, and why each action can't be used, by `refusals`. */
  show(name: string, refusals: Refusals): void {
    for (const action of CHAT_ACTIONS) this.#refuse(action, refusals[action]);
    if (this.#name.textContent === name) return;
    this.#name.textContent = name;
    this.#fit();
  }

  #button(action: ChatAction): [HTMLButtonElement, HTMLElement] {
    const own = glyphButton(LABELS[action], GLYPHS[action], `chat-${action}-hint`);
    const [button, hint] = own;
    button.dataset.action = action;
    if (action === "delete") button.classList.add("button-red");
    button.append(span("chat-action-word", LABELS[action]));
    button.addEventListener("click", () => {
      if (button.ariaDisabled !== "true") this.#press(action);
      else if (!hint.matches(":popover-open")) hint.showPopover({ source: button });
    });
    this.#buttons.set(action, own);
    return own;
  }

  #more(): [HTMLButtonElement, HTMLElement, HTMLElement] {
    const [button, hint] = glyphButton(MENU_LABEL, kebab, "chat-more-hint");
    button.classList.add("chat-more");
    button.setAttribute("popovertarget", "chat-menu");
    button.setAttribute("aria-haspopup", "menu");
    const menu = this.#menu;
    menu.id = "chat-menu";
    menu.className = "chat-menu";
    menu.setAttribute("popover", "");
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", MENU_LABEL);
    menu.append(...IN_MENU.map((action) => this.#item(action)));
    menu.addEventListener("keydown", (event) => this.#step(event));
    return [button, hint, menu];
  }

  #item(action: ChatAction): HTMLButtonElement {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "chat-menu-item";
    item.dataset.action = action;
    item.tabIndex = -1;
    item.autofocus = action === IN_MENU[0];
    item.setAttribute("role", "menuitem");
    item.innerHTML = GLYPHS[action];
    const words = span("chat-menu-words", LABELS[action]);
    const why = span("chat-menu-why");
    words.append(why);
    item.append(words);
    item.addEventListener("click", () => {
      if (item.ariaDisabled === "true") return;
      this.#menu.hidePopover();
      this.#press(action);
    });
    this.#items.set(action, [item, why]);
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

  #refuse(action: ChatAction, why: string | undefined): void {
    const [button, hint] = this.#buttons.get(action) ?? [];
    const [item, reason] = this.#items.get(action) ?? [];
    for (const control of [button, item]) {
      if (!control) continue;
      control.ariaDisabled = why === undefined ? null : "true";
    }
    button?.setAttribute("aria-description", why ?? "");
    if (hint) hint.textContent = why === undefined ? LABELS[action] : `${LABELS[action]}. ${why}`;
    if (reason) reason.textContent = why ?? "";
  }

  #fit(): void {
    const { element } = this;
    if (element.clientWidth === 0) return;
    const focused = this.#actions.contains(document.activeElement);
    const room = NAME_ROOM * parseFloat(getComputedStyle(document.documentElement).fontSize);
    const isOne = (isRight: () => boolean) =>
      FORMS.some((form) => {
        element.dataset.form = form;
        return isRight();
      });
    delete element.dataset.beneath;
    const isBeside = isOne(() => this.#name.clientWidth >= room && linesOf(this.#name) <= LINES);
    if (!isBeside) {
      element.dataset.beneath = "";
      isOne(() => this.#actions.scrollWidth <= element.clientWidth);
    }
    if (focused && !document.activeElement?.checkVisibility()) {
      this.#actions.querySelector<HTMLElement>(".chat-more")?.focus();
    }
  }
}
