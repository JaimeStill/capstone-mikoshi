// An item view's Stages over the fixture's event relay, which plays an ingesting item's run as the
// item's read of its events opens. A running file's Stages disclosure, after its details, is open,
// and its sl-stage-timeline advances through the run: Uploaded and Queued complete, Processing in
// progress on the first replica, then re-entered at attempt 2 on the second, Batches committed
// counting each commit, and Ingested complete at the end, when the disclosure closes. A pending
// file whose run fails shows Processing and Ingested failed with the run's reason, then closes. A
// person who toggles the disclosure during the run keeps it as they left it. A record and an
// analysis show no Stages. A reload partway through the run, held once its second attempt starts,
// shows the stages already passed, the disclosure still open, and a reload after the run's end
// shows every stage complete, the disclosure closed, as the item's read now says its ingest
// completed. The placeholder no longer names signal-flow.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { CONTEXTS, ITEMS } from "./support/api.ts";
import type { FixtureOptions, Placed } from "./support/api.ts";
import { click, mounted, openWith, reload } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";
import { INGEST } from "./support/relay.ts";
import { recordStages, stageIn, stagesSeen } from "./support/stages.ts";
import type { StagesSample } from "./support/stages.ts";

import { STAGES } from "../../src/domains/stages.ts";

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
    await recordStages(page);
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, "app-item");
  return page;
}

const VIEW = `document.querySelector("main > app-item")`;
const DISCLOSURE = `${VIEW}.querySelector(".item-stages")`;
const TIMELINE = `${DISCLOSURE}?.querySelector("sl-stage-timeline")`;

const stateOf = (name: string) =>
  `${TIMELINE}?.stages.find((stage) => stage.name === ${JSON.stringify(name)})?.state`;

const ended = `${stateOf(STAGES.ingested)} !== undefined && ${stateOf(STAGES.ingested)} !== "pending"`;

const SHARE = CONTEXTS.share.id;
const INTELLIGENCE = CONTEXTS.intelligence.id;

const RECORDED_END = `(() => {
  const last = window.stagesSeen?.at(-1);
  return last !== undefined && !last.open &&
    last.stages.find((stage) => stage.name === ${JSON.stringify(STAGES.ingested)}).state !== "pending";
})()`;

async function runSeen(page: Page): Promise<StagesSample[]> {
  await until(page, RECORDED_END, 10000);
  return stagesSeen(page);
}

test("a running file's Stages open after its details and advance through the run, then close", async (t) => {
  const app = await serve(t);
  const page = await open(app, itemPath(SHARE, ITEMS.opord), t);
  await until(page, `${DISCLOSURE} !== null`);
  assert.deepEqual(
    await page.evaluate(`({
      after: ${DISCLOSURE}.previousElementSibling.className,
      summary: ${DISCLOSURE}.querySelector("summary").textContent,
      open: ${DISCLOSURE}.open,
    })`),
    { after: "item-ingest-problem", summary: "Stages", open: true },
  );
  const seen = await runSeen(page);
  assert.ok(
    seen.some((sample) => sample.open),
    "the disclosure open while the ingest runs",
  );
  assert.deepEqual(
    seen[0].stages.map(({ name }) => name),
    [STAGES.uploaded, STAGES.queued, STAGES.processing, STAGES.batches, STAGES.ingested],
  );

  const processing = seen
    .map((sample) => stageIn(sample, STAGES.processing))
    .filter((stage) => stage.state !== "pending")
    .map(({ state, attempt, note }) => `${state} ${attempt} ${note}`);
  const [first, second] = INGEST.replicas;
  assert.deepEqual(
    [...new Set(processing)],
    [`active 1 ${first}`, `active 2 ${second}`, `complete 2 ${second}`],
    "Processing re-entered at attempt 2 on the second replica, then complete",
  );
  const batches = [
    ...new Set(
      seen.map((sample) => {
        const { state, note } = stageIn(sample, STAGES.batches);
        return `${state}: ${note}`;
      }),
    ),
  ];
  assert.deepEqual(
    batches.filter((line) => !line.startsWith("pending")),
    [
      "active: No batches committed",
      "active: 1 batch committed",
      "active: 2 batches committed",
      "complete: 2 batches committed",
    ],
    "Batches committed counting while the job runs",
  );

  const last = seen.at(-1)!;
  assert.equal(last.open, false, "the disclosure closed once the ingest ended");
  assert.deepEqual(
    last.stages.map(({ name, state }) => [name, state]),
    [
      [STAGES.uploaded, "complete"],
      [STAGES.queued, "complete"],
      [STAGES.processing, "complete"],
      [STAGES.batches, "complete"],
      [STAGES.ingested, "complete"],
    ],
  );
  assert.equal(stageIn(last, STAGES.batches).note, "2 batches committed");

  await click(page, ".item-stages > summary");
  await until(page, `${DISCLOSURE}.open`);
});

