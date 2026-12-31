// The walk's harness (walk.test.ts, walk-states.test.ts): an address opened in a layout at a width,
// its layout shifts recorded from the start, and what is held there. The page's parts stand in the
// table's cells (src/arrangement.ts), with the list of all chats and a context's own parts where
// the table has them; nothing shifted; nothing goes past an edge or scrolls sideways, light or
// dark, no text or control stands under anything, and the page itself doesn't scroll. Tab reaches
// the same controls in the same order in either layout, but for those the table leaves out, each in
// sight as it takes the focus, and the rows and the header's keys are the same. Where a dialog lies
// over the view, only what is in it is looked at for cover and reached by Tab.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { ARRANGEMENTS, LAYOUTS } from "../../../src/arrangement.ts";
import type { Arrangement, Layout } from "../../../src/arrangement.ts";
import { areaOf } from "../../../src/areas.ts";
import { mounted, press } from "./app.ts";
import { boxes, openIn, reads, rowsOf, settled, stands, tiles } from "./arranged.ts";
import type { Case } from "./arranged.ts";
import type { Served } from "./build.ts";

/** The widths the walk opens each page at, in CSS pixels. */
export const WIDTHS = [390, 768, 1280];

/** A place the walk goes to: its path under the base and the tag of its view; `then`, what is done
 * there before anything is held; `fill`, what is done before it is all held again; `settledOnce`,
 * a page expression, true once a view that goes on changing holds what it is compared by;
 * `script`, run before the page's own on each load; and `folds`, the one stop of Tab that a part
 * leaves out for want of room in `layout` alone, at `width`. */
export interface Address {
  name: string;
  path: string;
  tag: string;
  fill?: (page: Page) => Promise<void>;
  then?: (page: Page) => Promise<void>;
  settledOnce?: string;
  script?: string;
  folds?: { stop: string; layout: Layout; width: number };
}

/** Has the page of `page` take the scheme `value`. */
export const scheme = (page: Page, value: "light" | "dark"): Promise<unknown> =>
  page.cdp("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value }],
  });

/** Waits for what a frame, or a press just made, still moves. */
export const quiet = (page: Page): Promise<unknown> =>
  page.evaluate("new Promise((done) => setTimeout(done, 300))");

/** Opens the address in `layout` at `width`, until `t` ends, resolving once it is read and `then`
 * is done. */
export async function open(
  t: Case,
  browser: Browser,
  app: Served,
  { path, tag, then, script = "" }: Pick<Address, "path" | "tag" | "then" | "script">,
  layout: Layout,
  width: number,
): Promise<Page> {
  const page = await openIn(t, browser, app, path, {
    layout,
    width,
    script: `window.shifts = [];
      new PerformanceObserver((list) => {
        for (const { hadRecentInput, sources } of list.getEntries()) {
          if (hadRecentInput) continue;
          const view = document.querySelector("main");
          const parts = [...document.querySelectorAll("body > header *, .strip *"), view];
          shifts.push(...sources.map(({ node }) => node)
            .filter((node) => node && (view.contains(node) || parts.includes(node)))
            .map((node) => node.className || node.nodeName));
        }
      }).observe({ type: "layout-shift", buffered: true });
      ${script}`,
  });
  await mounted(page, tag);
  await settled(page);
  await until(page, `!document.querySelector("main [aria-busy=true]")`);
  await then?.(page);
  await quiet(page);
  return page;
}

const DEEPLY = `const deeply = (root, found = []) => {
  for (const it of root.querySelectorAll("*")) {
    if (it.checkVisibility({ visibilityProperty: true })) found.push(it);
    if (it.shadowRoot) deeply(it.shadowRoot, found);
  }
  return found;
};
const above = (it) => it.parentElement ?? it.getRootNode().host;
const within = (it, selector) => {
  for (let up = it; up; up = above(up)) if (up.matches(selector)) return true;
  return false;
};
const words = (it) => (it.innerText ?? it.textContent).replace(/\\s+/g, " ").trim();`;

const past = (page: Page): Promise<string[]> =>
  page.evaluate(`(() => {
    ${DEEPLY}
    const seen = [document.documentElement, ...deeply(document.body)]
      .filter((it) => !within(it, "svg, .visually-hidden, [popover]"));
    const isScrolled = (it) => {
      const { overflowX, textOverflow } = getComputedStyle(it);
      return !it.matches("input") && overflowX !== "visible" && textOverflow !== "ellipsis" && it.clientWidth > 0 &&
        it.scrollWidth > it.clientWidth + 1;
    };
    const regionOf = (it) => {
      for (let up = it; up; up = above(up)) {
        if (up.matches("dialog:modal, body > header, main, sl-drawer, .strip")) return up;
      }
      return document.documentElement;
    };
    const isOut = (it) => {
      const edge = regionOf(it).getBoundingClientRect();
      return [...it.childNodes].filter((node) => node.nodeType === 3 && node.data.trim())
        .some((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return [...range.getClientRects()].some(({ left, right }) =>
            left < Math.max(edge.left, 0) - 0.5 || right > Math.min(edge.right, innerWidth) + 0.5);
        }) && getComputedStyle(it).textOverflow !== "ellipsis";
    };
    return seen.filter((it) => isScrolled(it) || isOut(it))
      .map((it) => it.localName + "." + it.className);
  })()`);

