// The context view: a context's path and tab row, then the placeholder for what items-client
// builds there. The root context's view is at the base; a route that names a context sets its id
// as the `context` attribute, and with none the view shows the root. It renders into light DOM, so
// the page's sheets style it. Loaded on its first visit.

import { placeholder } from "../placeholder.ts";
import { ROOT, contextTabs } from "./context-tabs.ts";

/** The context view's tag, which the router mounts. */
export const contextTag = "app-context";

class AppContext extends HTMLElement {
  connectedCallback() {
    const id = this.getAttribute("context") ?? ROOT;
    const heading = document.createElement("h2");
    heading.textContent = "Context";
    this.replaceChildren(
      contextTabs(id, "context"),
      heading,
      placeholder({
        view: "the context view",
        fills: [
          {
            task: "items-client",
            uses: [
              "the context-tree browser, a new element in web/src/components",
              "sl-upload-dropzone",
              "sl-artifact-viewer",
              "sl-document-list",
            ],
          },
        ],
      }),
    );
  }
}

customElements.define(contextTag, AppContext);
