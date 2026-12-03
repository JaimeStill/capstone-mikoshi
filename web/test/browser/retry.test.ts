// Retry in an item view's Ingest row, over the fixture API's retry route and its event relay. An
// ingest that ended failed, cancelled, or incomplete shows Retry after its state, on the state's
// line at 1280px, and a running or completed one shows none; Retry binds no key. Pressing it calls
// the route, Retry disabled while the request is in flight; on the 202 the field shows pending at
// once and Retry goes, then the retry run moves the field through running to completed, for a file
// and for a record, the metadata and what follows it never moving as Retry comes and goes, at
// 390px and at 1280px, and nothing scrolling sideways. A refusal shows its problem under the
// metadata as an alert, Retry staying. A retry that follows the job again shows running at the
// job's next event, with no start. A file's Stages restart at the retry: Processing at attempt 1
// and Batches committed counting from none, then Ingested complete.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { CONTEXTS, ITEMS } from "./support/api.ts";
import type { FixtureOptions, Placed } from "./support/api.ts";
import { click, mounted, openWith } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";
import { ingestSeen, recordIngest } from "./support/ingest.ts";
import type { IngestSample } from "./support/ingest.ts";
import { INGEST } from "./support/relay.ts";
import { recordStages, stageIn, stagesSeen } from "./support/stages.ts";

import { STAGES, batchesText } from "../../src/domains/stages.ts";

type Context = { after(fn: () => Promise<void>): void };

type Box = { top: number; bottom: number; left: number; right: number };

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

async function open(app: Served, path: string, t: Context, width = 1280): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await recordIngest(page);
    await recordStages(page);
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, "app-item");
  await until(page, `document.querySelector("main .item-ingest-state")?.dataset.state`);
  return page;
}

const STATE = `document.querySelector("main .item-ingest-state")`;
const RETRY = `document.querySelector("main .item-retry")`;
const ALERT = `document.querySelector("main .item-ingest-problem")`;

const stateIs = (state: string) => `${STATE}.dataset.state === ${JSON.stringify(state)}`;

const SHARE = CONTEXTS.share.id;
const INTELLIGENCE = CONTEXTS.intelligence.id;
const PSYOPS = CONTEXTS.psyops.id;

const NOT_RETRYABLE = "Conflict: only a failed, cancelled, or incomplete ingest is retried";

test("Retry shows after a failed, cancelled, or incomplete ingest, and not a running or completed one", async (t) => {
  const hold = Promise.withResolvers<void>();
  t.after(() => hold.resolve());
  const app = await serve(t, { ingestHold: hold.promise });
  const cases: [string, Placed, string, boolean][] = [
    [INTELLIGENCE, ITEMS.plan, "failed", true],
    [PSYOPS, ITEMS.tape2, "cancelled", true],
    [INTELLIGENCE, ITEMS.contact, "incomplete", true],
    [SHARE, ITEMS.opord, "running", false],
    [PSYOPS, ITEMS.tape1, "completed", false],
    [PSYOPS, ITEMS.summary, "completed", false],
  ];
  for (const [context, placed, state, shown] of cases) {
    const page = await open(app, itemPath(context, placed), t);
    const field: {
      state: string;
      text: string;
      hidden: boolean;
      label: string;
      inRow: boolean;
      keys: string[];
      state_box: Box;
      retry_box: Box;
    } = await page.evaluate(`(() => {
      const retry = ${RETRY};
      return {
        state: ${STATE}.dataset.state,
        text: ${STATE}.innerText,
        hidden: retry.hidden,
        label: retry.textContent,
        inRow: retry.closest('[data-field="ingest"]') !== null,
        keys: retry.getAttributeNames().filter((name) => /key/.test(name)),
        state_box: ${STATE}.getBoundingClientRect().toJSON(),
        retry_box: retry.getBoundingClientRect().toJSON(),
      };
    })()`);
    const name = `${placed.item.name}, ${state}`;
    assert.equal(field.state, state, name);
    assert.equal(field.text, state, `${name}: the state alone shows`);
    assert.equal(field.hidden, !shown, `${name}: Retry ${shown ? "shows" : "hidden"}`);
    assert.equal(field.label, "Retry");
    assert.ok(field.inRow, `${name}: Retry in the Ingest row`);
    assert.deepEqual(field.keys, [], `${name}: Retry binds no key`);
    assert.ok(field.retry_box.left > field.state_box.right, `${name}: Retry after the state`);
    assert.ok(
      field.retry_box.top < field.state_box.bottom && field.retry_box.bottom > field.state_box.top,
      `${name}: Retry on the state's line`,
    );
  }
});

