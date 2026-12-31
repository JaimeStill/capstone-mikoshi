// The Events of an item's details over the fixture's record of its content and its event relay,
// which plays an ingesting item's run as the item's read of its events opens. A running file's
// five steps advance through the run: Uploaded and Queued complete, Processing in progress on the
// first replica, then again at attempt 2 on the second, Batches committed counting each commit, and
// Ingested complete at the end, under a line that says how the run stands and then when the file
// was processed and in how long. A run that fails says why once, over the steps, and no step
// repeats it. A record and an analysis have the same steps, the first Added. A reload partway
// through the run, and one after its end, shows the steps already passed. What the record lacks is
// said to be no longer kept, and content read before the item was added says so. The record is read
// again when the events run ahead of it, and no more once it has caught up; one that can't be read
// says why.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { CONTEXTS, ITEMS } from "./support/api.ts";
import type { FixtureOptions, Placed } from "./support/api.ts";
import { mounted, openWith, reload } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";
import { INGEST, PROFILE } from "./support/relay.ts";
import { recordStages, stageIn, stagesSeen } from "./support/stages.ts";
import type { StagesSample } from "./support/stages.ts";

import type { IngestRun, IngestStory } from "../../src/domains/items.ts";
import { ADDED, NO_TIME, STAGES } from "../../src/domains/stages.ts";

type Context = { after(fn: () => Promise<void>): void };

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

async function serve(t: Context, fixture: FixtureOptions = {}): Promise<Served> {
  const app = await serveBuild({ fixture });
  t.after(() => app.stop());
  return app;
}

const itemPath = (context: string, { item }: Placed) => `contexts/${context}/items/${item.id}`;

async function open(app: Served, path: string, t: Context): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await recordStages(page, { opens: true });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, "app-item");
  return page;
}

const PANEL = `document.getElementById("item-panel-events")`;

const SHARE = CONTEXTS.share.id;
const INTELLIGENCE = CONTEXTS.intelligence.id;

const RECORDED_END = `(() => {
  const last = window.stagesSeen?.at(-1);
  return last !== undefined &&
    last.stages.find((stage) => stage.name === ${JSON.stringify(STAGES.ingested)}).state !== "pending";
})()`;

async function runSeen(page: Page): Promise<StagesSample[]> {
  await until(page, RECORDED_END, 10000);
  return stagesSeen(page);
}

const linesOf = (page: Page): Promise<string[]> =>
  page.evaluate(`[...${PANEL}.querySelectorAll(":scope > p")]
    .filter((line) => line.checkVisibility() && line.textContent !== "")
    .map((line) => line.textContent)`);

test("a running file's steps advance through the run, under how it stands", async (t) => {
  const app = await serve(t);
  const page = await open(app, itemPath(SHARE, ITEMS.opord), t);
  await until(page, `${PANEL}?.querySelector(".item-run").textContent === "Being read"`);
  const seen = await runSeen(page);
  assert.ok(
    seen.every((sample) => sample.open),
    "the steps show from the first one read",
  );
  assert.deepEqual(
    seen[0].stages.map(({ name }) => name),
    [STAGES.uploaded, STAGES.queued, STAGES.processing, STAGES.batches, STAGES.ingested],
  );
  const processing = seen
    .map((sample) => stageIn(sample, STAGES.processing))
    .map(({ state, attempt, note }) => `${state} ${attempt} ${note}`);
  const [first, second] = INGEST.replicas;
  assert.deepEqual(
    [...new Set(processing)].filter((line) => line.startsWith("active") && !line.includes("No ")),
    [`active 1 ${first}`, `active 2 ${second}`],
    "Processing on each replica in turn",
  );
  const batches = seen.map((sample) => stageIn(sample, STAGES.batches).note);
  assert.deepEqual(
    [...new Set(batches)].slice(-2),
    ["1 batch committed", "2 batches committed"],
    "Batches committed counting while the job runs",
  );
  await until(
    page,
    `${PANEL}.querySelector("sl-stage-timeline").stages[2].note === "2 attempts"`,
    5000,
  );
  const last = (await stagesSeen(page)).at(-1)!;
  assert.ok(last.stages.every(({ state }) => state === "complete"));
  const lines = await linesOf(page);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^Processed in .+ on [A-Z][a-z]{2} \d{1,2}, \d{4}$/);
});

test("a run that fails says why once, over the steps", async (t) => {
  const app = await serve(t);
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.notes), t);
  const last = (await runSeen(page)).at(-1)!;
  assert.deepEqual(
    last.stages.map(({ name, state, reason }) => [name, state, reason]),
    [
      [STAGES.uploaded, "complete", null],
      [STAGES.queued, "complete", null],
      [STAGES.processing, "failed", null],
      [STAGES.batches, "incomplete", null],
      [STAGES.ingested, "failed", null],
    ],
  );
  const lines = await linesOf(page);
  assert.match(lines[0], /^Couldn't be read on /);
  assert.deepEqual(lines.slice(1), [INGEST.reason]);
  assert.ok(
    await page.evaluate(`(() => {
      const why = ${PANEL}.querySelector(".item-run-why").getBoundingClientRect();
      const steps = ${PANEL}.querySelector("sl-stage-timeline").getBoundingClientRect();
      return why.bottom <= steps.top;
    })()`),
    "the reason over the steps",
  );
});

