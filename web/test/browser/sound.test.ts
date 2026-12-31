// A sound in the item view: sl-artifact-viewer's player, its picture and its strip whole in view
// in the room that the view has left, in either layout at 390, 768, and 1280px, with the item's
// details closed and open, nothing past the page's side. The look a person chooses, in the strip
// or by V, is stored, is there from the player's first frame in the next sound and after a reload,
// and reaches another tab; a stored value that means nothing is the wave, and with a storage that
// refuses a choice it holds for the page's life. V goes one look on, wherever the focus is on the
// page and in the viewer too; it is a letter in a field, does nothing for a sound with no shape,
// and isn't bound or listed in Help on another kind of file. The player comes in a chunk of the
// build's own, and shows under a content security policy that lets media come from blobs.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { LAYOUTS } from "../../src/arrangement.ts";
import { ITEMS, SHAPELESS } from "./support/api.ts";
import type { Placed } from "./support/api.ts";
import { clickAt, press, reload } from "./support/app.ts";
import { openIn, settled } from "./support/arranged.ts";
import type { Case, Opening } from "./support/arranged.ts";
import { manifestOf, serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

const KEY = "mikoshi.sound-look";

let browser: Browser;
let app: Served;

before(async () => {
  browser = await launch();
  app = await serveBuild({ fixture: { items: [SHAPELESS] } });
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

const VIEWER = `document.querySelector("main .item-content")`;
const PART = (selector: string) => `${VIEWER}?.shadowRoot.querySelector('${selector}')`;
const LOOK = PART("button.look");
const SLIDER = PART("input[type=range]");

const pathOf = ({ item, contexts }: Placed): string => `contexts/${contexts[0]}/items/${item.id}`;

async function open(t: Case, placed: Placed, opening: Opening = {}): Promise<Page> {
  const page = await openIn(t, browser, app, pathOf(placed), opening);
  await settled(page);
  return page;
}

async function goes(page: Page, placed: Placed): Promise<void> {
  const path = JSON.stringify(pathOf(placed));
  await page.evaluate(`navigation.navigate(new URL(${path}, document.baseURI).href)
    .finished.then(() => undefined)`);
  await until(page, `${VIEWER}?.name === ${JSON.stringify(placed.item.name)}`);
}

const looks = (page: Page, name: string): Promise<unknown> =>
  until(page, `${LOOK}?.ariaLabel === "Look: ${name}"`);

const stored = (page: Page): Promise<string | null> =>
  page.evaluate(`localStorage.getItem("${KEY}")`);

const settle = (page: Page): Promise<unknown> =>
  page.evaluate("new Promise((done) => setTimeout(done, 300))");

const FRAMES = `{
  window.frames = new Set();
  const look = () => {
    const viewer = document.querySelector("main .item-content");
    const chosen = viewer?.shadowRoot?.querySelector("button.look");
    if (viewer?.look) frames.add(viewer.look);
    if (chosen) frames.add(chosen.ariaLabel);
    requestAnimationFrame(look);
  };
  look();
}`;

describe("the player has the room left, whole in view", () => {
  for (const layout of LAYOUTS) {
    for (const width of [390, 768, 1280]) {
      test(`${layout}, ${width}px`, async (t) => {
        const page = await open(t, ITEMS.tape1, { layout, width });
        await looks(page, "Wave");
        const holds = async (when: string) => {
          await settle(page);
          const { picture, strip, frame, room, sideways } = await page.evaluate(`(() => {
            const box = (it) => {
              const { left, right, top, bottom, height } = it.getBoundingClientRect();
              return { left, right, top, bottom, height };
            };
            return {
              picture: box(${PART(".picture")}),
              strip: box(${PART(".strip")}),
              frame: box(${VIEWER}),
              room: box(document.querySelector("main .item-shown")),
              sideways: [document.documentElement, document.querySelector("main"), ${VIEWER}]
                .some((it) => it.scrollWidth > it.clientWidth),
            };
          })()`);
          assert.equal(sideways, false, `${when}: nothing goes sideways`);
          assert.ok(room.bottom - frame.bottom < 8, `${when}: the viewer reaches the room's foot`);
          assert.ok(frame.bottom - strip.bottom < 3, `${when}: the strip is at its foot`);
          assert.ok(Math.abs(strip.top - picture.bottom) < 1, `${when}: under the picture`);
          assert.ok(picture.height > 200, `${when}: the picture is ${picture.height}px tall`);
          for (const { left, right, top, bottom } of [picture, strip]) {
            assert.ok(top >= room.top && bottom <= room.bottom, `${when}: whole in view`);
            assert.ok(left >= room.left && right <= room.right, `${when}: inside the room`);
          }
        };
        await holds("closed");
        await press(page, "i");
        await until(
          page,
          `[...document.querySelectorAll("main .item-details")].some((it) => it.checkVisibility())`,
        );
        await holds("with the details");
      });
    }
  }
});

describe("the look chosen", () => {
  test("is stored, and is there from the first frame in the next sound and after a reload", async (t) => {
    const page = await open(t, ITEMS.tape1, { script: FRAMES });
    await looks(page, "Wave");
    assert.equal(await stored(page), null);
    await clickAt(page, LOOK);
    await clickAt(page, `[...${VIEWER}.shadowRoot.querySelectorAll('[role="menuitemradio"]')][3]`);
    await looks(page, "Ring");
    assert.equal(await stored(page), "ring");
    await goes(page, ITEMS.notes);
    await page.evaluate("frames.clear()");
    await goes(page, ITEMS.tape2);
    await until(page, `frames.has("Look: Ring")`);
    assert.deepEqual(await page.evaluate("[...frames]"), ["ring", "Look: Ring"]);
    await reload(page);
    await until(page, `frames.has("Look: Ring")`);
    assert.deepEqual(await page.evaluate("[...frames]"), ["ring", "Look: Ring"]);
  });

  test("reaches another tab, on a sound at once and off one by the next, and one cleared is the wave", async (t) => {
    const page = await open(t, ITEMS.tape1);
    const beside = await open(t, ITEMS.tape2);
    const away = await open(t, ITEMS.tape1);
    await looks(away, "Wave");
    await goes(away, ITEMS.notes);
    await looks(beside, "Wave");
    await looks(page, "Wave");
    await press(page, "v");
    await looks(beside, "Bars");
    await goes(away, ITEMS.tape2);
    await looks(away, "Bars");
    await page.evaluate("localStorage.clear()");
    await looks(beside, "Wave");
  });

  test("is the wave where the stored value means nothing", async (t) => {
    const page = await open(t, ITEMS.tape1);
    for (const value of ["", "Ring", "waterfall"]) {
      await page.evaluate(`localStorage.setItem("${KEY}", ${JSON.stringify(value)})`);
      await reload(page);
      await looks(page, "Wave");
      assert.equal(await page.evaluate(`${VIEWER}.look`), "wave", value);
    }
  });

  test("holds while the page is open where a storage refuses it", async (t) => {
    const page = await open(t, ITEMS.tape1, {
      script: `Object.defineProperty(window, "localStorage", {
        get() { throw new DOMException("denied", "SecurityError"); },
      });`,
    });
    await looks(page, "Wave");
    await press(page, "v");
    await looks(page, "Bars");
    await goes(page, ITEMS.tape2);
    await looks(page, "Bars");
  });
});

const HELP_KEYS = `[...document.querySelectorAll("#help .help-app tr")]
  .map((row) => row.textContent.replace(/\\s+/g, " ").trim())`;

async function helped(page: Page): Promise<string[]> {
  await press(page, "?");
  await until(page, `document.querySelector("#help").open && ${HELP_KEYS}.length > 0`);
  const keys: string[] = await page.evaluate(HELP_KEYS);
  await press(page, "Escape");
  await until(page, `!document.querySelector("#help").open`);
  return keys;
}

describe("V", () => {
  test("goes one look on, from the page and once from inside the viewer, and round to the first", async (t) => {
    const page = await open(t, ITEMS.tape1);
    await looks(page, "Wave");
    await page.evaluate(`{
      window.changes = [];
      ${VIEWER}.addEventListener("look-change", ({ detail }) => changes.push(detail.look));
    }`);
    await press(page, "v");
    await looks(page, "Bars");
    await page.evaluate(`${SLIDER}.focus()`);
    assert.ok(await page.evaluate(`${VIEWER}.shadowRoot.activeElement === ${SLIDER}`));
    await press(page, "v");
    await looks(page, "Line");
    await page.evaluate("document.activeElement.blur()");
    for (const name of ["Ring", "Spectrogram", "Wave"]) {
      await press(page, "v");
      await looks(page, name);
    }
    assert.deepEqual(await page.evaluate("changes"), [
      "bars",
      "line",
      "ring",
      "spectrogram",
      "wave",
    ]);
    assert.equal(await stored(page), "wave");
  });

  test("is a letter in a field, and waits under a dialog", async (t) => {
    const page = await open(t, ITEMS.tape1);
    await looks(page, "Wave");
    const field = `document.querySelector('body > header form[role="search"] input')`;
    await clickAt(page, field);
    await press(page, "v");
    assert.equal(await page.evaluate(`${field}.value`), "v");
    await page.evaluate("document.activeElement.blur()");
    await press(page, "s");
    await until(page, `document.querySelector("#settings").open`);
    await press(page, "v");
    await settle(page);
    assert.deepEqual([await page.evaluate(`${VIEWER}.look`), await stored(page)], ["wave", null]);
  });

  test("is in Help on a sound, and neither there nor bound on another kind of file", async (t) => {
    const page = await open(t, ITEMS.tape1);
    await looks(page, "Wave");
    const NEXT = "VGo to a sound's next look";
    assert.ok((await helped(page)).includes(NEXT));
    for (const placed of [ITEMS.notes, ITEMS.plan, ITEMS.opord]) {
      await goes(page, placed);
      await until(page, `${VIEWER}.state === "ready"`);
      assert.ok(!(await helped(page)).some((row) => row.startsWith("V")), placed.item.name);
      await press(page, "v");
    }
    await settle(page);
    assert.equal(await stored(page), null);
  });

  test("does nothing for a sound with no shape, which has no look to choose", async (t) => {
    const page = await open(t, SHAPELESS);
    await until(page, `${SLIDER}?.ariaValueText?.endsWith("0:05")`);
    await until(page, `!${LOOK}`);
    await press(page, "v");
    await page.evaluate(`${SLIDER}.focus()`);
    await press(page, "v");
    await settle(page);
    assert.deepEqual([await page.evaluate(`${VIEWER}.look`), await stored(page)], ["wave", null]);
  });
});

test("the player is a chunk of its own, and shows under a policy that lets media come from blobs", async (t) => {
  const chunks = Object.entries(manifestOf()).filter(([key]) => key.endsWith("/sound/player.js"));
  assert.equal(chunks.length, 1);
  const [[, { file }]] = chunks;
  const page = await open(t, ITEMS.notes, {
    script: `window.refused = [];
      document.addEventListener("securitypolicyviolation", ({ violatedDirective, blockedURI }) =>
        refused.push(violatedDirective + " " + blockedURI));
      new MutationObserver((_, watching) => {
        if (!document.head) return;
        watching.disconnect();
        const policy = document.createElement("meta");
        policy.httpEquiv = "Content-Security-Policy";
        policy.content = "script-src 'self'; connect-src 'self'; worker-src 'none'; media-src blob:";
        document.head.prepend(policy);
      }).observe(document, { childList: true, subtree: true });`,
  });
  const loaded = `performance.getEntriesByType("resource").some(({ name }) => name.endsWith("${file}"))`;
  assert.equal(await page.evaluate(loaded), false, "nothing loads it before a sound");
  await goes(page, ITEMS.tape1);
  await looks(page, "Wave");
  assert.equal(await page.evaluate(loaded), true);
  await settle(page);
  assert.equal(await page.evaluate(`${LOOK} != null`), true, "it has a shape");
  await page.cdp("Runtime.evaluate", {
    expression: `void ${PART("audio")}.play()`,
    userGesture: true,
  });
  await until(page, `${PART("audio")}.currentTime > 0`);
  assert.deepEqual(await page.evaluate("refused"), []);
});
