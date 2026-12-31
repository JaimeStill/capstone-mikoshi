// The search view: a context's path and tab row, no tab current, then its toolbar, the heading,
// unseen, which takes the focus as the view opens, and the Filters button, the count of the applied
// filters laid over the button, then the one-line summary of those filters and the lexical-only
// row, each one line tall whatever it holds, cut with an ellipsis, its whole text its title, its
// fixed rows; then its one region, sl-search-results, which takes the height they leave it and
// scrolls inside. The query is the URL's `q` and the filters its `field[op]=value` parameters, read
// again on each change of the history's entry. With no query, nothing is searched and the results
// prompt; with one, the context's search is read with the query and the filters at the service's
// default size, abandoning a read still running, then each distinct item its hits occur in, for its
// name and media type, each read once, and the matches show, one per item a hit occurs in. A
// refused search shows its problem's detail. Opening a match navigates to its item's view under the
// context.
//
// The Filters button opens the Filters dialog, the foundation's dialog column: its heading and
// Close, a body holding sl-filter-editor over the search's fields, one value per field and
// operator, which may hold no condition, and an actions row of Apply. As it opens, the editor is
// seeded from the URL's filters, a time shown in local time, the conditions the last search's
// problem named marked refused, and focuses its first control. Apply, refused while a condition
// repeats another's field and operator or lacks its value, closes the dialog and writes the filters
// into the URL, keeping `q`, in a new history entry; closing it otherwise changes nothing. Its
// route sets the context's id as the `context` attribute. It renders into light DOM, as the context
// view does. Loaded on its first visit.

import "@standards-lab/web-components/search-results.js";
import type { SearchOpenDetail } from "@standards-lab/web-components/search-results.js";
import x from "@standards-lab/web-icons/octicon/x-16";

import "../components/filter-editor.ts";

import type { FilterEditor } from "../components/filter-editor.ts";
import { api, problemText } from "../api.ts";
import { items, itemsById } from "../domains/items.ts";
import {
  draftsOf,
  filterChanges,
  filterSummary,
  filtersFrom,
  filtersOf,
  hitItems,
  lexicalOnly,
  matchItem,
  matchesOf,
  refusedFilters,
  SEARCH_FIELDS,
  searches,
} from "../domains/search.ts";
import { go } from "../navigate.ts";
import { setQuery } from "../route-query.ts";
import { ROOT } from "../selection.ts";
import { QUERY_PARAM, contextTabs, itemHref } from "./context-tabs.ts";

/** The search view's tag, which the router mounts. */
export const searchTag = "app-search";

/** What the toolbar's button that opens the search's filters is named. */
export const FILTERS_LABEL = "Filters";

/** What the Filters dialog's button that applies its filters says. */
export const APPLY_LABEL = "Apply";

const DIALOG_ID = "search-filters";

function filtersDialog(): [HTMLDialogElement, FilterEditor] {
  const dialog = document.createElement("dialog");
  dialog.id = DIALOG_ID;
  dialog.className = "dialog-wide";
  dialog.setAttribute("aria-labelledby", `${DIALOG_ID}-title`);
  dialog.innerHTML = `<header class="dialog-header">
      <h2 id="${DIALOG_ID}-title">${FILTERS_LABEL}</h2>
      <button
        type="button"
        class="glyph-button"
        commandfor="${DIALOG_ID}"
        command="close"
        aria-label="Close"
        aria-description=""
        interestfor="${DIALOG_ID}-close-hint"
      >
        ${x}
        <span aria-hidden="true"><kbd>Esc</kbd></span>
      </button>
      <div id="${DIALOG_ID}-close-hint" class="glyph-hint" popover="hint" aria-hidden="true">Close</div>
    </header>
    <form>
      <div class="dialog-body"></div>
      <footer class="dialog-actions">
        <button type="submit" class="button button-blue">${APPLY_LABEL}</button>
      </footer>
    </form>`;
  const editor = document.createElement("sl-filter-editor");
  editor.label = "Conditions";
  editor.unique = true;
  editor.optional = true;
  editor.fields = SEARCH_FIELDS;
  dialog.querySelector(".dialog-body")?.append(editor);
  return [dialog, editor];
}

class AppSearch extends HTMLElement {
  #results = document.createElement("sl-search-results");
  #count = document.createElement("span");
  #filters = document.createElement("button");
  #summary = document.createElement("p");
  #lexical = document.createElement("p");
  #refused: number[] = [];
  #read?: AbortController;
  #listening?: AbortController;

  connectedCallback() {
    const id = this.getAttribute("context") ?? ROOT;
    this.classList.add("fixed-rows");
    const heading = document.createElement("h2");
    heading.className = "visually-hidden";
    heading.tabIndex = -1;
    heading.autofocus = true;
    heading.textContent = "Search";
    const filters = this.#filters;
    filters.type = "button";
    filters.className = "button search-filters";
    filters.setAttribute("commandfor", DIALOG_ID);
    filters.setAttribute("command", "show-modal");
    this.#count.className = "search-filters-count";
    this.#count.setAttribute("aria-hidden", "true");
    filters.replaceChildren(FILTERS_LABEL, this.#count);
    const toolbar = document.createElement("div");
    toolbar.className = "search-toolbar";
    toolbar.append(heading, filters);
    this.#summary.className = "search-summary text-truncate";
    this.#lexical.className = "search-lexical status-line text-truncate";
    this.#lexical.setAttribute("role", "status");
    const results = this.#results;
    results.className = "search-results";
    results.addEventListener("open", (event) => {
      const { id: match } = (event as CustomEvent<SearchOpenDetail>).detail;
      void go(itemHref(id, matchItem(match)));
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
    const [dialog, editor] = filtersDialog();
    dialog.addEventListener("command", (event) => {
      if ((event as CommandEvent).command !== "show-modal") return;
      editor.load(draftsOf(filtersOf(new URLSearchParams(location.search))), this.#refused);
    });
    dialog.querySelector("form")?.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!editor.reportValidity()) return;
      const applied = filtersOf(new URLSearchParams(location.search));
      dialog.close();
      setQuery(filterChanges(applied, filtersFrom(editor.filter)), { replace: false });
    });
    this.replaceChildren(contextTabs(id), toolbar, this.#summary, this.#lexical, results, dialog);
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
    this.#refused = [];
    this.#lexical.textContent = "";
    this.#lexical.title = "";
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
      this.#refused = refusedFilters(answer.problem, filters);
      results.message = answer.problem.detail || problemText(answer.problem);
      results.state = "error";
      return;
    }
    const { hits, semantic } = answer.data;
    const found = await itemsById(items(api()), hitItems(hits), read.signal);
    if (read.signal.aborted) return;
    const matches = matchesOf(hits, query, found);
    results.items = matches;
    results.total = matches.length;
    results.state = "ready";
    const lexical = lexicalOnly(semantic);
    this.#lexical.textContent = lexical;
    this.#lexical.title = lexical;
  }
}

customElements.define(searchTag, AppSearch);
