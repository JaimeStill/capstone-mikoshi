// The line under an item's name, over the fixture API's retry route and its event relay. It says
// how far an item that isn't wholly read has been, in words for each state, and a file that is
// wholly read has none. A run that ended early has See why and Process again, which bind no key.
// See why opens the details on Events with the focus on the reason, beside the content and over
// it, and closing gives the focus back. Process again calls the route once however often it is
// pressed; the line then waits, takes the focus from the button that goes, and moves on with the
// run, at last to say that all is read, its place and the content's never moving, at 390px and at
// 1280px, and each state said once, also when the run's first event comes before the route's
// answer. A refusal shows as an alert, unless another tab was first, whose run then shows. It is
// asked for though the view is left. The steps begin anew at the retry, and none goes back. A
// slow answer of the record doesn't hold it up.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { SETTLED, launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { API, CONTEXTS, ITEMS } from "./support/api.ts";
import type { FixtureOptions, Placed } from "./support/api.ts";
import { clickAt, mounted, openWith, press } from "./support/app.ts";
import { resize } from "./support/arranged.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";
import { ingestSeen, recordIngest } from "./support/ingest.ts";
import type { IngestSample } from "./support/ingest.ts";
import { INGEST } from "./support/relay.ts";
import { recordStages, stageIn, stagesSeen } from "./support/stages.ts";

import { NO_REPLICA, STAGES, batchesText } from "../../src/domains/stages.ts";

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

const VIEWER = `document.querySelector("main .item-content")`;
const LINE = `document.querySelector("main .item-reading")`;
const [WHY, AGAIN] = [0, 1].map((at) => `${LINE}.querySelectorAll("button")[${at}]`);
const ALERT = `${LINE}.querySelector("[role=alert]").textContent`;

const stateIs = (state: string) => `(${LINE}?.dataset.state === ${JSON.stringify(state)})`;

async function open(
  app: Served,
  path: string,
  t: Context,
  width = 1280,
  prepare: (page: Page) => Promise<unknown> = async () => {},
): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await resize(page, width);
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    await recordIngest(page);
    await recordStages(page);
    await prepare(page);
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, "app-item");
  await until(page, `${LINE} && ${VIEWER}?.state === "ready"`);
  return page;
}

const SHARE = CONTEXTS.share.id;
const INTELLIGENCE = CONTEXTS.intelligence.id;
const PSYOPS = CONTEXTS.psyops.id;

const NOT_RETRYABLE = "Conflict: only a failed, cancelled, or incomplete ingest is retried";

const SAID = {
  pending: "Mikoshi hasn't begun to read this file.",
  running: "Mikoshi is still reading this file. A search finds all of it once that is done.",
  completed: "Mikoshi has read all of this file.",
  incomplete: "Mikoshi read only part of this file, so a search may miss some of it.",
  failed:
    "Mikoshi couldn't read all of this file, so a search may miss what is in it. " +
    "It stopped at Processing.",
  cancelled: "The reading of this file was stopped, so a search may miss what is in it.",
};

const changes = (samples: readonly IngestSample[], of: "state" | "words"): string[] =>
  samples.map((sample) => sample[of]).filter((it, at, all) => it !== all[at - 1]);

test("an item that isn't wholly read says so, a run that ended early with what can be done", async (t) => {
  const hold = Promise.withResolvers<void>();
  t.after(() => hold.resolve());
  const app = await serve(t, { ingestHold: hold.promise });
  const cases: [string, Placed, keyof typeof SAID, boolean][] = [
    [INTELLIGENCE, ITEMS.plan, "failed", true],
    [PSYOPS, ITEMS.tape2, "cancelled", true],
    [INTELLIGENCE, ITEMS.contact, "incomplete", true],
    [SHARE, ITEMS.opord, "running", false],
  ];
  for (const [context, placed, state, hasEnded] of cases) {
    const page = await open(app, itemPath(context, placed), t);
    const line: { text: string; buttons: string[]; keys: string[] } = await page.evaluate(`(() => {
      const buttons = [...${LINE}.querySelectorAll("button")];
      return {
        text: ${LINE}.querySelector(".item-reading-words").innerText,
        buttons: buttons
          .filter((button) => button.checkVisibility({ visibilityProperty: true }))
          .map((button) => button.textContent),
        keys: buttons.flatMap((button) => button.getAttributeNames())
          .filter((name) => /key/.test(name)),
      };
    })()`);
    assert.deepEqual(
      line,
      { text: SAID[state], buttons: hasEnded ? ["See why", "Process again"] : [], keys: [] },
      state,
    );
  }
  const other = await serve(t);
  for (const placed of [ITEMS.tape1, ITEMS.summary]) {
    const page = await open(other, itemPath(PSYOPS, placed), t);
    await page.evaluate(SETTLED);
    assert.equal(await page.evaluate(`${LINE}.checkVisibility()`), false, placed.item.name);
  }
});

