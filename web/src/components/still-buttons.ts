// The buttons whose press can't be taken back, such as an approval's: a Lit controller that lets no
// press reach one until it has stood whole in view, uncovered, for half a second (standing.ts), and
// tells its host when that changes, so that the host can show it as disabled. It looks at the
// buttons once in each drawn frame while its host is connected and holds any, and not otherwise.

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { LONGEST_FRAME, Standing } from "./standing.ts";
import type { Place, Point, Presser, Seen } from "./standing.ts";

/** A button that can be held: a button, or an input that a click presses, such as a tick box. */
export type StillButton = HTMLButtonElement | HTMLInputElement;

/** Told of a button whenever it comes to take a press, or no longer does. */
export type ShowReady = (button: StillButton, isReady: boolean) => void;

const SCROLL_LASTS = 300;
const FLING_PAUSE = 100;
const MOUSE_SLOP = 4;
const TOUCH_SLOP = 24;
const COLUMN = 16;
const FOCUS_KEYS = ["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const SCROLL_KEYS = [...FOCUS_KEYS, "PageUp", "PageDown", "Home", "End", " "];
const TICKED = ["checkbox", "radio"];
const TAKES_KEYS = "a, button, input, select, summary, textarea, [contenteditable]";

interface Offsets {
  left: number;
  top: number;
  size: string;
}

const pressers: readonly string[] = ["Enter", " "] satisfies Presser[];
const isPresser = (key: string): key is Presser => pressers.includes(key);

const boxOf = (element: Element): Place => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
};

function* above(element: Element): Generator<Element> {
  let node: Node | null = element;
  while (node) {
    const { assignedSlot }: { assignedSlot?: Element | null } = node as Element;
    node = assignedSlot ?? node.parentNode ?? (node instanceof ShadowRoot ? node.host : null);
    if (node instanceof Element) yield node;
  }
}

function isInSight({ x, y, width, height }: Place): boolean {
  const { visualViewport: view } = window;
  if (!view) return true;
  return (
    x >= view.offsetLeft - 1 &&
    y >= view.offsetTop - 1 &&
    x + width <= view.offsetLeft + view.width + 1 &&
    y + height <= view.offsetTop + view.height + 1
  );
}

