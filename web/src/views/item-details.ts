// The details of an item, closed until a person asks for them: two tabs, Metadata and Events, each
// a region that scrolls by itself. They stand beside the item's content where the view itself has
// room for both, and else lie over it as a dialog, a drawer at the inline end or, in a small
// window, the whole of it. Beside the content they stay open from item to item, on the tab last
// chosen, until the page is loaded again; over it they go with their item. When the room goes they
// close, and are back once there is room again; when it comes, open ones stay open beside. Beside
// the content, opening leaves the focus where it is, and Escape closes them once nothing lies over
// the view; over it, the dialog holds the focus and closes by itself. A focus that was inside goes
// back to what opened them, or to their button in the bar. Metadata shows what is known of the
// item, and nothing of what isn't; what is known late, a length and a picture's size, has its row
// held, and the contexts' paths come last and show from the first on, so that nothing that shows
// moves. Events shows the five steps of its latest run
// (domains/stages.ts) under how the run stands and, where it ended early, why, in the service's
// words or, where it gave none, in words that say so. From when a run goes on, what stands over the
// steps has one height, in which a long reason scrolls, and the note of Processing three lines and
// a half, for its replica's name, a longer one scrolling, so that no step moves as the run goes on
// and ends. The reason of a run that had ended takes eight lines at most, and scrolls past that.
// What scrolls takes the focus, so that the keyboard reads it whole. Events that are no longer
// heard, a record that can't be read, and one whose first read takes long are said over all of it,
// with one way to try them again, which says that it does until each has answered.
// See ../../../docs/client.md

import "@standards-lab/web-components/stage-timeline.js";
import {
  formatBytes,
  formatDate,
  formatDateTime,
  formatDuration,
} from "@standards-lab/web-foundation/format.js";
import x from "@standards-lab/web-icons/octicon/x-16";

import "../components/context-path.ts";
import { pathNames } from "../domains/contexts.ts";
import { typeLabel } from "../domains/items.ts";
import type { IngestState, Item, ItemType } from "../domains/items.ts";
import { STAGES } from "../domains/stages.ts";
import type { ItemRun, RunEnd } from "../domains/stages.ts";
import { contextsService } from "../page-contexts.ts";
import { glyphButton } from "./glyph-button.ts";

/** The key that opens the details and closes them. */
export const DETAILS_KEY = "i";

/** What Help calls that key. */
export const DETAILS_KEY_LABEL = "Show or hide an item's details";

/** The room the view needs for the details beside its content, in the root's em: across, their own
 * 19 and the content's 32, and down. */
export const ROOM = { across: 51, down: 24 } as const;

/** How many of an item's contexts Metadata names. */
export const NAMED = 20;

/** What Metadata says of each ingest state. */
export const STATUS: Readonly<Record<IngestState, string>> = {
  pending: "Waiting to be read",
  running: "Being read",
  completed: "Ready",
  incomplete: "Read in part",
  failed: "Couldn't be read",
  cancelled: "Stopped",
};

/** What Events says of a run whose record lacks a time that it had. */
export const LACKS = "Some details are no longer kept.";

/** What Events says once the item's events are no longer heard. */
export const UNHEARD = "Updates about this file no longer arrive.";

/** What Events says, before why, when the record of the item's runs couldn't be read. */
export const UNREAD = "What happened to this file couldn't be read.";

/** What the button says that tries both again. */
export const AGAIN = "Try again";

/** What it says while it does. */
export const TRYING = "Trying again…";

/** What Events says until the record of the item's runs is read. */
export const READING_STORY = "Reading what happened…";

/** What Events says of a run that ended early, where the service gave no reason. */
export const NO_REASON = "The service gave no reason.";

/** What Events says of content that was read before the item was added. */
export const OLDER = "Mikoshi had read this content for another file before this one was added.";

const TYPES: Readonly<Record<ItemType, string | undefined>> = {
  file: undefined,
  record: "Record",
  analysis: "Analysis",
};

const TABS = [
  ["metadata", "Metadata"],
  ["events", "Events"],
] as const;

type Tab = (typeof TABS)[number][0];

const HELD_NOTE = new CSSStyleSheet();
HELD_NOTE.replaceSync(`
  :host([data-held]) [data-name="${STAGES.processing}"] > .note {
    display: block;
    block-size: 3.5lh;
    overflow-y: auto;
  }
`);