describe("See why", () => {
  const RUN = `document.querySelector(".item-details .item-run")`;
  for (const width of [390, 768, 1280]) {
    test(`at ${width}px it opens Events at the reason, and closing gives the focus back`, async (t) => {
      const app = await serve(t);
      const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t, width);
      for (const close of ["Escape", "i"] as const) {
        await clickAt(page, WHY);
        await until(page, `document.activeElement === ${RUN} && ${RUN}.checkVisibility()`);
        const says: string = await page.evaluate(`${RUN}.innerText`);
        assert.ok(says.includes("docproc: the document's cross-reference table is damaged"));
        await press(page, close);
        await until(page, `!${RUN}.checkVisibility() && document.activeElement === ${WHY}`);
      }
    });
  }

  test("with the details open on Metadata it turns to the reason, and closing gives the focus back", async (t) => {
    const app = await serve(t);
    const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
    await press(page, "i");
    await until(page, `document.querySelector("#item-panel-metadata").checkVisibility()`);
    await clickAt(page, WHY);
    await until(page, `document.activeElement === ${RUN}`);
    await press(page, "Escape");
    await until(page, `document.activeElement === ${WHY}`);
  });
});

for (const [width, context, placed, from] of [
  [1280, INTELLIGENCE, ITEMS.plan, "failed"],
  [390, INTELLIGENCE, ITEMS.contact, "incomplete"],
] as const) {
  test(`at ${width}px Process again on a ${placed.item.type} begins it anew once, the line changing in place`, async (t) => {
    const hold = Promise.withResolvers<void>();
    t.after(() => hold.resolve());
    const app = await serve(t, { retryHold: hold.promise });
    let asked = 0;
    const page = await open(app, itemPath(context, placed), t, width, async (page) => {
      page.on("Network.requestWillBeSent", ({ request }: { request: { url: string } }) => {
        if (request.url.endsWith("/ingest/retry")) asked += 1;
      });
      await page.cdp("Network.enable");
    });
    await clickAt(page, AGAIN);
    await until(page, `${AGAIN}.ariaDisabled === "true"`);
    await clickAt(page, AGAIN);
    await press(page, "Enter");
    assert.ok(await page.evaluate(stateIs(from)), "in flight: the state stays");
    hold.resolve();
    await until(page, stateIs("completed"), 10000);
    await page.evaluate(SETTLED);
    const seen = await ingestSeen(page);
    assert.equal(asked, 1);
    assert.deepEqual(changes(seen, "state"), [from, "pending", "running", "completed"]);
    assert.deepEqual(
      changes(seen, "words"),
      ([from, "pending", "running", "completed"] as const).map((state) => SAID[state]),
    );
    for (const sample of seen) {
      assert.equal(sample.hidden, sample.state !== from, "the buttons go as the run goes on");
      assert.equal(sample.alert, "");
      if (sample.state !== from) assert.equal(sample.focused, "item-reading-words");
      for (const part of ["wordsBox", "actions", "line", "next"] as const) {
        assert.deepEqual(sample[part], seen[0][part], `${part} stays`);
      }
      assert.ok(
        sample.sideways.every((by) => by <= 0),
        `nothing sideways: ${sample.sideways}`,
      );
    }
  });
}

