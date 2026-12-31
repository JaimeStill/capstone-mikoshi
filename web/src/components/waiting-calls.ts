// The calls one agent of a chat waits on a person's decision for, shown at the end of that agent's
// thread, Lit with a shadow root: each call's tool, who asks, where it acts, and its arguments, a
// call that acts outside the chat's context, or may, in a red frame with a tag that says so; then
// "Always allow", with the rule that adds and where, a reason, and the two buttons that decide it,
// under a line that says what a press on them does. A press is kept while another call, in any
// agent's thread, has no choice, and the last one sends them all. Neither button, nor the box,
// takes a press until it has stood for half a second (still-buttons.ts). It fetches nothing and
// holds no choice: the host holds one draft of the choices across every agent's calls, sets the
// calls, where each acts, and the choices, and takes each `choose` and the `decide`.
// See ../../../docs/chat.md

import { css, html, LitElement, nothing, type PropertyDeclarations } from "lit";
import type { TemplateResult } from "lit";
import { live } from "lit/directives/live.js";
import { repeat } from "lit/directives/repeat.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import elements from "@standards-lab/web-foundation/baseline/elements.css" with { type: "css" };
import reset from "@standards-lab/web-foundation/baseline/reset.css" with { type: "css" };
import utilities from "@standards-lab/web-foundation/utilities.css" with { type: "css" };
import { define, emit } from "@standards-lab/web-foundation/dom.js";
import check from "@standards-lab/web-icons/octicon/check-16";

import {
  PLACE_READING,
  THIS_CONTEXT,
  briefText,
  callText,
  choicesNow,
  isUntoldYet,
  placeText,
  shownNames,
  shownText,
  tagWords,
} from "./call-places.ts";
import type { Reach } from "./call-places.ts";
import { CodeLines } from "./code-lines.ts";
import "./context-path.ts";
import type { ContextPath } from "./context-path.ts";
import {
  DENY_ONLY,
  START_SUBAGENT,
  againText,
  argumentsText,
  buttonText,
  chosenCount,
  lineOver,
  linesOver,
  sentBy,
  whoseCall,
} from "./pending-calls.ts";
import type { AskedAgain, Asker, Choice, Decision, PendingCall } from "./pending-calls.ts";
import { StillButtons } from "./still-buttons.ts";
import type { StillButton } from "./still-buttons.ts";

export type { Choice, PendingCall } from "./pending-calls.ts";

/** The tag the element defines. */
export const tagName = "sl-waiting-calls";

/** What the list of the calls is called. */
export const CALLS_LABEL = "Calls that wait for you";

/** What a call a paused sub-agent waits on says while the answer streams. */
export const WAITING_NOTE = "You can decide once the answer stops.";

/** What the button that opens the reason says. */
export const ADD_REASON = "Add a reason";

/** What the reason's field is labelled. */
export const REASON_LABEL = "Reason, for the agent to read if you deny";

/** What stands under a call too long for its frame. */
export const LONG_NOTE = "This call goes on: scroll in it to read all of it.";

/** Why "Always allow" can't be ticked on a call that is denied. */
export const ONLY_APPROVAL = "Only an approval can be for always.";

/** What stands in place of the buttons of a call that was decided elsewhere. */
export const GONE_NOTE = "This call no longer waits.";

/** `choose`'s detail: the `id` of the call chosen on and its choice as it now stands. */
export interface ChooseDetail {
  id: string;
  choice: Choice;
}

/** `decide`'s detail: the last call pressed, its choice, and every decision that the press
 * sends, as the line over the button counted them. */
export interface DecideDetail extends ChooseDetail {
  decisions: readonly Decision[];
}

/** Another agent in whose thread calls stand: its name, its thread's href, and how many of its
 * calls have a choice, of how many. */
export interface OtherAgent {
  name: string;
  href: string;
  chosen: number;
  total: number;
}

type Word = "Approve" | "Deny";

interface Drawn {
  isLate: boolean;
  isUnnamed: boolean;
}

interface Room {
  count: number;
  isAnyOutside: boolean;
}

const UNCHOSEN: Choice = { note: "", always: false };

const NO_IDS: ReadonlySet<string> = new Set();

