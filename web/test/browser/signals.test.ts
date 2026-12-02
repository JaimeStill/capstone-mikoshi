// The signal-flow view over the fixture's event relay. F, the header's Signals button's key, opens
// it from any view. It reads the relay from the end, so the scripted run its read starts fills it:
// the Job select names each job by its file, the latest to start first and shown, the job begun
// before the read, whose queued and item's creation the read never holds, by the file the items
// read over its content finds, and the job row's file line names the shown job's file; the
// waterfall's lanes fill from the stream, queue, docproc, docinfer, model calls with their count
// and total, batch commit with its average, and relay to browser with its p50 and p95, and no
// upload lane for a job this browser didn't upload. Choosing a job in the select shows its lanes:
// the job begun before the read shows only the part read, and the job still queued an open queue
// span. The pressure row names the queued job and the second attempt with its job's file and its
// replica. An upload
// made from the header's Upload dialog adds its job, which the select shows as the latest, with an
// upload lane from the upload's start to its item's creation. The Events button opens the Events
// dialog on its heading, listing every event read, oldest first, with its `layer`, each event's
// subject led by its file's name. The relay itself
// honours the read's parameters as the service does: the oldest event by default, the end with
// `start=end`, a cursor's Last-Event-ID, an item's events alone with `item`, and its refusals.

import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { API, CONTEXTS } from "./support/api.ts";
import { click, mounted, openWith, press } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";
import { EARLIER, RUN, RUN_LENGTH } from "./support/relay.ts";
import type { RelayEvent } from "./support/relay.ts";

type Context = { after(fn: () => Promise<void>): void };

let browser: Browser;
let files: string;

before(async () => {
  browser = await launch();
  files = await mkdtemp(join(tmpdir(), "signals-"));
});
after(async () => {
  await browser?.close();
  if (files) await rm(files, { recursive: true, force: true });
});

async function serve(t: Context): Promise<Served> {
  const app = await serveBuild();
  t.after(() => app.stop());
  return app;
}

async function open(app: Served, path: string, tag: string, t: Context): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, tag);
  return page;
}

const VIEW = `document.querySelector("main > app-signals")`;
const SELECT = `${VIEW}.querySelector(".signals-jobs")`;
const WATERFALL = `${VIEW}.querySelector("sl-waterfall")`;
const STATUS = `${VIEW}.querySelector(".signals-status")`;
const FILE = `${VIEW}.querySelector(".signals-file")`;
const COUNT = `parseInt(${STATUS}.textContent, 10)`;

interface Lane {
  key: string;
  spans: number;
  open: number;
  marks: number;
  summary: string;
}

const lanes = (page: Page): Promise<Lane[]> =>
  page.evaluate(`${WATERFALL}.lanes.map((lane) => ({
    key: lane.key,
    spans: (lane.spans ?? []).length,
    open: (lane.spans ?? []).filter((span) => span.end === undefined).length,
    marks: (lane.marks ?? []).length,
    summary: lane.summary ?? "",
  }))`);

const options = (page: Page): Promise<string[]> =>
  page.evaluate(`[...${SELECT}.options].map((option) => option.text)`);

const shownName = (page: Page): Promise<string> =>
  page.evaluate(`${SELECT}.selectedOptions[0].text.split(" · ")[0]`);