test("a run whose first events come before the route's answer is told once, and no step goes back", async (t) => {
  const app = await serve(t);
  const answer = Promise.withResolvers<void>();
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t, 1280, async (page) => {
    page.on("Fetch.requestPaused", ({ requestId }: { requestId: string }) => {
      void answer.promise.then(() => page.cdp("Fetch.continueRequest", { requestId }));
    });
    await page.cdp("Fetch.enable", {
      patterns: [{ urlPattern: "*/ingest/retry", requestStage: "Response" }],
    });
  });
  await clickAt(page, AGAIN);
  await until(page, stateIs("running"), 10000);
  answer.resolve();
  await until(page, stateIs("completed"), 10000);
  await page.evaluate(SETTLED);
  assert.deepEqual(changes(await ingestSeen(page), "state"), [
    "failed",
    "pending",
    "running",
    "completed",
  ]);
  const order = ["pending", "active", "complete"];
  const seen = await stagesSeen(page);
  const processing = seen
    .map((sample) => stageIn(sample, STAGES.processing).state)
    .filter((state) => state !== "failed")
    .map((state) => order.indexOf(state));
  assert.deepEqual(processing, processing.toSorted(), "Processing only goes on");
});

test("a read of the record that isn't answered doesn't hold up the one after it", async (t) => {
  let reads = 0;
  const app = await serve(t, {
    telling: () => {
      reads += 1;
      return reads === 1 ? new Promise<undefined>(() => {}) : undefined;
    },
  });
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  await clickAt(page, AGAIN);
  await until(page, stateIs("completed"), 10000);
});

test("it waits from the route's answer on, before the record or an event tells of it", async (t) => {
  const relay = new AbortController();
  relay.abort();
  let reads = 0;
  const app = await serve(t, {
    hearing: () => relay.signal,
    telling: () => {
      reads += 1;
      return reads === 1 ? undefined : new Promise<undefined>(() => {});
    },
  });
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  await until(page, `document.querySelector("main sl-stage-timeline").stages.length === 5`);
  await clickAt(page, AGAIN);
  await until(page, stateIs("pending"));
  await until(
    page,
    `document.querySelector("main sl-stage-timeline").stages[2].state === "pending"`,
  );
});

test("pressed while the events aren't heard, it has them heard again", async (t) => {
  let relay = new AbortController();
  relay.abort();
  const app = await serve(t, { hearing: () => relay.signal });
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  await until(
    page,
    `document.querySelector(".item-trouble").textContent.includes("no longer arrive")`,
    15000,
  );
  relay = new AbortController();
  await clickAt(page, AGAIN);
  await until(page, stateIs("completed"), 10000);
});

test("a refusal shows as an alert, and what can be done stays", async (t) => {
  const app = await serve(t, { retryConflict: [ITEMS.plan.item.id] });
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  await clickAt(page, AGAIN);
  await until(page, `${ALERT} !== ""`);
  assert.equal(await page.evaluate(ALERT), NOT_RETRYABLE);
  assert.ok(await page.evaluate(stateIs("failed")));
  await until(page, `${AGAIN}.ariaDisabled !== "true" && document.activeElement === ${AGAIN}`);
});

const elsewhere = (page: Page, { item }: Placed): Promise<number> =>
  page.evaluate(
    `fetch("${API}items/${item.id}/ingest/retry", { method: "POST" }).then(({ status }) => status)`,
  );

test("where another tab was first, its run shows and nothing is refused", async (t) => {
  const relay = new AbortController();
  relay.abort();
  const app = await serve(t, { hearing: () => relay.signal });
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t);
  assert.equal(await elsewhere(page, ITEMS.plan), 202);
  assert.ok(await page.evaluate(stateIs("failed")), "it isn't heard of here");
  await clickAt(page, AGAIN);
  await until(page, `!${stateIs("failed")}`);
  await page.evaluate(SETTLED);
  assert.ok((await ingestSeen(page)).every(({ alert }) => alert === ""));
});