const NOT_KNOWN: Reach = { stands: "unknown", always: { tool: "", refused: "" } };

const byId = ({ id }: PendingCall): string => id;

const SEEN = 48;

const STEPS = Array.from({ length: 21 }, (_, step) => step / 20);

const STAND_IN = Array.from({ length: 5 }, () => "a-context-named-with-a-long-name");

const LINES = 10;

const COLUMNS = 24;

const mayBeLong = (text: string): boolean =>
  text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / COLUMNS)), 0) >
  LINES;

/** What the count of the calls that have a choice says. */
export const decidedText = (chosen: number, total: number): string =>
  `${chosen} of ${total} calls decided`;

const path = (names: readonly string[] | undefined) =>
  names
    ? html`<sl-context-path .names=${shownNames(names)}></sl-context-path>`
    : html`${THIS_CONTEXT}`;

const given = (text: string) => html`<bdi class="given">${text}</bdi>`;

/**
 * The calls `calls`, in order, each an entry of its own whose `data-call` is the call's `id`, never
 * taken over by another call: the tool, who asks (pending-calls.ts's `whoseCall`, the sub-agents
 * those of `agents`), where it acts as `reaches` has it (call-places.ts), a call with none there
 * acting nobody knows where, and its arguments, indented, their long lines wrapping, or while the
 * root's `data-code-lines` is `scroll` staying whole, in a box of ten lines at most that scrolls.
 * A call that doesn't act inside the chat's context has a frame and a tag in the danger color,
 * `--color-danger`. What the model or a person named stands apart from the element's own words, and
 * its hidden characters show as escapes.
 *
 * `choices` is the draft across `all`, every agent's calls to decide, and counts only as far as
 * `choicesNow` lets it. A press on Approve or Deny fires a bubbling, composed `choose` CustomEvent
 * whose detail, a ChooseDetail, is the call's choice, as do "Always allow" and the reason, before a
 * press or after it; the host sets `choices` again to show it. The press on the last call without a
 * choice, whose buttons then say that they send all, fires `decide` instead, whose DecideDetail has
 * the decisions to send. While `busy`, nothing can be pressed. The line over the buttons of a call
 * that doesn't act inside the chat's context begins with where it acts. A call first drawn before
 * its paths were read keeps for them the room of a path five deep: nothing moves as they arrive,
 * and a longer one scrolls in that room, in a frame with a scrollbar. A call of `denied` has no
 * Approve and says why, and one that `again` names says why it is asked again. A call of `gone`
 * keeps its room with GONE_NOTE in place of what decided it. The calls `waiting` stand after the
 * others, marked `data-waiting`, with WAITING_NOTE in place of what decides them. With several to
 * decide, a footer counts those that have a choice, and links to the thread of each agent of
 * `others`. With nothing to decide and none waiting it shows nothing.
 */
