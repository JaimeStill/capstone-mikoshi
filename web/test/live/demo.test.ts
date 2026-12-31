// The live tier: the demo walk through the client a running Mikoshi serves, at the address
// MIKOSHI_URL names (support/mikoshi.ts), over the dataset's tree (support/dataset.ts) as `dataset
// tree load` leaves it. It skips when MIKOSHI_URL is unset. Through the side pane's actions, each
// found by its accessible name, it performs the dataset's live steps, each in its dialog; then it
// uploads each live file from the header's Upload dialog, opened on the view of its context, at the
// path the context has after the steps, its target that context, and checks the context covers an
// item of the file's SHA-256 and name, the one an earlier run created or a new one. The page's
// #app-config is given an uploadChunkSize below the signal log's size by a script the DevTools
// Protocol adds to each new document, which rewrites the element once the document is parsed,
// before the app's modules run. The signal log's third append is held by the protocol's request
// interception while the page reloads, so the server holds its first two; the dialog, opened again,
// then lists it as waiting for its file, and the same file picked again finishes it. Last, in the
// chat sessions view of the context covering the uploads, Enter in the composer sends a short
// message that starts a session, and in the session's view its answer streams to its end with
// `done`: the composer no longer busy, no status, no problem. Then Enter in the session view's
// composer sends the question about the uploads, and its answer streams to its end the same way. A
// live answer's words are the model's, so the walk checks structure: at least one answer turn
// offered to save, and each citation, when there are any, an item the context covers linked under
// it. It saves the last answer turn from the Answers dialog under a name it gives, follows its link
// to the analysis's item view, and checks the heading is that name and the origin a saved answer of
// that session and turn. Then the Upload dialog on that context's view uploads a Markdown file
// written for the run, and its item view's Delete opens the item-delete dialog, which names the
// file and the context that loses it; its Delete lands on the context's view, whose list no longer
// holds the item, which it no longer covers and whose read answers 404. Last, against a Mikoshi
// with ingest on and Mikoshi's development stack's Bunrei running (support/stack.ts), two steps
// upload, from the signal-flow view that F on the context's view opens, a long Markdown file
// written for the run, its content new so its ingest submits a job. In the first, a second page
// opens its item view, whose Events, opened by I, show Processing active at attempt 1, and the
// stack's Bunrei is killed and started again, so Processing re-enters at attempt 2 once Bunrei
// redelivers the job and the ingest ends Ingested. The signal-flow view, open through the run,
// shows that attempt 2 on its replica among the retries, and the job's waterfall a bar in its
// upload, queue, batch commit, and relay lanes, in docproc or docinfer, and in each of docproc,
// docinfer, and model calls whose events, an inference with `took_ms` for model calls, are among
// the job's in the Events dialog's list. In the second, the signal-flow view's job select names the
// job by its file; the item view opens, its Events by I, and once Processing is active Bunrei's
// CancelJob cancels the job, so the line under the name says it was stopped, Processing and
// Ingested failed, with Process again. It moves the line to pending or running, the steps restart,
// and the job ends Ingested, all read, the button hidden. Each of the two skips when ingest is off
// or the stack's Bunrei can't be reached.

import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { QUEUE_KEY } from "../../src/sdk/upload-queue.ts";
import { click, clickAt, mounted, openWith, press, reload } from "../browser/support/app.ts";
import {
  afterSteps,
  contentPath,
  covering,
  definitionPath,
  readDataset,
} from "./support/dataset.ts";
import type { DatasetFile, LiveStep } from "./support/dataset.ts";
import { contextAt, covered, resolve, target } from "./support/mikoshi.ts";
import type { Item } from "./support/mikoshi.ts";
import { bunreiUnready, cancelJob, ingestOff, killBunrei } from "./support/stack.ts";

import { STAGES } from "../../src/domains/stages.ts";
import { LANES, jobOf } from "../../src/domains/signals.ts";
import type { FeedEvent } from "../../src/sdk/event-feed.ts";

const CHUNK = 8 * 1024;

const INTERRUPTED = "mikoshi-live-signal-log";

