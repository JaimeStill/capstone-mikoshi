// A context's view holds sl-upload-dropzone. A file picked on an explicit context's view is
// created and sent through web-app-sdk's uploader against the fixture API's uploads, in appends of
// the config's uploadChunkSize, its progress showing, then placed in the context, and the list
// reads it; a cancel aborts it and deletes it on the server. A query context's dropzone is
// disabled and says why. Each unfinished upload is kept in sessionStorage: after a reload the
// dropzone lists it as waiting for its file, the same file picked again resumes it from the
// server's offset, and a different file of the same name and size fails with the server's
// problem; an upload stored as completed but not placed is placed when the view mounts. A file
// whose content and name match a file item already placed in the context is done, not failed, and
// the status line under the dropzone says "<name> is already in this context"; the same file in
// another context is placed there. Each case
// serves the build with fixtures of its own and picks small temp files through the DevTools
// Protocol's DOM.setFileInputFiles on the dropzone's input.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { QUEUE_KEY } from "../../src/sdk/upload-queue.ts";
import type { PendingUpload } from "../../src/sdk/upload-queue.ts";
import { CONTEXTS, DIGEST_MISMATCH, ITEMS } from "./support/api.ts";
import { clickAt, mounted, openWith, reload } from "./support/app.ts";
import { CONFIG, serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

let browser: Browser;
let files: string;

before(async () => {
  browser = await launch();
  files = await mkdtemp(join(tmpdir(), "uploads-"));
});
after(async () => {
  await browser?.close();
  if (files) await rm(files, { recursive: true, force: true });
});

const CHUNK = 1024;

type Context = { after(fn: () => Promise<void>): void };

async function serve(appendDelay: number, t: Context): Promise<Served> {
  const app = await serveBuild({
    config: { ...CONFIG, uploadChunkSize: CHUNK },
    fixture: { appendDelay },
  });
  t.after(() => app.stop());
  return app;
}

async function open(app: Served, path: string, t: Context): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, "app-context");
  return page;
}

let made = 0;

async function file(name: string, size: number, fill: string): Promise<string> {
  const dir = join(files, String(++made));
  await mkdir(dir);
  const path = join(dir, name);
  await writeFile(path, fill.repeat(Math.ceil(size / fill.length)).slice(0, size));
  return path;
}

const VIEW = `document.querySelector("main > app-context")`;
const DROPZONE = `${VIEW}?.querySelector("sl-upload-dropzone")`;
const STATUS = `${VIEW}?.querySelector(".upload-status")`;
const LIST = `${VIEW}?.querySelector("sl-document-list")`;

interface Row {
  id: string;
  name: string;
  size: number;
  sent: number;
  state: string;
  message?: string;
}

const rows = (page: Page): Promise<Row[]> => page.evaluate(`[...(${DROPZONE}?.uploads ?? [])]`);

const rowText = (page: Page, index = 0): Promise<string> =>
  page.evaluate(
    `${DROPZONE}.updateComplete.then(() => ${DROPZONE}.shadowRoot.querySelectorAll("li.upload")[${index}]?.textContent.replace(/\\s+/g, " ").trim() ?? "")`,
  );

const stored = (page: Page): Promise<PendingUpload[]> =>
  page.evaluate(`JSON.parse(sessionStorage.getItem(${JSON.stringify(QUEUE_KEY)}) ?? "[]")`);

async function pick(page: Page, path: string): Promise<void> {
  await until(page, `${DROPZONE} && !${DROPZONE}.disabled`);
  await page.evaluate(`${DROPZONE}.updateComplete`);
  const { result } = await page.cdp("Runtime.evaluate", {
    expression: `${DROPZONE}.shadowRoot.querySelector("input[type=file]")`,
  });
  await page.cdp("DOM.setFileInputFiles", { files: [path], objectId: result.objectId });
}

const listed = (page: Page): Promise<string[]> =>
  page.evaluate(`${LIST}.updateComplete.then(() => (${LIST}.items ?? []).map(({ name }) => name))`);

async function listShows(page: Page, name: string): Promise<void> {
  await until(
    page,
    `${LIST}?.getAttribute("state") === "ready" && ${LIST}.items.some((item) => item.name === ${JSON.stringify(name)})`,
  );
}

const TOUR = CONTEXTS.tour.id;