export class WaitingCalls extends LitElement {
  static styles = [
    reset,
    elements,
    utilities,
    css`
      :host {
        display: block;
      }

      .calls {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-s);
        margin: 0;
      }

      .call {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-3xs);
        padding: var(--space-xs);
        border: var(--line-s) solid var(--border-2);
        border-radius: var(--radius-sm);
        overflow-wrap: anywhere;
      }

      .call > *,
      .call p {
        margin: 0;
      }

      .warned {
        border-color: var(--color-danger, var(--red));
        box-shadow: inset 0 0 0 var(--line-m) var(--color-danger, var(--red));
      }

      .head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-3xs) var(--space-xs);
      }

      .head > * {
        min-inline-size: 0;
      }

      h3 {
        margin: 0;
        font-size: var(--text-m);
      }

      h3,
      .whose {
        display: -webkit-box;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 3;
        overflow: hidden;
      }

      .whose {
        -webkit-line-clamp: 6;
      }

      .tag {
        justify-items: start;
      }

      .warning {
        padding-inline: var(--space-2xs);
        border-radius: var(--radius-sm);
        background-color: var(--color-danger, var(--red));
        color: var(--bg);
        font-size: var(--text-s);
        font-weight: 600;
      }

      .unwarned {
        visibility: hidden;
      }

      .given {
        color: var(--fg);
      }

      .arguments {
        max-block-size: calc(${LINES} * 1lh);
        margin-block: var(--space-2xs);
        padding: 0;
        border: 0;
        background: none;
        font-size: var(--text-s);
        overflow: auto;
      }

      .long > .arguments {
        box-sizing: content-box;
        padding: var(--space-2xs);
        border: var(--line-s) solid var(--border);
        max-inline-size: calc(100% - 2 * (var(--space-2xs) + var(--line-s)));
      }

      .goes-on:not(.is-cut) {
        visibility: hidden;
      }

      .choice {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-2xs);
      }

      .alternatives {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        align-items: start;
      }

      .line.alternatives,
      .line > .alternatives {
        align-items: end;
      }

      .held > :first-child {
        block-size: 0;
        min-block-size: 100%;
        overflow: hidden auto;
      }

      .line > .held > :first-child {
        align-content: safe end;
      }

      .held > [data-more]:not(:focus-visible) {
        outline: var(--line-s) solid var(--border-2);
      }

      .held > :first-child::-webkit-scrollbar {
        inline-size: var(--space-2xs);
      }

      .held > :first-child::-webkit-scrollbar-thumb {
        background-color: var(--fg-3);
      }

      .options {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-3xs) var(--space-s);
      }

      .options > .adds {
        flex: 1 0 100%;
        min-inline-size: 0;
        max-inline-size: 100%;
      }

      .always {
        display: flex;
        align-items: start;
        gap: var(--space-2xs);
        min-inline-size: 0;
        min-block-size: var(--control-block-size);
        padding-block: calc((var(--control-block-size) - 1lh) / 2);
      }

      .always > input {
        flex: none;
        block-size: 1lh;
        margin: 0;
      }

      .always > span {
        min-inline-size: 0;
      }

      .always:has([aria-disabled="true"]) {
        color: var(--fg-2);
      }

      .always > [aria-disabled="true"] {
        opacity: 0.45;
      }

      .reason {
        display: grid;
        gap: var(--space-3xs);
        font-size: var(--text-s);
      }

      .reason > textarea {
        inline-size: 100%;
        resize: none;
      }

      .line {
        font-size: var(--text-s);
      }

      .buttons {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--least, 7rem)), 1fr));
        gap: var(--space-2xs);
        max-inline-size: 33rem;
      }

      .why {
        color: var(--color-danger, var(--red));
        font-size: var(--text-s);
        font-weight: 600;
      }

      .call[data-gone] {
        border-color: var(--border);
        box-shadow: none;
      }

      .rest {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
      }

      .rest > * {
        grid-area: 1 / 1;
        min-inline-size: 0;
      }

      .rest > [inert] {
        visibility: hidden;
      }

      .of-several {
        --least: 16rem;
      }

      .decides {
        position: relative;
        padding-inline: calc(1em + var(--space-2xs));
        overflow-wrap: normal;
        white-space: normal;
      }

      .decides[aria-disabled="true"] {
        border-color: var(--border);
        background-color: var(--bg);
        color: var(--fg-3);
      }

      .decides[aria-pressed="true"] {
        border-color: var(--color-accent, var(--magenta));
        background-color: color-mix(
          in srgb,
          var(--color-accent, var(--magenta)) var(--tint),
          var(--bg)
        );
      }

      .chosen {
        position: absolute;
        inset-block: 0;
        inset-inline-start: var(--space-2xs);
        display: grid;
        align-content: center;
      }

      footer {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2xs) var(--space-s);
        margin-block-start: var(--space-s);
      }

      footer > * {
        min-inline-size: 0;
        margin: 0;
        overflow-wrap: anywhere;
      }
    `,
  ];

  static properties = {
    calls: { attribute: false },
    waiting: { attribute: false },
    all: { attribute: false },
    agents: { attribute: false },
    reaches: { attribute: false },
    choices: { attribute: false },
    others: { attribute: false },
    gone: { attribute: false },
    denied: { attribute: false },
    again: { attribute: false },
    busy: { type: Boolean, reflect: true },
  } satisfies PropertyDeclarations;

