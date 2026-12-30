// Where the parts of the page stand, for the tests that hold it to the table of the layouts
// (src/arrangement.ts): the parts in sight and their boxes, those boxes in rows, and that the rows
// cover the viewport.

import assert from "node:assert/strict";

import type { Page } from "@standards-lab/web-tooling/browser.js";

import type { Part } from "../../../src/arrangement.ts";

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
