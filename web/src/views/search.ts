// The search view: a context's path and tab row, no tab current, and its heading, its fixed rows,
// then, in its one region, the query it searches for, its URL's `q`, read again on each change of
// the history's entry, and the placeholder for what chat-client builds there and what lineage
// adds. Its route sets the context's id as the `context` attribute. It renders into light DOM, as
// the context view does. Loaded on its first visit.

import { placeholder } from "../placeholder.ts";
import { queryParam } from "../route-query.ts";
import { ROOT } from "../selection.ts";
import { QUERY_PARAM, contextTabs } from "./context-tabs.ts";

/** The search view's tag, which the router mounts. */
export const searchTag = "app-search";

class AppSearch extends HTMLElement {
  #listening: AbortController | undefined;

  connectedCallback() {
    const heading = document.createElement("h2");
    heading.textContent = "Search";
    const query = document.createElement("p");
    query.className = "search-query";
    const read = () => {
      const q = queryParam(QUERY_PARAM) ?? "";
      query.textContent = q === "" ? "No query." : `Query: ${q}`;
    };
    read();
    this.#listening?.abort();
    const listening = new AbortController();
    this.#listening = listening;
    navigation.addEventListener("currententrychange", read, { signal: listening.signal });
    const region = document.createElement("div");
    region.className = "view-region scroll-frame";
    region.append(
      query,
      placeholder({
        view: "the search view",
        fills: [
          {
            task: "chat-client",
            uses: ["sl-search-results", "the filters, a new element in web/src/components"],
          },
          { task: "lineage", uses: ["the lineage walk, a new element in web/src/components"] },
        ],
      }),
    );
    this.classList.add("fixed-rows");
    this.replaceChildren(contextTabs(this.getAttribute("context") ?? ROOT), heading, region);
  }

  disconnectedCallback() {
    this.#listening?.abort();
  }
}

customElements.define(searchTag, AppSearch);
