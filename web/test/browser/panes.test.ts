// The two panes under the header: at 1280px the side pane, the sl-drawer labelled Contexts, is
// docked beside the main pane, a gutter between them, the side pane's button hidden; at 390px the
// drawer is a modal dialog the header's button opens and Escape closes, focus back on the button,
// and the main pane fills the row. At either width the main pane, the router's outlet, holds the
// view across its whole width between the gutters, not the 80ch reading column, and Help and
// Settings still open on ? and S. The side pane holds the selection, its actions, and the context
// tree, and the root context's view at the base shows the path "root", read from the fixture API, a
// tab row linking the root's context, search, and chat views with the context link current, the
// upload's dropzone, and the placeholder for the context view's activity.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { click, mounted, openWith, press, shownPath } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

const ROOT = "00000000-0000-0000-0000-000000000000";

const OPENER = `document.querySelector('body > header [commandfor="contexts"][command="--show"]')`;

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

async function open(width: number, t: { after(fn: () => Promise<void>): void }): Promise<Page> {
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
  await page.goto(`${app.origin}${app.base}`);
  await mounted(page, "app-context");
  await page.evaluate(`customElements.whenDefined("sl-drawer")`);
  return page;
}

interface Layout {
  gutter: number;
  width: number;
  mode: string;
  drawer: { left: number; right: number; display: string };
  main: { left: number; right: number };
  view: { left: number; right: number };
  opener: string;
}

function near(actual: number, expected: number, message: string): void {
  assert.ok(Math.abs(actual - expected) < 0.5, `${message}: ${actual}, not ${expected}`);
}

const layout = (page: Page): Promise<Layout> =>
  page.evaluate(`(() => {
    const box = (element) => {
      const { left, right } = element.getBoundingClientRect();
      return { left, right };
    };
    const drawer = document.querySelector("sl-drawer");
    return {
      gutter: parseFloat(getComputedStyle(document.body).paddingInlineStart),
      width: document.documentElement.clientWidth,
      mode: drawer.matches(":state(docked)") ? "docked" : drawer.matches(":state(drawer)") ? "drawer" : "none",
      drawer: { ...box(drawer), display: getComputedStyle(drawer).display },
      main: box(document.querySelector("main")),
      view: box(document.querySelector("main > app-context")),
      opener: getComputedStyle(${OPENER}).display,
    };
  })()`);

describe("at 1280px", () => {
  test("the side pane is docked beside the main pane, which spans the rest between the gutters", async (t) => {
    const page = await open(1280, t);
    const { gutter, width, mode, drawer, main, view, opener } = await layout(page);
    assert.equal(mode, "docked");
    assert.equal(opener, "none", "the side pane's button is hidden");
    near(drawer.left, gutter, "the side pane starts at the gutter");
    near(main.left, drawer.right + gutter, "a gutter between the panes");
    near(main.right, width - gutter, "the main pane ends at the gutter");
    assert.deepEqual(view, main, "the view spans the main pane");
    assert.equal(
      await page.evaluate(
        `document.querySelector("sl-drawer").shadowRoot.querySelector("aside h2").textContent`,
      ),
      "Contexts",
    );
  });

  test("the side pane holds the selection, its actions, and the context tree, and no placeholder", async (t) => {
    const page = await open(1280, t);
    const side: { shown: string[]; tree: string | null; placeholder: boolean } =
      await page.evaluate(`(() => {
        const drawer = document.querySelector("sl-drawer");
        const shown = drawer.querySelectorAll("sl-context-path, button[commandfor], sl-context-tree");
        return {
          shown: [...shown].map((part) => part.localName === "button" ? part.textContent : part.localName),
          tree: drawer.querySelector("sl-context-tree").shadowRoot.querySelector('[role="tree"]')?.getAttribute("aria-label") ?? null,
          placeholder: drawer.querySelector(".placeholder") !== null,
        };
      })()`);
    assert.deepEqual(side.shown, [
      "sl-context-path",
      "New context",
      "Rename",
      "Move",
      "Delete",
      "sl-context-tree",
    ]);
    assert.equal(side.tree, "Context tree");
    assert.equal(side.placeholder, false);
  });
});