const covered = (page: Page): Promise<string[]> =>
  page.evaluate(
    `(() => {
    ${DEEPLY}
    const under = (it) => it.assignedSlot ?? above(it);
    const has = (outer, it) => {
      for (let up = it; up; up = under(up)) if (up === outer) return true;
      return false;
    };
    const cut = (it, { left, right, top, bottom }) => {
      const box = { left, right, top, bottom };
      for (let up = it; up; up = under(up)) {
        if (getComputedStyle(up).overflowY === "visible") continue;
        const edge = up.getBoundingClientRect();
        box.left = Math.max(box.left, edge.left + up.clientLeft);
        box.right = Math.min(box.right, edge.left + up.clientLeft + up.clientWidth);
        box.top = Math.max(box.top, edge.top + up.clientTop);
        box.bottom = Math.min(box.bottom, edge.top + up.clientTop + up.clientHeight);
      }
      return box;
    };
    const hit = (x, y) => {
      let it = document.elementFromPoint(x, y);
      while (it?.shadowRoot) {
        const inner = it.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === it) break;
        it = inner;
      }
      return it;
    };
    const drawn = (it) => it.matches("a, button, input, select, textarea, summary")
      ? [it.getBoundingClientRect()]
      : [...it.childNodes].filter((node) => node.nodeType === 3 && node.data.trim())
        .flatMap((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return [...range.getClientRects()];
        });
    const found = new Set();
    for (const it of deeply(document.querySelector("dialog:modal") ?? document.body)) {
      if (within(it, "svg, option, .visually-hidden, [popover]")) continue;
      if (getComputedStyle(it).pointerEvents === "none") continue;
      for (const rect of drawn(it)) {
        const { left, right, top, bottom } = cut(it, rect);
        if (right - left < 2 * INSET || bottom - top < 2 * INSET) continue;
        for (const x of [left + INSET, (left + right) / 2, right - INSET]) {
          for (const y of [top + INSET, (top + bottom) / 2, bottom - INSET]) {
            const over = hit(x, y);
            if (over && (has(it, over) || has(over, it))) continue;
            found.add(it.localName + "." + it.className + " under " +
              (over ? over.localName + "." + over.className : "nothing"));
          }
        }
      }
    }
    return [...found];
  })()`.replaceAll("INSET", "3"),
  );

const CONTEXT_ACTIONS = "[aria-label='Context actions']";
const LEFT_OUT = `.context-tabs nav, ${CONTEXT_ACTIONS}, .context-chats, .own-chats`;

const scopes = (path: string, width: number): string[] => [
  "body > header",
  "main",
  ...(path.startsWith("chats") ? ["sl-drawer sl-chat-list"] : []),
  ...(areaOf(path) !== "chats" && width >= 768 ? ["sl-drawer"] : []),
];

const rows = (page: Page, scope: string[]): Promise<string[]> =>
  page.evaluate(`(() => {
    ${DEEPLY}
    return deeply(document.body)
      .filter((it) => it.matches("li, tr") && within(it, ${JSON.stringify(scope.join(","))}))
      .filter((it) => !within(it, ${JSON.stringify(LEFT_OUT)}))
      .map(words);
  })()`);

/** A stop of Tab: its tag and its name, whether it is in sight, whether the strip holds it, and
 * whether it is a control under what the walk compares. */
export interface Stop {
  name: string;
  isInSight: boolean;
  isStrip: boolean;
  isScoped: boolean;
}

/** What Tab reaches from the start of the page, or of the dialog over it, each once; `scope`, the
 * selectors of what is compared. */
export async function stops(page: Page, scope: string[]): Promise<Stop[]> {
  await page.evaluate(`{
    const start = document.querySelector("dialog:modal") ?? document.body;
    document.activeElement?.blur();
    getSelection().removeAllRanges();
    start.tabIndex = -1;
    start.focus();
    start.removeAttribute("tabindex");
    window.met = new Set();
  }`);
  const found: Stop[] = [];
  for (let count = 0; count < 200; count += 1) {
    await press(page, "Tab");
    const stop: Stop | null = await page.evaluate(`(() => {
      ${DEEPLY}
      let it = document.activeElement;
      while (it?.shadowRoot?.activeElement) it = it.shadowRoot.activeElement;
      if (!it || it === document.body || met.has(it)) return null;
      met.add(it);
      const { left, right, top, bottom } = it.getBoundingClientRect();
      const isControl = it.matches("a, button, input, select, textarea, summary, [tabindex]");
      return {
        name: it.localName + " " + (it.ariaLabel || it.title || words(it)),
        isInSight: right > 0 && bottom > 0 && left < innerWidth && top < innerHeight &&
          it.checkVisibility({ visibilityProperty: true }),
        isStrip: within(it, "body > .strip"),
        isScoped: isControl && within(it, ${JSON.stringify(scope.join(","))}) &&
          !within(it, ${JSON.stringify(LEFT_OUT)}),
      };
    })()`);
    if (stop === null) return found;
    found.push(stop);
  }
  throw new Error("Tab goes on past 200 stops");
}

