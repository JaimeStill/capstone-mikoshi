// The side pane's two states and the header's Contexts button, which the page module (page.ts)
// draws and the entry (main.ts) answers. At the drawer's dock, 48rem, and wider, the docked side
// pane is shown or collapsed: the button, or its key, T, collapses it, the main pane taking its
// width, and shows it again. The choice is a stored flag (sdk/stored-flag.ts) over localStorage, so
// it holds per browser across reloads, and it is the class side-collapsed on the body, which
// app.css lays out and the page module sets before first paint. Below the dock the same button
// opens the modal drawer. The button's aria-expanded says whether the side pane shows: docked and
// not collapsed, or the drawer open; aria-haspopup names the dialog below the dock alone.

import { StoredFlag } from "./sdk/stored-flag.ts";

/** The body's class while the docked side pane is collapsed. */
export const COLLAPSED_CLASS = "side-collapsed";

/** The localStorage key of the docked side pane's collapsed flag. */
export const COLLAPSED_KEY = "mikoshi.side-pane.collapsed";

/** The media query below the drawer's dock, where the side pane is a modal drawer. */
export const NARROW = "(width < 48rem)";

/** Whether the reader collapsed the docked side pane, kept per browser. */
export const sideCollapsed = new StoredFlag(() => localStorage, COLLAPSED_KEY);

/** The part of web-components' sl-drawer the side pane uses. */
export interface SideDrawer extends HTMLElement {
  readonly open: boolean;
  show(): void;
}

/** Answers the `--toggle` command `button` sends `drawer`: below the dock it opens the drawer, and
 * at the dock and wider it collapses the docked side pane or shows it again, storing the choice,
 * and moves focus to `button` when the collapse hid the element that held it. Keeps `button`'s
 * aria-expanded and aria-haspopup current as the drawer opens and closes and the viewport crosses
 * the dock. */
export function answerToggle(drawer: SideDrawer, button: HTMLButtonElement): void {
  const narrow = matchMedia(NARROW);
  const sync = () => {
    const collapsed = document.body.classList.contains(COLLAPSED_CLASS);
    const shown = narrow.matches ? drawer.open : !collapsed;
    button.setAttribute("aria-expanded", String(shown));
    if (narrow.matches) button.setAttribute("aria-haspopup", "dialog");
    else button.removeAttribute("aria-haspopup");
  };
  drawer.addEventListener("command", (event) => {
    if ((event as CommandEvent).command !== "--toggle") return;
    if (narrow.matches) {
      drawer.show();
      return;
    }
    const collapsed = !document.body.classList.contains(COLLAPSED_CLASS);
    const focused = drawer.contains(document.activeElement);
    document.body.classList.toggle(COLLAPSED_CLASS, collapsed);
    sideCollapsed.set(collapsed);
    if (collapsed && focused) button.focus();
    sync();
  });
  drawer.addEventListener("open", sync);
  drawer.addEventListener("close", sync);
  narrow.addEventListener("change", sync);
  sync();
}
