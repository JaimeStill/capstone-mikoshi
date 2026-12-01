// The context view: a context's path and tab row, then the items the context covers in
// sl-document-list, a page at a time, each mapped from the API's item (domains/items.ts), an item
// covered from below marked with its placement's path, each placement's path read once a view. The
// view is a column of fixed rows around one region, the list, which takes the height the rows leave
// it and scrolls inside, its summary, status line, and page controls in view. The first page is
// read at the service's default size; a page or page size the list asks for is read in its place,
// abandoning a read still running, and opening an item navigates to its item view under the
// context. Files are uploaded from the header's Upload dialog (upload-dialog.ts); on mounting, the
// view attaches the context's stored uploads (uploads.ts), so one completed before a reload is
// placed, and each item placed in the context reads the list's page again. The root context's view
// is at the base, which sets the root's id as the `context` attribute; a route that names a context
// sets its id. It renders into light DOM, so the page's sheets style it. Loaded on its first visit.

import "@standards-lab/web-components/document-list.js";
import type { DocumentList } from "@standards-lab/web-components/document-list.js";
import type { OpenDetail } from "@standards-lab/web-components/entry.js";
import type {
  PageChangeDetail,
  PageSizeChangeDetail,
} from "@standards-lab/web-components/pagination.js";

import { api, problemText } from "../api.ts";
import { contexts } from "../domains/contexts.ts";
import type { Context } from "../domains/contexts.ts";
import { coveredMark, documentItem, items } from "../domains/items.ts";
import type { PageQuery } from "../domains/items.ts";
import { ROOT } from "../selection.ts";
import { uploads } from "../uploads.ts";
import type { PlacedDetail } from "../uploads.ts";
import { contextTabs, itemHref } from "./context-tabs.ts";

/** The context view's tag, which the router mounts. */
export const contextTag = "app-context";

const PAGE_SIZES = [10, 20, 50, 100];

class AppContext extends HTMLElement {
  #list = document.createElement("sl-document-list");
  #read?: AbortController;
  #query: PageQuery = {};
  #listening?: AbortController;
  #paths = new Map<string, Promise<Context[] | undefined>>();

  connectedCallback() {
    const id = this.getAttribute("context") ?? ROOT;
    this.classList.add("fixed-rows");
    const heading = document.createElement("h2");
    heading.textContent = "Items";
    const list = this.#list;
    list.className = "context-items";
    list.state = "loading";
    list.addEventListener("page-change", (event) => {
      const { page } = (event as CustomEvent<PageChangeDetail>).detail;
      if (page !== null) void this.#show(id, { page, size: list.size ?? undefined });
    });
    list.addEventListener("page-size-change", (event) => {
      const { size } = (event as CustomEvent<PageSizeChangeDetail>).detail;
      void this.#show(id, { page: 1, size });
    });
    list.addEventListener("open", (event) => {
      const { id: item } = (event as CustomEvent<OpenDetail>).detail;
      void navigation.navigate(new URL(itemHref(id, item), document.baseURI).href);
    });
    const shared = uploads();
    const listening = new AbortController();
    this.#listening = listening;
    shared.addEventListener(
      "placed",
      (event) => {
        const { context } = (event as CustomEvent<PlacedDetail>).detail;
        if (context === id) void this.#show(id, this.#query);
      },
      { signal: listening.signal },
    );
    this.replaceChildren(contextTabs(id, "context"), heading, list);
    void this.#show(id, {});
    void shared.attach(id);
  }

  disconnectedCallback() {
    this.#read?.abort();
    this.#listening?.abort();
  }

  #pathOf = (id: string): Promise<Context[] | undefined> => {
    let path = this.#paths.get(id);
    if (!path) {
      path = contexts(api())
        .path(id)
        .then((result) => (result.ok ? result.data : undefined));
      this.#paths.set(id, path);
    }
    return path;
  };

  async #show(id: string, query: PageQuery): Promise<void> {
    this.#query = query;
    this.#read?.abort();
    const read = new AbortController();
    this.#read = read;
    const list: DocumentList = this.#list;
    list.state = "loading";
    const result = await items(api()).covered(id, query, read.signal);
    if (read.signal.aborted) return;
    if (!result.ok) {
      list.message = problemText(result.problem);
      list.state = "error";
      return;
    }
    const { items: page, page: number, size, total, more } = result.data;
    const marks = await Promise.all(page.map((item) => coveredMark(item, id, this.#pathOf)));
    if (read.signal.aborted) return;
    list.items = page.map((item, index) => documentItem(item, marks[index]));
    list.page = number ?? null;
    list.size = size;
    list.total = total ?? null;
    list.more = more;
    list.pageSizes = [...new Set([size, ...PAGE_SIZES])].sort((a, b) => a - b);
    list.state = "ready";
  }
}

customElements.define(contextTag, AppContext);
