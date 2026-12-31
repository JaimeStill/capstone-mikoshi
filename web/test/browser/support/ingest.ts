// The browser tier's recorder of the line under an item's name, which says how far the item has
// been read, run ahead of the page's own scripts from Page.addScriptToEvaluateOnNewDocument: once
// each frame it reads the line and, when anything it reads differs from the frame before, appends
// to window.ingestSeen a sample of the state and the words that the line shows, whether its
// buttons are hidden and whether Process again can be pressed, the alert's text, what has the
// focus, the edges of the words, the buttons, the line, and the content under them, and how far
// the page, the main pane, and what stands over the content scroll sideways. A reload starts the
// record again.

import type { Page } from "@standards-lab/web-tooling/browser.js";

import type { Edges } from "./stages.ts";

/** One frame's sample of the line. */
export interface IngestSample {
  state: string;
  words: string;
  hidden: boolean;
  disabled: boolean;
  alert: string;
  focused: string;
  wordsBox: Edges;
  actions: Edges;
  line: Edges;
  next: Edges;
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
    const line = document.querySelector("main .item-reading");
    if (line?.checkVisibility()) {
      const [, again] = line.querySelectorAll("button");
      const main = document.querySelector("main");
      const region = document.querySelector("main .item-over");
      const sample = {
        state: line.dataset.state,
        words: line.querySelector("[role=status]").textContent,
        hidden: !again.checkVisibility({ visibilityProperty: true }),
        disabled: again.ariaDisabled === "true",
        alert: line.querySelector("[role=alert]").textContent,
        focused: document.activeElement.className || document.activeElement.localName,
        wordsBox: edges(line.querySelector(".item-reading-words")),
        actions: edges(again.parentElement),
        line: edges(line),
        next: edges(document.querySelector("main .item-shown")),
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
