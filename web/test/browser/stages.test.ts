// The Events of an item's details over the fixture's record of its content and its event relay,
// which plays an ingesting item's run as the item's read of its events opens. A running file's five
// steps advance through the run: Uploaded and Queued complete, Processing in progress on the first
// replica, then again at attempt 2 on the second, Batches committed counting each commit, and
// Ingested complete at the end, under a line that says how the run stands and then when the file
// was processed and in how long. A run that fails says why once, over the steps, and no step
// repeats it. A record and an analysis have the same steps, the first Added. A reload partway
// through the run, and one after its end, shows the steps already passed. What the record lacks is
// said to be no longer kept, and content read before the item was added says so. The record is read
// again when the events run ahead of it, and no more once it has caught up. One that can't be read,
// and events that are no longer heard, are said over the steps, with one button that tries both
// again, and no step goes back for it. A run that ended early for no reason given says so. A run
// Until the record is read Events says that it is being read, and offers to try again after 10
// seconds; an end that is heard meanwhile is believed. A sound's length shows as its run ends. A
// run that goes on has the room of its reason and of a long replica's name from the start, so that
// no step moves as it ends; a longer name, and a long reason of a run that had ended, scroll in a
// room of their own, by the keyboard too.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import {
  CONTEXTS,
  DEEP_CONTEXTS,
  ITEMS,
  LONG_ITEM,
  LONG_ITEM_FIXTURE,
  LONG_ITEM_REASON,
} from "./support/api.ts";
import type { FixtureOptions, Placed } from "./support/api.ts";
import { clickAt, mounted, openWith, press, reload } from "./support/app.ts";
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

async function open(app: Served, path: string, t: Context, script = ""): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: script });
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
  page.evaluate(`[...${PANEL}.querySelectorAll(".item-run > p")]
    .filter((line) => line.checkVisibility() && line.textContent !== "")
    .map((line) => line.textContent)`);

test("a running file's steps advance through the run, under how it stands", async (t) => {
  const app = await serve(t);
  const page = await open(app, itemPath(SHARE, ITEMS.opord), t);
  await until(page, `${PANEL}?.querySelector(".item-run-how").textContent === "Being read"`);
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
    "Mikoshi had read this content for another file before this one was added.",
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
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  for (const end = Date.now() + 10_000; reads < 3 && Date.now() < end;) await pause(50);
  assert.equal(reads, 3, "until it holds the end");
  await pause(2500);
  assert.equal(reads, 3, "and then no more");
});

const HOW = `${PANEL}.querySelector(".item-run-how").textContent`;
const TROUBLE = `${PANEL}.querySelector(".item-trouble")`;
const SAYS = `${TROUBLE}.querySelector("[role=status]").textContent`;
const AGAIN = `${TROUBLE}.querySelector("button")`;

const DOWN = {
  status: 503,
  body: { type: "about:blank", title: "Service Unavailable", status: 503 },
};

test("a record that can't be read says why, and Try again reads it, the focus kept in Events", async (t) => {
  let isDown = true;
  const app = await serve(t, { telling: () => (isDown ? DOWN : undefined) });
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  await until(page, `${PANEL} && ${TROUBLE}.checkVisibility()`);
  assert.equal(
    await page.evaluate(SAYS),
    "What happened to this file couldn't be read. Service Unavailable",
  );
  assert.equal(
    await page.evaluate(`document.querySelector("main .item-reading").dataset.state`),
    "failed",
    "the item's own state stands",
  );
  await clickAt(page, `[...document.querySelectorAll("main .item-reading button")][0]`);
  assert.ok(
    await page.evaluate(`document.activeElement === ${TROUBLE}`),
    "See why goes to why nothing is known",
  );
  await clickAt(page, AGAIN);
  await until(page, `${AGAIN}.ariaDisabled !== "true"`);
  assert.ok(await page.evaluate(`${TROUBLE}.checkVisibility()`), "still unread");
  isDown = false;
  await clickAt(page, AGAIN);
  await until(page, `!${TROUBLE}.checkVisibility() && ${HOW}.startsWith("Couldn't be read on")`);
  assert.equal(await page.evaluate("document.activeElement.id"), "item-panel-events");
});