test("a file picked on an explicit context's view uploads with its progress, is placed, and the list shows it", async (t) => {
  const app = await serve(40, t);
  const page = await open(app, `contexts/${TOUR}`, t);
  const size = 8 * CHUNK;
  const path = await file("brief.txt", size, "field brief ");
  await pick(page, path);
  await until(page, `${DROPZONE}.uploads.some((u) => u.state === "uploading" && u.sent > 0)`);
  const midway = await rows(page);
  assert.equal(midway.length, 1);
  assert.equal(midway[0].name, "brief.txt");
  assert.equal(midway[0].size, size);
  assert.ok(midway[0].sent > 0 && midway[0].sent < size, `sent ${midway[0].sent} of ${size}`);
  const progress: { value: number; max: number } = await page.evaluate(
    `${DROPZONE}.updateComplete.then(() => {
      const bar = ${DROPZONE}.shadowRoot.querySelector("li.upload.uploading progress");
      return { value: bar.value, max: bar.max };
    })`,
  );
  assert.equal(progress.max, size);
  assert.ok(progress.value > 0, "the progress bar shows the bytes sent");
  const [kept] = await stored(page);
  assert.equal(kept.name, "brief.txt");
  assert.equal(kept.size, size);
  assert.equal(kept.context, TOUR);
  assert.match(kept.location, new RegExp(`^${app.origin}/api/uploads/[0-9a-f-]{36}$`));
  await until(page, `${DROPZONE}.uploads[0]?.state === "done"`);
  await listShows(page, "brief.txt");
  assert.deepEqual(await listed(page), ["brief.txt"]);
  assert.match(await rowText(page), /brief\.txt.*Done/);
  assert.deepEqual(await stored(page), []);
});