describe("at 390px", () => {
  test("the drawer is modal, the main pane fills the row, and the header's button shows", async (t) => {
    const page = await open(390, t);
    const { gutter, width, mode, drawer, main, view, opener } = await layout(page);
    assert.equal(mode, "drawer");
    assert.equal(drawer.display, "contents", "the closed drawer takes no room");
    assert.notEqual(opener, "none", "the side pane's button shows");
    near(main.left, gutter, "the main pane starts at the gutter");
    near(main.right, width - gutter, "the main pane ends at the gutter");
    assert.deepEqual(view, main, "the view spans the main pane");
    assert.equal(await page.evaluate(`document.querySelector("sl-drawer").open`), false);
  });

  test("the header's button opens the drawer, and Escape closes it, focus back on the button", async (t) => {
    const page = await open(390, t);
    await click(page, `body > header [commandfor="contexts"]`);
    await until(
      page,
      `document.querySelector("sl-drawer").shadowRoot.querySelector("dialog")?.matches(":modal")`,
    );
    const shown: { open: boolean; heading: string; tree: number } = await page.evaluate(`({
      open: document.querySelector("sl-drawer").open,
      heading: document.querySelector("sl-drawer").shadowRoot.querySelector("dialog h2").textContent,
      tree: document.querySelector("sl-drawer > sl-context-tree").getBoundingClientRect().width,
    })`);
    assert.equal(shown.open, true);
    assert.equal(shown.heading, "Contexts");
    assert.ok(shown.tree > 0, "the context tree shows in the drawer");
    await press(page, "Escape");
    await until(page, `!document.querySelector("sl-drawer").open`);
    assert.equal(await page.evaluate(`document.activeElement === ${OPENER}`), true);
  });

  test("? and S still open Help and Settings", async (t) => {
    const page = await open(390, t);
    for (const [key, id] of [
      ["?", "help"],
      ["s", "settings"],
    ] as const) {
      await until(
        page,
        `document.querySelector('[commandfor="${id}"][command="show-modal"]')?.hasAttribute("aria-keyshortcuts")`,
      );
      await press(page, key);
      await until(page, `document.querySelector("#${id}").matches(":modal")`);
      await press(page, "Escape");
      await until(page, `!document.querySelector("#${id}").open`);
    }
  });
});

test("the root context's view shows its path, its tab row with the context link current, its dropzone, and its placeholder", async (t) => {
  const page = await open(1280, t);
  const path = await shownPath(
    page,
    "main > app-context .context-tabs .context-path sl-context-path",
  );
  const view: {
    label: string;
    links: { text: string; href: string; current: string | null }[];
    text: string;
    dropzone: boolean;
  } = await page.evaluate(`(() => {
    const view = document.querySelector("main > app-context");
    return {
      label: view.querySelector(".context-tabs nav").getAttribute("aria-label"),
      links: [...view.querySelectorAll(".context-tabs nav a")].map((link) => ({
        text: link.textContent,
        href: link.href,
        current: link.getAttribute("aria-current"),
      })),
      text: view.querySelector(".placeholder").innerText,
      dropzone: view.querySelector("sl-upload-dropzone") !== null,
    };
  })()`);
  const base = `${app.origin}${app.base}`;
  assert.equal(path, "root");
  assert.equal(view.label, "Context views");
  assert.deepEqual(view.links, [
    { text: "Context", href: base, current: "page" },
    { text: "Search", href: `${base}contexts/${ROOT}/search`, current: null },
    { text: "Chat", href: `${base}contexts/${ROOT}/chat`, current: null },
  ]);
  assert.ok(view.dropzone, "the view holds the upload's dropzone");
  assert.match(view.text, /the context view's activity, a placeholder/);
  assert.match(view.text, /signal-flow task fills it/);
  assert.ok(view.text.includes("sl-event-log"), "the placeholder names sl-event-log");
});
