// The view for a path no route matches: under its heading, its fixed row, its one region says so
// and links back to the root context's view, at the base. It renders into light DOM, as the context
// view does. Loaded on its first visit. Its link, `.`, is the document's base.

/** The not-found view's tag, which the router mounts. */
export const notFoundTag = "app-not-found";

class AppNotFound extends HTMLElement {
  connectedCallback() {
    const heading = document.createElement("h2");
    heading.textContent = "Not found";
    const text = document.createElement("p");
    text.textContent = "Nothing in the app lives at this address.";
    const link = document.createElement("a");
    link.href = ".";
    link.textContent = "Go to the root context";
    const back = document.createElement("p");
    back.append(link);
    const region = document.createElement("div");
    region.className = "view-region scroll-frame";
    region.append(text, back);
    this.classList.add("fixed-rows");
    this.replaceChildren(heading, region);
  }
}

customElements.define(notFoundTag, AppNotFound);
