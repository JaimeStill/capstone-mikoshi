// The latency waterfall, mounted on its own in the built app's page, which loads it with the
// signal-flow view, the view then removed: nothing moves as an open span grows, a lane gains a
// span, or a summary grows; below 36rem each lane's label and summary sit above its track; at 390px
// long labels and summaries stay whole and nothing scrolls sideways; no lanes shows the empty line
// in a lane's height; the lanes read as a labelled list with nothing focusable; and the one-second
// timer runs only while a lane holds an open span and the element is connected.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import type { WaterfallLane } from "../../src/components/waterfall-axis.ts";
import { mounted, openWith } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

let browser: Browser;
let app: Served;

before(async () => {
  browser = await launch();
  app = await serveBuild();
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

const WATERFALL = `document.querySelector("#waterfall")`;
const LANE = (key: string) =>
  `${WATERFALL}.shadowRoot.querySelector('li[data-key=${JSON.stringify(key)}]')`;

const ORIGIN = new Date(Date.now() - 20_000);
const at = (seconds: number): string => new Date(ORIGIN.getTime() + seconds * 1000).toISOString();

const LANES: WaterfallLane[] = [
  {
    key: "ingest",
    label: "Ingest",
    spans: [{ start: at(0), end: at(3) }],
    marks: [{ at: at(2) }],
    summary: "1 call, 3 s",
  },
  { key: "queue", label: "Queue wait", spans: [{ start: at(3) }], summary: "p50 40 ms" },
  { key: "commit", label: "Commit", summary: "" },
];

async function open(
  t: { after(fn: () => Promise<void>): void },
  options: { width?: number; frame?: string; lanes?: WaterfallLane[] } = {},
): Promise<Page> {
  const { width = 1280, frame = "100%", lanes = LANES } = options;
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}signals`);
  await mounted(page, "app-signals");
  await page.evaluate(`(() => {
    document.querySelector("main > app-signals").remove();
    const intervals = new Set();
    const set = window.setInterval.bind(window);
    const clear = window.clearInterval.bind(window);
    window.setInterval = (fn, ms) => {
      const id = set(fn, ms);
      intervals.add(id);
      return id;
    };
    window.clearInterval = (id) => {
      intervals.delete(id);
      clear(id);
    };
    window.liveIntervals = intervals;
    const frame = document.createElement("div");
    frame.id = "frame";
    frame.style.cssText =
      "position: fixed; inset: 0 auto auto 0; inline-size: ${frame}; z-index: 9; background: var(--bg)";
    const waterfall = document.createElement("sl-waterfall");
    waterfall.id = "waterfall";
    waterfall.label = "Latency";
    waterfall.origin = ${JSON.stringify(ORIGIN.toISOString())};
    waterfall.lanes = ${JSON.stringify(lanes)};
    frame.append(waterfall);
    document.body.append(frame);
  })()`);
  await settled(page);
  return page;
}

async function settled(page: Page): Promise<void> {
  await until(page, `${WATERFALL}?.shadowRoot?.querySelector(".axis") != null`);
  await page.evaluate(`${WATERFALL}.updateComplete`);
}

async function setLanes(page: Page, lanes: WaterfallLane[]): Promise<void> {
  await page.evaluate(`${WATERFALL}.lanes = ${JSON.stringify(lanes)}`);
  await settled(page);
}

type Box = { x: number; y: number; width: number; height: number };

const boxes = (page: Page): Promise<Record<string, Box>> =>
  page.evaluate(`(() => {
    const boxes = {};
    for (const lane of ${WATERFALL}.shadowRoot.querySelectorAll("li.lane")) {
      for (const part of ["label", "track", "summary"]) {
        const { x, y, width, height } = lane.querySelector("." + part).getBoundingClientRect();
        boxes[lane.dataset.key + " " + part] = { x, y, width, height };
      }
    }
    return boxes;
  })()`);

test("nothing moves as an open span grows, a lane gains a span, or a summary grows", async (t) => {
  const page = await open(t);
  const before = await boxes(page);
  const ticked = await page.evaluate(
    `${LANE("queue")}.querySelector(".visually-hidden").textContent`,
  );
  await until(
    page,
    `${LANE("queue")}.querySelector(".visually-hidden").textContent !== ${JSON.stringify(ticked)}`,
  );
  assert.deepEqual(await boxes(page), before);
  await setLanes(page, [
    {
      ...LANES[0],
      spans: [...(LANES[0].spans ?? []), { start: at(4), end: at(9) }],
      summary: "18 calls, 19.4 s",
    },
    { ...LANES[1], summary: "p50 40 ms, p95 120 ms" },
    { ...LANES[2], spans: [{ start: at(5), end: at(6) }], marks: [{ at: at(7) }] },
  ]);
  assert.deepEqual(await boxes(page), before);
});

test("wide, each lane is one row; under 36rem its label and summary sit above its track", async (t) => {
  const wide = await open(t);
  const row = await boxes(wide);
  assert.ok(row["ingest label"].x + row["ingest label"].width <= row["ingest track"].x);
  assert.ok(row["ingest track"].x + row["ingest track"].width <= row["ingest summary"].x);
  assert.ok(row["ingest summary"].y < row["ingest track"].y + row["ingest track"].height);

  const narrow = await open(t, { frame: "30rem" });
  const stacked = await boxes(narrow);
  for (const key of ["ingest", "queue"]) {
    const track = stacked[`${key} track`];
    assert.ok(stacked[`${key} label`].y + stacked[`${key} label`].height <= track.y);
    assert.ok(stacked[`${key} summary`].y + stacked[`${key} summary`].height <= track.y);
    assert.ok(stacked[`${key} summary`].x > stacked[`${key} label`].x);
  }
  const axis: Box = await narrow.evaluate(`(() => {
    const { x, width } = ${WATERFALL}.shadowRoot.querySelector(".axis").getBoundingClientRect();
    return { x, width };
  })()`);
  assert.deepEqual(
    [axis.x, axis.width],
    [stacked["ingest track"].x, stacked["ingest track"].width],
  );
});

test("at 390px, long labels and summaries stay whole and nothing scrolls sideways", async (t) => {
  const page = await open(t, {
    width: 390,
    lanes: [
      {
        key: "long",
        label: "A rather long lane label that runs on",
        spans: [{ start: at(0), end: at(18) }],
        summary: "18 calls, 19.4 s, p50 40 ms, p95 120 ms, p99 1.2 s, retries 3",
      },
      { key: "word", label: "Averyveryverylonglabelwithnospacesatallanywhereinit", summary: "x" },
    ],
  });
  const overflow = await page.evaluate(`(() => {
    const root = document.scrollingElement;
    const frame = document.querySelector("#frame");
    const inner = ${WATERFALL}.shadowRoot.querySelector(".frame");
    return [root.scrollWidth - root.clientWidth, frame.scrollWidth - frame.clientWidth,
      inner.scrollWidth - inner.clientWidth];
  })()`);
  assert.deepEqual(overflow, [0, 0, 0]);
  const broken: string[] = await page.evaluate(`(() => {
    const root = ${WATERFALL}.shadowRoot;
    const line = parseFloat(getComputedStyle(root.querySelector(".summary")).lineHeight);
    const labelLine = parseFloat(getComputedStyle(root.querySelector(".label")).lineHeight);
    const parts = [...root.querySelectorAll('li[data-key="long"] .part')]
      .filter((part) => part.getBoundingClientRect().height > line * 1.5);
    const label = root.querySelector('li[data-key="long"] .label');
    const labels = label.getBoundingClientRect().height > labelLine * 1.5 ? [label] : [];
    return [...parts, ...labels].map((element) => element.textContent);
  })()`);
  assert.deepEqual(broken, []);
});

test("no lanes shows the empty line, from the property or the slot, in a lane's height", async (t) => {
  const page = await open(t, { lanes: [{ key: "one", label: "One" }] });
  const laneHeight: number = await page.evaluate(`${LANE("one")}.getBoundingClientRect().height`);
  await setLanes(page, []);
  const empty = `${WATERFALL}.shadowRoot.querySelector(".empty")`;
  assert.equal(await page.evaluate(`${empty}.textContent.trim()`), "Nothing to show yet.");
  assert.equal(await page.evaluate(`${empty}.getBoundingClientRect().height`), laneHeight);
  await page.evaluate(`(() => {
    ${WATERFALL}.empty = "No latency yet.";
  })()`);
  await settled(page);
  assert.equal(await page.evaluate(`${empty}.textContent.trim()`), "No latency yet.");
  await page.evaluate(`(() => {
    const line = document.createElement("span");
    line.slot = "empty";
    line.textContent = "Waiting for the stream.";
    ${WATERFALL}.append(line);
  })()`);
  assert.deepEqual(
    await page.evaluate(
      `${empty}.querySelector("slot").assignedNodes().map((node) => node.textContent)`,
    ),
    ["Waiting for the stream."],
  );
});

test("the lanes read as a labelled list of label, durations, and summary, nothing focusable", async (t) => {
  const page = await open(t, {
    lanes: [
      {
        key: "a",
        label: "Ingest",
        spans: [{ start: at(0), end: at(2.5) }],
        marks: [{ at: at(1) }, { at: at(2) }],
        summary: "2 calls",
      },
      { key: "b", label: "Commit" },
    ],
  });
  const read = await page.evaluate(`(() => {
    const root = ${WATERFALL}.shadowRoot;
    const list = root.querySelector("ol");
    const text = (li) => [...li.querySelectorAll(":scope > .head > *, :scope > .visually-hidden")]
      .map((element) => element.textContent.replace(/\\s+/g, " ").trim());
    return {
      label: list.getAttribute("aria-label"),
      items: [...list.children].map(text),
      hidden: [...root.querySelectorAll(".axis, .track")].every(
        (element) => element.getAttribute("aria-hidden") === "true"),
      focusable: root.querySelectorAll("a, button, input, select, textarea, [tabindex]").length,
    };
  })()`);
  assert.deepEqual(read, {
    label: "Latency",
    items: [
      ["Ingest", "2 calls", "2.5s; 2 marks"],
      ["Commit", ""],
    ],
    hidden: true,
    focusable: 0,
  });
});

test("the timer runs only while a lane holds an open span and the element is connected", async (t) => {
  const page = await open(t, { lanes: [LANES[0], LANES[2]] });
  const live = (): Promise<number> => page.evaluate(`window.liveIntervals.size`);
  assert.equal(await live(), 0);
  await setLanes(page, LANES);
  assert.equal(await live(), 1);
  await setLanes(page, [...LANES, { key: "more", label: "More", spans: [{ start: at(4) }] }]);
  assert.equal(await live(), 1);
  await setLanes(page, [LANES[0], { ...LANES[1], spans: [{ start: at(3), end: at(8) }] }]);
  assert.equal(await live(), 0);
  await setLanes(page, LANES);
  assert.equal(await live(), 1);
  await page.evaluate(`${WATERFALL}.remove()`);
  assert.equal(await live(), 0);
});