test("a record and an analysis have the steps too, the first Added", async (t) => {
  const app = await serve(t);
  for (const [context, placed] of [
    [INTELLIGENCE, ITEMS.contact],
    [CONTEXTS.psyops.id, ITEMS.summary],
  ] as const) {
    const page = await open(app, itemPath(context, placed), t);
    const [{ stages }] = await runSeen(page);
    assert.deepEqual(
      stages.map(({ name }) => name),
      [ADDED, STAGES.queued, STAGES.processing, STAGES.batches, STAGES.ingested],
    );
    assert.equal(await page.evaluate(`document.querySelector("main .placeholder")`), null);
  }
});

test("a reload shows the steps already passed, partway through the run and after its end", async (t) => {
  const hold = Promise.withResolvers<void>();
  const app = await serve(t, { ingestHold: hold.promise });
  const page = await open(app, itemPath(SHARE, ITEMS.opord), t);
  const reached = `window.stagesSeen?.find((sample) =>
    sample.stages.find((stage) => stage.name === ${JSON.stringify(STAGES.processing)}).attempt === 2)`;
  await until(page, `${reached} !== undefined`, 10000);
  await reload(page);
  await mounted(page, "app-item");
  await until(page, `${reached} !== undefined`, 5000);
  const passed: StagesSample = await page.evaluate(reached);
  assert.equal(stageIn(passed, STAGES.uploaded).state, "complete");
  assert.equal(stageIn(passed, STAGES.queued).state, "complete");
  assert.notEqual(stageIn(passed, STAGES.batches).note, "No batches committed");

  hold.resolve();
  await until(page, RECORDED_END, 10000);
  await reload(page);
  await mounted(page, "app-item");
  await until(page, RECORDED_END, 5000);
  const [after] = await stagesSeen(page);
  assert.ok(
    after.stages.every(({ state }) => state === "complete"),
    "every step already passed, from the first one shown",
  );
});

const RUN: IngestRun = {
  retry: 0,
  job_id: "019adf01-0000-7000-8000-0000000000a1",
  queued_at: null,
  started_at: null,
  attempt: null,
  processed_at: null,
  ended_at: "2026-10-01T10:00:00Z",
  outcome: "completed",
  error: null,
  batches: 2,
  chunks: 8,
};

test("what the record lacks is no longer kept, and content read before the item says so", async (t) => {
  const { item } = ITEMS.plan;
  const story: IngestStory = {
    sha256: item.sha256,
    profile: PROFILE,
    added_at: item.created_at,
    state: "completed",
    retries: 0,
    runs: [RUN],
  };
  const app = await serve(t, { telling: () => ({ status: 200, body: story }) });
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  const [{ stages }] = await runSeen(page);
  assert.equal(stages[1].note, NO_TIME);
  assert.deepEqual(await linesOf(page), [
    "Processed on Oct 1, 2026",
    "Some details are no longer kept.",
    "This content had been read for another item before this one was added.",
  ]);
});

test("the record is read again while the events are ahead of it, and then no more", async (t) => {
  const { item } = ITEMS.opord;
  let reads = 0;
  const behind: IngestStory = {
    sha256: item.sha256,
    profile: PROFILE,
    added_at: item.created_at,
    state: "running",
    retries: 0,
    runs: [{ ...RUN, job_id: null, ended_at: null, outcome: null, batches: 0, chunks: 0 }],
  };
  const app = await serve(t, {
    telling: () => {
      reads += 1;
      return reads < 3 ? { status: 200, body: behind } : undefined;
    },
  });
  const page = await open(app, itemPath(SHARE, ITEMS.opord), t);
  await until(
    page,
    `${PANEL}?.querySelector("sl-stage-timeline").stages[2]?.note === "2 attempts"`,
    10000,
  );
  await page.evaluate("new Promise((resolve) => setTimeout(resolve, 2500))");
  assert.equal(reads, 3);
  await page.evaluate("new Promise((resolve) => setTimeout(resolve, 1500))");
  assert.equal(reads, 3);
});

test("a record that can't be read says why, and the item's own state stands", async (t) => {
  const app = await serve(t, {
    telling: () => ({
      status: 503,
      body: { type: "about:blank", title: "Service Unavailable", status: 503 },
    }),
  });
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  await until(page, `${PANEL}?.querySelector(".item-run").textContent !== ""`);
  assert.deepEqual(await linesOf(page), ["Service Unavailable"]);
  assert.equal(
    await page.evaluate(`document.querySelector("main .item-ingest-state").dataset.state`),
    "failed",
  );
});
