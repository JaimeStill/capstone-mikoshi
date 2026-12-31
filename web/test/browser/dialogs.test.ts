// The header's Upload, Help, and Settings: U, ?, and S, bound through the foundation's keys.js by
// each glyph button's data-keys, open the Upload, Help, and Settings dialogs as modals, focus
// never on the Close: Upload on its tree, Help on its heading, and Settings on its first row's
// checked radio, the color; Help, fit to its content, lists their keys, the Contexts button's C,
// the search field's /, the Notices button's N, the Signals button's F, and T, which opens the
// list of all chats, eight keys, in the header's order at every width, over those of its controls,
// and Settings, wide, lists every built-in profile in its sl-settings; Upload is wide too. Escape,
// and each dialog's Close, close it with no script of the app's, and focus returns to the button
// that opened it, whether focused before its key or clicked. N opens the notices popover, which
// says there are none, and Escape closes it.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { click, mounted, press } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

const DIALOGS = [
  { id: "upload", key: "u", name: "Upload", width: "wide", focus: "sl-context-tree" },
  { id: "help", key: "?", name: "Help", width: "fit", focus: "help-title" },
  {
    id: "settings",
    key: "s",
    name: "Settings",
    width: "wide",
    focus: "color:zen:checked",
  },
] as const;

type Dialog = (typeof DIALOGS)[number];

const opener = (dialog: Dialog): string =>
  `document.querySelector('body > header .header-actions [commandfor="${dialog.id}"][command="show-modal"]')`;

const closer = (dialog: Dialog): string =>
  `document.querySelector('#${dialog.id} > .dialog-header [commandfor="${dialog.id}"][command="close"]')`;

const focused = (dialog: Dialog): string => `(() => {
  const active = document.activeElement.shadowRoot?.activeElement?.closest("fieldset")
    ? document.activeElement.shadowRoot.activeElement
    : document.activeElement;
  return active === ${opener(dialog)}
    ? "opener"
    : active.matches("input[type=radio]")
      ? [active.name, active.value, active.checked ? "checked" : "unchecked"].join(":")
      : active.id || active.localName;
})()`;

const shown = (
  page: Page,
  dialog: Dialog,
): Promise<{ open: boolean; modal: boolean; focus: string }> =>
  page.evaluate(`(() => {
    const dialog = document.querySelector("#${dialog.id}");
    return {
      open: dialog.open,
      modal: dialog.matches(":modal"),
      focus: ${focused(dialog)},
    };
  })()`);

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

async function open(t: { after(fn: () => Promise<void>): void }): Promise<Page> {
  const page = await browser.open(`${app.origin}${app.base}`);
  t.after(() => page.close());
  await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  await mounted(page, "app-context");
  for (const dialog of DIALOGS) {
    await until(page, `${opener(dialog)}?.hasAttribute("aria-keyshortcuts")`);
  }
  await page.evaluate(`Promise.all(["sl-settings"].map((tag) =>
    customElements.whenDefined(tag)))`);
  return page;
}

test("each header button shows its key, and opens Help fit to its content and Upload and Settings filling the cap", async (t) => {
  const page = await open(t);
  for (const dialog of DIALOGS) {
    assert.equal(
      await page.evaluate(`${opener(dialog)}.innerText.trim()`),
      dialog.key.toUpperCase(),
      dialog.name,
    );
    await press(page, dialog.key);
    await until(page, `document.querySelector("#${dialog.id}").open`);
    const { width, fit, cap }: { width: number; fit: number; cap: number } =
      await page.evaluate(`(() => {
      const dialog = document.querySelector("#${dialog.id}");
      const width = dialog.getBoundingClientRect().width;
      dialog.style.inlineSize = "fit-content";
      const fit = dialog.getBoundingClientRect().width;
      dialog.style.inlineSize = "100vw";
      const cap = dialog.getBoundingClientRect().width;
      dialog.style.inlineSize = "";
      return { width, fit, cap };
    })()`);
    if (dialog.width === "fit") {
      assert.equal(width, fit, `${dialog.name} fits its content`);
      assert.ok(width < cap, `${dialog.name}, ${width}px, is narrower than the cap, ${cap}px`);
    } else {
      assert.equal(width, cap, `${dialog.name}, ${width}px, fills the cap, ${cap}px`);
    }
    await press(page, "Escape");
    await until(page, `!document.querySelector("#${dialog.id}").open`);
  }
});

test("U, ?, and S open their dialogs as modals, Upload's focus on its tree, Help's on its heading, and Settings' on its checked color, Escape closes each, and focus returns to the opener", async (t) => {
  const page = await open(t);
  for (const dialog of DIALOGS) {
    await page.evaluate(`${opener(dialog)}.focus()`);
    await press(page, dialog.key);
    await until(page, `document.querySelector("#${dialog.id}").open`);
    await until(page, `${focused(dialog)} === ${JSON.stringify(dialog.focus)}`);
    const opened = await shown(page, dialog);
    assert.equal(opened.open && opened.modal, true, `${dialog.key} opens ${dialog.name}`);
    assert.equal(opened.focus, dialog.focus, `focus moves into ${dialog.name}`);
    await press(page, "Escape");
    await until(page, `!document.querySelector("#${dialog.id}").open`);
    assert.deepEqual(
      await shown(page, dialog),
      { open: false, modal: false, focus: "opener" },
      `Escape closes ${dialog.name}`,
    );
  }
});