  /** The agent's calls to decide, and among them those that `gone` names. */
  declare calls: readonly PendingCall[];
  /** The calls a paused sub-agent waits on that can't be decided yet. */
  declare waiting: readonly PendingCall[];
  /** Every agent's calls to decide, which are sent together. */
  declare all: readonly PendingCall[];
  /** The chat's sub-agents. */
  declare agents: readonly Asker[];
  /** Where each call acts, by the call's `id`. */
  declare reaches: ReadonlyMap<string, Reach>;
  /** The draft: each call's choice so far, by the call's `id`, across every agent's calls. */
  declare choices: ReadonlyMap<string, Choice>;
  /** The other agents in whose threads calls stand to decide. */
  declare others: readonly OtherAgent[];
  /** The calls that no longer wait, decided elsewhere, by `id`, in any agent's thread. */
  declare gone: ReadonlySet<string>;
  /** The calls that can only be denied, by `id`. */
  declare denied: ReadonlySet<string>;
  /** Why the person is asked again, once their decisions were sent. */
  declare again: AskedAgain;
  /** Whether the decisions are being sent, or the chat is read anew, which holds every control. */
  declare busy: boolean;

  #still = new StillButtons(this, (button) => this.#showReady(button));
  #now: ReadonlyMap<string, Choice> = new Map();
  #opened = new Set<string>();
  #warned = new Set<string>();
  #drawn = new Map<string, Drawn>();
  #barred = new Set<string>();
  #asked = new Map<string, string>();
  #rooms = new Map<string, Room>();
  #focused: string | undefined;
  #inView = new Set<string>();
  #cut = new Set<string>();
  #seeing: IntersectionObserver | undefined;
  #sizing: ResizeObserver | undefined;

  constructor() {
    super();
    new CodeLines(this);
    this.calls = [];
    this.waiting = [];
    this.all = [];
    this.agents = [];
    this.reaches = new Map();
    this.choices = new Map();
    this.others = [];
    this.gone = NO_IDS;
    this.denied = NO_IDS;
    this.again = { ran: NO_IDS };
    this.busy = false;
  }

