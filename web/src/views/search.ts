// The search view: a context's head (context-head.ts), no tab current, Filters in its bar, the
// count of the applied filters laid over the button; the heading, unseen, which takes the focus as
// the view opens; the line that sums up the filters, where there are any; then its one region,
// sl-search-results, which scrolls inside, its rows one stop of Tab with the keys of every list
// (row-keys.ts); and at the foot, where the search went by words alone, the line that says why: it
// is known only from the answer, and there it moves nothing. The query is the URL's `q` and the
// filters its `field[op]=value` parameters, read again on each change of the history's entry, so
// both are always those searched with, and a search that is replaced is abandoned, its answer
// dropped. With no query, nothing is searched and the results prompt; with one, the context's
// search is read with the query and the filters at the service's default size, then each distinct
// item its hits occur in, for its name and media type, each read once, one that fails or takes over
// NAME_LASTS named by its id, and the matches show from the first, one per item a hit occurs in.
// Opening a match navigates to its item's view under the context.
//
// Where nothing is found, one step stands in the rows' place: to clear the filters, where there are
// any; else to search all contexts, which says where was searched; and at the root, advice. A
// search that fails shows its problem's detail, what was searched for and where, and Try again. A
// context that is gone says so. A step, or a row, that goes while it has the focus leaves it to the
// heading.
//
// Filters opens the Filters dialog, the foundation's dialog column: its heading and Close, a body
// holding sl-filter-editor over the search's fields, one value per field and operator, which may
// hold no condition, and an actions row of Apply. As it opens, the editor is seeded from the URL's
// filters, a time shown in local time, the conditions the last search's problem named marked
// refused, and focuses its first control. Apply, refused while a condition repeats another's field
// and operator or lacks its value, closes the dialog and writes the filters into the URL, keeping
// `q`, in a new history entry; closing it otherwise changes nothing. Its route sets the context's
// id as the `context` attribute. It renders into light DOM, as the context view does. Loaded on its
// first visit.

import type { Problem } from "@standards-lab/web-app-sdk/api.js";
import "@standards-lab/web-components/search-results.js";
import type {
  SearchMatch,
  SearchOpenDetail,
} from "@standards-lab/web-components/search-results.js";
import filter from "@standards-lab/web-icons/octicon/filter-16";
import x from "@standards-lab/web-icons/octicon/x-16";
import { html, nothing, render } from "lit";
import type { TemplateResult } from "lit";

import "../components/context-path.ts";
import "../components/filter-editor.ts";

import type { FilterEditor } from "../components/filter-editor.ts";
import { RowKeys } from "../components/row-keys.ts";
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
import type { SearchFilter } from "../domains/search.ts";
import { go } from "../navigate.ts";
import { DELETED, contextPaths, contextsService, goneText } from "../page-contexts.ts";
import { setQuery } from "../route-query.ts";
import { ROOT } from "../selection.ts";
import type { ActionBar } from "./action-bar.ts";
import { headWith } from "./context-head.ts";
import { QUERY_PARAM, itemHref, nothingAt, searchHref, whileShown } from "./context-tabs.ts";

/** The search view's tag, which the router mounts. */
export const searchTag = "app-search";

/** What the bar's button that opens the search's filters is named. */
export const FILTERS_LABEL = "Filters";

/** What the Filters dialog's button that applies its filters says. */
export const APPLY_LABEL = "Apply";

/** The step that searches again without the filters, where nothing is found with them. */
export const CLEAR_LABEL = "Clear the filters";

/** The step that searches for the same from the root, where nothing is found beneath it. */
export const SEARCH_ALL_LABEL = "Search all contexts";

const DIALOG_ID = "search-filters";

const NOT_FOUND = 404;