function isWhole(button: StillButton, place: Place): boolean {
  const { x, y, width, height } = place;
  if (width < 3 || height < 3 || button.matches(":disabled") || !isInSight(place)) return false;
  if (!button.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  const root = button.getRootNode() as Document | ShadowRoot;
  const isShown = (at: number, row: number) => button.contains(root.elementFromPoint(at, row));
  const style = getComputedStyle(button);
  const corners = [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomLeftRadius,
    style.borderBottomRightRadius,
  ].map((radius) => Number.parseFloat(radius) * (button.currentCSSZoom ?? 1) || 0);
  const corner = Math.min(Math.max(1, ...corners), width / 2, height / 2);
  const isRowShown = (row: number, inset: number): boolean => {
    const length = width - 2 * inset;
    const steps = Math.max(1, Math.ceil(length / COLUMN));
    for (let step = 0; step <= steps; step += 1) {
      if (!isShown(x + inset + (length * step) / steps, row)) return false;
    }
    return true;
  };
  return (
    isRowShown(y + height / 2, 1) && isRowShown(y + 1, corner) && isRowShown(y + height - 1, corner)
  );
}

/**
 * Holds its host's buttons until each has stood for half a second (`Standing`), and stops every
 * click that doesn't count before the host's own listeners hear it, so the host acts on each click
 * that it hears. A press counts when it began and ended on one button that was ready throughout:
 * Enter presses as it is let go, as Space does, and a held key does nothing. A click with no press
 * before it, as a screen reader's, counts when the button is ready.
 *
 * The host calls `hold` for each button after each render, and shows what `show` tells it, by
 * `aria-disabled` and not by `disabled`, which would take the focus, nor by `pointer-events: none`,
 * which would hide the button from the look for what covers it. A button that is `disabled` isn't
 * ready, and has to stand once it is enabled.
 */
export class StillButtons implements ReactiveController {
  #show: ShowReady;
  #standing = new Standing<StillButton>();
  #told = new Map<StillButton, boolean>();
  #offsets = new WeakMap<Element, Offsets>();
  #isConnected = false;
  #listening: AbortController | undefined;
  #request = 0;
  #layout = "";
  #scroll: { path: EventTarget[] | undefined; left: number } = { path: undefined, left: 0 };
  #lastFrame = 0;
  #flings = false;
  #bar: EventTarget[] | undefined;

  constructor(host: ReactiveControllerHost, show: ShowReady) {
    this.#show = show;
    host.addController(this);
  }

  /** Looks at the held buttons again, each of which has to stand anew. */
  hostConnected(): void {
    this.#isConnected = true;
    this.#run();
  }

  /** Stops looking; until the host is connected again, no held button takes a press. */
  hostDisconnected(): void {
    this.#isConnected = false;
    this.#standing.restart();
    this.#run();
    this.#tell();
  }

  /**
   * Holds `button`, on which a press does what `means` says: every word that tells one press from
   * another, such as the call, the choice, where it acts, and whether it sends. Held already, it
   * goes on standing while `means` is the same, and has to stand anew once it isn't.
   */
  hold(button: StillButton, means: string): void {
    this.#standing.hold(button, means);
    button.addEventListener("click", this.#clicked, { capture: true });
    this.#run();
    this.#tell();
  }

  /** Lets `button` go: every click on it counts from now on. */
  release(button: StillButton): void {
    this.#standing.release(button);
    this.#told.delete(button);
    button.removeEventListener("click", this.#clicked, { capture: true });
    this.#run();
  }

  /** Whether `button` is held and takes a press. */
  isReady(button: StillButton): boolean {
    return this.#standing.isReady(button);
  }

  /**
   * Says that the person themselves is about to move the buttons, as by opening the reason: called
   * before the change, which has to be drawn with the next frame. A button that stays whole in view
   * and as large goes on standing. Their scrolling needs no word: the controller sees it.
   */
  movedByPerson(): void {
    this.#look();
    this.#standing.movedByPerson();
  }

  #run(): void {
    const runs = this.#isConnected && this.#standing.size > 0;
    if (runs === (this.#listening !== undefined)) return;
    if (!runs) {
      this.#listening?.abort();
      this.#listening = undefined;
      cancelAnimationFrame(this.#request);
      this.#standing.cancel();
      return;
    }
    this.#listening = new AbortController();
    this.#standing.restart();
    this.#listen(this.#listening.signal);
    this.#request = requestAnimationFrame(this.#drawn);
  }

  #listen(signal: AbortSignal): void {
    const on = <T extends keyof WindowEventMap>(
      type: T,
      hear: (event: WindowEventMap[T]) => void,
    ) =>
      window.addEventListener(type, hear, { capture: true, passive: type !== "keydown", signal });
    on("pointerdown", this.#pointerDown);
    on("pointermove", this.#pointerMoved);
    on("pointerup", this.#pointerUp);
    on("pointercancel", () => this.#standing.cancel());
    on("keydown", this.#keyDown);
    on("keyup", this.#keyUp);
    on("wheel", (event) => {
      if (!event.ctrlKey) this.#scrolls(event.composedPath(), SCROLL_LASTS);
    });
    on("touchmove", (event) => {
      this.#scrolls(event.composedPath(), SCROLL_LASTS);
      this.#flings = true;
    });
    on("scroll", () => {
      const { left } = this.#scroll;
      if (this.#flings && left > 0) this.#scroll.left = Math.max(left, FLING_PAUSE);
    });
    on("blur", (event) => {
      if (event.target === window) this.#standing.cancel();
    });
    document.addEventListener("visibilitychange", this.#sightChanged, { signal });
  }

  #sightChanged = (): void => {
    this.#standing.restart();
    this.#standing.cancel();
    this.#tell();
  };

  #drawn = (): void => {
    for (const button of this.#standing.keys()) {
      if (button.isConnected) continue;
      this.#standing.release(button);
      this.#told.delete(button);
    }
    if (this.#standing.size > 0) {
      const seen = this.#see();
      const now = performance.now();
      this.#standing.frame(now, seen);
      this.#scroll.left -= Math.min(now - this.#lastFrame, LONGEST_FRAME);
      this.#lastFrame = now;
      this.#tell();
      this.#request = requestAnimationFrame(this.#drawn);
    }
    this.#run();
  };

  #look(): void {
    this.#standing.look(this.#see());
    this.#tell();
  }

  #tell(): void {
    for (const button of this.#standing.keys()) {
      const isReady = this.#standing.isReady(button);
      if (this.#told.get(button) === isReady) continue;
      this.#told.set(button, isReady);
      this.#show(button, isReady);
    }
  }

  #see(): Map<StillButton, Seen> {
    const seen = new Map<StillButton, Seen>();
    const scale = window.visualViewport?.scale;
    const layout = [window.innerWidth, window.devicePixelRatio, scale].join(" ");
    if (layout !== this.#layout) this.#standing.restart();
    this.#layout = layout;
    const scrolled = this.#scrolled();
    if (!this.#listening || document.visibilityState === "hidden") return seen;
    for (const button of this.#standing.keys()) {
      if (!button.isConnected) continue;
      const place = boxOf(button);
      if (!isWhole(button, place)) continue;
      seen.set(button, {
        place,
        scrolled: scrolled.get(button) ?? { x: 0, y: 0 },
        areas: [place, ...[...(button.labels ?? [])].map(boxOf)],
        isFocused: button.matches(":focus"),
      });
    }
    return seen;
  }

  #scrolled(): Map<StillButton, Point> {
    const by = new Map<Element, Point>();
    const { path, left: lasts } = this.#scroll;
    const isPersons = lasts > 0;
    let hasGrown = false;
    const scrolledBy = (frame: Element): Point => {
      const { scrollLeft: left, scrollTop: top } = frame;
      const known = by.get(frame);
      if (known) return known;
      const was = this.#offsets.get(frame);
      const { scrollWidth, scrollHeight, clientWidth, clientHeight } = frame;
      const size = [scrollWidth, scrollHeight, clientWidth, clientHeight].join(" ");
      this.#offsets.set(frame, { left, top, size });
      const point = { x: 0, y: 0 };
      by.set(frame, point);
      if (!was || (was.left === left && was.top === top)) return point;
      if (was.size !== size) hasGrown = true;
      else if (isPersons && (!path || path.includes(frame))) {
        const zoom = frame.currentCSSZoom ?? 1;
        point.x = (was.left - left) * zoom;
        point.y = (was.top - top) * zoom;
      }
      return point;
    };
    const all = new Map<StillButton, Point>();
    for (const button of this.#standing.keys()) {
      const sum = { x: 0, y: 0 };
      for (const frame of above(button)) {
        const { x, y } = scrolledBy(frame);
        sum.x += x;
        sum.y += y;
      }
      all.set(button, sum);
    }
    if (hasGrown) this.#scroll.left = 0;
    return all;
  }

  #scrolls(path: EventTarget[] | undefined, lasts: number): void {
    this.#scroll = { path, left: lasts };
    this.#flings = false;
  }

  #heldOn(event: Event): StillButton | undefined {
    for (const target of event.composedPath()) {
      const button = target instanceof HTMLLabelElement ? target.control : target;
      if (this.#standing.has(button as StillButton)) return button as StillButton;
    }
    return undefined;
  }

  #pointerDown = (event: PointerEvent): void => {
    const { button, isPrimary, pointerType, clientX: x, clientY: y, timeStamp: time } = event;
    const path = event.composedPath();
    this.#bar = this.#isOnBar(path[0], x, y) ? path : undefined;
    if (button !== 0) return;
    const slop = pointerType === "touch" ? TOUCH_SLOP : MOUSE_SLOP;
    const on = isPrimary ? this.#heldOn(event) : undefined;
    this.#look();
    this.#standing.begin({ by: "pointer", on, time, at: { x, y, slop } });
    this.#look();
  };

  #isOnBar(target: EventTarget | undefined, x: number, y: number): boolean {
    if (!(target instanceof Element)) return false;
    if (target.scrollHeight <= target.clientHeight && target.scrollWidth <= target.clientWidth) {
      return false;
    }
    if (target === document.documentElement) {
      return x >= target.clientWidth || y >= target.clientHeight;
    }
    const zoom = target.currentCSSZoom ?? 1;
    const box = boxOf(target);
    const left = box.x + target.clientLeft * zoom;
    const top = box.y + target.clientTop * zoom;
    return (
      x < left ||
      y < top ||
      x >= left + target.clientWidth * zoom ||
      y >= top + target.clientHeight * zoom
    );
  }

  #pointerMoved = (event: PointerEvent): void => {
    if (event.buttons !== 0) {
      if (this.#bar) this.#scrolls(this.#bar, SCROLL_LASTS);
      return;
    }
    this.#bar = undefined;
    if (event.pointerType === "mouse") {
      this.#standing.end({ by: "pointer", on: undefined, time: event.timeStamp });
    }
  };

  #pointerUp = (event: PointerEvent): void => {
    this.#bar = undefined;
    if (event.button !== 0) return;
    this.#look();
    this.#standing.end({ by: "pointer", on: this.#heldOn(event), time: event.timeStamp });
  };

  #keyDown = (event: KeyboardEvent): void => {
    const { key, repeat, timeStamp: time } = event;
    const [target] = event.composedPath();
    const isTaken = target instanceof Element && target.closest(TAKES_KEYS) !== null;
    if (key === "Tab" || (SCROLL_KEYS.includes(key) && !isTaken)) {
      this.#scrolls(undefined, SCROLL_LASTS);
    }
    if (FOCUS_KEYS.includes(key)) this.#standing.movesFocus();
    if (!isPresser(key)) return;
    const on = this.#heldOn(event);
    const isOther = event.ctrlKey || event.altKey || event.metaKey || event.shiftKey;
    this.#look();
    if (repeat) this.#standing.repeat(key);
    else this.#standing.begin({ by: key, on, time, isOther });
    this.#look();
    if (key === "Enter" && !isOther && on && !TICKED.includes(on.type)) event.preventDefault();
  };

  #keyUp = (event: KeyboardEvent): void => {
    const { key, timeStamp: time } = event;
    if (!isPresser(key)) return;
    const on = this.#heldOn(event);
    this.#look();
    const counts = this.#standing.end({ by: key, on, time });
    if (counts && on && key === "Enter" && !TICKED.includes(on.type)) on.click();
  };

  #clicked = (event: Event): void => {
    this.#look();
    const button = event.currentTarget as StillButton;
    if (this.#standing.takesClick(button, event.timeStamp)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
}