  connectedCallback(): void {
    super.connectedCallback();
    this.#seeing = new IntersectionObserver((entries) => this.#seen(entries), { threshold: STEPS });
    this.#sizing = new ResizeObserver(() => {
      this.#measure();
      void this.#measureHeld();
    });
    this.#observe();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#seeing?.disconnect();
    this.#sizing?.disconnect();
    this.#inView.clear();
  }

  protected willUpdate(): void {
    this.#now = choicesNow(this.all, this.choices, this.reaches, this.denied);
    this.#focused = this.renderRoot.querySelector<HTMLElement>("li:focus-within")?.dataset.call;
    const shown = [...this.calls, ...this.waiting];
    const drawn = shown.map(({ id }): [string, Drawn] => {
      const reach = this.#reach(id);
      const now = { isLate: isUntoldYet(reach), isUnnamed: reach.here === undefined };
      return [id, this.#drawn.get(id) ?? now];
    });
    this.#drawn = new Map(drawn);
    for (const { id } of [...this.all, ...shown])
      if (this.#reach(id).stands !== "inside") this.#warned.add(id);
    const count = this.all.length + this.gone.size;
    const isAnyOutside = this.all.some(({ id }) => this.#warned.has(id));
    for (const { id } of this.#open()) {
      this.#rooms.set(id, { count, isAnyOutside });
      const again = againText(id, this.again);
      if (again === undefined) this.#asked.delete(id);
      else this.#asked.set(id, again);
      if (this.denied.has(id)) this.#barred.add(id);
      else this.#barred.delete(id);
      if (this.#choice(id).note !== "") this.#opened.add(id);
    }
    for (const id of this.#inView)
      if (!shown.some((call) => call.id === id)) this.#inView.delete(id);
  }

  protected updated(): void {
    this.#observe();
    this.#measure();
    void this.#measureHeld();
    if (this.#focused !== undefined && this.gone.has(this.#focused)) {
      const left = this.#entry(this.#focused);
      if (!left?.matches(":focus")) left?.focus({ preventScroll: true });
    }
    for (const call of this.#open()) {
      const entry = this.#entry(call.id);
      const button = (name: string) => entry?.querySelector<StillButton>(name);
      const [approve, deny, always] = [".approve", ".deny", ".allows"].map(button);
      if (approve) this.#hold(approve, this.#means(call, "Approve"));
      if (deny) this.#hold(deny, this.#means(call, "Deny"));
      if (always) this.#hold(always, this.#means(call, "Always allow"));
    }
  }

  /** Where the first call to decide begins in the viewport, once it is drawn, or undefined when
   * there is none, or the person is at one already, the focus on it. */
  async firstOpen(): Promise<DOMRect | undefined> {
    await this.updateComplete;
    if (this.renderRoot.querySelector("li:not([data-gone]):focus-within")) return undefined;
    const open = this.#open().find(({ id }) => this.#choice(id).decision === undefined);
    return open && this.#entry(open.id)?.getBoundingClientRect();
  }

  #open(): PendingCall[] {
    return this.calls.filter(({ id }) => !this.gone.has(id));
  }

  #hold(button: StillButton, means: string): void {
    this.#still.hold(button, means);
    this.#showReady(button);
  }

  #showReady(button: StillButton): void {
    const takes = this.#still.isReady(button) && !this.busy && !("refused" in button.dataset);
    button.setAttribute("aria-disabled", String(!takes));
  }

  #means(call: PendingCall, word: Word | "Always allow"): string {
    const { id, name, arguments: given } = call;
    const choice = this.#choice(id);
    const sends =
      word === "Always allow" ? undefined : sentBy(this.all, this.#now, id, this.#chosen(id, word));
    return JSON.stringify([
      word,
      id,
      name,
      given,
      whoseCall(call, this.agents),
      this.#reach(id),
      choice,
      this.busy,
      this.denied.has(id),
      againText(id, this.again),
      this.#line(id),
      sends?.map((decision) => [decision, this.#reach(decision.id)]),
    ]);
  }

  #entry(id: string): HTMLElement | null {
    return this.renderRoot.querySelector<HTMLElement>(`[data-call="${CSS.escape(id)}"]`);
  }

  #observe(): void {
    for (const entry of this.renderRoot.querySelectorAll(".call")) this.#seeing?.observe(entry);
    for (const box of this.renderRoot.querySelectorAll(".arguments, .held"))
      this.#sizing?.observe(box);
  }

  #seen(entries: IntersectionObserverEntry[]): void {
    const before = [...this.#inView].sort().join();
    for (const { target, intersectionRect, boundingClientRect } of entries) {
      const id = (target as HTMLElement).dataset.call ?? "";
      const { height } = boundingClientRect;
      if (height > 0 && intersectionRect.height >= Math.min(SEEN, height)) this.#inView.add(id);
      else this.#inView.delete(id);
    }
    if ([...this.#inView].sort().join() !== before) this.requestUpdate();
  }

  #away(besides: string): number {
    return this.all.filter(({ id }) => id !== besides && !this.#inView.has(id)).length;
  }

  #measure(): void {
    let isNew = false;
    for (const { id } of [...this.calls, ...this.waiting]) {
      const box = this.#entry(id)?.querySelector(".arguments");
      if (!box) continue;
      const isCut = box.scrollHeight > box.clientHeight + 1;
      if (isCut === this.#cut.has(id)) continue;
      isNew = true;
      if (isCut) this.#cut.add(id);
      else this.#cut.delete(id);
    }
    if (isNew) this.requestUpdate();
  }

  async #measureHeld(): Promise<void> {
    const paths = this.renderRoot.querySelectorAll<ContextPath>(".held sl-context-path");
    await Promise.all([...paths].map((it) => it.updateComplete));
    for (const box of this.renderRoot.querySelectorAll<HTMLElement>(".held > :first-child")) {
      const isMore = box.scrollHeight > box.clientHeight + 1;
      box.toggleAttribute("data-more", isMore);
      if (isMore) box.tabIndex = 0;
      else box.removeAttribute("tabindex");
    }
  }

  #isLate(id: string): boolean {
    return this.#drawn.get(id)?.isLate ?? false;
  }

  #named(reach: Reach, id: string): Reach {
    return this.#drawn.get(id)?.isUnnamed ? { ...reach, here: undefined } : reach;
  }

  #reach(id: string): Reach {
    return this.reaches.get(id) ?? NOT_KNOWN;
  }

  #choice(id: string): Choice {
    return this.#now.get(id) ?? UNCHOSEN;
  }

  #chosen(id: string, word: Word): Choice {
    const { note, always } = this.#choice(id);
    const { stands } = this.#reach(id);
    return word === "Approve"
      ? { decision: "approve", stands, note, always }
      : { decision: "deny", stands, note, always: false };
  }

  #line(id: string): string {
    return lineOver(this.all, this.#now, id, this.#away(id), (other) => this.#reach(other).stands);
  }

  #press(event: Event, id: string, word: Word): void {
    if ((event.currentTarget as Element).ariaDisabled !== "false") return;
    if (!this.all.some((call) => call.id === id)) return;
    if (word === "Approve" && this.denied.has(id)) return;
    const choice = this.#chosen(id, word);
    const decisions = sentBy(this.all, this.#now, id, choice);
    if (decisions) emit<DecideDetail>(this, "decide", { id, choice, decisions });
    else emit<ChooseDetail>(this, "choose", { id, choice });
  }

  #change(id: string, change: Partial<Choice>): void {
    const choice = { ...UNCHOSEN, ...this.choices.get(id), ...change };
    emit<ChooseDetail>(this, "choose", { id, choice });
  }

  #openReason(id: string): void {
    this.#still.movedByPerson();
    this.#opened.add(id);
    this.requestUpdate();
    void this.updateComplete.then(() => this.#entry(id)?.querySelector("textarea")?.focus());
  }

  #tag(reach: Reach, id: string): TemplateResult | typeof nothing {
    const { stands, here } = this.#named(reach, id);
    if (!this.#warned.has(id)) return nothing;
    const isWarned = stands !== "inside";
    return html`<span class="tag alternatives"
      ><span class="warning ${isWarned ? "" : "unwarned"}">${tagWords(stands)} ${path(here)}</span
      ><span class="warning unwarned" aria-hidden="true"
        >${tagWords("unknown")} ${path(here)}</span
      ></span
    >`;
  }

  #place({ lead, place, untold, here }: Reach, id: string): TemplateResult | typeof nothing {
    if (lead === undefined) return nothing;
    const isLate = this.#isLate(id);
    const rooms = isLate ? [PLACE_READING, path(STAND_IN)] : [PLACE_READING, path(here)];
    return html`<p class="place alternatives ${isLate ? "held" : ""} text-quiet-s">
      <span>${lead}: ${place ? html`<span class="given">${path(place)}</span>` : untold}</span>${rooms.map(
        (room) => html`<span aria-hidden="true">${lead}: ${room}</span>`,
      )}
    </p>`;
  }

  #whose(call: PendingCall): TemplateResult {
    const { words, name, start } = whoseCall(call, this.agents);
    return html`<p class="whose text-quiet-s">
      ${words}${name === undefined ? nothing : html` ${given(shownText(name))}`}${
        start === undefined ? nothing : html`, started by ${given(briefText(start))}`
      }
    </p>`;
  }

  #rule({ always: { tool, target }, here }: Reach, id: string): TemplateResult {
    const rule = (only?: readonly string[]) =>
      html`Always allow “<bdi>${briefText(tool)}</bdi>${only ? html` when target is ${path(only)}` : nothing}”`;
    const isLate = this.#isLate(id) && tool === START_SUBAGENT;
    const room = isLate ? STAND_IN : tool === START_SUBAGENT && here;
    return html`<span class="alternatives ${isLate ? "held" : ""}"
      ><span>${rule(target)}</span>${room ? html`<span aria-hidden="true">${rule(room)}</span>` : nothing}</span
    >`;
  }

  #adds(id: string, isDenied: boolean): TemplateResult {
    const { always, here } = this.#reach(id);
    const { at, refused } = always;
    const isLate = this.#isLate(id);
    const ruleAt = (names?: readonly string[]) =>
      html`Adds a rule to ${path(names)} and everything below it.`;
    const rule = ruleAt(at ?? here);
    const now = refused ?? (isDenied ? ONLY_APPROVAL : undefined);
    const isShown = refused === undefined && !isDenied;
    const own = isShown ? [ONLY_APPROVAL] : [rule, ONLY_APPROVAL];
    const rooms = isLate ? [ruleAt(STAND_IN), ONLY_APPROVAL] : own;
    return html`<p class="adds alternatives ${isLate ? "held" : ""} text-quiet-s">
      <span>${now ?? rule}</span>${rooms.map((room) => html`<span aria-hidden="true">${room}</span>`)}
    </p>`;
  }

  #where({ stands, here, place }: Reach): TemplateResult | typeof nothing {
    if (stands === "inside") return nothing;
    const within = stands === "outside" && place ? html`, in ${path(place)}` : nothing;
    return html`${tagWords(stands)} ${path(here)}${within}. `;
  }

  #lines(id: string): TemplateResult {
    const reach = this.#named(this.#reach(id), id);
    const { count, isAnyOutside } = this.#room(id);
    const texts = linesOver(count, isAnyOutside);
    const longest = texts.toSorted((a, b) => b.length - a.length)[0];
    const now = html`<span id="line-${id}">${this.#line(id)}</span>`;
    const room = (content: unknown) => html`<span aria-hidden="true">${content}</span>`;
    if (!this.#warned.has(id)) {
      return html`<p class="line alternatives"><span>${now}</span>${texts.map(room)}</p>`;
    }
    const outside = { ...reach, stands: "outside" as const };
    if (this.#isLate(id)) {
      return html`<p class="line">
        <span class="alternatives held"
          ><span>${this.#where(reach)}</span>${room(this.#where({ ...outside, place: STAND_IN }))}</span
        >
        <span class="alternatives">${now}${texts.map(room)}</span>
      </p>`;
    }
    const rooms = [reach.place, reach.here].map((place) => this.#where({ ...outside, place }));
    return html`<p class="line alternatives">
      <span>${this.#where(reach)}${now}</span>${rooms.map((where) => room(html`${where}${longest}`))}
    </p>`;
  }

  #room(id: string): Room {
    return this.#rooms.get(id) ?? { count: 1, isAnyOutside: false };
  }

  #button(id: string, word: Word): TemplateResult {
    const isApproval = word === "Approve";
    const { decision } = this.#choice(id);
    const isChosen = decision === (isApproval ? "approve" : "deny");
    const isOfSeveral = this.all.length > 1;
    const rooms = this.#room(id).count > 1 ? [`${word} and send all`] : [];
    return html`<button
      type="button"
      class="decides ${isApproval ? "approve" : "deny"}"
      aria-disabled="true"
      aria-pressed=${isOfSeveral ? String(isChosen) : nothing}
      aria-describedby="said-${id} where-${id} again-${id} only-${id} line-${id}"
      @click=${(event: Event) => this.#press(event, id, word)}
    >
      ${isChosen ? html`<span class="chosen">${unsafeHTML(check)}</span>` : nothing}
      <span class="alternatives"
        ><span>${buttonText(this.all, this.#now, id, word)}</span>${rooms.map(
          (room) => html`<span aria-hidden="true">${room}</span>`,
        )}</span
      >
    </button>`;
  }

  #choose({ id }: PendingCall, reach: Reach): TemplateResult {
    const { decision, note, always } = this.#choice(id);
    const isDenied = decision === "deny";
    const isBarred = this.#barred.has(id);
    const isRefused = reach.always.refused !== undefined || isDenied || isBarred;
    const again = this.#asked.get(id);
    const hasReason = this.#opened.has(id);
    return html`<div class="choice">
      <div class="options">
        ${this.#adds(id, isDenied || isBarred)}
        <label class="always">
          <input
            type="checkbox"
            class="allows"
            data-refused=${isRefused ? "" : nothing}
            aria-disabled="true"
            aria-describedby="said-${id} where-${id}"
            .checked=${live(always)}
            @click=${(event: Event) => {
              if ((event.currentTarget as Element).ariaDisabled !== "false") event.preventDefault();
            }}
            @change=${(event: Event) =>
              this.#change(id, { always: (event.target as HTMLInputElement).checked })}
          />
          ${this.#rule(reach, id)}
        </label>
        ${
          hasReason
            ? nothing
            : html`<button type="button" class="add-reason" @click=${() => this.#openReason(id)}>
              ${ADD_REASON}
            </button>`
        }
      </div>
      ${
        hasReason
          ? html`<label class="reason">
            ${REASON_LABEL}
            <textarea
              rows="2"
              ?readonly=${this.busy}
              .value=${live(note)}
              @input=${(event: Event) =>
                this.#change(id, { note: (event.target as HTMLTextAreaElement).value })}
            ></textarea>
          </label>`
          : nothing
      }
      ${
        again === undefined
          ? nothing
          : html`<p
              id="again-${id}"
              class="why"
              role=${id === this.again.last ? "alert" : nothing}
            >
              ${shownText(again)}
            </p>`
      }
      ${isBarred ? html`<p id="only-${id}" class="only text-quiet-s">${DENY_ONLY}</p>` : nothing}
      ${this.#lines(id)}
      <div class="buttons ${this.#room(id).count > 1 ? "of-several" : ""}">
        ${isBarred ? nothing : this.#button(id, "Approve")}${this.#button(id, "Deny")}
      </div>
    </div>`;
  }

  #call(call: PendingCall, isWaiting: boolean): TemplateResult {
    const { id } = call;
    const reach = this.#reach(id);
    const text = shownText(argumentsText(call.arguments));
    const isGone = this.gone.has(id);
    const isWarned = reach.stands !== "inside";
    const isLong = mayBeLong(text);
    const isCut = this.#cut.has(id);
    return html`<li
      class="call ${isWarned ? "warned" : ""} ${isLong ? "long" : ""}"
      data-call=${id}
      ?data-waiting=${isWaiting}
      ?data-gone=${isGone}
      tabindex=${isGone ? "-1" : nothing}
    >
      <div class="head">
        <h3><code class="tool"><bdi>${shownText(call.name)}</bdi></code></h3>
        ${this.#tag(reach, id)}
      </div>
      ${this.#whose(call)}${this.#place(reach, id)}
      <pre
        class="arguments code-lines"
        tabindex=${isCut ? "0" : nothing}
      >${text}</pre>
      ${isLong ? html`<p class="goes-on text-quiet-s ${isCut ? "is-cut" : ""}">${LONG_NOTE}</p>` : nothing}
      <p id="said-${id}" hidden>${callText(call, this.agents)}</p>
      <p id="where-${id}" hidden>${placeText(reach)}</p>
      ${
        isWaiting
          ? html`<p class="waiting-note text-quiet-s">${WAITING_NOTE}</p>`
          : html`<div class="rest">
            <div ?inert=${isGone}>${this.#choose(call, reach)}</div>
            ${isGone ? html`<p class="gone-note text-quiet-s">${GONE_NOTE}</p>` : nothing}
          </div>`
      }
    </li>`;
  }

  #other({ name, href, chosen, total }: OtherAgent): TemplateResult {
    return html`<a class="elsewhere" href=${href}
      >${given(briefText(name))}: ${decidedText(chosen, total)}</a
    >`;
  }

  render() {
    const shown = [...this.calls, ...this.waiting];
    const total = this.all.length;
    if (shown.length === 0 && total === 0) return nothing;
    return html`${
      shown.length > 0
        ? html`<ol class="calls list-bare" aria-label=${CALLS_LABEL}>
            ${repeat(shown, byId, (call) => this.#call(call, !this.calls.includes(call)))}
          </ol>`
        : nothing
    }
    ${
      total > 0 && (total + this.gone.size > 1 || this.others.length > 0)
        ? html`<footer class="text-quiet-s">
            <p class="progress">${decidedText(chosenCount(this.all, this.#now), total)}</p>
            ${this.others.map((other) => this.#other(other))}
          </footer>`
        : nothing
    }`;
  }
}

define(tagName, WaitingCalls);

declare global {
  interface HTMLElementTagNameMap {
    "sl-waiting-calls": WaitingCalls;
  }
  interface HTMLElementEventMap {
    choose: CustomEvent<ChooseDetail>;
    decide: CustomEvent<DecideDetail>;
  }
}
