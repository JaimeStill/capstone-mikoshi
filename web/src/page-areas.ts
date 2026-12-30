// The page's areas (areas.ts) and the strip with the ways to them, two links the page module draws
// (page.ts) and the entry answers. Each link's address is where a press leads, so it opens in a new
// tab too, and the router takes it as it takes any link's. The area the person is in is
// aria-current="true". The strip is on the page in every layout, and stands where the layout has
// it (arrangement.css). What deletes a chat or an item tells the areas, which never lead there
// again.
// See ../../docs/client.md

import { Areas } from "./areas.ts";
import type { Area } from "./areas.ts";
import { contextPaths } from "./page-contexts.ts";
import { CHATS_HREF, contextHref } from "./views/context-tabs.ts";

/** The page's areas. */
export const areas = new Areas({
  start: (area, selected) => (area === "chats" ? CHATS_HREF : contextHref(selected, "context")),
  isWithin: (id, above) => contextPaths.isWithin(id, above),
});

/** Keeps the links of `strip` leading where the page's areas say, the current area's marked. */
export function answerStrip(strip: Element): void {
  const links = [...strip.querySelectorAll<HTMLAnchorElement>("a[data-area]")];
  areas.addEventListener("change", () => {
    for (const link of links) {
      const area = link.dataset.area as Area;
      link.href = areas.way(area);
      if (area === areas.here) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
  });
}
