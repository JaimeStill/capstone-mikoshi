// The live tier: the demo walk through the client a running Mikoshi serves, at the address
// MIKOSHI_URL names (support/mikoshi.ts), over the dataset's tree as `dataset tree load` leaves it.
// It skips when MIKOSHI_URL is unset. Through the side pane's actions, each found by its accessible
// name, it performs the dataset's live steps, each in its dialog; then it uploads each live file
// from the header's Upload dialog, opened on the view of its context, at the path the context has
// after the steps, its target that context, and checks the context covers an item of the file's
// SHA-256 and name, the one an earlier run created or a new one. The page's #app-config is given
// an uploadChunkSize below the Ghost Tape's size by a script the DevTools Protocol adds to each new
// document, which rewrites the element once the document is parsed, before the app's modules run.
// The Ghost Tape's third append is held by the protocol's request interception while the page
// reloads, so the server holds its first two; the dialog, opened again, then lists it as waiting
// for its file, and the same file picked again finishes it. Last, in the chat
// sessions view of the context covering the uploads, Enter in the composer sends a short message
// that starts a session, and in the session's view its answer streams to its end with `done`: the
// composer no longer busy, no status, no problem. Then Enter in the session view's composer sends
// the question about the uploads, and its answer streams to its end the same way. A live answer's
// words are the model's, so the walk checks structure: at least one answer turn offered to save,
// and each citation, when there are any, an item the context covers linked under it. It saves the
// last answer turn from the Answers dialog under a name it gives, follows its link to the
// analysis's item view, and checks the heading is that name and the origin a saved answer of that
// session and turn.

import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { QUEUE_KEY } from "../../src/sdk/upload-queue.ts";
import { click, clickAt, mounted, openWith, press, reload } from "../browser/support/app.ts";
import { afterSteps, cachePath, definitionPath, readDataset } from "./support/dataset.ts";
import type { DatasetFile, LiveStep } from "./support/dataset.ts";
import { contextAt, covered, resolve, target } from "./support/mikoshi.ts";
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
        await openUpload(path);
        if (file.id === INTERRUPTED) await interrupted(staging, path, file);
        else await pick(staging);
        await placed(context, file);
        contextsOfUploads.push(path);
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
      const covering = contextsOfUploads.reduce((common, path) => {
        const names = path.split("/");
        const shared = common.split("/");
        let n = 0;
        while (n < shared.length && shared[n] === names[n]) n++;
        return shared.slice(0, n).join("/");
      });
      assert.notEqual(covering, "", "the uploads share a context below the root");
      const context = await contextAt(url, covering);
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

      const answers = `${SESSION_VIEW}.querySelector('[commandfor="session-answers"]')`;
      await until(page, `!${answers}.hidden`);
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
        `${ORIGIN}?.shadowRoot?.querySelector('[data-field="context"] dd a')?.textContent.trim() === ${JSON.stringify(covering)}`,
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
      assert.equal(await text(`${ITEM_VIEW}.querySelector("h2.item-name")`), "live-answer.md");
    });
  });
}

const url = target();

if (url === undefined) {
  test("the demo walk against a running Mikoshi", { skip: "MIKOSHI_URL is unset" }, () => {});
} else {
  walk(url);
}
