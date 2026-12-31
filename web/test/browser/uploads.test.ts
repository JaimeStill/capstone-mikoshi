// The header's Upload button opens the Upload dialog, which holds sl-upload-dropzone. The dropzone
// stands first, then the target, and the tree under it. The target is the context of the view it
// is opened from, from the start, also before its path is read, or the root from a query context's
// view, and a context picked in the dialog's own tree, which offers no query context, becomes the
// target. The dropzone takes files only while the target's path shows, says why it can't be read
// or that the context is gone, and a file goes into the target that showed as it was put in. As
// the dialog opens, focus lands on the tree's row of the target. A file picked into an explicit
// context is created and sent through web-app-sdk's uploader against the fixture API's uploads, in
// appends of the config's uploadChunkSize, its progress showing, then placed in the target, and
// the target's list reads it, the dialog open or closed; a cancel aborts it and deletes it on the
// server. Each unfinished upload is kept in sessionStorage: after a reload the dialog lists it as
// waiting for its file, the same file picked again resumes it from the server's offset, and a
// different file of the same name and size fails with the server's problem; an upload stored as
// completed but not placed is placed when the view mounts. A file whose content and name match a
// file item already placed in the context is done, not failed, and the status line under the
// dropzone says "<name> is already in this context"; the same file in another context is placed
// there. A file the browser gives no type, such as a .one, uploads with no Content-Type, is kept
// as application/octet-stream, and is placed. At 390px and 1280px nothing in the dialog scrolls
// sideways, and given more uploads than its body holds, the body scrolls while the header stays.
// An upload that fails stands first in its context's list, by what was sent and why, in no other
// context's: Try again goes on with it, once however often it is pressed, and after a reload asks
// for its file, taking no other; Leave it out forgets it and deletes what was sent of that upload
// alone, and never a file that arrived. As one comes it moves no row that is pointed at, focused,
// or scrolled to. Each case serves the build with fixtures of its own and picks small temp files
// through the DevTools Protocol's DOM.setFileInputFiles on the dropzone's input.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { QUEUE_KEY } from "../../src/sdk/upload-queue.ts";
import type { PendingUpload } from "../../src/sdk/upload-queue.ts";
import {
  ASKS,
  CUT_OFF,
  DISCONNECTED,
  PLACING_LASTS,
  TARGET_GONE,
  otherFile,
} from "../../src/uploads.ts";
import { CONTEXTS, DIGEST_MISMATCH, ITEMS, problem } from "./support/api.ts";
import type { Filing, Placed } from "./support/api.ts";
import { openIn, settled } from "./support/arranged.ts";
import { click, clickAt, mounted, openWith, press, reload, TREE_SHOWN } from "./support/app.ts";
import { CONFIG, serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";
import {
  FAILED_ROWS,
  FILE_ROWS,
  LISTED,
  PAGER_PARTS,
  failedAct,
  shownFailed,
  shownFiles,
} from "./support/files.ts";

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

async function open(app: Served, path: string, t: Context, width = 1280): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, "app-context");
  await until(page, TREE_SHOWN);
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

const DIALOG = `document.querySelector("dialog#upload")`;
const DROPZONE = `${DIALOG}.querySelector("sl-upload-dropzone")`;
const STATUS = `${DIALOG}.querySelector(".upload-status")`;
const NOTE = `${DIALOG}.querySelector(".upload-note")`;
const TARGET = `${DIALOG}.querySelector(".upload-target sl-context-path")`;
const TREE_HOST = `${DIALOG}.querySelector("sl-context-tree")`;
const TREE = `${TREE_HOST}.shadowRoot`;

const ROWS = `[...${TREE}.querySelectorAll('[role="treeitem"]')]`;
const NAME = (row: string) => `${row}.querySelector(":scope > .row .name").textContent`;
const row = (name: string) => `${ROWS}.find((row) => ${NAME("row")} === ${JSON.stringify(name)})`;

async function showing(page: Page, names: string[]): Promise<void> {
  await until(
    page,
    `JSON.stringify(${ROWS}.map((row) => ${NAME("row")})) === ${JSON.stringify(JSON.stringify(names))}`,
  );
}

async function openUpload(page: Page, target: string): Promise<void> {
  await click(page, 'body > header [commandfor="upload"][command="show-modal"]');
  await until(page, `${DIALOG}.open`);
  await until(page, `${TARGET}.text === ${JSON.stringify(target)}`);
}

async function pickIn(page: Page, element: string, paths: string[]): Promise<void> {
  const { result } = await page.cdp("Runtime.evaluate", { expression: element });
  await page.cdp("DOM.setFileInputFiles", { files: paths, objectId: result.objectId });
}

async function pick(page: Page, ...paths: string[]): Promise<void> {
  await until(page, `${DIALOG}.open && !${DROPZONE}.disabled`);
  await page.evaluate(`${DROPZONE}.updateComplete`);
  await pickIn(page, `${DROPZONE}.shadowRoot.querySelector("input[type=file]")`, paths);
}

interface Row {
  id: string;
  name: string;
  size: number;
  sent: number;
  state: string;
  message?: string;
}

const rows = (page: Page): Promise<Row[]> => page.evaluate(`[...(${DROPZONE}.uploads ?? [])]`);

const rowText = (page: Page, index = 0): Promise<string> =>
  page.evaluate(
    `${DROPZONE}.updateComplete.then(() => ${DROPZONE}.shadowRoot.querySelectorAll("li.upload")[${index}]?.textContent.replace(/\\s+/g, " ").trim() ?? "")`,
  );

type StoredUpload = PendingUpload & Required<Pick<PendingUpload, "location">>;

const stored = (page: Page): Promise<StoredUpload[]> =>
  page.evaluate(`JSON.parse(sessionStorage.getItem(${JSON.stringify(QUEUE_KEY)}) ?? "[]")`);

const listed = async (page: Page): Promise<string[]> =>
  (await shownFiles(page)).map(({ name }) => name);

async function listShows(page: Page, name: string): Promise<void> {
  await until(
    page,
    `${FILE_ROWS}.some((row) => row.querySelector(".row-name").textContent === ${JSON.stringify(name)})`,
  );
}

const TOUR = CONTEXTS.tour.id;

interface ServedItem {
  name: string;
  media_type: string;
  contexts: string[];
}

async function servedItem(
  app: Served,
  context: string,
  name: string,
): Promise<ServedItem | undefined> {
  const response = await fetch(`${app.origin}/api/contexts/${context}/items?size=100`);
  const page = (await response.json()) as { items: ServedItem[] };
  return page.items.find((item) => item.name === name);
}

async function placedIn(app: Served, context: string, name: string): Promise<string[] | undefined> {
  return (await servedItem(app, context, name))?.contexts;
}