const NAMES: Record<string, string> = {
  create: "New context",
  rename: "Rename",
  move: "Move",
  delete: "Delete",
};
const ACTION_BUTTON = (action: string) =>
  `sl-drawer .context-actions button[aria-label="${NAMES[action]}"]`;
const ACTION = (action: string) =>
  `document.querySelector(${JSON.stringify(ACTION_BUTTON(action))})`;
const SIDE_PATH = "sl-drawer .context-selected sl-context-path";
const MOVE_TREE = `document.querySelector("#context-move sl-context-tree").shadowRoot`;
const ROWS = (tree: string) => `[...${tree}.querySelectorAll('[role="treeitem"]')]`;
const NAME = (row: string) => `${row}.querySelector(":scope > .row .name").textContent`;
const row = (tree: string, name: string) =>
  `${ROWS(tree)}.find((row) => ${NAME("row")} === ${JSON.stringify(name)})`;

const UPLOAD = `document.querySelector("dialog#upload")`;
const DROPZONE = `${UPLOAD}?.querySelector("sl-upload-dropzone")`;
const UPLOAD_TARGET = `${UPLOAD}?.querySelector(".upload-target sl-context-path")`;
const ITEM_VIEW = `document.querySelector("main > app-item")`;
const ORIGIN = `${ITEM_VIEW}?.querySelector("sl-analysis-origin")`;
const SESSIONS_VIEW = `document.querySelector("main > app-chat")`;
const SESSION_VIEW = `document.querySelector("main > app-session")`;
const SESSION_COMPOSER = `${SESSION_VIEW}?.querySelector("sl-composer")`;
const THREAD = `${SESSION_VIEW}?.querySelector("sl-chat-thread")`;
const SAVES = `${SESSION_VIEW}?.querySelector("sl-answer-saves")`;
const CITATIONS = `${SESSION_VIEW}?.querySelector("sl-citations")`;
const SIGNALS_VIEW = `document.querySelector("main > app-signals")`;
const JOBS = `${SIGNALS_VIEW}?.querySelector(".signals-jobs")`;
const RETRIES = `${SIGNALS_VIEW}?.querySelector(".signals-retries")`;
const WATERFALL = `${SIGNALS_VIEW}?.querySelector("sl-waterfall")`;
const OPEN_EVENTS = `${SIGNALS_VIEW}?.querySelector(".signals-open-events")`;
const EVENTS = `document.querySelector("dialog#signals-events")`;
const DETAILS_BUTTON = `document.querySelector('main > app-item [data-action="details"]')`;
const STEPS = `[...document.querySelectorAll("#item-panel-events sl-stage-timeline")]
  .find((steps) => steps.checkVisibility())?.stages`;
const PROCESSING = `${STEPS}
  ?.find((stage) => stage.name === ${JSON.stringify(STAGES.processing)})`;
const INGESTED = `${STEPS}
  ?.find((stage) => stage.name === ${JSON.stringify(STAGES.ingested)})`;
const INGEST_STATE = `${ITEM_VIEW}?.querySelector(".item-reading")?.dataset.state`;
const RETRY = `${ITEM_VIEW}?.querySelector(".item-reading-actions > :last-child")`;
const ENDED = ["completed", "incomplete", "failed", "cancelled"];
const DELETE_GLYPH = 'main > app-item .action-bar-actions > [data-action="delete"]';
const ITEM_DELETE = `document.querySelector("dialog#item-delete")`;
const CONTEXT_LIST = `document.querySelector("main > app-context sl-document-list")`;

async function openEvents(page: Page): Promise<void> {
  await mounted(page, "app-item");
  await until(page, `${DETAILS_BUTTON} && !${DETAILS_BUTTON}.ariaDisabled`);
  await press(page, "i");
  await click(page, "#item-tab-events");
  await until(page, `${STEPS} !== undefined`);
}

const RETRY_PARAGRAPHS = 4000;
const WORDS = (
  "harbor signal relay channel convoy beacon ledger survey station frequency transit outpost manifest " +
  "bearing cipher lantern meridian picket quarry runway sentry tideway vector watch yardarm zenith"
).split(" ");

