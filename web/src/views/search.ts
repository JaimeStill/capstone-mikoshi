// The search view: a context's path and tab row and its heading, its fixed rows, then, in its one
// region, the placeholder for what chat-client builds there and what lineage adds. Its route sets
// the context's id as the `context` attribute. It renders into light DOM, as the context view does.
// Loaded on its first visit.

import { placeholder } from "../placeholder.ts";
import { ROOT } from "../selection.ts";
import { contextTabs } from "./context-tabs.ts";

/** The search view's tag, which the router mounts. */
export const searchTag = "app-search";

class AppSearch extends HTMLElement {
  connectedCallback() {
    const heading = document.createElement("h2");
    heading.textContent = "Search";
    const region = document.createElement("div");
    region.className = "view-region scroll-frame";
    region.append(
      placeholder({
        view: "the search view",
        fills: [
          {
            task: "chat-client",
            uses: ["sl-search-results", "the facet filters, a new element in web/src/components"],
          },
          { task: "lineage", uses: ["the lineage walk, a new element in web/src/components"] },
        ],
      }),
    );
    this.classList.add("fixed-rows");
    this.replaceChildren(
      contextTabs(this.getAttribute("context") ?? ROOT, "search"),
      heading,
      region,
    );
  }
}

customElements.define(searchTag, AppSearch);
