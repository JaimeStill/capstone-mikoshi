// The walk of the uploads: a person puts files into the context they stand in, one to three at a
// time, cancels some, goes from context to context, reloads, and tries the failed ones again or
// leaves them out, giving the file, or a wrong one, where it is asked for; and once someone else
// may delete a context. The upload's requests are late, refused, or cut off before or after their
// work.
//
// `files`: no list shows a name twice, as a file, as a failed upload, or as one of each. At the
// end, with no more trouble, each file that wasn't cancelled or left out, and whose context is
// there, stands once in the context it was meant for, or as a failed upload of it; none stands in
// another; and once each failed one is tried again, every one is in its context.

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { CONTEXTS } from "../browser/support/api.ts";
import { press, reload } from "../browser/support/app.ts";
import { openIn, settled } from "../browser/support/arranged.ts";
import { CONFIG, serveBuild } from "../browser/support/build.ts";
import { FAILED_ROWS, FILE_ROWS, LISTED, failedAct } from "../browser/support/files.ts";
import type { Fault } from "./rules.ts";
import { OWN, Walk, goTo, hit, truth } from "./walk.ts";

const { tour, share, views, root } = CONTEXTS;
const CHUNK = 1024;
const STEPS = 14;
const ASKS_FOR_MS = 300;
const LANDS_MS = 40_000;
const DIALOG = `document.querySelector("dialog#upload")`;
const DROPZONE = `${DIALOG}.querySelector("sl-upload-dropzone")`;
const NAMES = (rows: string) => `${rows}.map((row) => row.querySelector(".row-name").textContent)`;

interface Meant {
  context: string;
  isLetGo: boolean;
}

