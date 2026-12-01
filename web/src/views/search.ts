// The search view: a context's path and tab row, no tab current, then its toolbar, the heading and
// the Filters button, the count of the applied filters laid over the button, then the one-line
// summary of those filters and the lexical-only row, each a line tall while empty, its fixed rows;
// then its one region, sl-search-results, which takes the height they leave it and scrolls inside.
// The query is the URL's `q` and the filters its `field[op]=value` parameters, read again on each
// change of the history's entry. With no query, nothing is searched and the results prompt; with
// one, the context's search is read with the query and the filters at the service's default size,
// abandoning a read still running, then the name of each distinct item its hits occur in, each
// read once, and the matches show, one per item a hit occurs in. A refused search shows its
// problem's detail. Opening a match navigates to its item's view under the context. Its route sets
// the context's id as the `context` attribute. It renders into light DOM, as the context view does.
// Loaded on its first visit.

import "@standards-lab/web-components/search-results.js";
import type { SearchOpenDetail } from "@standards-lab/web-components/search-results.js";

import { api, problemText } from "../api.ts";
import { itemNames, items } from "../domains/items.ts";
import {
  filterSummary,
  filtersOf,
  hitItems,
  lexicalOnly,
  matchItem,
  matchesOf,
  searches,
} from "../domains/search.ts";
import { ROOT } from "../selection.ts";
import { QUERY_PARAM, contextTabs, itemHref } from "./context-tabs.ts";

/** The search view's tag, which the router mounts. */
export const searchTag = "app-search";

/** What the toolbar's button that opens the search's filters is named. */
export const FILTERS_LABEL = "Filters";

class AppSearch extends HTMLElement {
  #results = document.createElement("sl-search-results");
  #count = document.createElement("span");
  #filters = document.createElement("button");
  #summary = document.createElement("p");
  #lexical = document.createElement("p");
  #read?: AbortController;
  #listening?: AbortController;

  connectedCallback() {
    const id = this.getAttribute("context") ?? ROOT;
    this.classList.add("fixed-rows");
    const heading = document.createElement("h2");
    heading.textContent = "Search";
    const filters = this.#filters;
    filters.type = "button";
    filters.className = "button search-filters";
    this.#count.className = "search-filters-count";
    this.#count.setAttribute("aria-hidden", "true");
    filters.replaceChildren(FILTERS_LABEL, this.#count);
    const toolbar = document.createElement("div");
    toolbar.className = "search-toolbar";
    toolbar.append(heading, filters);
    this.#summary.className = "search-summary text-truncate";
    this.#lexical.className = "search-lexical status-line";
    this.#lexical.setAttribute("role", "status");
    const results = this.#results;
    results.className = "search-results";
    results.addEventListener("open", (event) => {
      const { id: match } = (event as CustomEvent<SearchOpenDetail>).detail;
      void navigation.navigate(new URL(itemHref(id, matchItem(match)), document.baseURI).href);
    });
    this.#listening?.abort();
    const listening = new AbortController();
    this.#listening = listening;
    const own = new URL(`contexts/${id}/search`, document.baseURI).pathname;
    navigation.addEventListener(
      "currententrychange",
      () => {
        if (location.pathname === own) void this.#show(id);
      },
      { signal: listening.signal },
    );
    this.replaceChildren(contextTabs(id), toolbar, this.#summary, this.#lexical, results);
    void this.#show(id);
  }

  disconnectedCallback() {
    this.#read?.abort();
    this.#listening?.abort();
  }

  async #show(id: string): Promise<void> {
    const params = new URLSearchParams(location.search);
    const query = (params.get(QUERY_PARAM) ?? "").trim();
    const filters = filtersOf(params);
    this.#count.textContent = String(filters.length);
    this.#count.hidden = filters.length === 0;
    this.#filters.setAttribute(
      "aria-description",
      filters.length === 0 ? "" : `${filters.length} applied`,
    );
    const summary = filterSummary(filters);
    this.#summary.textContent = summary;
    this.#summary.title = summary;
    this.#read?.abort();
    const read = new AbortController();
    this.#read = read;
    const results = this.#results;
    this.#lexical.textContent = "";
    results.query = query;
    if (query === "") {
      results.items = [];
      results.total = null;
      results.state = "ready";
      return;
    }
    results.state = "loading";
    const answer = await searches(api()).search(id, query, filters, read.signal);
    if (read.signal.aborted) return;
    if (!answer.ok) {
      results.message = answer.problem.detail || problemText(answer.problem);
      results.state = "error";
      return;
    }
    const { hits, semantic } = answer.data;
    const names = await itemNames(items(api()), hitItems(hits), read.signal);
    if (read.signal.aborted) return;
    const matches = matchesOf(hits, query, names);
    results.items = matches;
    results.total = matches.length;
    results.state = "ready";
    this.#lexical.textContent = lexicalOnly(semantic);
  }
}

customElements.define(searchTag, AppSearch);