function timedLanes(job: string, read: readonly FeedEvent[]): string[] {
  const own = read.filter((event) => event.time && jobOf({ event, received: 0 }) === job);
  const layer = (name: string) => own.some((event) => event.extensions?.layer === name);
  const model = own.some(
    (event) =>
      event.type === "bunrei.job.inference" &&
      typeof (event.data as { took_ms?: unknown } | undefined)?.took_ms === "number",
  );
  return [
    LANES.upload,
    LANES.queue,
    LANES.batch,
    LANES.relay,
    ...(layer("docproc") ? [LANES.docproc] : []),
    ...(layer("docinfer") ? [LANES.docinfer] : []),
    ...(model ? [LANES.model] : []),
  ];
}

function retryFile(nonce: string): string {
  let seed = createHash("sha256").update(nonce).digest().readUInt32BE(0);
  const word = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return WORDS[seed % WORDS.length];
  };
  const paragraphs = [`# Retry run ${nonce}`];
  for (let n = 0; n < RETRY_PARAGRAPHS; n++) {
    const sentences = Array.from({ length: 4 }, () => {
      const words = Array.from({ length: 12 }, word).join(" ");
      return `${words[0].toUpperCase()}${words.slice(1)}.`;
    });
    paragraphs.push(`## Entry ${n + 1}\n\n${sentences.join(" ")}`);
  }
  return `${paragraphs.join("\n\n")}\n`;
}

function configScript(chunk: number): string {
  return `document.addEventListener("readystatechange", () => {
    if (document.readyState !== "interactive") return;
    const element = document.getElementById("app-config");
    if (!element) return;
    element.textContent = JSON.stringify({ ...JSON.parse(element.textContent), uploadChunkSize: ${chunk} });
  });`;
}

function title(step: LiveStep): string {
  switch (step.op) {
    case "create":
      return `New context creates ${step.path}`;
    case "rename":
      return `Rename renames ${step.path} to ${step.name}`;
    case "move":
      return `Move moves ${step.path} under ${step.parent}`;
  }
}

async function unready(url: string, step: LiveStep): Promise<string | undefined> {
  const parent = posix.dirname(step.path);
  const name = posix.basename(step.path);
  const at = (path: string) => resolve(url, path);
  switch (step.op) {
    case "create":
      if ((await at(parent)) === undefined) return `${parent} is missing`;
      if ((await at(step.path)) !== undefined) return `${step.path} already exists`;
      return undefined;
    case "rename":
      if ((await at(step.path)) === undefined) return `${step.path} is missing`;
      if ((await at(posix.join(parent, step.name))) !== undefined) {
        return `${posix.join(parent, step.name)} already exists`;
      }
      return undefined;
    case "move":
      if ((await at(step.path)) === undefined) return `${step.path} is missing`;
      if ((await at(step.parent)) === undefined) return `${step.parent} is missing`;
      if ((await at(`${step.parent}/${name}`)) !== undefined) {
        return `${step.parent}/${name} already exists`;
      }
      return undefined;
  }
}