test("cancelling an upload stops it, deletes it on the server, and places nothing", async (t) => {
  const app = await serve(200, t);
  const page = await open(app, `contexts/${TOUR}`, t);
  await pick(page, await file("cancelled.txt", 8 * CHUNK, "cancel me "));
  await until(page, `${DROPZONE}.uploads.some((u) => u.state === "uploading" && u.sent > 0)`);
  const [{ location }] = await stored(page);
  await clickAt(
    page,
    `${DROPZONE}.shadowRoot.querySelector('button[aria-label="Cancel cancelled.txt"]')`,
  );
  await until(page, `${DROPZONE}.uploads[0]?.state === "cancelled"`);
  assert.match(await rowText(page), /cancelled\.txt.*Cancelled/);
  assert.deepEqual(await stored(page), []);
  await until(page, `${LIST}?.getAttribute("state") === "ready"`);
  assert.deepEqual(await listed(page), []);
  const head = async () =>
    (await fetch(location, { method: "HEAD", headers: { "upload-draft-interop-version": "11" } }))
      .status;
  for (let tries = 0; (await head()) !== 404 && tries < 40; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(await head(), 404, "the server no longer has the upload");
});

test("a query context's dropzone is disabled and says why", async (t) => {
  const app = await serve(0, t);
  const page = await open(app, `contexts/${CONTEXTS.audio.id}`, t);
  await until(page, `${VIEW}.querySelector(".upload-note")?.hidden === false`);
  const shown: { disabled: boolean; picker: boolean; note: string } = await page.evaluate(
    `${DROPZONE}.updateComplete.then(() => ({
      disabled: ${DROPZONE}.disabled,
      picker: ${DROPZONE}.shadowRoot.querySelector("button.pick").disabled,
      note: ${VIEW}.querySelector(".upload-note").textContent,
    }))`,
  );
  assert.deepEqual(shown, {
    disabled: true,
    picker: true,
    note: "A query context's items are what its filter selects, so no file is uploaded into it.",
  });
});

test("an explicit context's dropzone takes files and says nothing of refusing them", async (t) => {
  const app = await serve(0, t);
  const page = await open(app, `contexts/${CONTEXTS.share.id}`, t);
  await until(page, `${DROPZONE} && !${DROPZONE}.disabled`);
  assert.equal(await page.evaluate(`${VIEW}.querySelector(".upload-note").hidden`), true);
});

async function interrupted(t: Context, name: string, size: number) {
  const app = await serve(100, t);
  const page = await open(app, `contexts/${TOUR}`, t);
  const path = await file(name, size, "ghost tape ");
  await pick(page, path);
  await until(page, `${DROPZONE}.uploads.some((u) => u.sent >= ${2 * CHUNK})`);
  await reload(page);
  await mounted(page, "app-context");
  await until(page, `${DROPZONE}?.uploads[0]?.state === "failed"`);
  const [upload] = await stored(page);
  const head = await fetch(upload.location, {
    method: "HEAD",
    headers: { "upload-draft-interop-version": "11" },
  });
  const offset = Number(head.headers.get("upload-offset"));
  return { app, page, path, offset };
}

test("after a reload an unfinished upload waits for its file, and the same file resumes it from the server's offset", async (t) => {
  const size = 16 * CHUNK;
  const { page, path, offset } = await interrupted(t, "tape.txt", size);
  assert.ok(offset > 0 && offset < size, `the server holds ${offset} of ${size} bytes`);
  const [waiting] = await rows(page);
  assert.deepEqual(
    { name: waiting.name, size: waiting.size, state: waiting.state },
    { name: "tape.txt", size, state: "failed" },
  );
  assert.match(await rowText(page), /tape\.txt.*Waiting for its file: drop or choose it again/);
  await pick(page, path);
  await until(page, `${DROPZONE}.uploads[0]?.state === "uploading"`);
  await until(page, `${DROPZONE}.uploads[0]?.state === "done"`);
  assert.equal((await rows(page)).length, 1);
  await listShows(page, "tape.txt");
  assert.deepEqual(await stored(page), []);
});

test("after a reload a different file of the same name and size fails with the server's problem", async (t) => {
  const size = 16 * CHUNK;
  const { page } = await interrupted(t, "tape.txt", size);
  await pick(page, await file("tape.txt", size, "another one "));
  await until(
    page,
    `${DROPZONE}.uploads[0]?.state === "failed" && ${DROPZONE}.uploads[0].message !== ${JSON.stringify("Waiting for its file: drop or choose it again to resume.")}`,
  );
  const [failed] = await rows(page);
  assert.equal(failed.message, `Bad Request: ${DIGEST_MISMATCH}`);
  assert.match(await rowText(page), new RegExp(`tape\\.txt.*Failed.*${DIGEST_MISMATCH}`));
  assert.deepEqual(await stored(page), []);
  await until(page, `${LIST}?.getAttribute("state") === "ready"`);
  assert.deepEqual(await listed(page), []);
});

test("an upload that completed but wasn't placed is placed when the view mounts", async (t) => {
  const app = await serve(0, t);
  const page = await open(app, `contexts/${TOUR}`, t);
  await until(page, `${LIST}?.getAttribute("state") === "ready"`);
  assert.deepEqual(await listed(page), []);
  const { item } = ITEMS.plan;
  const completed: PendingUpload = {
    id: "completed-before-reload",
    location: `${app.origin}/api/uploads/0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f`,
    name: item.name,
    size: item.size,
    context: TOUR,
    item: item.id,
  };
  await page.evaluate(
    `sessionStorage.setItem(${JSON.stringify(QUEUE_KEY)}, ${JSON.stringify(JSON.stringify([completed]))})`,
  );
  await reload(page);
  await mounted(page, "app-context");
  await listShows(page, item.name);
  await until(page, `${DROPZONE}.uploads[0]?.state === "done"`);
  assert.deepEqual(await stored(page), []);
});

test("the same file uploaded twice into one context is listed once, its second row done and the status line saying it is already there", async (t) => {
  const app = await serve(0, t);
  const page = await open(app, `contexts/${TOUR}`, t);
  await pick(page, await file("twice.txt", 2 * CHUNK, "the same notes "));
  await until(page, `${DROPZONE}.uploads[0]?.state === "done"`);
  await listShows(page, "twice.txt");
  await pick(page, await file("twice.txt", 2 * CHUNK, "the same notes "));
  await until(page, `${STATUS}?.textContent === "twice.txt is already in this context"`);
  assert.equal(await page.evaluate(`${STATUS}.getAttribute("role")`), "status");
  assert.equal(await page.evaluate(`${DROPZONE}.uploads[1].state`), "done");
  assert.match(await rowText(page, 0), /twice\.txt.*Done/);
  assert.match(await rowText(page, 1), /twice\.txt.*Done/);
  assert.doesNotMatch(await rowText(page, 1), /Failed/);
  assert.deepEqual(await stored(page), []);
  await until(page, `${LIST}?.getAttribute("state") === "ready"`);
  assert.deepEqual(await listed(page), ["twice.txt"]);
});

test("the same file uploaded into a second context is placed there", async (t) => {
  const app = await serve(0, t);
  const tour = await open(app, `contexts/${TOUR}`, t);
  await pick(tour, await file("shared.txt", 2 * CHUNK, "shared notes "));
  await until(tour, `${DROPZONE}.uploads[0]?.state === "done"`);
  const views = await open(app, `contexts/${CONTEXTS.views.id}`, t);
  await pick(views, await file("shared.txt", 2 * CHUNK, "shared notes "));
  await until(views, `${DROPZONE}.uploads[0]?.state === "done"`);
  assert.match(await rowText(views), /shared\.txt.*Done/);
  await listShows(views, "shared.txt");
});