const kept: { isOpen: boolean; tab: Tab } = { isOpen: false, tab: "metadata" };

/** What the details stand on: `view`, the item's view, whose room decides where they show;
 * `button`, what shows and hides them, which takes the focus when what opened them is gone;
 * `turned`, told whether they show each time that changes; and `again`, which tries again what
 * failed, as Events says. */
export interface DetailsHost {
  view: HTMLElement;
  button: () => HTMLElement;
  turned: (isOpen: boolean) => void;
  again: () => void;
}

/** What keeps Events from telling how the item's runs went: `isUnheard`, whether its events are no
 * longer heard; `unread`, why their record couldn't be read; `isSlow`, whether its first read takes
 * long; and `isTrying`, whether any of it is being tried again. */
export interface Trouble {
  isUnheard: boolean;
  unread?: string;
  isSlow: boolean;
  isTrying: boolean;
}

function focused(): Element | undefined {
  let { activeElement } = document;
  while (activeElement?.shadowRoot?.activeElement) {
    activeElement = activeElement.shadowRoot.activeElement;
  }
  return activeElement === null || activeElement === document.body ? undefined : activeElement;
}

const isField = (target: EventTarget | undefined): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches("input, textarea, select"));

const textLine = (className: string, text = ""): HTMLElement => {
  const line = document.createElement("p");
  line.className = className;
  line.textContent = text;
  line.hidden = text === "";
  return line;
};

const whole = (text: string): HTMLElement => {
  const element = document.createElement("span");
  element.className = "text-nowrap";
  element.textContent = text;
  return element;
};

function added(at: string): HTMLElement {
  const date = new Date(at);
  const time = document.createElement("time");
  time.dateTime = at;
  time.append(
    whole(`${formatDate(date)},`),
    " ",
    whole(formatDateTime(date, undefined, { dateStyle: undefined, timeStyle: "short" })),
  );
  return time;
}

function whyEnded({ outcome, reason }: RunEnd): string {
  return reason ?? (outcome === "completed" ? "" : NO_REASON);
}

function howRun({ end, state }: ItemRun): string {
  if (!end) return STATUS[state];
  const on = end.at === undefined ? "" : ` on ${formatDate(new Date(end.at))}`;
  if (end.outcome !== "completed") return `${STATUS[end.outcome]}${on}`;
  const took =
    end.took === undefined ? "" : ` in ${formatDuration(end.took, undefined, { style: "narrow" })}`;
  return `Processed${took}${on}`;
}

/** The details, as `beside` and `over`, which their view holds, until `signal` aborts. */
export class ItemDetails {
  /** The details beside the content, hidden while they don't stand there. */
  readonly beside = document.createElement("section");
  /** The details over the content. */
  readonly over = document.createElement("dialog");
  readonly #host: DetailsHost;
  readonly #signal: AbortSignal;
  readonly #head = document.createElement("div");
  readonly #name = document.createElement("h2");
  readonly #close: HTMLButtonElement;
  readonly #tabs = new Map<Tab, [HTMLButtonElement, HTMLElement]>();
  readonly #facts = document.createElement("dl");
  readonly #paths = document.createElement("ul");
  readonly #trouble = document.createElement("div");
  readonly #ails = textLine("item-trouble-says");
  readonly #again = document.createElement("button");
  readonly #run = document.createElement("div");
  readonly #how = textLine("item-run-how", READING_STORY);
  readonly #why = textLine("item-run-why");
  readonly #lacks = textLine("text-quiet-s", LACKS);
  readonly #older = textLine("text-quiet-s", OLDER);
  readonly #timeline = document.createElement("sl-stage-timeline");
  #isBeside: boolean | undefined;
  #opener: Element | undefined;
  #item: Item | undefined;
  #status: IngestState | undefined;
  #picture: string | undefined;
  #hasPaths = false;
  #isWithout = false;

