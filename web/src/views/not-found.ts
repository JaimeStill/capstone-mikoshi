// The view for a path no route matches, and for one under a context that isn't there: under its
// heading, its fixed row, its one region says so and links back to the root context's view, at the
// base. It renders into light DOM, as the context view does. Loaded on its first visit. Its link,
// `.`, is the document's base.

import { NOWHERE } from "../page-contexts.ts";
import { nothingAt } from "./context-tabs.ts";

/** The not-found view's tag, which the router mounts. */
export const notFoundTag = "app-not-found";

class AppNotFound extends HTMLElement {
  connectedCallback() {
    const heading = document.createElement("h2");
    heading.textContent = "Not found";
    const region = document.createElement("div");
    region.className = "view-region scroll-frame";
    region.append(...nothingAt(NOWHERE));
    this.classList.add("fixed-rows");
    this.replaceChildren(heading, region);
  }
}

customElements.define(notFoundTag, AppNotFound);
