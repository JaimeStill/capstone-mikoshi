// The context view: a context's path and tab row, then the items the context covers in
// sl-document-list, a page at a time, each mapped from the API's item (domains/items.ts), and the
// placeholder for the upload items-client adds and the activity signal-flow adds. The first page
// is read at the service's default size; a page or page size the list asks for is read in its
// place, abandoning a read still running, and opening an item navigates to its item view under the
// context. The root context's view is at the base, which sets the root's id as the `context`
// attribute; a route that names a context sets its id. It renders into light DOM, so the page's
// sheets style it. Loaded on its first visit.

import "@standards-lab/web-components/document-list.js";
import type { DocumentList } from "@standards-lab/web-components/document-list.js";
import type { OpenDetail } from "@standards-lab/web-components/entry.js";
import type {
  PageChangeDetail,
  PageSizeChangeDetail,
} from "@standards-lab/web-components/pagination.js";

import { api } from "../api.ts";
import { problemText } from "../context-actions.ts";
import { documentItem, items } from "../domains/items.ts";
import type { PageQuery } from "../domains/items.ts";
import { placeholder } from "../placeholder.ts";
import { ROOT } from "../selection.ts";
import { contextTabs, itemHref } from "./context-tabs.ts";

/** The context view's tag, which the router mounts. */
export const contextTag = "app-context";

const PAGE_SIZES = [10, 20, 50, 100];

class AppContext extends HTMLElement {
  #list = document.createElement("sl-document-list");
  #read?: AbortController;

  connectedCallback() {
    const id = this.getAttribute("context") ?? ROOT;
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
    this.replaceChildren(
      contextTabs(id, "context"),
      heading,
      list,
      placeholder({
        view: "the context view's upload and activity",
        fills: [
          { task: "items-client", uses: ["sl-upload-dropzone"] },
          { task: "signal-flow", uses: ["sl-event-log"] },
        ],
      }),
    );
    void this.#show(id, {});
  }

  disconnectedCallback() {
    this.#read?.abort();
  }

  async #show(id: string, query: PageQuery): Promise<void> {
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
    list.items = page.map(documentItem);
    list.page = number ?? null;
    list.size = size;
    list.total = total ?? null;
    list.more = more;
    list.pageSizes = [...new Set([size, ...PAGE_SIZES])].sort((a, b) => a - b);
    list.state = "ready";
  }
}

customElements.define(contextTag, AppContext);
