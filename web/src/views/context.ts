// The context view: a context's path and tab row, then the placeholder for what items-client
// builds there and what signal-flow adds. The root context's view is at the base, which sets the
// root's id as the `context` attribute; a route that names a context sets its id. It renders into
// light DOM, so the page's sheets style it. Loaded on its first visit.

import { placeholder } from "../placeholder.ts";
import { ROOT } from "../selection.ts";
import { contextTabs } from "./context-tabs.ts";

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
            uses: ["sl-upload-dropzone", "sl-document-list"],
          },
          { task: "signal-flow", uses: ["sl-event-log"] },
        ],
      }),
    );
  }
}

customElements.define(contextTag, AppContext);
