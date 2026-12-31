// The page's glyphs: the page module draws each from web-icons' module, the very svg it exports, so
// the page shows sidebar-expand-16 on the Contexts button, search-16 and x-16 on the search's
// button and its Close, upload-16 on Upload, question-16 on Help, gear-16 on Settings,
// kebab-horizontal-16 on the header's menu, plus-16, pencil-16, file-moved-16, trash-16, and
// shield-16 on the side pane's New context, Rename, Move, Delete, and Tool rules, and x-16 on each
// dialog's Close, and writes no data-icon marker.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import moved from "@standards-lab/web-icons/octicon/file-moved-16";
import gear from "@standards-lab/web-icons/octicon/gear-16";
import kebab from "@standards-lab/web-icons/octicon/kebab-horizontal-16";
import pencil from "@standards-lab/web-icons/octicon/pencil-16";
import plus from "@standards-lab/web-icons/octicon/plus-16";
import question from "@standards-lab/web-icons/octicon/question-16";
import search from "@standards-lab/web-icons/octicon/search-16";
import shield from "@standards-lab/web-icons/octicon/shield-16";
import sidebar from "@standards-lab/web-icons/octicon/sidebar-expand-16";
import trash from "@standards-lab/web-icons/octicon/trash-16";
import upload from "@standards-lab/web-icons/octicon/upload-16";
import x from "@standards-lab/web-icons/octicon/x-16";
import { launch } from "@standards-lab/web-tooling/browser.js";
import type { Browser } from "@standards-lab/web-tooling/browser.js";

import { mounted } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

const GLYPHS: Record<string, string> = {
  '[commandfor="contexts"][command="--toggle"]': sidebar,
  ".header-search-open": search,
  ".header-search-close": x,
  '[commandfor="upload"][command="show-modal"]': upload,
  '[commandfor="help"][command="show-modal"]': question,
  '[commandfor="settings"][command="show-modal"]': gear,
  ".header-more": kebab,
  '[data-action="create"]': plus,
  '[data-action="rename"]': pencil,
  '[data-action="move"]': moved,
  '[data-action="delete"]': trash,
  '[data-action="rules"]': shield,
  '#help [command="close"]': x,
  '#settings [command="close"]': x,
  '#upload [command="close"]': x,
  '#context-rules [command="close"]': x,
};

let browser: Browser;
let app: Served;

before(async () => {
  browser = await launch();
  app = await serveBuild();
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

async function glyphs(
  url: string,
  t: { after(fn: () => Promise<void>): void },
): Promise<{ markers: number; filled: Record<string, boolean> }> {
  const page = await browser.open(url);
  t.after(() => page.close());
  await mounted(page, "app-context");
  return page.evaluate(`(() => {
    const filled = {};
    for (const [selector, markup] of Object.entries(${JSON.stringify(GLYPHS)})) {
      const svgs = document.querySelector(selector).querySelectorAll("svg");
      const template = document.createElement("template");
      template.innerHTML = markup;
      filled[selector] =
        svgs.length === 1 && template.content.firstElementChild.isEqualNode(svgs[0]);
    }
    return { markers: document.querySelectorAll("[data-icon]").length, filled };
  })()`);
}

const all = Object.fromEntries(Object.keys(GLYPHS).map((selector) => [selector, true]));

test("the page module draws every glyph and writes no marker", async (t) => {
  assert.deepEqual(await glyphs(`${app.origin}${app.base}`, t), { markers: 0, filled: all });
});