const NAME_LASTS = 10_000;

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
  #id = ROOT;
  readonly #heading = document.createElement("h2");
  readonly #results = document.createElement("sl-search-results");
  readonly #next = document.createElement("div");
  readonly #count = document.createElement("span");
  readonly #summary = document.createElement("p");
  readonly #lexical = document.createElement("p");
  #bar?: ActionBar<"filters">;
  #refused: number[] = [];
  #read?: AbortController;
  #listening?: AbortController;

  constructor() {
    super();
    const heading = this.#heading;
    heading.className = "visually-hidden";
    heading.tabIndex = -1;
    heading.autofocus = true;
    heading.textContent = "Search";
    this.#count.className = "search-filters-count";
    this.#count.setAttribute("aria-hidden", "true");
    this.#summary.className = "search-summary text-truncate";
    this.#lexical.className = "search-lexical text-truncate";
    this.#lexical.setAttribute("role", "status");
    this.#next.className = "search-next scroll-frame scroll-y";
    this.#results.className = "search-results";
    void this.#results.updateComplete.then(() => {
      const { shadowRoot } = this.#results;
      if (shadowRoot) new RowKeys(shadowRoot);
    });
    this.#results.addEventListener("open", (event) => {
      const { id: match } = (event as CustomEvent<SearchOpenDetail>).detail;
      void go(itemHref(this.#id, matchItem(match)));
    });
  }

  connectedCallback() {
    const id = (this.#id = this.getAttribute("context") ?? ROOT);
    this.classList.add("fixed-rows");
    this.#listening?.abort();
    const { signal } = (this.#listening = new AbortController());
    const own = new URL(`contexts/${id}/search`, document.baseURI).pathname;
    navigation.addEventListener(
      "currententrychange",
      () => {
        if (location.pathname === own) void this.#show();
      },
      { signal },
    );
    const [dialog, editor] = filtersDialog();
    const open = () => {
      editor.load(draftsOf(filtersOf(new URLSearchParams(location.search))), this.#refused);
      dialog.showModal();
    };
    dialog.querySelector("form")?.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!editor.reportValidity()) return;
      dialog.close();
      this.#narrow(filtersFrom(editor.filter));
    });
    const [head, bar] = headWith<"filters">(
      id,
      undefined,
      {
        id: "search",
        label: "Search actions",
        actions: [{ id: "filters", word: FILTERS_LABEL, glyph: filter, press: open }],
      },
      signal,
    );
    this.#bar = bar;
    const button = this.#button;
    button?.classList.add("search-filters");
    button?.append(this.#count);
    const found = document.createElement("div");
    found.className = "search-found fixed-rows";
    found.append(this.#results, this.#next);
    this.replaceChildren(head, this.#heading, this.#summary, found, this.#lexical, dialog);
    whileShown(this, () => this.#miss());
    void this.#show();
  }

  disconnectedCallback() {
    this.#read?.abort();
    this.#listening?.abort();
  }

  get #button(): HTMLElement | null | undefined {
    return this.#bar?.element.querySelector<HTMLElement>('[data-action="filters"]');
  }

  #narrow(to: readonly SearchFilter[]): void {
    const applied = filtersOf(new URLSearchParams(location.search));
    setQuery(filterChanges(applied, to), { replace: false });
  }

  #miss(): void {
    if (!contextPaths.isGone(this.#id) || this.#results.hidden) return;
    this.#read?.abort();
    this.#bar?.allow({ filters: DELETED });
    this.#results.hidden = true;
    this.#summary.hidden = true;
    this.#sayLexical("");
    this.#offer(html`<div class="list-empty" role="alert">${nothingAt(goneText(this.#id))}</div>`);
  }

  #sayFilters(filters: readonly SearchFilter[]): void {
    this.#count.textContent = String(filters.length);
    this.#count.hidden = filters.length === 0;
    this.#button?.setAttribute(
      "aria-description",
      filters.length === 0 ? "" : `${filters.length} applied`,
    );
    const summary = filterSummary(filters);
    this.#summary.textContent = summary;
    this.#summary.title = summary;
    this.#summary.hidden = summary === "";
  }

  #sayLexical(text: string): void {
    this.#lexical.textContent = text;
    this.#lexical.title = text;
  }

  #offer(next: TemplateResult | typeof nothing): void {
    const held = this.#next.contains(document.activeElement);
    render(next, this.#next);
    this.#next.hidden = next === nothing;
    if (held && !this.#next.contains(document.activeElement)) this.#heading.focus();
  }

  async #settle(): Promise<void> {
    const results = this.#results;
    const held = document.activeElement === results;
    await results.updateComplete;
    results.shadowRoot?.querySelector(".matches")?.scrollTo(0, 0);
    if (held && document.activeElement !== results) this.#heading.focus();
  }

  async #show(): Promise<void> {
    if (contextPaths.isGone(this.#id)) return this.#miss();
    const params = new URLSearchParams(location.search);
    const query = (params.get(QUERY_PARAM) ?? "").trim();
    const filters = filtersOf(params);
    this.#sayFilters(filters);
    this.#read?.abort();
    const { signal } = (this.#read = new AbortController());
    const results = this.#results;
    this.#refused = [];
    this.#offer(nothing);
    results.query = query;
    if (query === "") {
      this.#list([], null);
      this.#sayLexical("");
      return;
    }
    results.state = "loading";
    const answer = await searches(api()).search(this.#id, query, filters, signal);
    if (signal.aborted) return;
    if (!answer.ok) return this.#fail(answer.problem, query, filters, signal);
    const { hits, semantic } = answer.data;
    const lasts = AbortSignal.any([signal, AbortSignal.timeout(NAME_LASTS)]);
    const found = await itemsById(items(api()), hitItems(hits), lasts);
    if (signal.aborted) return;
    const matches = matchesOf(hits, query, found);
    this.#list(matches, matches.length);
    this.#sayLexical(lexicalOnly(semantic));
    if (matches.length === 0) this.#offer(this.#step(query, filters));
  }

  #list(matches: SearchMatch[], total: number | null): void {
    const results = this.#results;
    results.items = matches;
    results.total = total;
    results.state = "ready";
    void this.#settle();
  }

  async #fail(
    problem: Problem,
    query: string,
    filters: readonly SearchFilter[],
    signal: AbortSignal,
  ): Promise<void> {
    if (problem.status === NOT_FOUND) await contextsService().path(this.#id, signal);
    if (signal.aborted) return;
    this.#refused = refusedFilters(problem, filters);
    const results = this.#results;
    results.items = [];
    results.total = null;
    results.message = problem.detail || problemText(problem);
    results.state = "error";
    void this.#settle();
    this.#sayLexical("");
    this.#offer(html`<div class="list-failure">
      <p>The search was for “${query}” in ${this.#path()}.</p>
      <button type="button" class="button" @click=${() => void this.#show()}>Try again</button>
    </div>`);
  }

  #step(query: string, filters: readonly SearchFilter[]): TemplateResult {
    if (filters.length > 0) {
      return html`<div class="list-empty">
        <p>The filters may leave out what you look for.</p>
        <button type="button" class="button" @click=${() => this.#narrow([])}>${CLEAR_LABEL}</button>
      </div>`;
    }
    if (this.#id === ROOT) {
      return html`<div class="list-empty"><p>Try fewer words, or others.</p></div>`;
    }
    return html`<div class="list-empty">
      <p>Only ${this.#path()} and what is beneath it was searched.</p>
      <button type="button" class="button" @click=${() => void go(searchHref(ROOT, query))}>
        ${SEARCH_ALL_LABEL}
      </button>
    </div>`;
  }

  #path(): TemplateResult {
    return html`<sl-context-path
      .names=${contextPaths.names(this.#id)}
      .fallback=${this.#id}
    ></sl-context-path>`;
  }
}

customElements.define(searchTag, AppSearch);
