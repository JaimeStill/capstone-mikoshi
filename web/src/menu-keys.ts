// The keys of a menu in a popover, as the header's and a bar's are: the arrows, Home, and End go
// through the items in sight, Tab closes the menu as it goes on, and Escape closes the menu alone,
// not what it stands in.

import { rowStep } from "./components/row-steps.ts";

/** Binds the keys of `menu`, a popover whose items have the role menuitem. */
export function bindMenuKeys(menu: HTMLElement): void {
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape") event.stopPropagation();
    if (event.key === "Tab") menu.hidePopover();
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not([hidden])')];
    const at = items.findIndex((item) => item === document.activeElement);
    const to = rowStep(event.key, at, items.length);
    if (to === undefined) return;
    event.preventDefault();
    items[Math.max(to, 0)].focus();
  });
}
