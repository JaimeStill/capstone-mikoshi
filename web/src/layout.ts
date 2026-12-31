// The layout a person chose, one of the table's (arrangement.ts): the attribute data-layout on the
// root, which arrangement.css alone reads, so a choice holds at once and nothing on the page is
// drawn anew for it. The page module sets it before first paint, and the entry gives sl-settings
// the row it is chosen in. A choice is stored under LAYOUT_KEY, per browser, and the browser's
// other tabs follow it; one a storage refuses holds while the page is open. Where the list of all
// chats stands isn't the sheet's to draw, since there is one list and it is moved, so the page
// module and the entry ask for it here.
// See ../../docs/client.md

import type { RowChooseDetail, Settings } from "@standards-lab/web-components/settings.js";

import { ARRANGEMENTS, LAYOUTS } from "./arrangement.ts";
import type { Arrangement, Layout } from "./arrangement.ts";
import { StoredChoice } from "./sdk/stored-choice.ts";
import { NARROW } from "./side-pane.ts";

/** The localStorage key of the layout chosen. */
export const LAYOUT_KEY = "mikoshi.layout";

const ROW = "layout";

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

/** Draws the page in the layout stored. */
export function holdStoredLayout(): void {
  hold(stored.get());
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

/** Gives `settings` the row Layout, set to the layout drawn, draws the page in the one chosen in it
 * and stores that, and follows a choice another tab stored, calling `changed` after either. */
export function offerLayout(settings: Settings, changed: () => void): void {
  const show = () => {
    const options = LAYOUTS.map((value) => ({ value }));
    settings.rows = [{ name: ROW, label: "Layout", options, value: held }];
  };
  show();
  settings.addEventListener("row-choose", (event) => {
    const { name, value } = (event as CustomEvent<RowChooseDetail>).detail;
    const layout = LAYOUTS.find((it) => it === value);
    if (name !== ROW || layout === undefined) return;
    hold(layout);
    stored.set(layout);
    changed();
  });
  addEventListener("storage", (event) => {
    if (event.key !== LAYOUT_KEY && event.key !== null) return;
    holdStoredLayout();
    show();
    changed();
  });
}
