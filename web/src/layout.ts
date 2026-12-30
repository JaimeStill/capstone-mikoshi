// The layout a person chose, one of the table's (arrangement.ts): the attribute data-layout on the
// root, which arrangement.css alone reads, so a choice holds at once and nothing on the page is
// drawn anew for it. The page module sets it before first paint and draws Settings' row, a radio
// for each layout; the entry answers the row. A choice is stored under LAYOUT_KEY, per browser, and
// the browser's other tabs follow it; one a storage refuses holds while the page is open. The
// chosen radio has `autofocus`, which Settings opens on. Where the list of all chats stands isn't
// the sheet's to draw, since there is one list and it is moved, so the page module and the entry
// ask for it here.
// See ../../docs/client.md

import { ARRANGEMENTS, LAYOUTS } from "./arrangement.ts";
import type { Arrangement, Layout } from "./arrangement.ts";
import { StoredChoice } from "./sdk/stored-choice.ts";
import { NARROW } from "./side-pane.ts";

/** The localStorage key of the layout chosen. */
export const LAYOUT_KEY = "mikoshi.layout";

const stored = new StoredChoice(() => localStorage, {
  key: LAYOUT_KEY,
  names: LAYOUTS,
  fallback: "standard",
});

let held: Layout = LAYOUTS[0];

function hold(layout: Layout): void {
  held = layout;
  document.documentElement.setAttribute("data-layout", layout);
}

/** Draws the page in the layout stored, and returns its name. */
export function holdStoredLayout(): Layout {
  const layout = stored.get();
  hold(layout);
  return layout;
}

/** Where the list of all chats stands in the layout drawn: `inPane`, whether that is the side pane,
 * in the tree's place, while the window is as wide as it is; and `isKept`, whether it is so at any
 * width, where the list goes on being the one a person left. */
export function chatsPlace(): { inPane: boolean; isKept: boolean } {
  const { wide, narrow }: Record<"wide" | "narrow", Arrangement> = ARRANGEMENTS[held];
  const now = matchMedia(NARROW).matches ? narrow : wide;
  return {
    inPane: now.chats === "pane",
    isKept: [wide, narrow].some(({ chats }) => chats === "pane"),
  };
}

/** Settings' row Layout as markup, `chosen` its checked radio. */
export function layoutRow(chosen: Layout): string {
  const choices = LAYOUTS.map(
    (layout) =>
      `<label><input type="radio" name="layout" value="${layout}"${layout === chosen ? " checked autofocus" : ""} /> ${layout}</label>`,
  );
  return `<fieldset class="layout-choice">
        <legend>Layout</legend>
        ${choices.join("\n        ")}
      </fieldset>`;
}

/** Answers `row`, Settings' row Layout: draws the page in the layout chosen in it and stores that,
 * and follows a choice another tab stored, calling `changed` after either. */
export function answerLayout(row: Element, changed: () => void): void {
  const radios = [...row.querySelectorAll("input")];
  const mark = (layout: Layout) => {
    for (const radio of radios) {
      radio.checked = radio.value === layout;
      radio.autofocus = radio.checked;
    }
  };
  row.addEventListener("change", () => {
    const layout = LAYOUTS.find((name) => radios.some((it) => it.checked && it.value === name));
    if (layout === undefined) return;
    hold(layout);
    mark(layout);
    stored.set(layout);
    changed();
  });
  addEventListener("storage", (event) => {
    if (event.key !== LAYOUT_KEY && event.key !== null) return;
    mark(holdStoredLayout());
    changed();
  });
}
