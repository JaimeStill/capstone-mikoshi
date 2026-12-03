// The browser tier's recorder of an item view's Stages, run ahead of the page's own scripts from
// Page.addScriptToEvaluateOnNewDocument: once each frame it reads the view's Stages disclosure and
// its sl-stage-timeline and, when anything it reads differs from the frame before, appends to
// window.stagesSeen a sample of whether the disclosure is open, each stage as the timeline was
// given it, the edges of each step, the disclosure, and the content viewer, and how far the page,
// the main pane, and the view's region scroll sideways. A reload starts the record again.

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

/** One frame's sample of the Stages. */
export interface StagesSample {
  open: boolean;
  stages: SeenStage[];
  steps: Edges[];
  disclosure: Edges;
  viewer: Edges | null;
  sideways: number[];
}

/** The recorder's script. */
export const STAGES_RECORDER = `(() => {
  window.stagesSeen = [];
  let last = "";
  const edges = (element) => {
    const rect = element.getBoundingClientRect();
    return [rect.top, rect.bottom, rect.left, rect.right];
  };
  const frame = () => {
    const disclosure = document.querySelector("main .item-stages");
    const timeline = disclosure?.querySelector("sl-stage-timeline");
    if (timeline) {
      const region = document.querySelector("main .view-region");
      const main = document.querySelector("main");
      const viewer = document.querySelector("main sl-artifact-viewer");
      const sample = {
        open: disclosure.open,
        stages: (timeline.stages ?? []).map((stage) => ({
          name: stage.name,
          state: stage.state,
          attempt: stage.attempt ?? null,
          note: stage.note ?? null,
          reason: stage.reason ?? null,
        })),
        steps: [...(timeline.shadowRoot?.querySelectorAll("li.stage") ?? [])].map(edges),
        disclosure: edges(disclosure),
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

/** Runs the recorder on each document `page` loads from now on. */
export async function recordStages(page: Page): Promise<void> {
  await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: STAGES_RECORDER });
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