/** Walks through uploads from `walk`'s seed. */
export async function walkUploads(walk: Walk): Promise<void> {
  const { person, steps } = walk;
  const folder = await mkdtemp(join(tmpdir(), "walk-"));
  walk.after(() => rm(folder, { recursive: true, force: true }));
  const app = await serveBuild({
    config: { ...CONFIG, uploadChunkSize: CHUNK },
    fixture: {
      filing: (method, path, _, request) => {
        if (request.headers[OWN]) return undefined;
        const isUpload = path.startsWith("uploads") || path.endsWith("/items/:item");
        if (!isUpload || method === "DELETE") return undefined;
        return walk.trouble(true);
      },
    },
  });
  walk.after(() => app.stop());
  const [layout, width] = [person.pick(["standard", "places"] as const), person.pick([390, 1280])];
  steps.push(`${layout} at ${String(width)}px`);
  const page = await openIn(walk, walk.browser, app, `contexts/${tour.id}`, { layout, width });
  await settled(page);
  await page.cdp("Page.setInterceptFileChooserDialog", { enabled: true });
  let chooser: { backendNodeId: number } | undefined;
  page.on("Page.fileChooserOpened", (opened) => (chooser = opened as typeof chooser));

  const files = new Map<string, Meant>();
  const kept = [tour, share, views, root];
  const pathOf = (context: string) => (context === root.id ? "" : `contexts/${context}`);
  const failed = (): Promise<string[]> => page.evaluate(NAMES(FAILED_ROWS));

  async function twice(): Promise<Fault | undefined> {
    const names: string[] = await page.evaluate(
      `[...${NAMES(FILE_ROWS)}, ...${NAMES(FAILED_ROWS)}]`,
    );
    const name = names.find((it, at) => files.has(it) && names.indexOf(it) !== at);
    return name ? { rule: "files", how: `${name} stands twice in a list` } : undefined;
  }

  async function puts(): Promise<boolean> {
    await page.evaluate("document.activeElement?.blur()");
    await press(page, "u");
    await sleep(100);
    const target: string = await page.evaluate(
      `${DIALOG}.querySelector(".upload-target sl-context-path").text`,
    );
    const context = kept.find(({ name }) => name === target)?.id;
    if (!context || (await page.evaluate(`!${DIALOG}.open || ${DROPZONE}.disabled`))) {
      await press(page, "Escape");
      return false;
    }
    const paths: string[] = [];
    for (let count = person.pick([1, 1, 2, 3]); count > 0; count -= 1) {
      const name = `file-${String(files.size + 1)}.txt`;
      const path = join(folder, name);
      await writeFile(path, `${name} `.repeat(person.pick([10, 700])));
      files.set(name, { context, isLetGo: false });
      paths.push(path);
    }
    const input = `${DROPZONE}.shadowRoot.querySelector("input[type=file]")`;
    const { result } = await page.cdp("Runtime.evaluate", { expression: input });
    await page.cdp("DOM.setFileInputFiles", { files: paths, objectId: result.objectId });
    steps.push(
      `${String(paths.length)} files up to file-${String(files.size)}.txt into ${context}`,
    );
    if (person.is(0.2)) {
      await walk.pause(200);
      const name = `file-${String(files.size)}.txt`;
      const cancel = `${DROPZONE}.shadowRoot.querySelector('button[aria-label="Cancel ${name}"]')`;
      if (await hit(page, cancel)) letGo(name, "cancels");
    }
    await press(page, "Escape");
    return true;
  }

  function letGo(name: string, how: string): void {
    const file = files.get(name);
    if (file) file.isLetGo = true;
    steps.push(`${how} ${name}`);
  }

  async function triesAgain(name: string, isWrong = false, times = 1): Promise<boolean> {
    chooser = undefined;
    if (!(await hit(page, failedAct(name, "again"), times))) return false;
    await sleep(ASKS_FOR_MS);
    if (!chooser) return true;
    const wrong = join(folder, "wrong", name);
    if (isWrong) {
      await mkdir(join(folder, "wrong"), { recursive: true });
      await writeFile(wrong, "another file");
    }
    const { backendNodeId } = chooser as { backendNodeId: number };
    await page
      .cdp("DOM.setFileInputFiles", {
        files: [isWrong ? wrong : join(folder, name)],
        backendNodeId,
      })
      .catch(() => undefined);
    return true;
  }

  async function deletesViews(): Promise<boolean> {
    const answer = await fetch(`${app.origin}/api/contexts/${views.id}?confirm=1`, {
      method: "DELETE",
      headers: { [OWN]: "yes" },
    });
    if (answer.ok) kept.splice(kept.indexOf(views), 1);
    return answer.ok;
  }

  const STEP: Record<string, () => Promise<boolean>> = {
    "puts files": puts,
    "goes elsewhere": async () => {
      await goTo(page, pathOf(person.pick([tour, share, views, root]).id));
      return true;
    },
    "tries again": async () => {
      const names = await failed();
      if (names.length === 0) return false;
      return triesAgain(person.pick(names), person.is(0.2), person.pick([1, 1, 2]));
    },
    "leaves out": async () => {
      const names = await failed();
      if (names.length === 0) return false;
      const name = person.pick(names);
      const isLeft = await hit(page, failedAct(name, "leave"));
      if (isLeft) letGo(name, "leaves out");
      return isLeft;
    },
    reloads: async () => {
      if (person.is(0.5)) return false;
      await reload(page);
      await settled(page);
      return true;
    },
    waits: async () => {
      await walk.pause(1500);
      return true;
    },
    "someone deletes views": async () => person.is(0.3) && deletesViews(),
  };
  const OFTEN = ["puts files", "puts files", "tries again", "tries again", "goes elsewhere"];

  await walk.take(STEPS, STEP, OFTEN, () => walk.settles(twice));
  walk.isCalm = true;
  await page.evaluate("document.activeElement?.blur()");

  const listOf = async (context: string): Promise<string[]> => {
    const list = await truth<{ items: { name: string }[] }>(
      app,
      `contexts/${context}/items?size=100`,
    );
    return list?.items.map(({ name }) => name) ?? [];
  };

  const failedIn = async (context: string): Promise<string[]> => {
    await goTo(page, pathOf(context));
    await settled(page);
    await page.evaluate(`new Promise((resolve) => {
      const look = () => (${LISTED} ? resolve() : setTimeout(look, 25));
      look();
    })`);
    return failed();
  };

  const misses = (isTriedAgain: boolean) => async (): Promise<Fault | undefined> => {
    const wrong = (how: string): Fault => ({ rule: "files", how });
    const placed = new Map<string, number>();
    const waiting = new Set<string>();
    for (const { id } of kept) {
      const names = await listOf(id);
      const failures = await failedIn(id);
      for (const name of [...names, ...failures]) {
        const file = files.get(name);
        if (file && file.context !== id && !(id === root.id && names.includes(name))) {
          return wrong(`${name}, meant for ${file.context}, stands in ${id}`);
        }
      }
      for (const name of names) {
        if (files.get(name)?.context === id) placed.set(name, (placed.get(name) ?? 0) + 1);
      }
      for (const name of failures) waiting.add(name);
    }
    for (const [name, { context, isLetGo }] of files) {
      const count = placed.get(name) ?? 0;
      if (count > 1 || (count > 0 && waiting.has(name))) return wrong(`${name} is there twice`);
      if (isLetGo || !kept.some(({ id }) => id === context)) continue;
      if (count === 0 && !waiting.has(name)) return wrong(`${name} is lost`);
      if (count === 0 && isTriedAgain) return wrong(`${name} was tried again, and isn't there`);
    }
    return undefined;
  };

  await walk.settles(misses(false), LANDS_MS);
  for (const { id } of kept) {
    for (const name of await failedIn(id)) {
      steps.push(`tries ${name} again`);
      await walk.settles(async () => {
        if ((await listOf(id)).includes(name)) return undefined;
        if ((await failed()).includes(name)) await triesAgain(name);
        return { rule: "files", how: `${name}, tried again with no trouble, isn't there` };
      }, LANDS_MS);
    }
  }
  await walk.settles(misses(true), LANDS_MS);
}