test("events that are no longer heard, and a record that can't be read, are said, and one button tries both", async (t) => {
  const hold = Promise.withResolvers<void>();
  t.after(() => hold.resolve());
  let relay = new AbortController();
  let isDown = false;
  const app = await serve(t, {
    ingestHold: hold.promise,
    hearing: () => relay.signal,
    telling: () => (isDown ? DOWN : undefined),
  });
  const page = await open(app, itemPath(SHARE, ITEMS.opord), t);
  const second = `${PANEL}?.querySelector("sl-stage-timeline").stages[2]?.note === ${JSON.stringify(INGEST.replicas[1])}`;
  await until(page, second, 10000);
  isDown = true;
  relay.abort();
  await until(page, `${TROUBLE}.checkVisibility() && ${SAYS}.includes("couldn't be read")`, 15000);
  assert.equal(
    await page.evaluate(SAYS),
    "Updates about this file no longer arrive. " +
      "What happened to this file couldn't be read. Service Unavailable",
  );
  isDown = false;
  const from = (await stagesSeen(page)).length;
  await clickAt(page, AGAIN);
  const word = `[...${AGAIN}.querySelectorAll("span:not(.alternatives)")]
    .find((word) => word.ariaHidden !== "true").textContent`;
  assert.deepEqual(await page.evaluate(`[${word}, ${AGAIN}.ariaDisabled]`), [
    "Trying again…",
    "true",
  ]);
  await until(page, `${SAYS} === "Updates about this file no longer arrive."`, 15000);
  assert.equal(await page.evaluate(word), "Trying again…", "until the relay has failed again too");
  await until(page, `${AGAIN}.ariaDisabled !== "true"`, 15000);
  assert.equal(await page.evaluate(word), "Try again");
  relay = new AbortController();
  isDown = true;
  await clickAt(page, AGAIN);
  await until(
    page,
    `${SAYS} === "What happened to this file couldn't be read. Service Unavailable"`,
  );
  await until(page, `${AGAIN}.ariaDisabled !== "true"`, 3000);
  isDown = false;
  await clickAt(page, AGAIN);
  await until(page, `!${TROUBLE}.checkVisibility()`);
  hold.resolve();
  await until(page, `${HOW}.startsWith("Processed")`, 10000);
  for (const sample of (await stagesSeen(page)).slice(from)) {
    const { state, note } = stageIn(sample, STAGES.processing);
    if (state === "active") assert.equal(note, INGEST.replicas[1], "no step goes back");
  }
});

const LINE_STATE = `document.querySelector("main .item-reading").dataset.state`;
const STATUS = `document.querySelector('.item-facts [data-field="status"] dd')?.textContent`;

test("an end that is heard while the record can't be read is believed, and has it read again", async (t) => {
  const hold = Promise.withResolvers<void>();
  t.after(async () => hold.resolve());
  let reads = 0;
  const app = await serve(t, {
    ingestHold: hold.promise,
    telling: () => {
      reads += 1;
      return DOWN;
    },
  });
  const page = await open(app, itemPath(SHARE, ITEMS.opord), t);
  await until(page, `${PANEL} && ${TROUBLE}.checkVisibility()`);
  assert.equal(await page.evaluate(LINE_STATE), "running");
  const before = reads;
  hold.resolve();
  await until(page, `${LINE_STATE} === "completed" && ${STATUS} === "Ready"`, 10000);
  await until(page, `${AGAIN}.ariaDisabled !== "true"`);
  assert.equal(reads, before + 1);
});

