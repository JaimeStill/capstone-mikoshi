// The layout a person chose, one of the table's (arrangement.ts): the attribute data-layout on the
// root, which arrangement.css alone reads, so a choice holds at once and nothing on the page is
// drawn anew for it. The page module sets it before first paint, and the entry gives sl-settings
// the row it is chosen in. It is a held choice (held-choice.ts), stored under LAYOUT_KEY. Where the
// list of all chats stands isn't the sheet's to draw, since there is one list and it is moved, so
// the page module and the entry ask for it here.
// See ../../docs/client.md

import type { RowChooseDetail, Settings } from "@standards-lab/web-components/settings.js";

import { ARRANGEMENTS, LAYOUTS } from "./arrangement.ts";
import type { Arrangement } from "./arrangement.ts";
import { HeldChoice } from "./held-choice.ts";
import { NARROW } from "./side-pane.ts";

/** The localStorage key of the layout chosen. */
export const LAYOUT_KEY = "mikoshi.layout";

const ROW = "layout";

const choice = new HeldChoice({ key: LAYOUT_KEY, names: LAYOUTS, fallback: "standard" });

/** Draws the page in the layout that holds. */
export function drawLayout(): void {
  document.documentElement.setAttribute("data-layout", choice.held);
}

/** Where the list of all chats stands in the layout drawn: `inPane`, whether that is the side pane,
 * in the tree's place, while the window is as wide as it is; and `isKept`, whether it is so at any
 * width, where the list goes on being the one a person left. */
export function chatsPlace(): { inPane: boolean; isKept: boolean } {
  const { wide, narrow }: Record<"wide" | "narrow", Arrangement> = ARRANGEMENTS[choice.held];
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
    settings.rows = [{ name: ROW, label: "Layout", options, value: choice.held }];
  };
  show();
  settings.addEventListener("row-choose", (event) => {
    const { name, value } = (event as CustomEvent<RowChooseDetail>).detail;
    const layout = LAYOUTS.find((it) => it === value);
    if (name !== ROW || layout === undefined) return;
    choice.choose(layout);
    drawLayout();
    changed();
  });
  choice.follow(() => {
    drawLayout();
    show();
    changed();
  });
}
