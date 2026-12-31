// The bar of actions (src/views/action-bar.ts) with an item's actions, Download, Details, and,
// apart, Delete, in the built client's page, whose sheets draw it. The most room shows their words
// and the key of Details, then the words go first from all but Download, the main one, then from it
// too; with nothing that folds there is no menu, and Delete stays in sight. An action turned on
// says so, and one that can't be used isn't done by a press, which says why. A chat's bar is
// chat-head.test.ts's.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import download from "@standards-lab/web-icons/octicon/download-16";
import info from "@standards-lab/web-icons/octicon/info-16";
import trash from "@standards-lab/web-icons/octicon/trash-16";
import { launch } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";
import { rolldown } from "rolldown";

import { clickAt, mounted, press } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

let browser: Browser;
let app: Served;
let script: string;

before(async () => {
  const bundle = await rolldown({ input: "src/views/action-bar.ts" });
  const { output } = await bundle.generate({ format: "iife", name: "bar" });
  script = output[0].code;
  await bundle.close();
  browser = await launch();
  app = await serveBuild();
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

const NAME = "deliveries-at-night.md";
const GONE = "This file is gone.";
const FREE = { download: undefined, details: undefined, delete: undefined };
const button = (id: string) =>
  `document.querySelector('.action-bar-actions > [data-action="${id}"]')`;

async function open(t: { after(fn: () => Promise<void>): void }): Promise<Page> {
  const page = await browser.open(`${app.origin}${app.base}`);
  t.after(() => page.close());
  await mounted(page, "app-context");
  await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.evaluate(`${script}
    globalThis.pressed = [];
    const does = (id) => () => pressed.push(id);
    globalThis.shown = new bar.ActionBar({
      id: "item",
      label: "File actions",
      actions: [
        { id: "download", word: "Download", glyph: ${JSON.stringify(download)}, isMain: true, press: does("download") },
        { id: "details", word: "Details", glyph: ${JSON.stringify(info)}, key: "I", press: does("details") },
        { id: "delete", word: "Delete", glyph: ${JSON.stringify(trash)}, destroys: true, press: does("delete") },
      ],
    }, new AbortController().signal);
    document.querySelector("main").replaceChildren(shown.element);
    shown.show("${NAME}", {});`);
  return page;
}

interface Drawn {
  shown: string[];
  names: string[];
  apart: boolean;
  isWithin: boolean;
}

const drawnAt = (page: Page, width: number): Promise<Drawn> =>
  page.evaluate(`(async () => {
    const { element } = shown;
    element.style.inlineSize = "${width}px";
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const buttons = [...element.querySelectorAll(".action-bar-actions > button")]
      .filter((it) => it.checkVisibility());
    const at = buttons.map((it) => it.getBoundingClientRect());
    return {
      shown: buttons.map((it) => it.innerText.trim().replace(/\\s+/g, " ")),
      names: buttons.map((it) => it.ariaLabel),
      apart: at[2].left - at[1].right > at[1].left - at[0].right,
      isWithin: at[2].right <= element.getBoundingClientRect().right,
    };
  })()`);

test("an item's bar gives way by its room, the key first and the main action's word last, with no menu", async (t) => {
  const page = await open(t);
  const forms: string[][] = [];
  for (let width = 900; width >= 200; width -= 10) {
    const { shown, names, apart, isWithin } = await drawnAt(page, width);
    assert.deepEqual(names, ["Download", "Details", "Delete"], `${width}px`);
    assert.ok(apart && isWithin, `${width}px`);
    if (String(forms.at(-1)) !== String(shown)) forms.push(shown);
  }
  assert.deepEqual(forms.slice(0, 4), [
    ["Download", "Details I", "Delete"],
    ["Download", "Details", "Delete"],
    ["Download", "", ""],
    ["", "", ""],
  ]);
  assert.equal(await page.evaluate(`shown.element.querySelector("[role=menu]")`), null);
});

test("an action turned on says so and looks it, and off again", async (t) => {
  const page = await open(t);
  const look = () =>
    page.evaluate(`(({ ariaPressed }, { backgroundColor }) => [ariaPressed, backgroundColor])(
      ${button("details")}, getComputedStyle(${button("details")}))`) as Promise<[string, string]>;
  await page.evaluate(`shown.turn("details", false)`);
  const off = await look();
  await page.evaluate(`shown.turn("details", true)`);
  const on = await look();
  assert.deepEqual([off[0], on[0]], ["false", "true"]);
  assert.notEqual(on[1], off[1]);
  await page.evaluate(`shown.turn("details", false)`);
  assert.deepEqual(await look(), off);
  assert.equal(await page.evaluate(`${button("delete")}.ariaPressed`), null);
});

test("an action that can't be used isn't done, by pointer or key, and says why until it can", async (t) => {
  const page = await open(t);
  const show = (refusals: object) =>
    page.evaluate(`shown.show("${NAME}", ${JSON.stringify(refusals)})`);
  await show({ ...FREE, delete: GONE });
  await clickAt(page, button("delete"));
  await page.evaluate(`${button("delete")}.focus()`);
  await press(page, "Enter");
  assert.deepEqual(
    await page.evaluate(`(() => {
      const hint = document.querySelector("#item-delete-hint");
      return [pressed, hint.matches(":popover-open"), hint.innerText, ${button("delete")}.ariaDescription];
    })()`),
    [[], true, `Delete. ${GONE}`, GONE],
  );
  await show(FREE);
  for (const id of ["download", "details", "delete"]) await clickAt(page, button(id));
  assert.deepEqual(await page.evaluate("pressed"), ["download", "details", "delete"]);
});
