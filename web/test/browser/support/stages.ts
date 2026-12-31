// The browser tier's recorder of the steps in an item's details, run ahead of the page's own
// scripts from Page.addScriptToEvaluateOnNewDocument: once each frame it reads the details and
// their sl-stage-timeline and, when anything it reads differs from the frame before, appends to
// window.stagesSeen a sample of whether the steps show, each stage as the timeline was given it,
// the edges of each step, the details, and the content viewer, and how far the page, the main
// pane, and the steps' panel scroll sideways. A reload starts the record again. Asked to, it opens
// the details on Events in the first frame that can, so that a run is seen from its start.

import type { Page } from "@standards-lab/web-tooling/browser.js";

/** A stage as a sample keeps it. */
export interface SeenStage {
  name: string;
  state: string;
  attempt: number | null;
  note: string | null;
  reason: string | null;
}

/** An element's top, bottom, left, and right. */
export type Edges = [number, number, number, number];

/** One frame's sample of the steps. */
export interface StagesSample {
  open: boolean;
  stages: SeenStage[];
  steps: Edges[];
  details: Edges;
  viewer: Edges | null;
  sideways: number[];
}

const recorder = (opens: boolean): string => `(() => {
  window.stagesSeen = [];
  let opens = ${String(opens)};
  let last = "";
  const edges = (element) => {
    const rect = element.getBoundingClientRect();
    return [rect.top, rect.bottom, rect.left, rect.right];
  };
  const frame = () => {
    const button = document.querySelector('main .action-bar [data-action="details"]');
    if (opens && button && !button.ariaDisabled) {
      opens = false;
      button.click();
      document.getElementById("item-tab-events").click();
    }
    const timeline = document.querySelector("main .item-details sl-stage-timeline");
    if (timeline?.stages.length > 0) {
      const details = timeline.closest(".item-details");
      const region = timeline.parentElement;
      const main = document.querySelector("main");
      const viewer = document.querySelector("main sl-artifact-viewer");
      const sample = {
        open: timeline.checkVisibility(),
        stages: (timeline.stages ?? []).map((stage) => ({
          name: stage.name,
          state: stage.state,
          attempt: stage.attempt ?? null,
          note: stage.note ?? null,
          reason: stage.reason ?? null,
        })),
        steps: [...(timeline.shadowRoot?.querySelectorAll("li.stage") ?? [])].map(edges),
        details: edges(details),
        viewer: viewer ? edges(viewer) : null,
        sideways: [
          document.documentElement.scrollWidth - innerWidth,
          main.scrollWidth - main.clientWidth,
          region.scrollWidth - region.clientWidth,
        ],
      };
      const json = JSON.stringify(sample);
      if (json !== last) {
        last = json;
        window.stagesSeen.push(sample);
      }
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})()`;

/** Runs the recorder on each document `page` loads from now on, which `opens` the details or
 * not. */
export async function recordStages(page: Page, { opens = false } = {}): Promise<void> {
  await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: recorder(opens) });
}

/** The samples recorded on `page`'s document so far. */
export const stagesSeen = (page: Page): Promise<StagesSample[]> =>
  page.evaluate("window.stagesSeen ?? []");

/** The stage named `name` in `sample`. */
export function stageIn(sample: StagesSample, name: string): SeenStage {
  const stage = sample.stages.find((s) => s.name === name);
  if (!stage) throw new Error(`no stage ${name}`);
  return stage;
}