  constructor(host: DetailsHost, signal: AbortSignal) {
    this.#host = host;
    this.#signal = signal;
    const list = document.createElement("div");
    list.className = "item-details-tabs";
    list.setAttribute("role", "tablist");
    list.setAttribute("aria-label", "Details");
    for (const [tab, word] of TABS) list.append(this.#tab(tab, word));
    list.addEventListener("keydown", (event) => this.#step(event));
    const [close, hint] = glyphButton("Close", x, "item-details-close-hint");
    close.classList.add("item-details-close");
    const cap = document.createElement("span");
    cap.setAttribute("aria-hidden", "true");
    const key = document.createElement("kbd");
    key.textContent = "Esc";
    cap.append(key);
    close.append(cap);
    close.addEventListener("click", () => this.close());
    this.#close = close;
    this.#head.className = "item-details-head";
    this.#head.append(list, close, hint);
    this.#facts.className = "item-facts";
    this.#paths.className = "item-fact-paths list-bare";
    this.#panel("metadata").append(this.#facts);
    this.#trouble.className = "item-trouble";
    this.#trouble.tabIndex = -1;
    this.#trouble.hidden = true;
    this.#ails.setAttribute("role", "status");
    this.#ails.hidden = false;
    this.#again.type = "button";
    this.#again.className = "button";
    const words = document.createElement("span");
    words.className = "alternatives";
    words.append(
      ...[AGAIN, TRYING].map((word) => {
        const held = document.createElement("span");
        held.textContent = word;
        return held;
      }),
    );
    this.#again.append(words);
    this.#tries(false);
    this.#again.addEventListener("click", () => {
      if (this.#again.ariaDisabled !== "true") host.again();
    });
    this.#trouble.append(this.#ails, this.#again);
    this.#run.className = "item-run";
    this.#run.tabIndex = -1;
    this.#run.append(this.#how, this.#why, this.#lacks, this.#older);
    this.#panel("events").append(this.#trouble, this.#run, this.#timeline);
    void this.#timeline.updateComplete.then(() => {
      this.#timeline.shadowRoot?.adoptedStyleSheets.push(HELD_NOTE);
    });
    for (const line of [this.#lacks, this.#older, this.#timeline]) line.hidden = true;
    this.#name.className = "item-details-name";
    this.beside.className = "item-details";
    this.beside.hidden = true;
    this.over.className = "item-details";
    this.over.setAttribute("closedby", "any");
    this.over.append(this.#name);
    this.#place(this.over);
    this.over.addEventListener("close", () => {
      if (this.#isBeside || this.#isWithout || this.over.open) return;
      this.#draw();
      if (focused() === undefined) this.#giveBack();
    });
    this.#choose(kept.tab);
    document.addEventListener("keydown", (event) => this.#escape(event), { signal });
    const sized = new ResizeObserver(([{ contentRect }]) => this.#settle(contentRect));
    sized.observe(host.view);
    const run = this.#run;
    const filled = new ResizeObserver(() => {
      run.tabIndex = run.scrollHeight > run.clientHeight + 1 ? 0 : -1;
    });
    for (const part of [run, ...run.children]) filled.observe(part);
    signal.addEventListener("abort", () => {
      sized.disconnect();
      filled.disconnect();
    });
  }

  /** Whether they show. */
  get isOpen(): boolean {
    return !this.#isWithout && (this.#isBeside ? kept.isOpen : this.over.open);
  }

  /** Shows them where they don't show, and closes them where they do. */
  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  /** Shows them, beside the content or over it. */
  open(): void {
    if (this.isOpen) return;
    this.#opener = focused();
    if (this.#isBeside) kept.isOpen = true;
    else this.over.showModal();
    this.#draw();
  }

  /** Shows them on Events with the focus on why the run ended early, or, where nothing is known of
   * the run, on why that is. What has the focus now gets it back as they close. */
  openWhy(): void {
    const opener = focused();
    this.#choose("events");
    this.open();
    this.#opener = opener;
    const isUnknown = this.#timeline.hidden && !this.#trouble.hidden;
    (isUnknown ? this.#trouble : this.#run).focus();
  }

  /** Closes them. */
  close(): void {
    if (!this.isOpen) return;
    if (!this.#isBeside) {
      this.over.close();
      return;
    }
    const wasInside = this.beside.contains(document.activeElement);
    kept.isOpen = false;
    this.#draw();
    if (wasInside) this.#giveBack();
  }

  /** Takes `item` as the one they are of; `status` says where its ingest stands. */
  show(item: Item): void {
    this.#item = item;
    this.#name.textContent = item.name;
    for (const place of [this.beside, this.over]) {
      place.setAttribute("aria-label", `Details of ${item.name}`);
    }
    const { length } = item.contexts;
    this.#paths.append(
      ...item.contexts.slice(0, NAMED).map(() => {
        const row = document.createElement("li");
        row.className = "view-unplaced";
        row.append(document.createElement("sl-context-path"));
        return row;
      }),
    );
    if (length > NAMED) {
      const more = document.createElement("li");
      more.textContent = `and ${(length - NAMED).toLocaleString("en")} more`;
      more.className = "view-unplaced";
      this.#paths.append(more);
    }
    this.#tell();
    this.#draw();
  }

  /** Shows none here, where there is no item, and leaves how they stand for the next one. */
  leave(): void {
    this.#isWithout = true;
    this.over.close();
    this.#draw();
  }

  /** Takes the item read again, for what its ingest found; its contexts stand as they are. */
  renew(item: Item): void {
    this.#item = { ...item, contexts: this.#item?.contexts ?? item.contexts };
    this.#tell();
  }

  /** Takes the size of the item's picture, as the browser shows it. */
  picture(width: number, height: number): void {
    this.#picture = `${width} × ${height}`;
    this.#tell();
  }

  /** Takes where the item's ingest stands. */
  status(state: IngestState): void {
    if (state === this.#status) return;
    this.#status = state;
    if (state === "pending" || state === "running") {
      this.#run.dataset.held = "";
      this.#timeline.dataset.held = "";
    }
    this.#tell();
  }

  /** Takes the item's latest run. */
  run(run: ItemRun): void {
    this.#how.textContent = howRun(run);
    this.#why.textContent = run.end ? whyEnded(run.end) : "";
    this.#why.hidden = this.#why.textContent === "";
    this.#lacks.hidden = !run.lacks;
    this.#older.hidden = !run.older;
    this.#timeline.stages = run.stages;
    this.#timeline.hidden = false;
  }

  /** Takes what keeps Events from telling how the runs went. */
  ail({ isUnheard, unread, isSlow, isTrying }: Trouble): void {
    const says = [
      ...(isUnheard ? [UNHEARD] : []),
      ...(unread === undefined ? [] : [`${UNREAD} ${unread}`]),
      ...(isSlow ? [READING_STORY] : []),
    ].join(" ");
    this.#tries(isTrying);
    if (this.#timeline.hidden) {
      this.#how.textContent = unread === undefined && !isSlow ? READING_STORY : "";
    }
    if (says === this.#ails.textContent) return;
    if (says === "" && this.#trouble.contains(document.activeElement)) {
      this.#panel("events").focus({ preventScroll: true });
    }
    this.#ails.textContent = says;
    this.#trouble.hidden = says === "";
  }

  #tries(isTrying: boolean): void {
    this.#again.ariaDisabled = isTrying ? "true" : null;
    const [again, trying] = this.#again.querySelectorAll(".alternatives > span");
    again.ariaHidden = isTrying ? "true" : null;
    trying.ariaHidden = isTrying ? null : "true";
  }

  #panel(tab: Tab): HTMLElement {
    return this.#tabs.get(tab)![1];
  }

  #tab(tab: Tab, word: string): HTMLElement {
    const button = document.createElement("button");
    const panel = document.createElement("div");
    button.type = "button";
    button.id = `item-tab-${tab}`;
    button.textContent = word;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", `item-panel-${tab}`);
    button.addEventListener("click", () => this.#choose(tab));
    panel.id = `item-panel-${tab}`;
    panel.className = "item-details-panel scroll-frame";
    panel.tabIndex = 0;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", button.id);
    this.#tabs.set(tab, [button, panel]);
    return button;
  }

  #choose(chosen: Tab): void {
    kept.tab = chosen;
    for (const [tab, [button, panel]] of this.#tabs) {
      button.setAttribute("aria-selected", String(tab === chosen));
      button.tabIndex = tab === chosen ? 0 : -1;
      button.toggleAttribute("autofocus", this.#isBeside === false && tab === chosen);
      panel.hidden = tab !== chosen;
    }
    this.#readPaths();
  }

  #step(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const at = TABS.findIndex(([tab]) => tab === kept.tab);
    const last = TABS.length - 1;
    const to = {
      ArrowRight: at === last ? 0 : at + 1,
      ArrowLeft: at === 0 ? last : at - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const [tab] = TABS[to];
    this.#choose(tab);
    this.#tabs.get(tab)![0].focus();
  }

  #escape(event: KeyboardEvent): void {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
    if (!this.#isBeside || !this.isOpen || isField(event.composedPath()[0])) return;
    if (document.querySelector(":modal, :popover-open:not([popover=hint])")) return;
    this.close();
  }

  #settle({ width, height }: DOMRectReadOnly): void {
    if (width === 0) return;
    const em = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const isBeside = width >= ROOM.across * em && height >= ROOM.down * em;
    if (isBeside === this.#isBeside) return;
    const place = this.#isBeside ? this.beside : this.over;
    const held = place.contains(document.activeElement) ? document.activeElement : null;
    this.#isBeside = isBeside;
    if (this.over.open) {
      kept.isOpen = true;
      this.over.close();
    }
    this.#place(isBeside ? this.beside : this.over);
    this.#choose(kept.tab);
    this.#draw();
    if (!(held instanceof HTMLElement)) return;
    if (this.isOpen) held.focus({ preventScroll: true });
    else this.#giveBack();
  }

  #place(place: HTMLElement): void {
    place.append(this.#head, ...[...this.#tabs.values()].map(([, panel]) => panel));
  }

  #draw(): void {
    const { isOpen } = this;
    this.beside.hidden = !this.#isBeside || !isOpen;
    if (this.#isBeside) this.#close.removeAttribute("data-keys");
    else this.#close.setAttribute("data-keys", DETAILS_KEY);
    this.#host.turned(isOpen);
    this.#readPaths();
  }

  #giveBack(): void {
    const opener = this.#opener;
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    if (opener === undefined || focused() !== opener) {
      this.#host.button().focus({ preventScroll: true });
    }
  }

  #tell(): void {
    const item = this.#item;
    if (!item) return;
    const { type, media_type, size, duration, created_at, contexts } = item;
    const facts: [field: string, label: string, value?: string | Node, isAwaited?: boolean][] = [
      ["kind", "Kind", typeLabel(media_type) ?? media_type],
      ["type", "Type", TYPES[type]],
      ["size", "Size", formatBytes(size)],
      ["added", "Added", added(created_at)],
      ["status", "Status", this.#status && STATUS[this.#status]],
      [
        "length",
        "Length",
        duration === null
          ? undefined
          : formatDuration(duration * 1000, undefined, { style: "narrow" }),
        /^(audio|video)\//.test(media_type),
      ],
      ["picture", "Picture size", this.#picture, media_type.startsWith("image/")],
      [
        "contexts",
        contexts.length === 1 ? "Context" : "Contexts",
        contexts.length === 0 ? undefined : this.#paths,
      ],
    ];
    this.#facts.replaceChildren(
      ...facts.flatMap(([field, label, value, isAwaited]) => {
        if (value === undefined && !isAwaited) return [];
        const row = document.createElement("div");
        row.classList.toggle("view-unplaced", value === undefined);
        row.dataset.field = field;
        const term = document.createElement("dt");
        term.textContent = label;
        const detail = document.createElement("dd");
        detail.append(value ?? "");
        row.append(term, detail);
        return [row];
      }),
    );
  }

  #readPaths(): void {
    if (this.#hasPaths || !this.#item || !this.isOpen || kept.tab !== "metadata") return;
    this.#hasPaths = true;
    void this.#namePaths(this.#item.contexts.slice(0, NAMED));
  }

  async #namePaths(contexts: readonly string[]): Promise<void> {
    const reads = contexts.map((id) => contextsService().path(id, this.#signal));
    const paths = this.#paths.querySelectorAll("sl-context-path");
    for (const [at, read] of reads.entries()) {
      const result = await read;
      if (this.#signal.aborted) return;
      if (result.ok) paths[at].names = pathNames(result.data);
      else paths[at].fallback = contexts[at];
      await paths[at].updateComplete;
      paths[at].parentElement?.classList.remove("view-unplaced");
    }
    this.#paths.lastElementChild?.classList.remove("view-unplaced");
  }
}
