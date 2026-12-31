// The side pane's two states and the header's Contexts button, which the page module (page.ts)
// draws and the entry (main.ts) answers. At the drawer's dock, 48rem, and wider, the docked side
// pane is shown or collapsed: the button, or its key, C, collapses it, the main pane taking its
// width, and shows it again. It is a stored choice (sdk/stored-choice.ts) over localStorage, so
// it holds per browser across reloads, and it is the class side-collapsed on the body, which
// app.css lays out and the page module sets before first paint. Below the dock the same button
// opens the modal drawer. The button's aria-expanded says whether the side pane shows: docked and
// not collapsed, or the drawer open; aria-haspopup names the dialog below the dock alone. While the
// docked side pane has something else in the tree's place, the button leads to the tree instead,
// the side pane shown again if it was collapsed, and has no aria-expanded.

import { StoredChoice } from "./sdk/stored-choice.ts";

/** The body's class while the docked side pane is collapsed. */
export const COLLAPSED_CLASS = "side-collapsed";

/** The class of the side pane's content while the list of all chats has the tree's place. */
export const BESIDE_CLASS = "side-chats";

/** The localStorage key of the choice whether the docked side pane is collapsed. */
export const COLLAPSED_KEY = "mikoshi.side-pane.collapsed";

/** The media query below the drawer's dock, where the side pane is a modal drawer. */
export const NARROW = "(width < 48rem)";

/** Whether the reader collapsed the docked side pane, "true" or "false", kept per browser. */
export const sideCollapsed = new StoredChoice(() => localStorage, {
  key: COLLAPSED_KEY,
  names: ["true", "false"],
  fallback: "false",
});

/** The part of web-components' sl-drawer the side pane uses. */
export interface SideDrawer extends HTMLElement {
  readonly open: boolean;
  show(): void;
}

/** What the Contexts button is told of what the docked side pane holds: `isAway`, whether something
 * else has the tree's place; `lead`, which goes to where the tree has it; and `changed`, called
 * once the side pane was collapsed or shown again. */
export interface SideHost {
  isAway(): boolean;
  lead(): void;
  changed(): void;
}

/** Answers the `--toggle` command `button` sends `drawer`: below the dock it opens the drawer, and
 * at the dock and wider it collapses the docked side pane or shows it again, storing the choice,
 * and moves focus to `button` when the collapse hid the element that held it; or, while the tree is
 * away, as `host` says, it leads to it and shows the side pane. Keeps `button`'s aria-expanded and
 * aria-haspopup current as the drawer opens and closes and the viewport crosses the dock, and as
 * the function it returns is called, once the tree went or came back. */
export function answerToggle(
  drawer: SideDrawer,
  button: HTMLButtonElement,
  host: SideHost,
): () => void {
  const narrow = matchMedia(NARROW);
  const sync = () => {
    const collapsed = document.body.classList.contains(COLLAPSED_CLASS);
    const shown = narrow.matches ? drawer.open : !collapsed;
    if (host.isAway()) button.removeAttribute("aria-expanded");
    else button.setAttribute("aria-expanded", String(shown));
    if (narrow.matches) button.setAttribute("aria-haspopup", "dialog");
    else button.removeAttribute("aria-haspopup");
  };
  drawer.addEventListener("command", (event) => {
    if ((event as CommandEvent).command !== "--toggle") return;
    if (narrow.matches) {
      drawer.show();
      return;
    }
    const isAway = host.isAway();
    if (isAway) host.lead();
    const collapsed = !isAway && !document.body.classList.contains(COLLAPSED_CLASS);
    const focused = drawer.contains(document.activeElement);
    document.body.classList.toggle(COLLAPSED_CLASS, collapsed);
    sideCollapsed.set(collapsed ? "true" : "false");
    if (collapsed && focused) button.focus();
    host.changed();
    sync();
  });
  drawer.addEventListener("open", sync);
  drawer.addEventListener("close", sync);
  narrow.addEventListener("change", sync);
  sync();
  return sync;
}
