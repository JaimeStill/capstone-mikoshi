// The live tier: the demo walk through the client a running Mikoshi serves, at the address
// MIKOSHI_URL names (support/mikoshi.ts), over the dataset's tree as `dataset tree load` leaves it.
// It skips when MIKOSHI_URL is unset. Through the side pane's actions, each found by its accessible
// name, it performs the dataset's live steps, each in its dialog; then it uploads each live file on
// the view of its context, at the path the context has after the steps, and checks the context
// covers an item of the file's SHA-256 and name, the one an earlier run created or a new one. The page's #app-config is given an uploadChunkSize below the Ghost
// Tape's size by a script the DevTools Protocol adds to each new document, which rewrites the
// element once the document is parsed, before the app's modules run. The Ghost Tape's third append
// is held by the protocol's request interception while the page reloads, so the server holds its
// first two; the view then lists it as waiting for its file, and the same file picked again
// finishes it. Last, it saves a chat answer in the context covering the uploads as an analysis
// through the API and opens the analysis's item view, which shows its origin.

import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { QUEUE_KEY } from "../../src/sdk/upload-queue.ts";
import { click, clickAt, mounted, openWith, reload } from "../browser/support/app.ts";
import { afterSteps, cachePath, definitionPath, readDataset } from "./support/dataset.ts";
import type { DatasetFile, LiveStep } from "./support/dataset.ts";
import { ask, call, contextAt, covered, resolve, target } from "./support/mikoshi.ts";
import type { Item } from "./support/mikoshi.ts";

const CHUNK = 1024 * 1024;

const INTERRUPTED = "ghost-tape-no-10";

const NAMES: Record<string, string> = {
  create: "New context",
  rename: "Rename",
  move: "Move",
  delete: "Delete",
};
const ACTION_BUTTON = (action: string) =>
  `sl-drawer .context-actions button[aria-label="${NAMES[action] ?? action}"]`;
const ACTION = (action: string) =>
  `document.querySelector(${JSON.stringify(ACTION_BUTTON(action))})`;
const SIDE_PATH = "sl-drawer .context-selected sl-context-path";
const MOVE_TREE = `document.querySelector("#context-move sl-context-tree").shadowRoot`;
const ROWS = (tree: string) => `[...${tree}.querySelectorAll('[role="treeitem"]')]`;
const NAME = (row: string) => `${row}.querySelector(":scope > .row .name").textContent`;
const row = (tree: string, name: string) =>
  `${ROWS(tree)}.find((row) => ${NAME("row")} === ${JSON.stringify(name)})`;

const VIEW = `document.querySelector("main > app-context")`;
const DROPZONE = `${VIEW}?.querySelector("sl-upload-dropzone")`;
const ITEM_VIEW = `document.querySelector("main > app-item")`;
const ORIGIN = `${ITEM_VIEW}?.querySelector("sl-analysis-origin")`;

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
  const dataset = readDataset(definitionPath());
  const steps = dataset.live_steps;
  const live = dataset.files.filter((file) => file.live);

  describe(`the demo walk against the Mikoshi at ${url}`, () => {
    let browser: Browser;
    let page: Page;
    let files: string;

    before(async () => {
      for (const step of steps) {
        const reason = await unready(url, step);
        if (reason) {
          throw new Error(
            `the live steps need a freshly loaded tree, and ${reason}: run dataset tree reset, then dataset tree load`,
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
      await copyFile(join(cachePath(), file.sha256), path);
      return path;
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

    async function interrupted(path: string, file: DatasetFile): Promise<void> {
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

    const contextsOfUploads: string[] = [];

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
        if (file.id === INTERRUPTED) await interrupted(staging, file);
        else await pick(staging);
        await placed(context, file);
        contextsOfUploads.push(path);
      });
    }

    test("a chat answer saved as an analysis shows its origin in its item view", async () => {
      const covering = contextsOfUploads.reduce((common, path) => {
        const names = path.split("/");
        const shared = common.split("/");
        let n = 0;
        while (n < shared.length && shared[n] === names[n]) n++;
        return shared.slice(0, n).join("/");
      });
      assert.notEqual(covering, "", "the uploads share a context below the root");
      const context = await contextAt(url, covering);
      const session = await call<{ id: string }>(url, "POST", `contexts/${context}/sessions`);
      const events = await ask(
        url,
        context,
        session.id,
        `Without starting a sub-agent, list the files ${live.map((file) => file.name).join(" and ")} in this context, and say in a sentence what each is.`,
      );
      const last = events.at(-1);
      assert.equal(last?.event, "done", `the answer ended with ${JSON.stringify(last)}`);
      assert.ok(events.some((event) => event.event === "turn_committed"));
      const read = await call<{ turns: { seq: number }[] }>(
        url,
        "GET",
        `contexts/${context}/sessions/${session.id}`,
      );
      const seq = Math.max(...read.turns.map((turn) => turn.seq));
      const analysis = await call<Item>(
        url,
        "POST",
        `contexts/${context}/sessions/${session.id}/analyses`,
        { seq, name: "live-answer.md" },
      );
      assert.equal(analysis.type, "analysis");

      await page.goto(`${url}/contexts/${context}/items/${analysis.id}`);
      await mounted(page, "app-item");
      await until(
        page,
        `${ORIGIN}?.shadowRoot?.querySelector('[data-field="context"] dd a')?.textContent.trim() === ${JSON.stringify(covering)}`,
      );
      const fields: Record<string, string> = await page.evaluate(
        `Object.fromEntries([...${ORIGIN}.shadowRoot.querySelectorAll(".field")].map(
          (field) => [field.dataset.field, field.querySelector("dd").textContent.replace(/\\s+/g, " ").trim()],
        ))`,
      );
      assert.ok(await page.evaluate(`${ORIGIN}.matches(":state(saved-answer)")`));
      assert.equal(fields.kind, "Saved answer");
      assert.equal(fields.session, session.id);
      assert.equal(fields.turn, String(seq));
      assert.equal(
        await page.evaluate(`${ITEM_VIEW}.querySelector("h2.item-name").textContent`),
        "live-answer.md",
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