test("each opener clicked opens its dialog, whose Close shows Esc, closes it, and returns focus to the opener", async (t) => {
  const page = await open(t);
  for (const dialog of DIALOGS) {
    await click(page, `body > header [commandfor="${dialog.id}"]`);
    await until(page, `document.querySelector("#${dialog.id}").open`);
    assert.equal(await page.evaluate(`${closer(dialog)}.innerText.trim()`), "Esc");
    await page.evaluate(`${closer(dialog)}.click()`);
    await until(page, `!document.querySelector("#${dialog.id}").open`);
    assert.equal((await shown(page, dialog)).focus, "opener", dialog.name);
  }
});

const APP_KEYS = [
  ["C", "Contexts"],
  ["/", "Search"],
  ["U", "Upload"],
  ["N", "Notices"],
  ["F", "Signals"],
  ["?", "Help"],
  ["S", "Settings"],
  ["T", "All chats"],
];

const CONTROL_KEYS = [
  ["↑ ↓ Home End", "Go through a tree, a list, or a menu"],
  ["← →", "Close and open a context in a tree"],
  ["Enter Space", "Open or choose what has the focus"],
  ["Enter", "Send a message"],
  ["Shift+Enter", "Begin a new line in a message"],
  ["Esc", "Close a dialog, a menu, or the side pane over the page"],
];

for (const width of [1280, 768, 390]) {
  test(`at ${width}px Help lists the app's eight keys in the same order, each once, and under them those of its controls`, async (t) => {
    const page = await open(t);
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const folded = `document.querySelector("body > header .header-more").checkVisibility()`;
    await until(page, `${folded} === ${width === 390}`);
    await press(page, "?");
    await until(page, `document.querySelector("#help").open`);
    const rows: string[][] = await page.evaluate(`[...document.querySelectorAll("#help tr")]
      .map((row) => [...row.cells].map((cell) => cell.innerText.replace(/\\s+/g, " ").trim()))`);
    assert.deepEqual(rows, [["Keys", "Action"], ...APP_KEYS, ["In a control"], ...CONTROL_KEYS]);
    assert.equal(
      await page.evaluate(`(() => {
        const { left, right } = document.querySelector("#help").getBoundingClientRect();
        const body = document.querySelector("#help .dialog-body");
        return left >= 0 && right <= innerWidth && body.scrollWidth <= body.clientWidth;
      })()`),
      true,
      "nothing scrolls sideways",
    );
  });
}

test("Help says which keys the reader's settings turn off", async (t) => {
  const page = await open(t);
  const set = (value: string) =>
    page.evaluate(`localStorage.setItem("web-foundation.keys", ${JSON.stringify(value)})`);
  try {
    await set('{"enabled":false}');
    await click(page, 'body > header [commandfor="help"]');
    await until(page, `document.querySelector("#help").open`);
    assert.deepEqual(
      await page.evaluate(`[...document.querySelectorAll("#help .help-app td:first-child")]
        .map((cell) => cell.textContent)`),
      APP_KEYS.map(([key]) => `${key} off`),
    );
  } finally {
    await set("{}");
  }
});

test("N opens the notices popover, which says there are none, and Escape closes it", async (t) => {
  const page = await open(t);
  await press(page, "n");
  await until(page, `document.querySelector("#notices").matches(":popover-open")`);
  assert.deepEqual(
    await page.evaluate(`({
      empty: document.querySelector("#notices .notices-empty").checkVisibility(),
      listed: document.querySelector("#notices .notices-list").checkVisibility(),
      count: document.querySelector(".notices-button .notices-count").hidden,
    })`),
    { empty: true, listed: false, count: true },
  );
  await press(page, "Escape");
  await until(page, `!document.querySelector("#notices").matches(":popover-open")`);
});

test("Settings lists every built-in profile: four colors, two spaces, two types, the code lines, and last the layouts", async (t) => {
  const page = await open(t);
  await press(page, "s");
  await until(page, `document.querySelector("#settings").open`);
  const options = await page.evaluate(`Object.fromEntries([...document.querySelector("sl-settings")
    .shadowRoot.querySelectorAll("[data-section]")].map((row) => [row.querySelector("legend").textContent,
    [...row.querySelectorAll("input")].map((input) => input.value)]))`);
  assert.deepEqual(options, {
    Color: ["zen", "github", "catppuccin", "everforest"],
    Scheme: ["system", "light", "dark"],
    Space: ["regular", "compact"],
    Type: ["mono", "sans"],
    "Code lines": ["wrap", "scroll"],
    Layout: ["standard", "places"],
  });
});