test("it is asked for though the view is left, for the item that held the button", async (t) => {
  const app = await serve(t);
  const asked: string[] = [];
  const held = Promise.withResolvers<string>();
  const sent = new Set<string>();
  let canceled = 0;
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.plan), t, 1280, async (page) => {
    page.on(
      "Fetch.requestPaused",
      ({ requestId, request }: { requestId: string; request: { url: string } }) => {
        asked.push(request.url);
        held.resolve(requestId);
      },
    );
    await page.cdp("Fetch.enable", { patterns: [{ urlPattern: "*/ingest/retry" }] });
    page.on(
      "Network.requestWillBeSent",
      ({ requestId, request }: { requestId: string; request: { url: string } }) => {
        if (request.url.endsWith("/ingest/retry")) sent.add(requestId);
      },
    );
    page.on("Network.loadingFailed", ({ requestId }: { requestId: string }) => {
      if (sent.has(requestId)) canceled += 1;
    });
    await page.cdp("Network.enable");
  });
  await clickAt(page, AGAIN);
  await until(page, `${AGAIN}.ariaDisabled === "true"`);
  await page.evaluate(`navigation.navigate(
    new URL("${itemPath(INTELLIGENCE, ITEMS.contact)}", document.baseURI).href)
    .finished.then(() => undefined)`);
  await until(page, stateIs("incomplete"));
  await page.cdp("Fetch.continueRequest", { requestId: await held.promise }).catch(() => {});
  await until(
    page,
    `fetch("${API}items/${ITEMS.plan.item.id}").then((it) => it.json())
      .then(({ ingest }) => ingest !== "failed")`,
    5000,
  );
  assert.equal(asked.length, 1);
  assert.equal(canceled, 0);
  assert.ok(asked[0].includes(ITEMS.plan.item.id));
  assert.ok(await page.evaluate(stateIs("incomplete")), "the other item stands as it was");
});

test("a retry that follows the job again goes on at the job's next event, with no start", async (t) => {
  const app = await serve(t, { retryFollows: true });
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.notes), t);
  await until(page, stateIs("failed"), 10000);
  await clickAt(page, AGAIN);
  await until(page, stateIs("completed"), 10000);
  await page.evaluate(SETTLED);
  const seen = changes(await ingestSeen(page), "state");
  assert.deepEqual(seen.slice(seen.indexOf("failed")), [
    "failed",
    "pending",
    "running",
    "completed",
  ]);
});

test("a file's steps begin anew, at attempt 1, Batches committed counting from none", async (t) => {
  const app = await serve(t);
  const page = await open(app, itemPath(INTELLIGENCE, ITEMS.notes), t);
  await until(page, stateIs("failed"), 10000);
  await page.evaluate(SETTLED);
  const failed = (await stagesSeen(page)).at(-1)!;
  assert.equal(stageIn(failed, STAGES.processing).attempt, 2);
  assert.equal(stageIn(failed, STAGES.batches).note, batchesText(1), "a batch before the retry");

  await clickAt(page, AGAIN);
  await until(page, stateIs("completed"), 10000);
  await page.evaluate(SETTLED);
  const seen = await stagesSeen(page);
  const since = seen.slice(
    seen.findIndex(
      (sample, at) =>
        at > 0 &&
        stageIn(sample, STAGES.processing).state === "pending" &&
        stageIn(seen[at - 1], STAGES.processing).state === "failed",
    ),
  );
  assert.deepEqual(
    since[0].stages.slice(2).map(({ name, state, note }) => [name, state, note]),
    [
      [STAGES.processing, "pending", NO_REPLICA],
      [STAGES.batches, "pending", batchesText(0)],
      [STAGES.ingested, "pending", null],
    ],
  );
  const attempts = new Set(
    since
      .map((sample) => stageIn(sample, STAGES.processing))
      .filter(({ state }) => state === "active")
      .map(({ attempt, note }) => `${attempt} ${note}`),
  );
  assert.deepEqual([...attempts], [`1 ${INGEST.replicas[0]}`], "attempt 1 of the retry");
  const notes = since
    .map((sample) => stageIn(sample, STAGES.batches).note)
    .filter((note, at, all) => note !== all[at - 1]);
  assert.deepEqual(notes, [batchesText(0), batchesText(1)]);
  assert.ok(since.at(-1)!.stages.every(({ state }) => state === "complete"));
});