async function choose(page: Page, name: string): Promise<void> {
  await page.evaluate(`(() => {
    const select = ${SELECT};
    const option = [...select.options].find((option) => option.text.startsWith(${JSON.stringify(`${name} · `)}));
    select.value = option.value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await page.evaluate(`${WATERFALL}.updateComplete`);
}

async function runRead(page: Page): Promise<void> {
  await until(page, `${COUNT} >= ${RUN_LENGTH}`, 15000);
  await until(
    page,
    `[...${SELECT}.options].some((option) => option.text.startsWith(${JSON.stringify(`${EARLIER.name} · `)}))`,
  );
  await page.evaluate(`new Promise((resolve) => requestAnimationFrame(resolve))`);
  await page.evaluate(`${WATERFALL}.updateComplete`);
}

test("F opens the signal-flow view from a context's view", async (t) => {
  const app = await serve(t);
  const page = await open(app, `contexts/${CONTEXTS.psyops.id}`, "app-context", t);
  await until(
    page,
    `document.querySelector('body > header [data-keys="f"]')?.hasAttribute("aria-keyshortcuts")`,
  );
  assert.equal(
    await page.evaluate(`document.querySelector("body > header .signals-button").innerText.trim()`),
    "F",
  );
  await press(page, "f");
  await mounted(page, "app-signals");
  assert.equal(await page.evaluate("location.pathname"), `${app.base}signals`);
});

test("the waterfall's lanes fill from the stream, the latest job shown", async (t) => {
  const app = await serve(t);
  const page = await open(app, "signals", "app-signals", t);
  await runRead(page);
  const names = (await options(page)).map((text) => text.split(" · ")[0]);
  assert.deepEqual(
    names,
    [RUN.item.name, EARLIER.name, RUN.waiting.name],
    "the job begun before the read is named by the items read over its content",
  );
  assert.equal(await shownName(page), RUN.item.name);
  assert.equal(await page.evaluate(`${FILE}.textContent`), RUN.item.name, "the file line");
  const shown = await lanes(page);
  assert.deepEqual(
    shown.map(({ key }) => key),
    ["queue", "docproc", "docinfer", "model calls", "batch commit", "relay to browser"],
    "no upload lane for a job this browser didn't upload",
  );
  const lane = (key: string) => shown.find((each) => each.key === key);
  assert.deepEqual(lane("queue"), { key: "queue", spans: 1, open: 0, marks: 0, summary: "" });
  assert.equal(lane("docproc")?.spans, 1);
  assert.equal(lane("docinfer")?.spans, 1);
  assert.equal(lane("model calls")?.spans, 3);
  assert.match(lane("model calls")?.summary ?? "", /^3 calls, \d+ms total$/);
  assert.equal(lane("batch commit")?.spans, 2);
  assert.match(lane("batch commit")?.summary ?? "", /^avg \S+$/);
  assert.ok(
    (lane("relay to browser")?.spans ?? 0) >= 15,
    "a span per event of the job and its item",
  );
  assert.match(lane("relay to browser")?.summary ?? "", /^p50 \S+, p95 \S+$/);
  assert.equal(
    await page.evaluate(`${WATERFALL}.shadowRoot.querySelectorAll(".lane").length`),
    6,
    "the waterfall draws each lane",
  );
});

test("the job select switches jobs: the job begun before the read shows only the part read, and the queued one an open queue", async (t) => {
  const app = await serve(t);
  const page = await open(app, "signals", "app-signals", t);
  await runRead(page);
  await choose(page, EARLIER.name);
  assert.equal(await page.evaluate(`${FILE}.textContent`), EARLIER.name);
  const earlier = await lanes(page);
  const lane = (key: string) => earlier.find((each) => each.key === key);
  assert.equal(lane("queue")?.spans, 0, "its queued and started came before the read");
  assert.equal(lane("docproc")?.spans, 0, "its docproc part came before the read");
  assert.equal(lane("docinfer")?.spans, 1);
  assert.equal(lane("model calls")?.spans, 1);
  assert.equal(lane("batch commit")?.spans, 1);
  await choose(page, RUN.waiting.name);
  const waiting = await lanes(page);
  assert.deepEqual(
    waiting.find(({ key }) => key === "queue"),
    {
      key: "queue",
      spans: 1,
      open: 1,
      marks: 0,
      summary: "",
    },
  );
  assert.equal(await shownName(page), RUN.waiting.name);
});

test("the pressure row shows the queued job and the second attempt with its replica", async (t) => {
  const app = await serve(t);
  const page = await open(app, "signals", "app-signals", t);
  await runRead(page);
  const pressure: { queue: string; retries: string } = await page.evaluate(`({
    queue: ${VIEW}.querySelector(".signals-queue").textContent,
    retries: ${VIEW}.querySelector(".signals-retries").textContent,
  })`);
  assert.match(
    pressure.queue,
    new RegExp(`^Queue: 1 job waiting, oldest ${RUN.waiting.name.replace(/\./g, "\\.")} for \\S+$`),
  );
  assert.equal(
    pressure.retries,
    `Retries: 1: attempt 2 of ${RUN.item.name} on ${RUN.replicas.second}`,
  );
});

test("an upload from this browser adds its job with an upload lane, to its item's creation", async (t) => {
  const app = await serve(t);
  const page = await open(app, "signals", "app-signals", t);
  await runRead(page);
  const name = "signals-upload.txt";
  const path = join(files, name);
  await writeFile(path, "an upload the signal-flow view times");
  await click(page, 'body > header [commandfor="upload"][command="show-modal"]');
  await until(page, `document.querySelector("dialog#upload").open`);
  await until(page, `!document.querySelector("dialog#upload sl-upload-dropzone").disabled`);
  const { result } = await page.cdp("Runtime.evaluate", {
    expression: `document.querySelector("dialog#upload sl-upload-dropzone").shadowRoot.querySelector('input[type="file"]')`,
  });
  await page.cdp("DOM.setFileInputFiles", { files: [path], objectId: result.objectId });
  await until(
    page,
    `${SELECT}.selectedOptions[0]?.text.startsWith(${JSON.stringify(`${name} · `)})`,
    15000,
  );
  await until(page, `${WATERFALL}.lanes.some((lane) => lane.key === "upload")`);
  const upload: { spans: { start: string; end: string }[] } = await page.evaluate(
    `${WATERFALL}.lanes.find((lane) => lane.key === "upload")`,
  );
  assert.equal(upload.spans.length, 1);
  assert.ok(Date.parse(upload.spans[0].end) >= Date.parse(upload.spans[0].start));
  assert.deepEqual(
    (await lanes(page)).map(({ key }) => key)[0],
    "upload",
    "the upload lane comes first",
  );
});

test("the Events dialog opens on its heading and lists every event read, oldest first, with its layer and its file", async (t) => {
  const app = await serve(t);
  const page = await open(app, "signals", "app-signals", t);
  await runRead(page);
  await click(page, "main .signals-open-events");
  await until(page, `document.querySelector("dialog#signals-events")?.matches(":modal")`);
  assert.equal(await page.evaluate("document.activeElement.id"), "signals-events-title");
  const log = `document.querySelector("dialog#signals-events sl-event-log")`;
  await until(page, `${log}.events.length === ${COUNT}`);
  await page.evaluate(`${log}.updateComplete`);
  const listed: {
    times: number[];
    layers: string[];
    shown: number;
    labels: boolean;
    count: string;
    subjects: string[];
    drawn: string[];
  } = await page.evaluate(`({
      times: ${log}.events.map((event) => Date.parse(event.time)),
      subjects: ${log}.events.map((event) => event.subject),
      drawn: [...${log}.shadowRoot.querySelectorAll(".pair")]
        .filter((pair) => pair.querySelector("dt").textContent.trim() === "subject")
        .map((pair) => pair.querySelector("dd").title),
      layers: [...new Set(${log}.events.map((event) => event.extensions?.layer))].sort(),
      shown: ${log}.shadowRoot.querySelectorAll(".event").length,
      labels: [...${log}.shadowRoot.querySelectorAll("dt")].some((term) => term.textContent.trim() === "layer"),
      count: document.querySelector("dialog#signals-events .signals-events-count").textContent,
    })`);
  assert.deepEqual(
    listed.times,
    [...listed.times].sort((a, b) => a - b),
    "oldest first",
  );
  const files = [RUN.item.name, EARLIER.name, RUN.waiting.name];
  for (const subject of listed.subjects) {
    const [file, id] = subject.split(" · ");
    assert.ok(files.includes(file) && id !== undefined, `${subject} leads with its file`);
  }
  assert.ok(
    listed.subjects.some((subject) => subject.startsWith(`${EARLIER.name} · `)),
    "the earlier job's events name its file",
  );
  assert.deepEqual(listed.drawn, listed.subjects, "each subject is drawn whole in its title");
  assert.deepEqual(listed.layers, ["bunrei", "docinfer", "docproc", "mikoshi"]);
  assert.equal(listed.shown, listed.times.length, "the log shows every event");
  assert.equal(listed.labels, true, "each event shows its layer");
  assert.equal(listed.count, `${listed.times.length} events read`);
  await press(page, "Escape");
  await until(page, `!document.querySelector("dialog#signals-events").open`);
});

interface Read {
  status: number;
  type?: string;
  events: { id: string; data: RelayEvent }[];
}

async function read(
  app: Served,
  query: string,
  until: (events: Read["events"]) => boolean,
  headers: Record<string, string> = {},
): Promise<Read> {
  const abort = new AbortController();
  const response = await fetch(`${app.origin}${API}events${query}`, {
    headers: { accept: "text/event-stream", ...headers },
    signal: abort.signal,
  });
  if (response.status !== 200) {
    const problem = (await response.json()) as { type: string };
    return { status: response.status, type: problem.type, events: [] };
  }
  const events: Read["events"] = [];
  const decoder = new TextDecoder();
  let text = "";
  const reader = response.body!.getReader();
  const timeout = setTimeout(() => abort.abort(), 10000);
  try {
    while (!until(events)) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = text.indexOf("\n\n")) !== -1) {
        const block = text.slice(0, end);
        text = text.slice(end + 2);
        const fields = Object.fromEntries(
          block
            .split("\n")
            .map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 2)]),
        );
        assert.equal(fields.event, undefined, "the relay writes no event: field");
        events.push({ id: fields.id, data: JSON.parse(fields.data) });
      }
    }
  } finally {
    clearTimeout(timeout);
    abort.abort();
  }
  return { status: 200, events };
}

test("the fixture's relay reads from the oldest event, from the end, after a cursor, and an item's events alone", async (t) => {
  const app = await serve(t);
  const oldest = await read(app, "", (events) => events.length >= 3);
  assert.deepEqual(
    oldest.events.map(({ id, data }) => [id, data.type]),
    [
      ["1", "bunrei.job.queued"],
      ["2", "bunrei.job.started"],
      ["3", "bunrei.job.part"],
    ],
  );
  const ended = (events: Read["events"]) =>
    events.some(
      ({ data }) => data.type === "mikoshi.content.ingested" && data.subject !== EARLIER.sha256,
    );
  const fromEnd = await read(app, "?start=end", ended);
  assert.equal(fromEnd.events[0].id, "4", "the read starts after the last event");
  assert.equal(fromEnd.events.length, RUN_LENGTH);
  const after = await read(app, "", (events) => events.length >= 1, { "last-event-id": "2" });
  assert.equal(after.events[0].id, "3");
  const created = fromEnd.events.find(({ data }) => data.type === "mikoshi.item.created");
  const item = String(created?.data.subject);
  const sha256 = (created?.data.data as { sha256: string }).sha256;
  const own = await read(app, `?item=${item}`, ended);
  const jobs = new Set(
    own.events
      .filter(({ data }) => data.type.startsWith("bunrei.job."))
      .map(({ data }) => data.correlationid),
  );
  assert.equal(jobs.size, 1, "one job's events");
  for (const { data } of own.events) {
    if (data.type.startsWith("bunrei.job.")) continue;
    assert.ok(data.subject === item || data.subject === sha256, `${data.type} is the item's`);
  }
  assert.equal(
    own.events.length,
    RUN_LENGTH - 6,
    "every event but the waiting job's and the earlier job's",
  );
});

test("the fixture's relay refuses as the service does", async (t) => {
  const app = await serve(t);
  const none = () => true;
  assert.equal((await read(app, "?start=now", none)).status, 400);
  assert.equal((await read(app, "?start=end&start=end", none)).status, 400);
  assert.equal((await read(app, "?item=not-a-uuid", none)).status, 400);
  assert.equal((await read(app, `?item=${crypto.randomUUID()}`, none)).status, 404);
  const unknown = await read(app, "", none, { "last-event-id": "999" });
  assert.deepEqual(
    [unknown.status, unknown.type],
    [400, "urn:standards-lab:problem:unknown-cursor"],
  );
});