function walk(url: string): void {
  const definition = definitionPath();
  const dataset = readDataset(definition);
  const steps = dataset.live_steps ?? [];
  const live = dataset.files.filter((file) => file.live);
  const runContext = covering(live.map((file) => afterSteps(file.contexts[0], steps)));
  assert.notEqual(runContext, "", `${definition}'s live files share a context below the root`);

  describe(`the demo walk against the Mikoshi at ${url}`, () => {
    let browser: Browser;
    let page: Page;
    let files: string;

    before(async () => {
      for (const step of steps) {
        const reason = await unready(url, step);
        if (reason) {
          throw new Error(
            `the live steps need a freshly loaded tree, and ${reason}: run dataset tree reset, then dataset tree load, each with ${definition}`,
          );
        }
      }
      files = await mkdtemp(join(tmpdir(), "live-"));
      browser = await launch();
      page = await openWith(browser, "about:blank", async (page) => {
        await page.cdp("Emulation.setDeviceMetricsOverride", {
          width: 1280,
          height: 720,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
        await page.cdp("Page.enable");
        await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: configScript(CHUNK) });
      });
    });
    after(async () => {
      await page?.close();
      await browser?.close();
      if (files) await rm(files, { recursive: true, force: true });
    });

    async function view(path: string): Promise<string> {
      const id = await contextAt(url, path);
      await page.goto(`${url}/contexts/${id}`);
      await mounted(page, "app-context");
      await until(page, `${ACTION("rename")}.hidden || !${ACTION("rename")}.disabled`);
      await until(
        page,
        `document.querySelector(${JSON.stringify(SIDE_PATH)})?.text === ${JSON.stringify(path)}`,
      );
      return id;
    }

    async function dialog(action: string): Promise<void> {
      await click(page, ACTION_BUTTON(action));
      await until(page, `document.querySelector("#context-${action}").open`);
    }

    async function fill(element: string, text: string): Promise<void> {
      await page.evaluate(`(() => { const field = ${element}; field.focus(); field.select(); })()`);
      await page.cdp("Input.insertText", { text });
    }

    async function submit(action: string): Promise<void> {
      await click(page, `#context-${action} button[type=submit]`);
      await until(
        page,
        `!document.querySelector("#context-${action}").open || document.querySelector("#context-${action} .context-problem").textContent !== ""`,
      );
      const problem: string = await page.evaluate(
        `document.querySelector("#context-${action}").open ? document.querySelector("#context-${action} .context-problem").textContent : ""`,
      );
      assert.equal(problem, "", `the ${action} dialog shows no refusal`);
    }

    async function shows(path: string): Promise<void> {
      await until(
        page,
        `document.querySelector(${JSON.stringify(SIDE_PATH)})?.text === ${JSON.stringify(path)}`,
      );
    }

    async function perform(step: LiveStep): Promise<string> {
      const name = posix.basename(step.path);
      switch (step.op) {
        case "create":
          await view(posix.dirname(step.path));
          await dialog("create");
          await fill(`document.querySelector("#context-create-name")`, name);
          await submit("create");
          await shows(step.path);
          return step.path;
        case "rename": {
          const renamed = posix.join(posix.dirname(step.path), step.name);
          await view(step.path);
          await dialog("rename");
          await fill(`document.querySelector("#context-rename-name")`, step.name);
          await submit("rename");
          await shows(renamed);
          return renamed;
        }
        case "move": {
          const moved = `${step.parent}/${name}`;
          await view(step.path);
          await dialog("move");
          const names = step.parent.split("/");
          for (const ancestor of names.slice(0, -1)) {
            await until(page, `${row(MOVE_TREE, ancestor)} !== undefined`);
            await clickAt(page, `${row(MOVE_TREE, ancestor)}.querySelector(".toggle")`);
          }
          await until(page, `${row(MOVE_TREE, names.at(-1) ?? "")} !== undefined`);
          await clickAt(page, `${row(MOVE_TREE, names.at(-1) ?? "")}.querySelector(".name")`);
          await until(
            page,
            `document.querySelector("#context-move .context-target sl-context-path").text === ${JSON.stringify(step.parent)}`,
          );
          await submit("move");
          await shows(moved);
          return moved;
        }
      }
    }

    for (const step of steps) {
      test(title(step), async () => {
        const path = await perform(step);
        assert.notEqual(await resolve(url, path), undefined, `the service has ${path}`);
      });
    }

    async function staged(file: DatasetFile): Promise<string> {
      const dir = join(files, file.id);
      await mkdir(dir);
      const path = join(dir, file.name);
      await copyFile(contentPath(file), path);
      return path;
    }

    async function openUpload(path: string): Promise<void> {
      await until(
        page,
        `document.querySelector(${JSON.stringify(SIDE_PATH)})?.text === ${JSON.stringify(path)}`,
      );
      await click(page, 'body > header [commandfor="upload"][command="show-modal"]');
      await until(page, `${UPLOAD}.open && ${UPLOAD_TARGET}.text === ${JSON.stringify(path)}`);
    }

    async function pick(path: string): Promise<void> {
      await until(page, `${DROPZONE} && !${DROPZONE}.disabled`);
      await page.evaluate(`${DROPZONE}.updateComplete`);
      const { result } = await page.cdp("Runtime.evaluate", {
        expression: `${DROPZONE}.shadowRoot.querySelector("input[type=file]")`,
      });
      await page.cdp("DOM.setFileInputFiles", { files: [path], objectId: result.objectId });
    }

    const upload = (name: string) =>
      `${DROPZONE}?.uploads?.find((upload) => upload.name === ${JSON.stringify(name)})`;

    async function placed(context: string, file: DatasetFile): Promise<Item> {
      await until(page, `${upload(file.name)}?.state === "done"`, 120_000);
      assert.deepEqual(
        await page.evaluate(
          `JSON.parse(sessionStorage.getItem(${JSON.stringify(QUEUE_KEY)}) ?? "[]")`,
        ),
        [],
      );
      const item = (await covered(url, context)).find(
        (item) => item.sha256 === file.sha256 && item.name === file.name,
      );
      assert.ok(item, `the context covers an item with ${file.name}'s SHA-256 and name`);
      return item;
    }

    async function interrupted(path: string, context: string, file: DatasetFile): Promise<void> {
      const { size } = await stat(path);
      assert.ok(size > 2 * CHUNK, `${file.name}, ${size} bytes, takes more than two appends`);
      let appends = 0;
      let held!: () => void;
      const holding = new Promise<void>((resolve) => (held = resolve));
      page.on("Fetch.requestPaused", ({ requestId, request }) => {
        if (request.method === "PATCH" && ++appends === 3) {
          held();
          return;
        }
        void page.cdp("Fetch.continueRequest", { requestId });
      });
      await page.cdp("Fetch.enable", {
        patterns: [{ urlPattern: `${url}/api/uploads/*`, requestStage: "Request" }],
      });
      await pick(path);
      await holding;
      await reload(page);
      await page.cdp("Fetch.disable");
      await mounted(page, "app-context");
      await openUpload(context);
      await until(page, `${upload(file.name)}?.state === "failed"`);
      assert.match(await page.evaluate(`${upload(file.name)}.message`), /^Waiting for its file/);
      const [kept] = await page.evaluate(
        `JSON.parse(sessionStorage.getItem(${JSON.stringify(QUEUE_KEY)}) ?? "[]")`,
      );
      const head = await fetch(kept.location, {
        method: "HEAD",
        headers: { "upload-draft-interop-version": "11" },
      });
      assert.equal(Number(head.headers.get("upload-offset")), 2 * CHUNK);
      await pick(path);
    }

    for (const file of live) {
      const path = afterSteps(file.contexts[0], steps);
      const how = file.id === INTERRUPTED ? ", interrupted by a reload and resumed" : "";
      test(`${file.name} uploads on ${path}'s view${how}`, async () => {
        const staging = await staged(file);
        const context = await view(path);
        assert.equal(
          await page.evaluate(
            `JSON.parse(document.getElementById("app-config").textContent).uploadChunkSize`,
          ),
          CHUNK,
        );
        await openUpload(path);
        if (file.id === INTERRUPTED) await interrupted(staging, path, file);
        else await pick(staging);
        await placed(context, file);
      });
    }

    const text = (element: string): Promise<string> =>
      page.evaluate(`${element}?.textContent ?? ""`);

    async function send(composer: string, message: string): Promise<void> {
      await until(page, `${composer} && !${composer}.disabled && !${composer}.busy`);
      await page.evaluate(`${composer}.updateComplete.then(() =>
        ${composer}.shadowRoot.querySelector("textarea").focus())`);
      await page.cdp("Input.insertText", { text: message });
      await until(page, `${composer}.value === ${JSON.stringify(message)}`);
      await press(page, "Enter");
    }

    async function answered(before: number): Promise<void> {
      await until(
        page,
        `${SESSION_COMPOSER}.busy === false && ${THREAD}?.items.slice(${before}).some((item) => item.role === "assistant")`,
        600_000,
      );
      assert.equal(await text(`${SESSION_VIEW}.querySelector(".session-problem")`), "");
      assert.equal(
        await text(`${SESSION_VIEW}.querySelector(".session-status")`),
        "",
        "the answer ended with done, neither stopped nor waiting on decisions",
      );
      assert.equal(
        await page.evaluate(`${THREAD}.shadowRoot.querySelectorAll('[aria-busy="true"]').length`),
        0,
        "nothing in the thread still streams",
      );
    }

    async function cited(context: string): Promise<void> {
      const occurrences: { item: string; href: string | null }[] = await page.evaluate(
        `[...(${CITATIONS}?.shadowRoot?.querySelectorAll("li.occurrence") ?? [])].map((occurrence) => ({
          item: occurrence.dataset.item,
          href: occurrence.querySelector("a")?.getAttribute("href") ?? null,
        }))`,
      );
      if (occurrences.length === 0) return;
      const ids = new Set((await covered(url, context)).map((item) => item.id));
      for (const { item, href } of occurrences) {
        assert.ok(ids.has(item), `the cited item ${item} is in the session's context`);
        assert.equal(href, `contexts/${context}/items/${item}`);
      }
    }

    test("a chat answer streams in the session view, saves from it as an analysis, and shows its origin in its item view", async () => {
      const context = await contextAt(url, runContext);
      await page.goto(`${url}/contexts/${context}/chat`);
      await mounted(page, "app-chat");
      await send(
        `${SESSIONS_VIEW}?.querySelector("sl-composer")`,
        "Without calling a tool or starting a sub-agent, answer in one word: are you ready?",
      );
      await mounted(page, "app-session");
      const path: string = await page.evaluate("location.pathname");
      const session = path.match(/\/chat\/([0-9a-f-]{36})$/)?.[1];
      assert.ok(session, `the session's view opened at ${path}`);
      await answered(0);

      const before: number = await page.evaluate(`${THREAD}.items.length`);
      await send(
        SESSION_COMPOSER,
        `Without starting a sub-agent, search this context for the files ${live.map((file) => file.name).join(" and ")}, and say in a sentence what each is, citing what you found.`,
      );
      await answered(before);

      const answers = `${SESSION_VIEW}.querySelector('.action-bar-actions > [data-action="answers"]')`;
      await until(page, `${answers}.ariaDisabled !== "true"`);
      await clickAt(page, answers);
      await until(page, `${SESSION_VIEW}.querySelector("dialog#session-answers").open`);
      const seqs: number[] = await page.evaluate(`${SAVES}.updateComplete.then(() =>
        [...${SAVES}.shadowRoot.querySelectorAll("li[data-seq]")].map((entry) => Number(entry.dataset.seq)))`);
      assert.ok(seqs.length > 0, "at least one answer turn can be saved");
      await cited(context);

      const seq = Math.max(...seqs);
      const entry = `${SAVES}.shadowRoot.querySelector('li[data-seq="${seq}"]')`;
      await page.evaluate(`${entry}.querySelector("input.name").focus()`);
      await page.cdp("Input.insertText", { text: "live-answer.md" });
      await until(page, `${entry}.querySelector("input.name").value === "live-answer.md"`);
      await clickAt(page, `${entry}.querySelector("button.save")`);
      await until(
        page,
        `${entry}?.querySelector(".saved a") || ${SESSION_VIEW}.querySelector(".session-dialog-problem").textContent !== ""`,
        30_000,
      );
      assert.equal(await text(`${SESSION_VIEW}.querySelector(".session-dialog-problem")`), "");
      assert.equal(await text(`${entry}.querySelector(".saved a")`), "live-answer.md");
      await clickAt(page, `${entry}.querySelector(".saved a")`);

      await mounted(page, "app-item");
      assert.match(
        await page.evaluate("location.pathname"),
        new RegExp(`/contexts/${context}/items/[0-9a-f-]{36}$`),
      );
      await until(
        page,
        `${ORIGIN}?.shadowRoot?.querySelector('[data-field="context"] dd a')?.textContent.trim() === ${JSON.stringify(runContext)}`,
      );
      const fields: Record<string, string> = await page.evaluate(
        `Object.fromEntries([...${ORIGIN}.shadowRoot.querySelectorAll(".field")].map(
          (field) => [field.dataset.field, field.querySelector("dd").textContent.replace(/\\s+/g, " ").trim()],
        ))`,
      );
      assert.ok(await page.evaluate(`${ORIGIN}.matches(":state(saved-answer)")`));
      assert.equal(fields.kind, "Saved answer");
      assert.equal(fields.session, session);
      assert.equal(fields.turn, String(seq));
      assert.equal(
        await text(`${ITEM_VIEW}.querySelector("h2.action-bar-name")`),
        "live-answer.md",
      );
    });

    async function uploadNew(context: string, name: string, content: string): Promise<Item> {
      const path = join(files, name);
      await writeFile(path, content);
      await openUpload(runContext);
      await pick(path);
      await until(page, `${upload(name)}?.state === "done"`, 120_000);
      const sha256 = createHash("sha256").update(content).digest("hex");
      const item = (await covered(url, context)).find(
        (item) => item.sha256 === sha256 && item.name === name,
      );
      assert.ok(item, `${runContext} covers the uploaded ${name}`);
      await press(page, "Escape");
      await until(page, `!${UPLOAD}.open`);
      return item;
    }

    test("an uploaded item deletes from its item view, and the context's list no longer holds it", async () => {
      const name = `delete-${randomUUID()}.md`;
      const context = await view(runContext);
      const item = await uploadNew(context, name, `# ${name}\n\nUploaded to be deleted.\n`);

      await page.goto(`${url}/contexts/${context}/items/${item.id}`);
      await mounted(page, "app-item");
      await until(page, `!document.querySelector(${JSON.stringify(DELETE_GLYPH)}).ariaDisabled`);
      await click(page, DELETE_GLYPH);
      await until(page, `${ITEM_DELETE}.matches(":modal")`);
      assert.equal(await text(`${ITEM_DELETE}.querySelector(".item-delete-name")`), name);
      assert.ok(
        await page.evaluate(`!${ITEM_DELETE}.querySelector(".item-delete-contexts").hidden`),
        "the dialog says the context loses the item",
      );
      await click(page, "dialog#item-delete button[type=submit]");
      await until(
        page,
        `!${ITEM_DELETE}.open || ${ITEM_DELETE}.querySelector(".context-problem").textContent !== ""`,
        30_000,
      );
      assert.equal(await text(`${ITEM_DELETE}.querySelector(".context-problem")`), "");
      await mounted(page, "app-context");
      await until(page, `${CONTEXT_LIST}?.state === "ready"`);
      assert.equal(await page.evaluate("location.pathname"), `/contexts/${context}`);
      const listed: string[] = await page.evaluate(`${CONTEXT_LIST}.items.map(({ id }) => id)`);
      assert.ok(!listed.includes(item.id), "the context's list no longer holds the item");
      assert.ok(
        !(await covered(url, context)).some(({ id }) => id === item.id),
        `${runContext} no longer covers the item`,
      );
      assert.equal((await fetch(`${url}/api/items/${item.id}`)).status, 404);
    });

    test("an upload's ingest outlives its Bunrei replica's kill, its retry shown in the signal-flow view", async (t) => {
      const off = await ingestOff(url);
      if (off) return t.skip(off);
      const unready = await bunreiUnready();
      if (unready) return t.skip(unready);

      const nonce = randomUUID();
      const name = `retry-${nonce}.md`;
      const context = await view(runContext);
      await press(page, "f");
      await mounted(page, "app-signals");
      const item = await uploadNew(context, name, retryFile(nonce));

      const stages = await browser.open("about:blank");
      t.after(() => stages.close());
      await stages.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
      await stages.goto(`${url}/contexts/${context}/items/${item.id}`);
      await openEvents(stages);
      await until(
        stages,
        `${PROCESSING}?.state === "active" && ${PROCESSING}?.attempt === 1`,
        600_000,
      );
      await killBunrei();
      await until(stages, `${PROCESSING}?.attempt === 2`, 300_000);
      const replica: string = await stages.evaluate(`${PROCESSING}.note`);
      await until(stages, `${INGESTED}?.state !== "pending"`, 900_000);
      assert.equal(
        await stages.evaluate(`${INGESTED}.state`),
        "complete",
        "the ingest ends Ingested",
      );
      assert.equal(await stages.evaluate(`${PROCESSING}.state`), "complete");

      const retry = `attempt 2 of ${name} on ${replica}`;
      await until(page, `${RETRIES}?.textContent.includes(${JSON.stringify(retry)})`, 30_000);
      await page.evaluate(`(() => {
        const select = ${JOBS};
        const option = [...select.options].find((option) => option.text.startsWith(${JSON.stringify(`${name} · `)}));
        select.value = option.value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
      await until(
        page,
        `${JOBS}.selectedOptions[0]?.text.startsWith(${JSON.stringify(`${name} · `)})`,
      );
      const job: string = await page.evaluate(`${JOBS}.value`);
      await clickAt(page, OPEN_EVENTS);
      await until(page, `${EVENTS}?.matches(":modal")`);
      const read: FeedEvent[] = await page.evaluate(
        `${EVENTS}.querySelector("sl-event-log").events`,
      );
      await press(page, "Escape");
      await until(page, `!${EVENTS}.open`);
      await page.evaluate(`${WATERFALL}.updateComplete`);
      const bars: Record<string, number> = await page.evaluate(
        `Object.fromEntries(${WATERFALL}.lanes.map((lane) => [lane.key, lane.spans?.length ?? 0]))`,
      );
      for (const lane of timedLanes(job, read)) {
        assert.ok(bars[lane] > 0, `the ${lane} lane has a bar: ${JSON.stringify(bars)}`);
      }
      assert.ok(
        bars[LANES.docproc] > 0 || bars[LANES.docinfer] > 0,
        `the docproc or docinfer lane has a bar: ${JSON.stringify(bars)}`,
      );
    });

    test("an ingest its Bunrei job's cancel ended retries from its item view and ends Ingested", async (t) => {
      const off = await ingestOff(url);
      if (off) return t.skip(off);
      const unready = await bunreiUnready();
      if (unready) return t.skip(unready);

      const nonce = randomUUID();
      const name = `cancel-${nonce}.md`;
      const context = await view(runContext);
      await press(page, "f");
      await mounted(page, "app-signals");
      const item = await uploadNew(context, name, retryFile(nonce));
      const named = `[...${JOBS}.options].find((option) => option.text.startsWith(${JSON.stringify(`${name} · `)}))`;
      await until(page, `${named} !== undefined`, 120_000);
      const job: string = await page.evaluate(`${named}.value`);

      await page.goto(`${url}/contexts/${context}/items/${item.id}`);
      await openEvents(page);
      await until(page, `${PROCESSING}?.state === "active"`, 600_000);
      await cancelJob(job);
      await until(page, `${INGEST_STATE} === "cancelled"`, 120_000);
      assert.equal(
        await page.evaluate(`${PROCESSING}.state`),
        "failed",
        "the cancel fails Processing",
      );
      assert.equal(await page.evaluate(`${INGESTED}.state`), "failed");
      assert.ok(
        await page.evaluate(`!${RETRY}.parentElement.hidden`),
        "Process again shows once it is stopped",
      );

      await clickAt(page, RETRY);
      await until(page, `["pending", "running"].includes(${INGEST_STATE})`, 30_000);
      assert.equal(await text(`${ITEM_VIEW}.querySelector(".item-reading-problem")`), "");
      await until(page, `${INGESTED}?.state !== "failed"`, 30_000);
      await until(page, `${JSON.stringify(ENDED)}.includes(${INGEST_STATE})`, 900_000);
      assert.equal(await page.evaluate(INGEST_STATE), "completed", "the retried ingest completes");
      assert.equal(await page.evaluate(`${INGESTED}.state`), "complete");
      assert.ok(
        await page.evaluate(`${RETRY}.parentElement.hidden`),
        "Process again goes once the ingest completes",
      );
    });
  });
}

const url = target();

if (url === undefined) {
  test("the demo walk against a running Mikoshi", { skip: "MIKOSHI_URL is unset" }, () => {});
} else {
  walk(url);
}
