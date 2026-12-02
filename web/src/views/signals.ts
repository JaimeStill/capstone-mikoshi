// The signal-flow view, which spans every context, so it has no context's path or tab row: its
// heading, its fixed row, then, in its one region, the placeholder for what signal-flow builds
// there over event-relay's stream. It renders into light DOM, as the context view does. Loaded on
// its first visit, with the latency waterfall, sl-waterfall, its chunk defines.

import "../components/waterfall.ts";

import { placeholder } from "../placeholder.ts";

/** The signal-flow view's tag, which the router mounts. */
export const signalsTag = "app-signals";

class AppSignals extends HTMLElement {
  connectedCallback() {
    const heading = document.createElement("h2");
    heading.textContent = "Signals";
    const region = document.createElement("div");
    region.className = "view-region scroll-frame";
    region.append(
      placeholder({
        view: "the signal-flow view, over event-relay's stream",
        fills: [
          {
            task: "signal-flow",
            uses: [
              "sl-event-log",
              "sl-stage-timeline",
              "the latency waterfall, a new element in web/src/components",
            ],
          },
        ],
      }),
    );
    this.classList.add("fixed-rows");
    this.replaceChildren(heading, region);
  }
}

customElements.define(signalsTag, AppSignals);