test("a record whose read isn't answered is said to be read, and after 10 seconds can be tried again", async (t) => {
  let isHeld = true;
  const app = await serve(t, {
    telling: () => (isHeld ? new Promise(() => {}) : undefined),
  });
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  await until(page, `${PANEL}?.checkVisibility()`);
  const opened = Date.now();
  assert.deepEqual(await linesOf(page), ["Reading what happened…"]);
  assert.equal(await page.evaluate(`${TROUBLE}.checkVisibility()`), false);
  await until(page, `${TROUBLE}.checkVisibility()`, 15000);
  assert.ok(Date.now() - opened > 8000);
  assert.equal(await page.evaluate(SAYS), "Reading what happened…");
  assert.deepEqual(await linesOf(page), [], "said once");
  isHeld = false;
  await clickAt(page, AGAIN);
  await until(page, `!${TROUBLE}.checkVisibility() && ${HOW}.startsWith("Couldn't be read on")`);
});

test("a sound opened while it is read has its length once the run ends, and isn't drawn anew", async (t) => {
  const hold = Promise.withResolvers<void>();
  t.after(async () => hold.resolve());
  const app = await serve(t, { ingestHold: hold.promise });
  const { id } = ITEMS.opord.item;
  const sound = `{
    const read = window.fetch;
    window.contents = 0;
    window.fetch = async (...request) => {
      const { href, pathname } = new URL(request[0]?.url ?? request[0], location.href);
      if (pathname.endsWith("/items/${id}/content")) {
        window.contents += 1;
        return read(href.replace("${id}", "${ITEMS.tape1.item.id}"));
      }
      const answer = await read(...request);
      if (!pathname.endsWith("/items/${id}")) return answer;
      const item = await answer.json();
      const duration = item.ingest === "completed" ? 312.4 : null;
      return Response.json({ ...item, media_type: "audio/ogg", duration });
    };
  }`;
  const page = await open(app, itemPath(SHARE, ITEMS.opord), t, sound);
  const player = `document.querySelector("main .item-content").shadowRoot.querySelector("audio")`;
  await until(page, player);
  await page.evaluate(`{
    window.player = ${player};
    document.getElementById("item-tab-metadata").click();
  }`);
  const LENGTH = `document.querySelector('.item-facts [data-field="length"]')`;
  const CONTEXTS_TOP = `document.querySelector('.item-facts [data-field="contexts"]').offsetTop`;
  assert.equal(
    await page.evaluate(`${LENGTH}.checkVisibility({ visibilityProperty: true })`),
    false,
  );
  const top = await page.evaluate(CONTEXTS_TOP);
  hold.resolve();
  await until(page, `${LENGTH}.querySelector("dd").textContent === "5m 12s"`, 10000);
  assert.equal(
    await page.evaluate(`${LENGTH}.checkVisibility({ visibilityProperty: true })`),
    true,
  );
  assert.equal(await page.evaluate(CONTEXTS_TOP), top);
  assert.deepEqual(await page.evaluate(`[window.player === ${player}, window.contents]`), [
    true,
    1,
  ]);
});

test("what the run's end adds, over the steps and to Processing, has its room from the start", async (t) => {
  for (const [context, placed] of [
    [SHARE, ITEMS.opord],
    [INTELLIGENCE, ITEMS.notes],
  ] as const) {
    const app = await serve(t, { longIngest: true });
    const page = await open(app, itemPath(context, placed), t);
    const seen = await runSeen(page);
    await until(page, `${HOW}.includes(" on ")`, 5000);
    const [first] = seen;
    for (const { steps } of [...seen, ...(await stagesSeen(page))]) {
      assert.deepEqual(steps, first.steps);
    }
    const run: { height: number; line: number; scrolls: boolean } = await page.evaluate(`(() => {
        const run = ${PANEL}.querySelector(".item-run");
        run.scrollTop = 1000;
        return {
          height: run.clientHeight,
          line: parseFloat(getComputedStyle(run).lineHeight),
          scrolls: run.scrollTop > 0,
        };
      })()`);
    assert.ok(run.height >= 5 * run.line, "a line, and four for the reason");
    assert.equal(run.scrolls, placed === ITEMS.notes, "a longer reason scrolls");
  }
});

const NOTE = `${PANEL}.querySelector("sl-stage-timeline").shadowRoot
  .querySelector('[data-name="Processing"] .note')`;