test("a pending file whose run fails shows Failed with its reason, then closes", async (t) => {
  const app = await serve(t);
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.notes), t);
  await until(page, `${DISCLOSURE} !== null`);
  assert.equal(await page.evaluate(`${DISCLOSURE}.open`), true, "open while pending");
  const seen = await runSeen(page);
  const last = seen.at(-1)!;
  assert.deepEqual(
    last.stages.map(({ name, state, reason }) => [name, state, reason]),
    [
      [STAGES.uploaded, "complete", null],
      [STAGES.queued, "complete", null],
      [STAGES.processing, "failed", INGEST.reason],
      [STAGES.batches, "complete", null],
      [STAGES.ingested, "failed", INGEST.reason],
    ],
  );
  assert.equal(stageIn(last, STAGES.processing).attempt, 2);
  assert.equal(last.open, false);
  const shown: string[] =
    await page.evaluate(`[...${TIMELINE}.shadowRoot.querySelectorAll(".reason")]
    .map((reason) => reason.textContent)`);
  assert.deepEqual(shown, [INGEST.reason, INGEST.reason]);
});

test("a person who toggles the Stages during the run keeps them as they left them", async (t) => {
  const hold = Promise.withResolvers<void>();
  const app = await serve(t, { ingestHold: hold.promise });
  const page = await open(app, itemPath(SHARE, ITEMS.opord), t);
  await until(page, `${DISCLOSURE} !== null`);
  await click(page, ".item-stages > summary");
  await until(page, `!${DISCLOSURE}.open`);
  await click(page, ".item-stages > summary");
  await until(page, `${DISCLOSURE}.open`);
  hold.resolve();
  await until(page, ended, 10000);
  await page.evaluate(
    `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
  );
  assert.equal(await page.evaluate(`${DISCLOSURE}.open`), true);
});

test("a record and an analysis show no Stages, and the placeholder names no signal-flow", async (t) => {
  const app = await serve(t);
  for (const [context, placed] of [
    [INTELLIGENCE, ITEMS.contact],
    [CONTEXTS.psyops.id, ITEMS.summary],
  ] as const) {
    const page = await open(app, itemPath(context, placed), t);
    await until(page, `${VIEW}.querySelector(".item-meta") !== null`);
    assert.equal(await page.evaluate(`${DISCLOSURE}`), null, `${placed.item.type}: no Stages`);
    const tasks: string[] = await page.evaluate(
      `[...${VIEW}.querySelectorAll(".placeholder strong")].map((task) => task.textContent)`,
    );
    assert.deepEqual(tasks, ["standing-analyses", "lineage"]);
  }
});

test("a reload shows the stages already passed, partway through the run and after its end", async (t) => {
  const hold = Promise.withResolvers<void>();
  const app = await serve(t, { ingestHold: hold.promise });
  const page = await open(app, itemPath(SHARE, ITEMS.opord), t);
  await until(
    page,
    `${TIMELINE}?.stages.find((stage) => stage.name === ${JSON.stringify(STAGES.processing)})?.attempt === 2`,
    10000,
  );
  await reload(page);
  await mounted(page, "app-item");
  const reached = `window.stagesSeen?.find((sample) =>
    sample.stages.find((stage) => stage.name === ${JSON.stringify(STAGES.processing)}).attempt === 2)`;
  await until(page, `${reached} !== undefined`, 5000);
  const passed: StagesSample = await page.evaluate(reached);
  const [first]: StagesSample[] = await stagesSeen(page);
  assert.equal(first.open, true, "still running, the disclosure open");
  assert.equal(stageIn(passed, STAGES.uploaded).state, "complete");
  assert.equal(stageIn(passed, STAGES.queued).state, "complete");
  assert.notEqual(stageIn(passed, STAGES.batches).note, "No batches committed");

  hold.resolve();
  await until(page, ended, 10000);
  await reload(page);
  await mounted(page, "app-item");
  await until(page, RECORDED_END, 5000);
  const after = (await stagesSeen(page)).at(-1)!;
  assert.ok(
    after.stages.every(({ state }) => state === "complete"),
    "every stage already passed",
  );
  assert.ok(
    (await stagesSeen(page)).every((sample) => !sample.open),
    "the item's read says its ingest completed: the disclosure closed from the start",
  );
});
