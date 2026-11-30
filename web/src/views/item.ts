// The item view, an item seen from a context: the context's path and tab row, none of its links
// current, as the item is none of the context's three views, then the placeholder for what
// items-client builds there and what standing-analyses, signal-flow, and lineage add. Its route
// sets the context's id as the `context` attribute and the item's as `item`. It renders into light
// DOM, as the context view does. Loaded on its first visit.

import { placeholder } from "../placeholder.ts";
import { ROOT } from "../selection.ts";
import { contextTabs } from "./context-tabs.ts";

/** The item view's tag, which the router mounts. */
export const itemTag = "app-item";

class AppItem extends HTMLElement {
  connectedCallback() {
    const heading = document.createElement("h2");
    heading.textContent = "Item";
    this.replaceChildren(
      contextTabs(this.getAttribute("context") ?? ROOT),
      heading,
      placeholder({
        view: "the item view",
        fills: [
          {
            task: "items-client",
            uses: [
              "sl-artifact-viewer",
              "the analysis origin, a new element in web/src/components",
            ],
          },
          { task: "standing-analyses", uses: ["the analysis's versions"] },
          { task: "signal-flow", uses: ["sl-stage-timeline"] },
          { task: "lineage", uses: ["the lineage walk, a new element in web/src/components"] },
        ],
      }),
    );
  }
}

customElements.define(itemTag, AppItem);