test("a file picked in the Upload dialog on an explicit context's view uploads into it with its progress, is placed, and the list shows it", async (t) => {
  const app = await serve(40, t);
  const page = await open(app, `contexts/${TOUR}`, t);
  await openUpload(page, "tour");
  const size = 8 * CHUNK;
  await pick(page, await file("brief.txt", size, "field brief "));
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

test("a file uploads on a page served by plain HTTP from another machine, where a browser has no crypto.randomUUID", async (t) => {
  const app = await serve(0, t);
  const page = await open(app, `contexts/${TOUR}`, t);
  assert.equal(
    await page.evaluate(`delete Crypto.prototype.randomUUID && typeof crypto.randomUUID`),
    "undefined",
  );
  await openUpload(page, "tour");
  await pick(page, await file("brief.txt", CHUNK, "field brief "));
  await until(page, `${DROPZONE}.uploads[0]?.state === "done"`);
  await listShows(page, "brief.txt");
});

test("closed mid-upload, the dialog leaves the upload running: it is placed, the list shows it, and the dialog lists it done", async (t) => {
  const app = await serve(100, t);
  const page = await open(app, `contexts/${TOUR}`, t);
  await openUpload(page, "tour");
  await pick(page, await file("closed.txt", 8 * CHUNK, "left running "));
  await until(page, `${DROPZONE}.uploads.some((u) => u.state === "uploading" && u.sent > 0)`);
  await press(page, "Escape");
  await until(page, `!${DIALOG}.open`);
  assert.equal(await page.evaluate(`${DROPZONE}.uploads[0].state`), "uploading");
  await listShows(page, "closed.txt");
  assert.deepEqual(await stored(page), []);
  await openUpload(page, "tour");
  assert.match(await rowText(page), /closed\.txt.*Done/);
});

test("cancelling an upload stops it, deletes it on the server, and places nothing", async (t) => {
  const app = await serve(200, t);
  const page = await open(app, `contexts/${TOUR}`, t);
  await openUpload(page, "tour");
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
  await until(page, LISTED);
  assert.deepEqual(await listed(page), []);
  const head = async () =>
    (await fetch(location, { method: "HEAD", headers: { "upload-draft-interop-version": "11" } }))
      .status;
  for (let tries = 0; (await head()) !== 404 && tries < 40; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(await head(), 404, "the server no longer has the upload");
});

test("from a query context's view the dialog's target is the root, which takes files", async (t) => {
  const app = await serve(0, t);
  const page = await open(app, `contexts/${CONTEXTS.audio.id}`, t);
  await openUpload(page, "root");
  assert.equal(await page.evaluate(`${TREE_HOST}.selected`), CONTEXTS.root.id);
  await pick(page, await file("rooted.txt", 2 * CHUNK, "at the root "));
  await until(page, `${DROPZONE}.uploads[0]?.state === "done"`);
  assert.equal(await page.evaluate(`${NOTE}.hidden`), true);
  assert.deepEqual(await placedIn(app, CONTEXTS.root.id, "rooted.txt"), [CONTEXTS.root.id]);
});

test("a context picked in the dialog's tree becomes the target, and the file is placed there", async (t) => {
  const app = await serve(0, t);
  const page = await open(app, "", t);
  await openUpload(page, "root");
  await showing(page, ["root", "share", "tour", "More"]);
  await clickAt(page, `${row("share")}.querySelector(".toggle")`);
  await showing(page, ["root", "share", "intelligence", "psyops", "tour", "More"]);
  await clickAt(page, `${row("psyops")}.querySelector(".name")`);
  await until(page, `${TARGET}.text === "share/psyops"`);
  assert.equal(await page.evaluate(`${TREE_HOST}.selected`), CONTEXTS.psyops.id);
  await pick(page, await file("moved.txt", 2 * CHUNK, "picked target "));
  await until(page, `${DROPZONE}.uploads[0]?.state === "done"`);
  assert.deepEqual(await placedIn(app, CONTEXTS.psyops.id, "moved.txt"), [CONTEXTS.psyops.id]);
});

const focusedRow = (page: Page): Promise<string | null> =>
  page.evaluate(`(() => {
    if (document.activeElement !== ${TREE_HOST}) return null;
    const row = ${TREE}.activeElement;
    return row ? ${NAME("row")} : null;
  })()`);

test("the dialog opens on the tree's row of its target, never on Close, whether the row shows at once or once read", async (t) => {
  const app = await serve(0, t);
  const cases = [
    {
      path: `contexts/${CONTEXTS.intelligence.id}`,
      target: "share/intelligence",
      row: "intelligence",
    },
    { path: `contexts/${CONTEXTS.audio.id}`, target: "root", row: "root" },
  ];
  for (const { path, target, row: name } of cases) {
    const page = await open(app, path, t);
    await openUpload(page, target);
    await until(page, `document.activeElement === ${TREE_HOST}`);
    await until(
      page,
      `${TREE}.activeElement && ${NAME(`${TREE}.activeElement`)} === ${JSON.stringify(name)}`,
    );
    assert.equal(await focusedRow(page), name, `${target}'s dialog focuses its row`);
    await press(page, "Escape");
    await until(page, `!${DIALOG}.open`);
    await openUpload(page, target);
    await until(
      page,
      `${TREE}.activeElement && ${NAME(`${TREE}.activeElement`)} === ${JSON.stringify(name)}`,
    );
    assert.equal(await focusedRow(page), name, `${target}'s dialog focuses its row again`);
  }
});

test("the dialog's tree offers no query context, and a More that brings none gives the focus to the last row", async (t) => {
  const beneath = ["alpha", "beta", "zeta"].map((name, at) => ({
    ...(name === "zeta" ? CONTEXTS.audio : CONTEXTS.tour),
    id: `7a000000-0000-4000-8000-00000000000${at}`,
    parent_id: TOUR,
    name,
  }));
  const app = await serveBuild({ fixture: { contexts: beneath } });
  t.after(() => app.stop());
  const page = await open(app, `contexts/${TOUR}`, t);
  await openUpload(page, "tour");
  await showing(page, ["root", "share", "tour", "More"]);
  await until(page, `${TREE}.activeElement && ${NAME(`${TREE}.activeElement`)} === "tour"`);
  await press(page, "ArrowRight");
  await showing(page, ["root", "share", "tour", "alpha", "beta", "More", "More"]);
  for (const key of ["ArrowDown", "ArrowDown", "ArrowDown", "Enter"] as const) {
    await press(page, key);
  }
  await showing(page, ["root", "share", "tour", "alpha", "beta", "More"]);
  await until(page, `${TREE}.activeElement !== null`);
  assert.equal(await focusedRow(page), "beta");
  await press(page, "End");
  await press(page, "Enter");
  await showing(page, ["root", "share", "tour", "alpha", "beta", "views"]);
  await press(page, "ArrowRight");
  await until(page, `${row("views")}.ariaExpanded === null`);
  await showing(page, ["root", "share", "tour", "alpha", "beta", "views"]);
});

const INTO = `${DIALOG}.querySelector(".upload-target")`;
const UPLOAD_BUTTON = 'body > header [commandfor="upload"][command="show-modal"]';
const targeted = `({
  marked: ${TREE_HOST}.selected,
  shown: ${INTO}.checkVisibility({ visibilityProperty: true }) ? ${TARGET}.text : "",
  picker: ${DROPZONE}.updateComplete
    .then(() => !${DROPZONE}.shadowRoot.querySelector("button.pick").disabled),
})`;

async function says(page: Page) {
  return page.evaluate(`(async () => {
    const { marked, shown, picker } = ${targeted};
    return { marked, shown, takes: await picker };
  })()`);
}

const PATH = "contexts/:id/path";
const CHILDREN = "contexts/:id/children";

async function cold(t: Context, filing: Filing, script = "") {
  const app = await serveBuild({
    config: { ...CONFIG, uploadChunkSize: CHUNK },
    fixture: { filing },
  });
  t.after(() => app.stop());
  const page = await openIn(t, browser, app, `contexts/${TOUR}`, { layout: "standard", script });
  return { app, page };
}

test("Upload opened before the context's path is read is meant for that context from the start, takes no file until it shows, and moves nothing as it does", async (t) => {
  let go = (): void => undefined;
  const hold = new Promise<void>((resolve) => (go = resolve));
  const { app, page } = await cold(t, (_, path, { id }) =>
    (path === PATH && id === TOUR) || path === CHILDREN ? { hold } : undefined,
  );
  await until(
    page,
    `document.querySelector('${UPLOAD_BUTTON}')?.hasAttribute("aria-keyshortcuts")`,
  );
  await click(page, UPLOAD_BUTTON);
  await until(page, `${TREE_HOST}.selected`);
  assert.deepEqual(await says(page), { marked: TOUR, shown: "", takes: false });
  const places = `JSON.stringify([${DROPZONE}, ${INTO}, ${TREE_HOST}].map((it) => {
    const { top, bottom } = it.getBoundingClientRect();
    return [top, bottom];
  }))`;
  const before = await page.evaluate(places);
  go();
  await until(page, `${TARGET}.text === "tour"`);
  assert.deepEqual(await says(page), { marked: TOUR, shown: "tour", takes: true });
  await showing(page, ["root", "share", "tour", "More"]);
  assert.equal(await page.evaluate(places), before);
  await pick(page, await file("early.txt", 2 * CHUNK, "early "));
  await until(page, `${DROPZONE}.uploads[0]?.state === "done"`);
  assert.deepEqual(await placedIn(app, TOUR, "early.txt"), [TOUR]);
});

test("Upload pressed before the app has started is meant for the context the address names", async (t) => {
  const { page } = await cold(
    t,
    () => undefined,
    `new MutationObserver((_, seen) => {
      const button = document.querySelector('${UPLOAD_BUTTON}');
      if (!button) return;
      seen.disconnect();
      button.click();
    }).observe(document, { childList: true, subtree: true });`,
  );
  await until(page, `${DIALOG}?.open && ${TARGET}.text === "tour"`);
  assert.deepEqual(await says(page), { marked: TOUR, shown: "tour", takes: true });
});

test("a target that can't be read takes no file and says why, and its row pressed again reads it again", async (t) => {
  let isDown = true;
  let go = (): void => undefined;
  const hold = new Promise<void>((resolve) => (go = resolve));
  const { page } = await cold(t, (_, path, { id }) => {
    if (path === CHILDREN) return { hold };
    return path === PATH && id === TOUR && isDown ? { refused: problem(503) } : undefined;
  });
  await click(page, UPLOAD_BUTTON);
  await until(page, `${NOTE}.checkVisibility()`);
  assert.equal(
    await page.evaluate(`${NOTE}.textContent`),
    "The context couldn't be read, so no file is uploaded into it.",
  );
  assert.equal((await says(page)).takes, false);
  isDown = false;
  go();
  await showing(page, ["root", "share", "tour", "More"]);
  await clickAt(page, `${row("tour")}.querySelector(".name")`);
  await until(page, `${TARGET}.text === "tour"`);
  assert.deepEqual(await says(page), { marked: TOUR, shown: "tour", takes: true });
  assert.equal(await page.evaluate(`${NOTE}.checkVisibility()`), false);
});

test("a target another tab has deleted takes no file and says so, and another can be picked", async (t) => {
  const app = await serve(0, t);
  const page = await open(app, `contexts/${TOUR}`, t);
  await until(page, LISTED);
  await fetch(`${app.origin}/api/contexts/${TOUR}?confirm=0`, { method: "DELETE" });
  await click(page, UPLOAD_BUTTON);
  await until(page, `${NOTE}.checkVisibility()`);
  assert.equal(await page.evaluate(`${NOTE}.textContent`), "This context is gone: it was deleted.");
  assert.equal((await says(page)).takes, false);
  await clickAt(page, `${row("share")}.querySelector(".name")`);
  await until(page, `${TARGET}.text === "share"`);
  assert.deepEqual(await says(page), { marked: CONTEXTS.share.id, shown: "share", takes: true });
});

test("a file goes into the target that shows as it is put in, whatever is picked after", async (t) => {
  let go = (): void => undefined;
  const hold = new Promise<void>((resolve) => (go = resolve));
  const { app, page } = await cold(t, (method, path, { id }) =>
    method === "PATCH" || (path === PATH && id === CONTEXTS.share.id) ? { hold } : undefined,
  );
  await settled(page);
  await openUpload(page, "tour");
  await showing(page, ["root", "share", "tour", "More"]);
  await pick(page, await file("first.txt", CHUNK, "first "));
  await until(page, `${DROPZONE}.uploads.length === 1`);
  await clickAt(page, `${row("share")}.querySelector(".name")`);
  await until(page, `${TREE_HOST}.selected === ${JSON.stringify(CONTEXTS.share.id)}`);
  assert.deepEqual(await says(page), { marked: CONTEXTS.share.id, shown: "share", takes: true });
  assert.deepEqual(await rows(page), []);
  await pick(page, await file("second.txt", CHUNK, "second "));
  await until(page, `${DROPZONE}.uploads.length === 1`);
  await clickAt(page, `${row("tour")}.querySelector(".name")`);
  await until(page, `${TARGET}.text === "tour"`);
  go();
  await until(page, `${DROPZONE}.uploads[0]?.state === "done"`);
  await clickAt(page, `${row("share")}.querySelector(".name")`);
  await until(page, `${TARGET}.text === "share" && ${DROPZONE}.uploads[0]?.state === "done"`);
  assert.deepEqual(await placedIn(app, TOUR, "first.txt"), [TOUR]);
  assert.deepEqual(await placedIn(app, CONTEXTS.share.id, "second.txt"), [CONTEXTS.share.id]);
});

test("the dialog has the place for files first, then its target, and the tree under it", async (t) => {
  const app = await serve(0, t);
  for (const width of [390, 768, 1280]) {
    const page = await open(app, `contexts/${TOUR}`, t, width);
    await openUpload(page, "tour");
    const [files, into, tree]: { top: number; bottom: number }[] = await page.evaluate(
      `[${DROPZONE}, ${INTO}, ${TREE_HOST}].map((it) => it.getBoundingClientRect().toJSON())`,
    );
    assert.ok(files.bottom <= into.top && into.bottom <= tree.top, `at ${width}px`);
  }
});

async function interrupted(t: Context, name: string, size: number) {
  const app = await serve(100, t);
  const page = await open(app, `contexts/${TOUR}`, t);
  await openUpload(page, "tour");
  const path = await file(name, size, "ghost tape ");
  await pick(page, path);
  await until(page, `${DROPZONE}.uploads.some((u) => u.sent >= ${2 * CHUNK})`);
  await reload(page);
  await mounted(page, "app-context");
  await until(page, TREE_SHOWN);
  await openUpload(page, "tour");
  await until(page, `${DROPZONE}.uploads[0]?.state === "failed"`);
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
  assert.deepEqual(
    (await stored(page)).map(({ why, isRefused }) => [why, isRefused]),
    [[failed.message, true]],
  );
  await until(page, LISTED);
  assert.deepEqual(await listed(page), []);
});

test("an upload that completed but wasn't placed is placed when the view mounts", async (t) => {
  const app = await serve(0, t);
  const page = await open(app, `contexts/${TOUR}`, t);
  await until(page, LISTED);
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
  assert.deepEqual(await stored(page), []);
  await until(page, TREE_SHOWN);
  await openUpload(page, "tour");
  await until(page, `${DROPZONE}.uploads[0]?.state === "done"`);
});

test("the same file uploaded twice into one context is listed once, its second row done and the status line saying it is already there", async (t) => {
  const app = await serve(0, t);
  const page = await open(app, `contexts/${TOUR}`, t);
  await openUpload(page, "tour");
  await pick(page, await file("twice.txt", 2 * CHUNK, "the same notes "));
  await until(page, `${DROPZONE}.uploads[0]?.state === "done"`);
  await listShows(page, "twice.txt");
  await pick(page, await file("twice.txt", 2 * CHUNK, "the same notes "));
  await until(page, `${STATUS}.textContent === "twice.txt is already in this context"`);
  assert.equal(await page.evaluate(`${STATUS}.getAttribute("role")`), "status");
  assert.equal(await page.evaluate(`${DROPZONE}.uploads[1].state`), "done");
  assert.match(await rowText(page, 0), /twice\.txt.*Done/);
  assert.match(await rowText(page, 1), /twice\.txt.*Done/);
  assert.doesNotMatch(await rowText(page, 1), /Failed/);
  assert.deepEqual(await stored(page), []);
  await until(page, LISTED);
  assert.deepEqual(await listed(page), ["twice.txt"]);
});

test("the same file uploaded into a second context is placed there", async (t) => {
  const app = await serve(0, t);
  const tour = await open(app, `contexts/${TOUR}`, t);
  await openUpload(tour, "tour");
  await pick(tour, await file("shared.txt", 2 * CHUNK, "shared notes "));
  await until(tour, `${DROPZONE}.uploads[0]?.state === "done"`);
  const views = await open(app, `contexts/${CONTEXTS.views.id}`, t);
  await openUpload(views, "views");
  await pick(views, await file("shared.txt", 2 * CHUNK, "shared notes "));
  await until(views, `${DROPZONE}.uploads[0]?.state === "done"`);
  assert.match(await rowText(views), /shared\.txt.*Done/);
  await listShows(views, "shared.txt");
});

test("a file the browser gives no type uploads and is placed", async (t) => {
  const app = await serve(0, t);
  const page = await open(app, `contexts/${TOUR}`, t);
  await openUpload(page, "tour");
  await pick(page, await file("notebook.one", 2 * CHUNK, "onenote section "));
  await until(page, `${DROPZONE}.uploads[0]?.state === "done"`);
  assert.match(await rowText(page), /notebook\.one.*Done/);
  await listShows(page, "notebook.one");
  const item = await servedItem(app, TOUR, "notebook.one");
  assert.deepEqual(item?.contexts, [TOUR]);
  assert.equal(item?.media_type, "application/octet-stream");
});

interface Layout {
  viewport: number;
  page: { scrolls: boolean };
  dialog: { left: number; right: number; top: number; bottom: number; scrolls: boolean };
  wide: string[];
  header: number;
  close: { top: number; bottom: number };
  body: { top: number; bottom: number; scrolled: number; overflows: boolean };
  tree: number;
  line: number;
}

const layout = (page: Page): Promise<Layout> =>
  page.evaluate(`(() => {
    const dialog = ${DIALOG};
    const box = dialog.getBoundingClientRect();
    const body = dialog.querySelector(".dialog-body");
    const bodyBox = body.getBoundingClientRect();
    const close = dialog.querySelector('.dialog-header [command="close"]').getBoundingClientRect();
    const wide = [dialog, ...dialog.querySelectorAll("*")]
      .filter((element) => element.scrollWidth > element.clientWidth + 1 && element.clientWidth > 0)
      .map((element) => element.localName + (element.className ? "." + element.className : ""));
    return {
      viewport: innerWidth,
      page: {
        scrolls: document.documentElement.scrollHeight > innerHeight ||
          document.documentElement.scrollWidth > innerWidth,
      },
      dialog: {
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        scrolls: dialog.scrollHeight > dialog.clientHeight,
      },
      wide,
      header: dialog.querySelector(".dialog-header").getBoundingClientRect().top,
      close: { top: close.top, bottom: close.bottom },
      body: {
        top: bodyBox.top,
        bottom: bodyBox.bottom,
        scrolled: body.scrollTop,
        overflows: body.scrollHeight > body.clientHeight,
      },
      tree: ${TREE_HOST}.getBoundingClientRect().height,
      line: parseFloat(getComputedStyle(${TREE_HOST}).lineHeight),
    };
  })()`);

for (const width of [390, 1280]) {
  test(`at ${width}px nothing in the dialog scrolls sideways, and with more uploads than its body holds the body scrolls while the header stays`, async (t) => {
    const app = await serve(0, t);
    const page = await open(app, `contexts/${TOUR}`, t, width);
    await openUpload(page, "tour");
    const before = await layout(page);
    assert.deepEqual(before.wide, [], "nothing is wider than its box");
    assert.ok(
      before.dialog.left >= 0 && before.dialog.right <= before.viewport,
      "inside the viewport",
    );
    assert.ok(before.tree >= 6 * before.line - 1, `the tree, ${before.tree}px, holds six lines`);
    assert.equal(before.body.overflows, false, "the body holds what it shows");
    const paths = [];
    for (let n = 0; n < 16; n++) paths.push(await file(`notes-${n}.txt`, CHUNK, `notes ${n} `));
    await pick(page, ...paths);
    await until(
      page,
      `${DROPZONE}.uploads.length === 16 && ${DROPZONE}.uploads.every((u) => u.state === "done")`,
    );
    await page.evaluate(`${DROPZONE}.updateComplete`);
    const full = await layout(page);
    assert.equal(full.body.overflows, true, "the uploads overflow the body");
    assert.ok(full.tree >= 6 * full.line - 1, `the tree, ${full.tree}px, still holds six lines`);
    await page.evaluate(`${DIALOG}.querySelector(".dialog-body").scrollTop = 1e6`);
    const after = await layout(page);
    assert.ok(after.body.scrolled > 0, "the body scrolls");
    assert.deepEqual(after.wide, [], "nothing is wider than its box");
    assert.equal(after.page.scrolls, false, "the page doesn't scroll");
    assert.equal(after.dialog.scrolls, false, "the dialog itself doesn't scroll");
    assert.equal(after.header, full.header, "the header stays");
    assert.ok(
      after.close.top >= after.dialog.top && after.close.bottom <= after.body.top,
      "Close stays in view, above the body",
    );
  });
}

interface Trouble {
  appends: "ok" | "lost" | "down";
  deletes: string[];
  creates: number;
  places: number;
  placing?: boolean;
}

const LOST = { dropped: "before" } as const;
const DOWN = { refused: problem(503, "the store doesn't answer") };

async function troubled(
  t: Context,
  path: string,
  {
    items = [],
    width = 1280,
    height = 720,
    appendDelay = 0,
  }: {
    items?: Placed[];
    width?: number;
    height?: number;
    appendDelay?: number;
  } = {},
) {
  const trouble: Trouble = { appends: "lost", deletes: [], creates: 0, places: 0 };
  const filing: Filing = (method, path, { id }) => {
    if (path === "uploads") trouble.creates += 1;
    if (method === "DELETE") trouble.deletes.push(`${path} ${id}`);
    if (method === "PATCH" && trouble.appends === "lost") return LOST;
    if (method === "PATCH" && trouble.appends === "down") return DOWN;
    if (method === "PUT" && path === "contexts/:id/items/:item") {
      trouble.places += 1;
      if (trouble.placing) return DOWN;
    }
    return undefined;
  };
  const app = await serveBuild({
    config: { ...CONFIG, uploadChunkSize: CHUNK },
    fixture: { filing, items, appendDelay },
  });
  t.after(() => app.stop());
  const page = await open(app, path, t, width);
  await page.cdp("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await page.cdp("Page.enable");
  await page.cdp("Page.setInterceptFileChooserDialog", { enabled: true });
  return { app, page, trouble };
}

async function give(page: Page, name: string, ...paths: string[]): Promise<void> {
  await openUpload(page, name);
  await pick(page, ...paths);
  await press(page, "Escape");
  await until(page, `!${DIALOG}.open`);
}

const fails = (page: Page, count = 1): Promise<unknown> =>
  until(page, `${FAILED_ROWS}.length === ${count}`, 15_000);

const chooser = (page: Page): Promise<{ backendNodeId: number }> =>
  new Promise((resolve) =>
    page.on("Page.fileChooserOpened", (event) => resolve(event as { backendNodeId: number })),
  );

async function answers(page: Page, asked: Promise<{ backendNodeId: number }>, path: string) {
  const { backendNodeId } = await asked;
  await page.cdp("DOM.setFileInputFiles", { files: [path], backendNodeId });
}

test("a failed upload stands first in the list of its context alone, by what was sent and why, and Try again goes on with it once", async (t) => {
  const { app, page, trouble } = await troubled(t, `contexts/${CONTEXTS.psyops.id}`);
  const before = await listed(page);
  await give(page, "share/psyops", await file("brief.txt", 4 * CHUNK, "field brief "));
  await fails(page);
  const [row] = await shownFailed(page);
  assert.deepEqual(
    { ...row, id: undefined },
    {
      id: undefined,
      name: "brief.txt",
      status: "Couldn't be uploaded",
      hue: "failed",
      quiet: ["0 bytes of 4.1 kB sent", DISCONNECTED],
    },
  );
  assert.equal(
    await page.evaluate(
      `Boolean(${FAILED_ROWS}[0].compareDocumentPosition(${FILE_ROWS}[0]) & Node.DOCUMENT_POSITION_FOLLOWING)`,
    ),
    true,
    "it stands over the files",
  );
  await clickAt(page, `document.querySelector("main .context-tabs li:last-child a")`);
  await mounted(page, "app-chat");
  await page.evaluate(`navigation.navigate("${app.base}contexts/${CONTEXTS.tour.id}")`);
  await mounted(page, "app-context");
  assert.deepEqual([await listed(page), await shownFailed(page)], [[], []], "not in another's");
  await page.evaluate(`navigation.navigate("${app.base}contexts/${CONTEXTS.psyops.id}")`);
  await until(page, `${FAILED_ROWS}.length === 1 && ${LISTED}`);
  trouble.appends = "ok";
  await page.evaluate(`(() => {
    const again = ${failedAct("brief.txt", "again")};
    again.click();
    again.click();
  })()`);
  await fails(page, 0);
  await sizeTo(page, 100);
  await listShows(page, "brief.txt");
  assert.deepEqual(await listed(page), [...(await all(app, CONTEXTS.psyops.id))]);
  assert.equal((await listed(page)).filter((name) => name === "brief.txt").length, 1);
  assert.ok((await listed(page)).length > before.length);
  assert.equal(trouble.creates, 1, "it went on with the upload it had");
  assert.deepEqual(trouble.deletes, []);
  assert.deepEqual(await stored(page), []);
});

async function sizeTo(page: Page, size: number): Promise<void> {
  await page.evaluate(`(() => {
    const select = ${PAGER_PARTS}.querySelector("select");
    select.value = "${size}";
    select.dispatchEvent(new Event("change"));
  })()`);
}

async function all(app: Served, context: string): Promise<string[]> {
  const response = await fetch(`${app.origin}/api/contexts/${context}/items?size=100`);
  return ((await response.json()) as { items: ServedItem[] }).items.map(({ name }) => name);
}

test("a refused upload says the service's reason, and Try again sends it anew", async (t) => {
  const { page, trouble } = await troubled(t, `contexts/${TOUR}`);
  trouble.appends = "down";
  await give(page, "tour", await file("minutes.txt", 2 * CHUNK, "minutes "));
  await fails(page);
  const [{ quiet }] = await shownFailed(page);
  assert.equal(quiet[1], "Service Unavailable: the store doesn't answer");
  trouble.appends = "ok";
  await clickAt(page, failedAct("minutes.txt", "again"));
  await listShows(page, "minutes.txt");
  assert.deepEqual(await listed(page), ["minutes.txt"]);
});

test("Leave it out deletes the unfinished upload of its row alone, and forgets it; the other goes on", async (t) => {
  const { page, trouble } = await troubled(t, `contexts/${TOUR}`);
  await give(
    page,
    "tour",
    await file("one.txt", 2 * CHUNK, "the first "),
    await file("two.txt", 2 * CHUNK, "the second "),
  );
  await fails(page, 2);
  const kept = await stored(page);
  const [one, two] = ["one.txt", "two.txt"].map((name) => kept.find((it) => it.name === name)!);
  await page.evaluate(`${failedAct("one.txt", "leave")}.focus()`);
  await press(page, "Enter");
  await fails(page, 1);
  assert.equal(
    await page.evaluate(
      `document.activeElement === ${failedAct("two.txt", "leave")}.closest("li")`,
    ),
    true,
    "the focus goes to the other's row, not to a button that acts on it",
  );
  assert.deepEqual(await stored(page), [two]);
  const head = (location: string) =>
    fetch(location, { method: "HEAD", headers: { "upload-draft-interop-version": "11" } }).then(
      ({ status }) => status,
    );
  for (let tries = 0; (await head(one.location)) !== 404 && tries < 40; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.deepEqual([await head(one.location), await head(two.location)], [404, 204]);
  assert.deepEqual(trouble.deletes, [`uploads/:id ${one.location.split("/").at(-1)}`]);
  await reload(page);
  await until(page, `${FAILED_ROWS}.length === 1 && ${LISTED}`);
  assert.deepEqual(
    (await shownFailed(page)).map(({ name }) => name),
    ["two.txt"],
  );
  trouble.appends = "ok";
});

for (const act of ["leave", "again"] as const) {
  test(`a double click or a held Enter on one row's "${act}" button does nothing to the next row's upload`, async (t) => {
    const { page, trouble } = await troubled(t, `contexts/${TOUR}`);
    const names = ["one", "two", "three", "four"].map((name) => `${name}.txt`);
    await give(
      page,
      "tour",
      ...(await Promise.all(names.map((name) => file(name, 2 * CHUNK, `${name} `)))),
    );
    await fails(page, 4);
    trouble.appends = "ok";
    const shown = async () => (await shownFailed(page)).map(({ name }) => name);
    const [first, second, third, fourth] = await shown();
    const at: { x: number; y: number } = await page.evaluate(`(() => {
      const { left, top, width, height } = ${failedAct(first, act)}.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    })()`);
    const mouse = (type: string, clickCount: number) =>
      page.cdp("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount });
    await mouse("mousePressed", 1);
    await mouse("mouseReleased", 1);
    await until(page, `!${failedAct(first, act)}`);
    assert.equal(
      await page.evaluate(
        `document.elementFromPoint(${at.x}, ${at.y}).closest("button") === ${failedAct(second, act)}`,
      ),
      true,
      "the next row's button is under the pointer",
    );
    await mouse("mousePressed", 2);
    await mouse("mouseReleased", 2);
    assert.deepEqual(await shown(), [second, third, fourth]);

    await page.evaluate(`${failedAct(second, act)}.focus()`);
    const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
    for (const autoRepeat of [false, true, true, true]) {
      await page.cdp("Input.dispatchKeyEvent", {
        type: "keyDown",
        ...enter,
        text: "\r",
        autoRepeat,
      });
    }
    await page.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...enter });
    await until(page, `!${failedAct(second, act)}`);
    assert.deepEqual(await shown(), [third, fourth]);
    assert.equal(trouble.deletes.length, act === "leave" ? 2 : 0);
  });
}

test("a file that arrived and couldn't be placed is placed by Try again, and never deleted by Leave it out", async (t) => {
  const { app, page, trouble } = await troubled(t, `contexts/${TOUR}`);
  trouble.appends = "ok";
  trouble.placing = true;
  await give(
    page,
    "tour",
    await file("kept.txt", 2 * CHUNK, "kept "),
    await file("placed.txt", 2 * CHUNK, "placed "),
  );
  await fails(page, 2);
  const [{ quiet }] = await shownFailed(page);
  assert.deepEqual(quiet, ["2 kB of 2 kB sent", "Service Unavailable: the store doesn't answer"]);
  const { item } = (await stored(page)).find(({ name }) => name === "kept.txt")!;
  await clickAt(page, failedAct("kept.txt", "leave"));
  await fails(page, 1);
  trouble.placing = false;
  await clickAt(page, failedAct("placed.txt", "again"));
  await listShows(page, "placed.txt");
  assert.deepEqual(await listed(page), ["placed.txt"]);
  assert.deepEqual([trouble.creates, trouble.deletes], [2, []]);
  assert.equal((await fetch(`${app.origin}/api/items/${item}`)).status, 200, "its item stays");
});

test("after a reload Try again asks for the file, takes no other, and goes on from what was sent", async (t) => {
  const { page, trouble } = await troubled(t, `contexts/${TOUR}`, { appendDelay: 60 });
  trouble.appends = "ok";
  const path = await file("tape.txt", 16 * CHUNK, "ghost tape ");
  await openUpload(page, "tour");
  await pick(page, path);
  await until(page, `${DROPZONE}.uploads.some((u) => u.sent >= ${3 * CHUNK})`);
  await reload(page);
  await until(page, `${FAILED_ROWS}.length === 1 && ${LISTED}`);
  const [{ quiet }] = await shownFailed(page);
  assert.match(quiet[0], /^([2-9]|1\d)(\.\d)? kB of 16\.4 kB sent$/);
  assert.deepEqual(quiet.slice(1), [CUT_OFF, ASKS]);
  await page.cdp("Page.setInterceptFileChooserDialog", { enabled: true });

  let asked = chooser(page);
  await clickAt(page, failedAct("tape.txt", "again"));
  await answers(page, asked, await file("other.txt", CHUNK, "another "));
  await until(
    page,
    `${FAILED_ROWS}[0].textContent.includes(${JSON.stringify(otherFile("other.txt"))})`,
  );
  asked = chooser(page);
  await clickAt(page, failedAct("tape.txt", "again"));
  await answers(page, asked, path);
  await listShows(page, "tape.txt");
  assert.deepEqual(await shownFailed(page), []);
  assert.deepEqual([await listed(page), trouble.creates], [["tape.txt"], 1]);
});

test("a completion whose answer was lost, tried again, leaves the file in the list once", async (t) => {
  let isLost = true;
  const app = await serveBuild({
    config: { ...CONFIG, uploadChunkSize: CHUNK },
    fixture: {
      filing: (method, path) => {
        if (method === "PATCH" && isLost) return { dropped: "after" };
        return method === "HEAD" && path === "uploads/:id" && isLost ? LOST : undefined;
      },
    },
  });
  t.after(() => app.stop());
  const page = await open(app, `contexts/${TOUR}`, t);
  await give(page, "tour", await file("once.txt", CHUNK, "only once "));
  await fails(page);
  isLost = false;
  await clickAt(page, failedAct("once.txt", "again"));
  await listShows(page, "once.txt");
  assert.deepEqual(await listed(page), ["once.txt"]);
  const response = await fetch(`${app.origin}/api/items?size=100`);
  const { items } = (await response.json()) as { items: ServedItem[] };
  assert.equal(items.filter(({ name }) => name === "once.txt").length, 1, "one item is made");
});

const AWAY_NOTE = `document.querySelector("main button.context-items-note")`;

const topOf = (row: string) => `${row}.getBoundingClientRect().top`;

async function stands(page: Page, row: string, top: number): Promise<void> {
  const now: number = await page.evaluate(topOf(row));
  assert.ok(Math.abs(now - top) < 1, `the row stood at ${top} and stands at ${now}`);
}

async function points(page: Page, row: string): Promise<void> {
  const at: { x: number; y: number } = await page.evaluate(`(() => {
    const { left, top, height } = ${row}.getBoundingClientRect();
    return { x: left + 200, y: top + height / 2 };
  })()`);
  await page.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
  await until(page, `${row}.matches(":hover")`);
}

const away = (page: Page): Promise<unknown> =>
  page.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 640, y: 5 });

const many = (count: number): Placed[] =>
  Array.from({ length: count }, (_, at) => ({
    ...structuredClone(ITEMS.plan),
    item: {
      ...ITEMS.plan.item,
      id: `f1000000-0000-4000-8000-${String(at).padStart(12, "0")}`,
      name: `report-${at}.pdf`,
    },
    contexts: [TOUR],
  }));

async function begin(page: Page, path: string): Promise<void> {
  await openUpload(page, "tour");
  await pick(page, path);
  await until(page, `${DROPZONE}.uploads.length > 0`);
  await press(page, "Escape");
  await until(page, `!${DIALOG}.open`);
}

for (const [how, use, done] of [
  ["pointed at", (page: Page) => points(page, `${FILE_ROWS}[1]`), away],
  [
    "focused",
    (page: Page) => page.evaluate(`${FILE_ROWS}[1].querySelector("button").focus()`),
    (page: Page) => page.evaluate(`document.activeElement.blur()`),
  ],
] as const) {
  test(`a failed upload that comes moves no row while one is ${how}, and stands first after`, async (t) => {
    const { page } = await troubled(t, `contexts/${TOUR}`, { items: many(3) });
    await shownFiles(page);
    await begin(page, await file("late.txt", CHUNK, "late "));
    await away(page);
    await use(page);
    const row = `${FILE_ROWS}[1]`;
    const top: number = await page.evaluate(topOf(row));
    await until(page, `${AWAY_NOTE}?.textContent.trim() === "1 failed upload"`, 15_000);
    await stands(page, row, top);
    assert.deepEqual(await shownFailed(page), []);
    await done(page);
    await fails(page);
    assert.ok(Number(await page.evaluate(topOf(row))) > top + 1);
    await until(page, `${AWAY_NOTE} === null`);
  });

  test(`a failed upload that comes over a long list moves nothing in sight while a row is ${how}`, async (t) => {
    const { page } = await troubled(t, `contexts/${TOUR}`, { items: many(30) });
    await shownFiles(page);
    await sizeTo(page, 100);
    await until(page, `${FILE_ROWS}.length === 30`);
    await begin(page, await file("late.txt", CHUNK, "late "));
    await away(page);
    await use(page);
    const row = `${FILE_ROWS}[1]`;
    const top: number = await page.evaluate(topOf(row));
    await fails(page);
    await stands(page, row, top);
  });
}

test("a scrolled list stays as a failed upload comes, and a button that takes no room leads to it", async (t) => {
  const { page } = await troubled(t, `contexts/${TOUR}`, { items: many(30) });
  await shownFiles(page);
  await sizeTo(page, 100);
  await until(page, `${FILE_ROWS}.length === 30`);
  await begin(page, await file("late.txt", CHUNK, "late "));
  await away(page);
  await page.evaluate(`${FILE_ROWS}[12].scrollIntoView({ block: "start" })`);
  const row = `${FILE_ROWS}[12]`;
  const top: number = await page.evaluate(topOf(row));
  await fails(page);
  await until(page, `${AWAY_NOTE}?.textContent.trim() === "1 failed upload"`);
  await stands(page, row, top);
  await clickAt(page, AWAY_NOTE);
  await until(page, `document.activeElement === ${failedAct("late.txt", "again")}`);
  await until(page, `${AWAY_NOTE} === null`);
  const region = `${PAGER_PARTS}.querySelector(".page")`;
  assert.equal(await page.evaluate(`${region}.scrollTop`), 0);
});

test("on another page the failed upload is out of sight, and the button leads to the first", async (t) => {
  const { page } = await troubled(t, `contexts/${TOUR}`, { items: many(5) });
  await shownFiles(page);
  await clickAt(page, `${PAGER_PARTS}.querySelector('[aria-label="Next page"]')`);
  await until(page, `${FILE_ROWS}.length === 2`);
  await begin(page, await file("late.txt", CHUNK, "late "));
  await until(page, `${AWAY_NOTE} !== null`, 15_000);
  assert.deepEqual(await shownFailed(page), []);
  await clickAt(page, AWAY_NOTE);
  await fails(page);
  assert.equal((await shownFiles(page))[0].name, "report-0.pdf");
});

for (const width of [390, 768, 1280]) {
  test(`at ${width}px a failed upload of a long name stays inside the view, its buttons in sight`, async (t) => {
    const name = `${"overnight-intercept-".repeat(10)}a.txt`;
    const { page } = await troubled(t, `contexts/${TOUR}`, { items: many(3), width });
    await shownFiles(page);
    await give(page, "tour", await file(name, CHUNK, "long "));
    await fails(page);
    const out: string[] = await page.evaluate(`(() => {
      const main = document.querySelector("main").getBoundingClientRect();
      return [...document.querySelectorAll("main .context-items *")]
        .filter((it) => it.checkVisibility() && !it.closest("[popover]"))
        .filter((it) => {
          const { left, right, width } = it.getBoundingClientRect();
          return width > 0 && !it.matches(".visually-hidden") &&
            (left < main.left - 0.5 || right > main.right + 0.5);
        }).map((it) => it.className || it.localName);
    })()`);
    assert.deepEqual(out, []);
    await page.evaluate(`${failedAct(name, "leave")}.focus()`);
    await clickAt(page, failedAct(name, "leave"));
    await fails(page, 0);
    assert.equal(await page.evaluate("document.activeElement.localName"), "h2");
  });
}

for (const { how, at, trouble, why } of [
  {
    how: "that the server couldn't make",
    at: "POST uploads",
    trouble: { refused: problem(503, "the store doesn't answer") },
    why: "Service Unavailable: the store doesn't answer",
  },
  { how: "that never reached the server", at: "POST uploads", trouble: LOST, why: DISCONNECTED },
  {
    how: "that is still being made",
    at: "POST uploads",
    trouble: { hold: new Promise(() => undefined) },
    why: CUT_OFF,
  },
  {
    how: "refused part of the way",
    at: "PATCH uploads/:id",
    trouble: { refused: problem(400, "not a file we take") },
    why: "Bad Request: not a file we take",
  },
]) {
  test(`after a reload an upload ${how} stands with why, asks for its file, and is listed once; left out, it stays out`, async (t) => {
    let isDown = true;
    const app = await serveBuild({
      config: { ...CONFIG, uploadChunkSize: CHUNK },
      fixture: {
        filing: (method, path) =>
          isDown && `${method} ${path}` === at ? (trouble as ReturnType<Filing>) : undefined,
      },
    });
    t.after(() => app.stop());
    const page = await open(app, `contexts/${TOUR}`, t);
    const [again, out] = [
      await file("again.txt", 2 * CHUNK, "again "),
      await file("out.txt", 2 * CHUNK, "out "),
    ];
    await openUpload(page, "tour");
    await pick(page, again, out);
    if (why === CUT_OFF) await until(page, `${DROPZONE}.uploads.length === 2`);
    else await fails(page, 2);
    await reload(page);
    await until(page, `${FAILED_ROWS}.length === 2 && ${LISTED}`);
    for (const { quiet } of await shownFailed(page)) {
      assert.deepEqual(quiet, ["0 bytes of 2 kB sent", why, ASKS]);
    }
    assert.doesNotMatch(
      await page.evaluate("JSON.stringify({ ...sessionStorage })"),
      /again again|out out/,
      "the file's content isn't stored",
    );
    isDown = false;
    await clickAt(page, failedAct("out.txt", "leave"));
    await fails(page, 1);
    await page.cdp("Page.enable");
    await page.cdp("Page.setInterceptFileChooserDialog", { enabled: true });
    const asked = chooser(page);
    await clickAt(page, failedAct("again.txt", "again"));
    await answers(page, asked, again);
    await listShows(page, "again.txt");
    await reload(page);
    await listShows(page, "again.txt");
    assert.deepEqual([await listed(page), await shownFailed(page)], [["again.txt"], []]);
    assert.deepEqual(await placedIn(app, TOUR, "again.txt"), [TOUR]);
  });
}

test("an upload whose context was deleted meanwhile says so, and Try again asks for no file", async (t) => {
  const { app, page, trouble } = await troubled(t, `contexts/${TOUR}`);
  trouble.appends = "ok";
  const path = await file("late.txt", 2 * CHUNK, "late ");
  await openUpload(page, "tour");
  await fetch(`${app.origin}/api/contexts/${TOUR}?confirm=0`, { method: "DELETE" });
  await pick(page, path);
  await fails(page);
  const [{ name, quiet }] = await shownFailed(page);
  assert.deepEqual([name, quiet.slice(1)], ["late.txt", [TARGET_GONE]]);
  assert.match(await rowText(page), /late\.txt.*The context it was meant for is gone\./);
  await press(page, "Escape");
  await until(page, `!${DIALOG}.open`);
  assert.match(
    await page.evaluate(`document.querySelector("main .list-empty").innerText`),
    /^This context is gone: it was deleted\./,
  );
  let isAsked = false;
  void chooser(page).then(() => (isAsked = true));
  const places = trouble.places;
  await clickAt(page, failedAct("late.txt", "again"));
  for (let tries = 0; trouble.places === places && tries < 200; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  await fails(page);
  assert.deepEqual((await shownFailed(page))[0].quiet.slice(1), [TARGET_GONE]);
  assert.deepEqual([isAsked, trouble.creates], [false, 1]);
  await clickAt(page, failedAct("late.txt", "leave"));
  await fails(page, 0);
  assert.deepEqual(await stored(page), []);
});

for (const act of ["again", "leave"] as const) {
  test(`a file placed though the answer was lost is in the list once after "${act}", with no reload`, async (t) => {
    let isLost = true;
    const app = await serveBuild({
      config: { ...CONFIG, uploadChunkSize: CHUNK },
      fixture: {
        filing: (method, path) =>
          isLost && method === "PUT" && path === "contexts/:id/items/:item"
            ? { dropped: "after" }
            : undefined,
      },
    });
    t.after(() => app.stop());
    const page = await open(app, `contexts/${TOUR}`, t);
    await give(page, "tour", await file("placed.txt", 2 * CHUNK, "placed "));
    await fails(page);
    assert.deepEqual(await listed(page), []);
    isLost = false;
    await clickAt(page, failedAct("placed.txt", act));
    await listShows(page, "placed.txt");
    assert.deepEqual([await listed(page), await shownFailed(page)], [["placed.txt"], []]);
  });
}

for (const answer of ["is lost", "never comes"]) {
  test(`cancelled while its file is placed, an upload is done and the list shows the file, though the answer ${answer}`, async (t) => {
    const held = Promise.withResolvers<void>();
    let places = 0;
    const app = await serveBuild({
      config: { ...CONFIG, uploadChunkSize: CHUNK },
      fixture: {
        filing: (method, path) =>
          method === "PUT" && path === "contexts/:id/items/:item" && ++places === 1
            ? { hold: held.promise, dropped: "after" }
            : undefined,
      },
    });
    t.after(() => app.stop());
    const page = await open(app, `contexts/${TOUR}`, t);
    await page.evaluate(`void (() => {
      const { timeout } = AbortSignal;
      AbortSignal.timeout = (ms) => timeout.call(AbortSignal, ms === ${PLACING_LASTS} ? 1500 : ms);
    })()`);
    await openUpload(page, "tour");
    await pick(page, await file("late.txt", 2 * CHUNK, "late "));
    while (places === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    await clickAt(
      page,
      `${DROPZONE}.shadowRoot.querySelector('button[aria-label="Cancel late.txt"]')`,
    );
    await until(page, `${DROPZONE}.uploads[0]?.state === "cancelled"`);
    if (answer === "is lost") held.resolve();
    await until(page, `${DROPZONE}.uploads[0]?.state === "done"`);
    await listShows(page, "late.txt");
    assert.deepEqual([await listed(page), await stored(page)], [["late.txt"], []]);
    held.resolve();
  });
}

for (const { order, isLate } of [
  { order: "fails, then is found placed", isLate: false },
  { order: "is found placed, then fails", isLate: true },
]) {
  test(`a file whose upload ${order} by another's read of the list stands once, as the file`, async (t) => {
    const [first, second] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    let places = 0;
    const app = await serveBuild({
      config: { ...CONFIG, uploadChunkSize: CHUNK },
      fixture: {
        filing: (method, path) => {
          if (method !== "PUT" || path !== "contexts/:id/items/:item") return undefined;
          places += 1;
          if (places === 2) return { hold: second.promise };
          return isLate ? { hold: first.promise, dropped: "after" } : { hold: first.promise };
        },
      },
    });
    t.after(() => app.stop());
    const page = await open(app, `contexts/${TOUR}`, t);
    await page.evaluate(`void (() => {
      const { timeout } = AbortSignal;
      window.waits = [];
      AbortSignal.timeout = (ms) => {
        if (ms !== ${PLACING_LASTS}) return timeout.call(AbortSignal, ms);
        waits.push(new AbortController());
        return waits.at(-1).signal;
      };
    })()`);
    const placing = async (count: number) => {
      while (places < count) await new Promise((resolve) => setTimeout(resolve, 5));
    };
    await give(page, "tour", await file("first.txt", 2 * CHUNK, "first "));
    await placing(1);
    await give(page, "tour", await file("second.txt", 2 * CHUNK, "second "));
    await placing(2);
    if (!isLate) {
      await page.evaluate("waits[1].abort()");
      await fails(page);
      first.resolve();
      await until(
        page,
        `fetch("${app.origin}/api/contexts/${TOUR}/items").then((it) => it.json())
          .then(({ items }) => items.length === 1)`,
      );
    }
    second.resolve();
    await listShows(page, "second.txt");
    first.resolve();
    await until(page, `${DROPZONE}.uploads.every(({ state }) => state === "done")`);
    assert.deepEqual((await listed(page)).sort(), ["first.txt", "second.txt"]);
    assert.deepEqual([await shownFailed(page), await stored(page)], [[], []]);
  });
}

test("a failed upload stands beside its file while that is only in a context beneath", async (t) => {
  const { app, page, trouble } = await troubled(t, `contexts/${CONTEXTS.share.id}`);
  trouble.appends = "ok";
  const path = await file("beneath.txt", 2 * CHUNK, "beneath ");
  const beneath = await open(app, `contexts/${CONTEXTS.psyops.id}`, t);
  await give(beneath, "share/psyops", path);
  await until(beneath, `${DROPZONE}.uploads[0]?.state === "done"`);
  await reload(page);
  await mounted(page, "app-context");
  await until(page, TREE_SHOWN);
  await shownFiles(page);
  await sizeTo(page, 100);
  await listShows(page, "beneath.txt");
  trouble.placing = true;
  await give(page, "share", path);
  await fails(page);
  assert.equal((await listed(page)).filter((name) => name === "beneath.txt").length, 1);
});