test("a replica's name longer than its room shows that it goes on, and the keyboard reads it whole", async (t) => {
  const hold = Promise.withResolvers<void>();
  t.after(async () => hold.resolve());
  const app = await serve(t, { longIngest: true, ingestHold: hold.promise });
  const page = await open(app, itemPath(SHARE, ITEMS.opord), t);
  await until(page, `${NOTE}?.textContent === ${JSON.stringify(INGEST.long.replicas[2])}`, 10000);
  const lines: number = await page.evaluate(
    `${NOTE}.clientHeight / parseFloat(getComputedStyle(${NOTE}).lineHeight)`,
  );
  assert.ok(Math.abs(lines - 3.5) < 0.1, `${lines} lines, the last of them cut through`);
  await page.evaluate(`document.getElementById("item-tab-events").focus()`);
  const isThere = `document.activeElement.shadowRoot?.activeElement === ${NOTE}`;
  for (let count = 0; count < 5 && !(await page.evaluate(isThere)); count += 1) {
    await press(page, "Tab");
  }
  assert.equal(await page.evaluate(isThere), true, "Tab reaches it");
  await press(page, "End");
  await until(
    page,
    `${NOTE}.scrollTop > 0 && ${NOTE}.scrollTop + ${NOTE}.clientHeight >= ${NOTE}.scrollHeight - 1`,
  );
});

test("a run that had ended keeps a long reason to eight lines, which the keyboard scrolls", async (t) => {
  const app = await serve(t, LONG_ITEM_FIXTURE);
  const page = await open(app, itemPath(DEEP_CONTEXTS.relays.id, LONG_ITEM), t);
  const run = `${PANEL}?.querySelector(".item-run")`;
  await until(
    page,
    `${run}?.checkVisibility() &&
      ${run}.textContent.includes(${JSON.stringify(LONG_ITEM_REASON)})`,
  );
  const { lines, first, foot }: Record<string, number> = await page.evaluate(`({
    lines: ${run}.clientHeight / parseFloat(getComputedStyle(${run}).lineHeight),
    first: ${PANEL}.querySelector("sl-stage-timeline").shadowRoot
      .querySelector("li").getBoundingClientRect().bottom,
    foot: ${PANEL}.getBoundingClientRect().bottom,
  })`);
  assert.ok(lines > 7 && lines < 9.5, `${lines} lines`);
  assert.ok(first < foot, "the steps are in sight under it");
  await page.evaluate(`document.getElementById("item-tab-events").focus()`);
  const isThere = `document.activeElement === ${run}`;
  for (let count = 0; count < 4 && !(await page.evaluate(isThere)); count += 1) {
    await press(page, "Tab");
  }
  assert.equal(await page.evaluate(isThere), true, "Tab reaches it");
  await press(page, "End");
  await until(
    page,
    `${run}.scrollTop > 0 && ${run}.scrollTop + ${run}.clientHeight >= ${run}.scrollHeight - 1`,
  );
  const short = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  await until(short, `${PANEL} && ${HOW}.startsWith("Couldn't be read")`);
  assert.equal(await short.evaluate(`${run}.tabIndex`), -1, "a short one is no stop");
});

test("a run that ended early with no reason says that none was given", async (t) => {
  const { item } = ITEMS.plan;
  let outcome: IngestRun["outcome"] = "cancelled";
  const app = await serve(t, {
    telling: () => ({
      status: 200,
      body: {
        sha256: item.sha256,
        profile: PROFILE,
        added_at: item.created_at,
        state: outcome,
        retries: 0,
        runs: [
          { ...RUN, queued_at: "2026-11-03T10:00:00Z", ended_at: "2026-11-04T10:00:00Z", outcome },
        ],
      },
    }),
  });
  for (const [ended, how, why] of [
    ["cancelled", "Stopped on Nov 4, 2026", "The service gave no reason."],
    ["failed", "Couldn't be read on Nov 4, 2026", "The service gave no reason."],
    ["incomplete", "Read in part on Nov 4, 2026", "The service gave no reason."],
  ] as const) {
    outcome = ended;
    const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
    await until(page, `${PANEL} && ${HOW}.includes(" on ")`);
    assert.deepEqual((await linesOf(page)).slice(0, 2), [how, why]);
  }
});