const KEYS = `[...document.querySelectorAll("body > header [data-keys]")]
  .map((it) => (it.ariaLabel ?? "") + " " + it.getAttribute("aria-keyshortcuts"))`;

/** The tests of `addresses`, each at each width in both layouts, on what `on` gives once the file's
 * browser and server run. */
export function walks(
  addresses: readonly Address[],
  on: () => { browser: Browser; app: Served },
): void {
  for (const address of addresses) {
    describe(address.name, () => {
      for (const width of WIDTHS) {
        test(`at ${width}px, stands as the table says, holds still, and is the same in either layout`, async (t) => {
          const scope = scopes(address.path, width);
          const steady = (text: string) =>
            address.settledOnce ? text.replace(/\s*\d.*/, "") : text;
          const told: { rows: string[]; stops: string[]; keys: string[]; isCovered: boolean }[] =
            [];
          const { browser, app } = on();
          const folded = address.folds?.width === width ? address.folds : undefined;
          for (const layout of LAYOUTS) {
            const cell: Arrangement = ARRANGEMENTS[layout][width < 768 ? "narrow" : "wide"];
            const page = await open(t, browser, app, address, layout, width);
            const hold = async (when: string): Promise<void> => {
              const at = `${layout}, ${when}`;
              const parts = rowsOf(await boxes(page));
              assert.deepEqual(
                parts.map((row) => row.map(({ part }) => part)),
                cell.rows,
                at,
              );
              tiles(parts, width, at);
              for (const value of ["light", "dark"] as const) {
                await scheme(page, value);
                assert.deepEqual(await past(page), [], `${at}, ${value}: past an edge`);
              }
              assert.deepEqual(await covered(page), [], `${at}: covered`);
              assert.deepEqual(
                await page.evaluate(`[document.documentElement.scrollHeight <= innerHeight,
                document.documentElement.scrollTop]`),
                [true, 0],
                `${at}: the page doesn't scroll`,
              );
            };
            const shifted: string[] = await page.evaluate("shifts");
            assert.deepEqual(shifted, [], `${layout}: what shifted`);
            await hold("open");
            const hasStrip = cell.rows.flat().includes("strip");
            const isCovered: boolean = await page.evaluate(
              `document.querySelector("dialog:modal") !== null`,
            );
            assert.equal(await reads(page, "Areas"), hasStrip && !isCovered);
            for (const [part, selector] of [
              ["tabs", "main .context-tabs nav"],
              ["allChats", "main .context-chats"],
              ["ownChats", "main .own-chats"],
            ] as const) {
              const isDrawn = await page.evaluate(`document.querySelector("${selector}") !== null`);
              assert.equal(await stands(page, selector), isDrawn && cell.context[part], part);
            }
            if (address.settledOnce) await until(page, address.settledOnce);
            assert.equal(
              await page.evaluate(`[...document.querySelectorAll(
              "main ${CONTEXT_ACTIONS} > :is([data-action], .action-more)")]
              .some((it) => it.checkVisibility())`),
              address.tag === "app-context" || (address.tag === "app-chat" && cell.context.tabs),
              `${layout}: the context's actions`,
            );
            const isChats = areaOf(address.path) === "chats";
            assert.deepEqual(
              [
                await stands(page, "sl-drawer sl-chat-list"),
                await stands(page, "main sl-chat-list:not(.own-chats)"),
              ],
              [
                isChats && cell.chats === "pane",
                address.tag === "app-chats" && cell.chats === "view",
              ],
              `${layout}: the list of all chats`,
            );
            const reached = await stops(page, scope);
            assert.deepEqual(
              reached.filter(({ isInSight }) => !isInSight),
              [],
              `${layout}: Tab goes out of sight`,
            );
            assert.equal(
              reached.filter(({ isStrip }) => isStrip).length,
              hasStrip && !isCovered ? 2 : 0,
            );
            if (folded) {
              assert.equal(
                reached.some(({ name }) => name === folded.stop),
                layout !== folded.layout,
                `${layout}: ${folded.stop}`,
              );
            }
            told.push({
              rows: (await rows(page, scope)).map(steady),
              stops: reached
                .filter(({ isScoped, name }) => isScoped && name !== folded?.stop)
                .map(({ name }) => steady(name)),
              keys: await page.evaluate(KEYS),
              isCovered,
            });
            await address.fill?.(page);
            if (address.fill) await hold("filled");
          }
          const [first, ...others] = told;
          assert.ok(first.stops.length > (first.isCovered ? 2 : 7), first.stops.join(" | "));
          for (const other of others) assert.deepEqual(other, first);
        });
      }
    });
  }
}

/** Holds a page to nothing past an edge, light or dark, and nothing covered; `when` says where. */
export async function fits(page: Page, when: string): Promise<void> {
  for (const value of ["light", "dark"] as const) {
    await scheme(page, value);
    assert.deepEqual(await past(page), [], `${when}, ${value}: past an edge`);
  }
  assert.deepEqual(await covered(page), [], `${when}: covered`);
}
