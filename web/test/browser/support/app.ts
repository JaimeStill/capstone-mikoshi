// The browser tier's reading of the app: which view a page shows, the lines a context's path lays
// out on, and the navigations and key presses a person makes, through the DevTools Protocol. Each
// wait is web-tooling's page wait, until, which polls an expression inside the page.

import { until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

/** Where a page is: its URL path, and the tag of <main>'s first element, null when it has none. */
export interface Route {
  path: string;
  tag: string | null;
}

/** The page's URL path and the tag of the view its router mounted in <main>. */
export const route = (page: Page): Promise<Route> =>
  page.evaluate(
    "({ path: location.pathname, tag: document.querySelector('main')?.firstElementChild?.localName ?? null })",
  );

/** Resolves once the page's router has mounted `tag` and no navigation, whose address stands before
 * its view does, is under way. */
export const mounted = (page: Page, tag: string): Promise<unknown> =>
  until(
    page,
    `!navigation.transition &&
      document.querySelector('main')?.firstElementChild?.localName === ${JSON.stringify(tag)}`,
  );

/** Clicks the element `selector` finds, as a mouse does, at its center. */
export async function click(page: Page, selector: string): Promise<void> {
  await clickAt(page, `document.querySelector(${JSON.stringify(selector)})`);
}

const PRESS_POINT = `(it) => {
  if (!it?.checkVisibility({ visibilityProperty: true }) || it.disabled) return null;
  const { x: left, y: top, width, height } =
    [...it.getClientRects()].find(({ width }) => width > 0) ?? it.getBoundingClientRect();
  const [x, y] = [left + width / 2, top + height / 2];
  let hit = document.elementFromPoint(x, y);
  while (hit?.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === hit) break;
    hit = inner;
  }
  for (let up = hit; up; up = up.parentNode ?? up.host) if (up === it) return { x, y };
  return null;
}`;

/** A point of the window, in CSS pixels. */
export interface Point {
  x: number;
  y: number;
}

/** Where a press reaches the element that the page expression `element` evaluates to, as a page
 * expression: its center, or that of its first line when it is text that wraps; null while it is
 * out of sight or disabled, or something lies over it. */
export const pressPoint = (element: string): string => `(${PRESS_POINT})(${element})`;

/** Presses the mouse at a point of the window, `times` over. */
export async function pointer(page: Page, at: Point, times = 1): Promise<void> {
  for (let clickCount = 1; clickCount <= times; clickCount += 1) {
    for (const type of ["mousePressed", "mouseReleased"]) {
      await page.cdp("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount });
    }
  }
}

/** Clicks the element the page expression `element` evaluates to, as a mouse does, once a press
 * reaches it (`pressPoint`): an element inside a shadow root, say. */
export async function clickAt(page: Page, element: string): Promise<void> {
  await pointer(page, await until(page, pressPoint(element)));
}

const KEYS = {
  i: { key: "i", code: "KeyI", windowsVirtualKeyCode: 73, text: "i" },
  v: { key: "v", code: "KeyV", windowsVirtualKeyCode: 86, text: "v" },
  c: { key: "c", code: "KeyC", windowsVirtualKeyCode: 67, text: "c" },
  f: { key: "f", code: "KeyF", windowsVirtualKeyCode: 70, text: "f" },
  t: { key: "t", code: "KeyT", windowsVirtualKeyCode: 84, text: "t" },
  n: { key: "n", code: "KeyN", windowsVirtualKeyCode: 78, text: "n" },
  s: { key: "s", code: "KeyS", windowsVirtualKeyCode: 83, text: "s" },
  u: { key: "u", code: "KeyU", windowsVirtualKeyCode: 85, text: "u" },
  "/": { key: "/", code: "Slash", windowsVirtualKeyCode: 191, text: "/" },
  "?": { key: "?", code: "Slash", windowsVirtualKeyCode: 191, modifiers: 8, text: "?" },
  " ": { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " },
  Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
  "Shift+Tab": { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: 8 },
  Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
  "Shift+Enter": {
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    modifiers: 8,
    text: "\r",
  },
  "Ctrl+Enter": { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 2 },
  "Meta+Enter": { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 4 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 },
  Home: { key: "Home", code: "Home", windowsVirtualKeyCode: 36 },
  End: { key: "End", code: "End", windowsVirtualKeyCode: 35 },
};

/** Presses and releases `name`, as a keyboard does, on the page's focused element. */
export async function press(page: Page, name: keyof typeof KEYS): Promise<void> {
  const { text, ...key } = { text: undefined, ...KEYS[name] };
  await page.cdp("Input.dispatchKeyEvent", {
    type: text === undefined ? "rawKeyDown" : "keyDown",
    ...key,
    ...(text === undefined ? {} : { text, unmodifiedText: text }),
  });
  await page.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...key });
}

/** Reloads the page, as the browser's button does, resolving once the new document has loaded. */
export async function reload(page: Page): Promise<void> {
  const loaded = new Promise((resolve) => page.on("Page.loadEventFired", resolve));
  await page.cdp("Page.reload");
  await loaded;
}

/** Opens a blank page, runs `prepare` on it (enabling a protocol domain, say), then loads `url`. */
export async function openWith(
  browser: Browser,
  url: string,
  prepare: (page: Page) => Promise<void>,
): Promise<Page> {
  const page = await browser.open("about:blank");
  await prepare(page);
  await page.goto(url);
  return page;
}

/** Whether the tree of contexts has shown, as a page expression. */
export const TREE_SHOWN = `document.querySelector("sl-drawer sl-context-tree")?.nodes?.length > 0`;

/** The button of the context's action `name` in the bar of its view, as a page expression. */
export const contextAction = (name: string): string =>
  `document.querySelector('main .context-tabs .action-bar-actions > [data-action="${name}"]')`;

/** Whether the context's action `name` can be used, as a page expression. */
export const canDo = (name: string): string =>
  `(${contextAction(name)}?.checkVisibility() && ${contextAction(name)}.ariaDisabled !== "true")`;

/** Presses the context's action `name`, in its bar or, where it is folded, in the bar's menu. */
export async function act(page: Page, name: string): Promise<void> {
  await until(page, `${contextAction(name)} && ${contextAction(name)}.ariaDisabled !== "true"`);
  if (await page.evaluate(`${contextAction(name)}.checkVisibility()`)) {
    return clickAt(page, contextAction(name));
  }
  await click(page, "main .context-tabs .action-more");
  await click(page, `main .action-menu:popover-open [data-action="${name}"]`);
}

/**
 * What the sl-context-path `selector` finds shows, once it shows anything: its shadow root's text.
 */
export async function shownPath(page: Page, selector: string): Promise<string> {
  const element = `document.querySelector(${JSON.stringify(selector)})`;
  await until(page, `${element}?.matches(":state(named)")`);
  return page.evaluate(`${element}.shadowRoot.textContent`);
}

/** The lines the sl-context-path `element`, an expression evaluated in the page, lays its path out
 * on, top first, each the characters it holds. */
export const pathLines = (page: Page, element: string): Promise<string[]> =>
  page.evaluate(`(() => {
    const walker = document.createTreeWalker((${element}).shadowRoot, NodeFilter.SHOW_TEXT);
    const lines = new Map();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (let at = 0; at < node.length; at += 1) {
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        const top = Math.round(range.getBoundingClientRect().top);
        lines.set(top, (lines.get(top) ?? "") + node.data[at]);
      }
    }
    return [...lines.entries()].sort(([a], [b]) => a - b).map(([, text]) => text);
  })()`);

/** The names of the path that the sl-context-path `element`, an expression evaluated in the page,
 * shows, that break over lines though each would fit on one, in whatever font it is drawn. */
export const cutNames = (page: Page, element: string): Promise<string[]> =>
  page.evaluate(`(() => {
    const path = ${element};
    let block = path.parentElement;
    while (getComputedStyle(block).display === "inline") block = block.parentElement;
    const { paddingLeft, paddingRight } = getComputedStyle(block);
    const room = block.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
    return [...path.shadowRoot.querySelectorAll(".whole")].filter((name) => {
      const text = document.createRange();
      text.selectNodeContents(name);
      const lines = new Set([...text.getClientRects()].map(({ top }) => Math.round(top)));
      if (lines.size < 2) return false;
      const was = name.style.cssText;
      name.style.cssText = "display: inline-block; max-inline-size: none; white-space: nowrap";
      const { width } = name.getBoundingClientRect();
      name.style.cssText = was;
      return width <= room;
    }).map((name) => name.textContent);
  })()`);