const settled = (page: Page): Promise<unknown> =>
  page.evaluate(
    `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
  );

const steps = (samples: readonly IngestSample[]): string[] =>
  samples.map(({ state }) => state).filter((state, at, all) => state !== all[at - 1]);

for (const [width, context, placed, from] of [
  [1280, INTELLIGENCE, ITEMS.plan, "failed"],
  [390, INTELLIGENCE, ITEMS.contact, "incomplete"],
] as const) {
  test(`pressing Retry on a ${placed.item.type}'s ${from} ingest at ${width}px shows pending at once, then the retry run`, async (t) => {
    const hold = Promise.withResolvers<void>();
    t.after(() => hold.resolve());
    const app = await serve(t, { retryHold: hold.promise });
    const page = await open(app, itemPath(context, placed), t, width);
    await until(page, `${stateIs(from)} && !${RETRY}.hidden`);
    await click(page, "main .item-retry");
    await until(page, `${RETRY}.disabled`);
    assert.equal(await page.evaluate(`${STATE}.dataset.state`), from, "in flight: the state stays");
    hold.resolve();
    await until(page, stateIs("completed"), 10000);
    await settled(page);
    const seen = await ingestSeen(page);
    assert.deepEqual(steps(seen), [from, "pending", "running", "completed"]);
    const pressed = seen.findIndex(({ disabled }) => disabled);
    assert.ok(
      seen.slice(pressed).every(({ state, hidden }) => state === from || hidden),
      "Retry goes once the state leaves the ended one",
    );
    assert.equal(seen.at(-1)?.disabled, false, "Retry is enabled again once the 202 is read");
    const answered = seen.findIndex(({ state }) => state === "pending");
    assert.ok(
      seen.slice(pressed, answered).every(({ disabled }) => disabled),
      "pending at once on the 202: Retry is disabled until the field shows it",
    );
    assert.ok(
      seen.every(({ alert }) => alert === ""),
      "no alert",
    );
    const [first] = seen;
    const box = ({ meta, retry, next }: IngestSample) => ({
      meta: meta.slice(0, 3),
      retry: retry.slice(0, 3),
      next: next?.[0],
    });
    for (const sample of seen) {
      assert.deepEqual(box(sample), box(first), "Retry, the metadata, and what follows stay");
      assert.ok(
        sample.sideways.every((by) => by <= 0),
        `nothing sideways: ${sample.sideways}`,
      );
    }
    if (placed.item.type === "record") {
      assert.equal(await page.evaluate(`document.querySelector("main .item-stages")`), null);
    }
  });
}

test("a refusal shows its problem under the metadata, and Retry stays", async (t) => {
  const app = await serve(t, { retryConflict: [ITEMS.plan.item.id] });
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  await click(page, "main .item-retry");
  await until(page, `${ALERT}.textContent !== ""`);
  const shown: {
    alert: string;
    role: string | null;
    under: boolean;
    state: string;
    hidden: boolean;
    disabled: boolean;
  } = await page.evaluate(`({
    alert: ${ALERT}.textContent,
    role: ${ALERT}.getAttribute("role"),
    under: ${ALERT}.previousElementSibling.classList.contains("item-meta") &&
      ${ALERT}.getBoundingClientRect().top >= document.querySelector("main .item-meta").getBoundingClientRect().bottom,
    state: ${STATE}.dataset.state,
    hidden: ${RETRY}.hidden,
    disabled: ${RETRY}.disabled,
  })`);
  assert.deepEqual(shown, {
    alert: NOT_RETRYABLE,
    role: "alert",
    under: true,
    state: "failed",
    hidden: false,
    disabled: false,
  });
});

test("a retry that follows the job again shows running at the job's next event, with no start", async (t) => {
  const app = await serve(t, { retryFollows: true });
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.notes), t);
  await until(page, `${stateIs("failed")} && !${RETRY}.hidden`, 10000);
  await click(page, "main .item-retry");
  await until(page, stateIs("completed"), 10000);
  await settled(page);
  const seen = steps(await ingestSeen(page));
  assert.deepEqual(seen.slice(seen.indexOf("failed")), [
    "failed",
    "pending",
    "running",
    "completed",
  ]);
});

test("a file's Stages restart at the retry, at attempt 1, Batches committed counting from none", async (t) => {
  const app = await serve(t);
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.notes), t);
  await until(page, `${stateIs("failed")} && !${RETRY}.hidden`, 10000);
  await settled(page);
  const failed = (await stagesSeen(page)).at(-1)!;
  assert.equal(stageIn(failed, STAGES.processing).attempt, 2);
  assert.equal(stageIn(failed, STAGES.batches).note, batchesText(1), "a batch before the retry");
  assert.equal(stageIn(failed, STAGES.ingested).reason, INGEST.reason);

  await click(page, "main .item-retry");
  await until(page, stateIs("completed"), 10000);
  await settled(page);
  const seen = await stagesSeen(page);
  const restart = seen.findIndex(
    (sample, at) =>
      at > 0 &&
      stageIn(sample, STAGES.processing).state === "pending" &&
      stageIn(seen[at - 1], STAGES.processing).state !== "pending",
  );
  assert.ok(restart > 0, "the stages restart");
  const since = seen.slice(restart);
  assert.deepEqual(
    since[0].stages.map(({ name, state, note }) => [name, state, note]),
    [
      [STAGES.uploaded, "complete", null],
      [STAGES.queued, "pending", null],
      [STAGES.processing, "pending", "No replica yet"],
      [STAGES.batches, "pending", batchesText(0)],
      [STAGES.ingested, "pending", null],
    ],
  );
  const attempts = new Set(
    since
      .map((sample) => stageIn(sample, STAGES.processing))
      .filter(({ state }) => state !== "pending")
      .map(({ attempt, note }) => `${attempt} ${note}`),
  );
  assert.deepEqual([...attempts], [`1 ${INGEST.replicas[0]}`], "attempt 1 of the retry");
  const notes = since
    .map((sample) => stageIn(sample, STAGES.batches).note)
    .filter((note, at, all) => note !== all[at - 1]);
  assert.deepEqual(notes, [batchesText(0), batchesText(1)]);
  const last = since.at(-1)!;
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
});
