// The browser tier's recorder of an item view's Ingest field, run ahead of the page's own scripts
// from Page.addScriptToEvaluateOnNewDocument: once each frame it reads the field and, when anything
// it reads differs from the frame before, appends to window.ingestSeen a sample of the state the
// field shows, whether Retry is hidden and whether it is disabled, the alert's text, the edges of
// the state, Retry, the metadata, and what follows the alert, and how far the page, the main pane,
// and the view's region scroll sideways. A reload starts the record again.

import type { Page } from "@standards-lab/web-tooling/browser.js";

import type { Edges } from "./stages.ts";

/** One frame's sample of the Ingest field. */
export interface IngestSample {
  state: string;
  hidden: boolean;
  disabled: boolean;
  alert: string;
  stateBox: Edges;
  retry: Edges;
  meta: Edges;
  next: Edges | null;
  sideways: number[];
}

/** The recorder's script. */
export const INGEST_RECORDER = `(() => {
  window.ingestSeen = [];
  let last = "";
  const edges = (element) => {
    const rect = element.getBoundingClientRect();
    return [rect.top, rect.bottom, rect.left, rect.right];
  };
  const frame = () => {
    const state = document.querySelector("main .item-ingest-state");
    if (state?.dataset.state) {
      const retry = document.querySelector("main .item-retry");
      const alert = document.querySelector("main .item-ingest-problem");
      const main = document.querySelector("main");
      const region = document.querySelector("main .view-region");
      const sample = {
        state: state.dataset.state,
        hidden: retry.hidden,
        disabled: retry.disabled,
        alert: alert.textContent,
        stateBox: edges(state),
        retry: edges(retry),
        meta: edges(document.querySelector("main .item-meta")),
        next: alert.nextElementSibling ? edges(alert.nextElementSibling) : null,
        sideways: [
          document.documentElement.scrollWidth - innerWidth,
          main.scrollWidth - main.clientWidth,
          region.scrollWidth - region.clientWidth,
        ],
      };
      const json = JSON.stringify(sample);
      if (json !== last) {
        last = json;
        window.ingestSeen.push(sample);
      }
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})()`;

/** Runs the recorder on each document `page` loads from now on. */
export async function recordIngest(page: Page): Promise<void> {
  await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: INGEST_RECORDER });
}

/** The samples recorded on `page`'s document so far. */
export const ingestSeen = (page: Page): Promise<IngestSample[]> =>
  page.evaluate("window.ingestSeen ?? []");
