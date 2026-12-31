// A page in a layout, for the tests of the layouts: opened in one at a width, resized, and settled,
// and the row of Settings that chooses one; and where its parts stand, to hold it to the table
// (src/arrangement.ts): the parts in sight and their boxes, those boxes in rows, and that the rows
// cover the viewport.

import assert from "node:assert/strict";

import { until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import type { Layout, Part } from "../../../src/arrangement.ts";
import { openWith, press } from "./app.ts";
import type { Served } from "./build.ts";

/** What a test closes its pages and servers by. */
export interface Case {
  after(fn: () => Promise<void>): void;
}

/** How a page is opened: 1280 by 720, light, and in `places` by default; `script` runs before the
 * page's own on each load. */
export interface Opening {
  width?: number;
  height?: number;
  scheme?: "light" | "dark";
  layout?: Layout;
  script?: string;
}

/** Makes the viewport `width` by `height` CSS pixels. */
export const resize = (page: Page, width: number, height = 720): Promise<unknown> =>
  page.cdp("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });

/** Opens `path` of `served` as `opening` says, until `t` ends. The first load finds a storage with
 * the layout alone in it, and a reload what the page stored. */
export async function openIn(
  t: Case,
  browser: Browser,
  served: Served,
  path: string,
  { width = 1280, height = 720, scheme = "light", layout = "places", script = "" }: Opening = {},
): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await resize(page, width, height);
    await page.cdp("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: scheme }],
    });
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.cdp("Page.enable");
    await page.cdp("Page.addScriptToEvaluateOnNewDocument", {
      source: `try {
        if (!sessionStorage.getItem("opened")) {
          sessionStorage.setItem("opened", "yes");
          localStorage.clear();
          localStorage.setItem("mikoshi.layout", "${layout}");
        }
      } catch {}
      ${script}`,
    });
  });
  t.after(() => page.close());
  await page.goto(`${served.origin}${served.base}${path}`);
  return page;
}

/** Resolves once a view is drawn, the header's keys are bound, and the side pane is docked or a
 * drawer. */
export const settled = (page: Page): Promise<unknown> =>
  until(
    page,
    `!navigation.transition &&
      document.querySelector("main").firstElementChild?.localName.startsWith("app-") &&
      document.querySelector('body > header [data-keys="s"]').hasAttribute("aria-keyshortcuts") &&
      document.querySelector("sl-drawer").matches(":state(docked), :state(drawer)")`,
  );

/** Settings' row Layout, as a page expression. */
export const LAYOUT_ROW = `[...document.querySelector("#settings sl-settings").shadowRoot
  .querySelectorAll("fieldset")].find((row) => row.querySelector("legend").textContent === "Layout")`;

/** Chooses `layout` in that row, whether Settings is open or not. */
export const chooseLayout = (page: Page, layout: Layout): Promise<unknown> =>
  page.evaluate(`${LAYOUT_ROW}.querySelector('input[value="${layout}"]').click()`);

/** The option that has the focus in Settings, as a page expression. */
export const SETTING_FOCUSED = `document.querySelector("#settings sl-settings").shadowRoot.activeElement`;

/** Goes from the first row of Settings, which has just been opened, down to its row Layout. */
export async function toLayoutRow(page: Page): Promise<void> {
  await until(page, `${SETTING_FOCUSED}?.name === "color"`);
  for (let row = 0; row < 5; row += 1) await press(page, "ArrowDown");
  await until(page, `${LAYOUT_ROW}.contains(${SETTING_FOCUSED})`);
}

const PARTS: Record<Part, string> = {
  header: "body > header",
  strip: "body > .strip",
  pane: "sl-drawer .side-pane",
  view: "body > main",
};

/** A part that is in sight, and where it stands, in CSS pixels. */
export interface Box {
  part: Part;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** The parts of the page in sight, a drawer that is closed not among them. */
export const boxes = (page: Page): Promise<Box[]> =>
  page.evaluate(`Object.entries(${JSON.stringify(PARTS)}).flatMap(([part, selector]) => {
    const element = document.querySelector(selector);
    const { left, right, top, bottom, width, height } =
      (part === "pane" ? element.closest("sl-drawer") : element).getBoundingClientRect();
    return element.checkVisibility({ visibilityProperty: true }) && width > 0 && height > 0
      ? [{ part, left, right, top, bottom }]
      : [];
  })`);

/** `parts` in rows from the top down, each from the left. */
export function rowsOf(parts: Box[]): Box[][] {
  const rows = Map.groupBy(parts, ({ top }) => Math.round(top));
  return [...rows.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, row]) => row.sort((a, b) => a.left - b.left));
}

/** Holds `rows` to standing edge to edge over the whole viewport, `width` wide and `height` tall;
 * `at` says where, when they don't. */
export function tiles(rows: Box[][], width: number, at: string, height = 720): void {
  let foot = 0;
  for (const row of rows) {
    let edge = 0;
    for (const { part, left, right, top, bottom } of row) {
      assert.ok(Math.abs(left - edge) < 0.5, `${at}: ${part} meets what is before it`);
      assert.ok(Math.abs(top - foot) < 0.5, `${at}: ${part} meets what is over it`);
      assert.ok(Math.abs(bottom - row[0].bottom) < 0.5, `${at}: ${part} is as tall as its row`);
      edge = right;
    }
    assert.ok(Math.abs(edge - width) < 0.5, `${at}: the row reaches the viewport's edge`);
    foot = row[0].bottom;
  }
  assert.ok(Math.abs(foot - height) < 0.5, `${at}: the rows reach the viewport's foot`);
}

/** Whether anything that `selector` finds is in sight. */
export const stands = (page: Page, selector: string): Promise<boolean> =>
  page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})]
    .some((part) => part.checkVisibility({ visibilityProperty: true }))`);

/** Whether a screen reader is told of the navigation `name`. */
export async function reads(page: Page, name: string): Promise<boolean> {
  const { nodes }: { nodes: { role?: { value: string }; name?: { value: string } }[] } =
    await page.cdp("Accessibility.getFullAXTree");
  return nodes.some((node) => node.role?.value === "navigation" && node.name?.value === name);
}
