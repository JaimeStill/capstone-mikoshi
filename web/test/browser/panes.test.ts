// The two panes under the header: at 1280px the side pane, the sl-drawer labelled Contexts, is
// docked beside the main pane, a gutter between them; at 390px the drawer is a modal dialog the
// header's Contexts button opens and Escape closes, focus back on the button, and the main pane
// fills the row. At either width the main pane, the router's outlet, holds the view across its
// whole width between the gutters, not the 80ch reading column, and Help and Settings still open on
// ? and S. The app fills the viewport: the page itself never scrolls, the side pane's tree and the
// main pane scroll on their own, and the header and the view's tab row stay in place. Docked, the
// Contexts button and C collapse the side pane, the main pane taking its width, and show it again;
// the choice holds across a reload, and with a storage that throws the button still works for the
// page's life. The button's aria-expanded says whether the side pane shows. The side pane's head is
// the selected context's path beside the actions, glyph buttons each named and hinted, over the
// context tree, and the root context's view at the base shows the path "root", read from the
// fixture API, a tab row linking the root's context, search, and chat views with the context link
// current, the upload's dropzone, and the placeholder for the context view's activity.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { CONTEXTS } from "./support/api.ts";
import { click, mounted, openWith, press, reload, shownPath } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

const ROOT = "00000000-0000-0000-0000-000000000000";

const COLLAPSED_KEY = "mikoshi.side-pane.collapsed";

const OPENER = `document.querySelector('body > header [commandfor="contexts"][command="--toggle"]')`;

const NO_STORAGE = `Object.defineProperty(window, "localStorage", {
  get() { throw new DOMException("denied", "SecurityError"); },
});`;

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

interface Opening {
  height?: number;
  path?: string;
  script?: string;
}

async function open(
  width: number,
  t: { after(fn: () => Promise<void>): void },
  { height = 720, path = "", script }: Opening = {},
): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    if (script) {
      await page.cdp("Page.enable");
      await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: script });
    }
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await settled(page);
  return page;
}

async function settled(page: Page): Promise<void> {
  await mounted(page, "app-context");
  await page.evaluate(`customElements.whenDefined("sl-drawer")`);
  await until(page, `${OPENER}?.hasAttribute("aria-keyshortcuts")`);
}

interface Layout {
  gutter: number;
  width: number;
  mode: string;
  drawer: { left: number; right: number; display: string };
  main: { left: number; right: number };
  inside: { left: number; right: number };
  view: { left: number; right: number };
  opener: string;
  expanded: string | null;
  popup: string | null;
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
    const opener = ${OPENER};
    return {
      gutter: parseFloat(getComputedStyle(document.body).paddingInlineStart),
      width: document.documentElement.clientWidth,
      mode: drawer.matches(":state(docked)") ? "docked" : drawer.matches(":state(drawer)") ? "drawer" : "none",
      drawer: { ...box(drawer), display: getComputedStyle(drawer).display },
      main: box(document.querySelector("main")),
      inside: (({ left }, width) => ({ left, right: left + width }))(
        document.querySelector("main").getBoundingClientRect(),
        document.querySelector("main").clientWidth,
      ),
      view: box(document.querySelector("main > app-context")),
      opener: getComputedStyle(opener).display,
      expanded: opener.getAttribute("aria-expanded"),
      popup: opener.getAttribute("aria-haspopup"),
    };
  })()`);

const stored = (page: Page): Promise<string | null> =>
  page.evaluate(`localStorage.getItem(${JSON.stringify(COLLAPSED_KEY)})`);

async function docked(page: Page, shown: boolean): Promise<void> {
  await until(
    page,
    `document.body.classList.contains("side-collapsed") === ${!shown} && ${OPENER}.getAttribute("aria-expanded") === "${shown}"`,
  );
  const { gutter, width, drawer, main } = await layout(page);
  if (shown) {
    near(main.left, drawer.right + gutter, "a gutter between the panes");
  } else {
    assert.equal(drawer.display, "none", "the collapsed side pane takes no room");
    near(main.left, gutter, "the main pane starts at the gutter");
  }
  near(main.right, width - gutter, "the main pane ends at the gutter");
}

describe("at 1280px", () => {
  test("the side pane is docked beside the main pane, which spans the rest between the gutters", async (t) => {
    const page = await open(1280, t);
    const { gutter, width, mode, drawer, main, inside, view, opener, expanded, popup } =
      await layout(page);
    assert.equal(mode, "docked");
    assert.notEqual(opener, "none", "the Contexts button shows");
    assert.equal(expanded, "true", "the Contexts button says the side pane shows");
    assert.equal(popup, null, "the docked side pane is no popup");
    near(drawer.left, gutter, "the side pane starts at the gutter");
    near(main.left, drawer.right + gutter, "a gutter between the panes");
    near(main.right, width - gutter, "the main pane ends at the gutter");
    near(view.left, inside.left, "the view starts at the main pane's start");
    assert.ok(
      Math.abs(view.right - inside.right) < 1,
      "the view spans the main pane inside its scrollbar",
    );
    assert.equal(
      await page.evaluate(
        `document.querySelector("sl-drawer").shadowRoot.querySelector("aside h2").textContent`,
      ),
      "Contexts",
    );
  });

  test("the side pane's head is the selected path beside the named actions, over the context tree", async (t) => {
    const page = await open(1280, t, { path: `contexts/${CONTEXTS.psyops.id}` });
    await until(page, `!document.querySelector('sl-drawer [data-action="rename"]').disabled`);
    const side: {
      shown: string[];
      tree: string | null;
      placeholder: boolean;
      links: number;
      row: boolean;
    } = await page.evaluate(`(() => {
      const drawer = document.querySelector("sl-drawer");
      const shown = drawer.querySelectorAll("sl-context-path, button[commandfor], sl-context-tree");
      const path = drawer.querySelector(".context-selected").getBoundingClientRect();
      const actions = [...drawer.querySelectorAll(".context-actions button")].map((button) =>
        button.getBoundingClientRect());
      const tree = drawer.querySelector("sl-context-tree").getBoundingClientRect();
      return {
        shown: [...shown].map((part) => part.localName === "button" ? part.getAttribute("aria-label") : part.localName),
        tree: drawer.querySelector("sl-context-tree").shadowRoot.querySelector('[role="tree"]')?.getAttribute("aria-label") ?? null,
        placeholder: drawer.querySelector(".placeholder") !== null,
        links: drawer.querySelectorAll("a").length,
        row: actions.every((box) => box.top < path.bottom && box.bottom > path.top && box.bottom <= tree.top),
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
    assert.equal(side.links, 0, "no link to the root context");
    assert.ok(side.row, "the actions sit on the path's row, above the tree");
    assert.equal(
      await shownPath(page, "sl-drawer .context-selected sl-context-path"),
      "share/psyops",
    );
  });

  test("each action is a glyph button whose hint shows its name", async (t) => {
    const page = await open(1280, t, { path: `contexts/${CONTEXTS.psyops.id}` });
    const actions: { name: string; hint: string; popover: string | null; text: string }[] =
      await page.evaluate(`[...document.querySelectorAll("sl-drawer .context-actions button")].map((button) => {
        const hint = document.getElementById(button.getAttribute("interestfor"));
        return {
          name: button.getAttribute("aria-label"),
          hint: hint.textContent.trim(),
          popover: hint.getAttribute("popover"),
          text: button.textContent.trim(),
        };
      })`);
    assert.deepEqual(
      actions,
      ["New context", "Rename", "Move", "Delete"].map((name) => ({
        name,
        hint: name,
        popover: "hint",
        text: "",
      })),
    );
  });

  test("the Contexts button and C collapse the side pane and show it again, the choice kept across a reload", async (t) => {
    const page = await open(1280, t);
    await page.evaluate(`localStorage.removeItem(${JSON.stringify(COLLAPSED_KEY)})`);
    await click(page, `body > header [commandfor="contexts"]`);
    await docked(page, false);
    assert.equal(await stored(page), "true");
    await reload(page);
    await settled(page);
    await docked(page, false);
    await press(page, "c");
    await docked(page, true);
    assert.equal(await stored(page), null);
    await press(page, "c");
    await docked(page, false);
    await click(page, `body > header [commandfor="contexts"]`);
    await docked(page, true);
    await reload(page);
    await settled(page);
    await docked(page, true);
  });

  test("collapsing moves focus from the side pane's tree to the Contexts button", async (t) => {
    const page = await open(1280, t);
    await until(
      page,
      `document.querySelector("sl-drawer .side-tree").shadowRoot.querySelector('[role="treeitem"]')`,
    );
    await page.evaluate(`document.querySelector("sl-drawer .side-tree").focus()`);
    await press(page, "c");
    await docked(page, false);
    assert.equal(await page.evaluate(`document.activeElement === ${OPENER}`), true);
    await press(page, "c");
    await docked(page, true);
  });

  test("with a storage that throws, the Contexts button collapses the side pane for the page's life", async (t) => {
    const page = await open(1280, t, { script: NO_STORAGE });
    await docked(page, true);
    await press(page, "c");
    await docked(page, false);
    await click(page, `body > header [commandfor="contexts"]`);
    await docked(page, true);
    await press(page, "c");
    await docked(page, false);
    await reload(page);
    await settled(page);
    await docked(page, true);
  });
});

describe("at 390px", () => {
  test("the drawer is modal, the main pane fills the row, and the header's button shows", async (t) => {
    const page = await open(390, t);
    const { gutter, width, mode, drawer, main, inside, view, opener, expanded, popup } =
      await layout(page);
    assert.equal(mode, "drawer");
    assert.equal(drawer.display, "contents", "the closed drawer takes no room");
    assert.notEqual(opener, "none", "the side pane's button shows");
    assert.equal(expanded, "false", "the Contexts button says the drawer is closed");
    assert.equal(popup, "dialog");
    near(main.left, gutter, "the main pane starts at the gutter");
    near(main.right, width - gutter, "the main pane ends at the gutter");
    near(view.left, inside.left, "the view starts at the main pane's start");
    assert.ok(
      Math.abs(view.right - inside.right) < 1,
      "the view spans the main pane inside its scrollbar",
    );
    assert.equal(await page.evaluate(`document.querySelector("sl-drawer").open`), false);
  });

  test("the header's button opens the drawer, and Escape closes it, focus back on the button", async (t) => {
    const page = await open(390, t);
    await click(page, `body > header [commandfor="contexts"]`);
    await until(
      page,
      `document.querySelector("sl-drawer").shadowRoot.querySelector("dialog")?.matches(":modal")`,
    );
    const shown: { open: boolean; heading: string; tree: number; expanded: string } =
      await page.evaluate(`({
      open: document.querySelector("sl-drawer").open,
      heading: document.querySelector("sl-drawer").shadowRoot.querySelector("dialog h2").textContent,
      tree: document.querySelector("sl-drawer .side-tree").getBoundingClientRect().width,
      expanded: ${OPENER}.getAttribute("aria-expanded"),
    })`);
    assert.equal(shown.open, true);
    assert.equal(shown.heading, "Contexts");
    assert.ok(shown.tree > 0, "the context tree shows in the drawer");
    assert.equal(shown.expanded, "true");
    await press(page, "Escape");
    await until(page, `!document.querySelector("sl-drawer").open`);
    assert.equal(await page.evaluate(`document.activeElement === ${OPENER}`), true);
    assert.equal(await page.evaluate(`${OPENER}.getAttribute("aria-expanded")`), "false");
  });

  test("C opens the drawer, and a collapse stored at a wide viewport leaves it working", async (t) => {
    const page = await open(390, t, {
      script: `try { localStorage.setItem(${JSON.stringify(COLLAPSED_KEY)}, "true"); } catch {}`,
    });
    await press(page, "c");
    await until(
      page,
      `document.querySelector("sl-drawer").shadowRoot.querySelector("dialog")?.matches(":modal")`,
    );
    assert.ok(
      await page.evaluate(
        `document.querySelector("sl-drawer .side-tree").getBoundingClientRect().width > 0`,
      ),
      "the context tree shows in the drawer",
    );
    await press(page, "Escape");
    await until(page, `!document.querySelector("sl-drawer").open`);
    await page.evaluate(`localStorage.removeItem(${JSON.stringify(COLLAPSED_KEY)})`);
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

interface Scrolled {
  page: { height: number; scrollHeight: number; width: number; scrollWidth: number; y: number };
  main: { overflows: boolean; scrolled: number };
  tree: { overflows: boolean; scrolled: number };
  header: number;
  tabs: number;
  mainTop: number;
  heading: number;
}

const SCROLL = `(() => {
  const main = document.querySelector("main");
  const tree = document.querySelector("sl-drawer .side-tree");
  const top = (element) => element.getBoundingClientRect().top;
  return {
    page: {
      height: innerHeight,
      scrollHeight: document.documentElement.scrollHeight,
      width: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      y: scrollY,
    },
    main: { overflows: main.scrollHeight > main.clientHeight, scrolled: main.scrollTop },
    tree: { overflows: tree.scrollHeight > tree.clientHeight, scrolled: tree.scrollTop },
    header: top(document.querySelector("body > header")),
    tabs: top(main.querySelector(".context-tabs")),
    mainTop: top(main),
    heading: top(main.querySelector("app-context > h2")),
  };
})()`;

describe("the app fills the viewport", () => {
  test("docked, at a short viewport, the page never scrolls; the tree and the main pane scroll on their own, the header and tab row in place", async (t) => {
    const page = await open(800, t, { height: 360, path: `contexts/${CONTEXTS.psyops.id}` });
    await until(
      page,
      `document.querySelector("main sl-document-list")?.getAttribute("state") === "ready"`,
    );
    await until(
      page,
      `document.querySelector("sl-drawer .side-tree").shadowRoot.querySelector('[aria-selected="true"]')`,
    );
    const before: Scrolled = await page.evaluate(SCROLL);
    assert.equal(before.page.scrollHeight, before.page.height, "the page is the viewport tall");
    assert.equal(before.page.scrollWidth, before.page.width, "the page is the viewport wide");
    assert.ok(before.main.overflows, "the main pane's view overflows it");
    assert.ok(before.tree.overflows, "the tree overflows its box");
    await page.evaluate(`(() => {
      const main = document.querySelector("main");
      main.scrollTop = main.scrollHeight;
      const tree = document.querySelector("sl-drawer .side-tree");
      tree.scrollTop = tree.scrollHeight;
      window.scrollTo(0, 10000);
    })()`);
    const after: Scrolled = await page.evaluate(SCROLL);
    assert.equal(after.page.y, 0, "the window doesn't scroll");
    assert.ok(after.main.scrolled > 0, "the main pane scrolls");
    assert.ok(after.tree.scrolled > 0, "the tree scrolls");
    assert.equal(after.header, before.header, "the header stays");
    near(after.tabs, after.mainTop, "the tab row stays at the main pane's top");
    assert.ok(after.heading < before.heading, "the view scrolls under the tab row");
  });

  test("at 390px the page never scrolls, and the main pane scrolls on its own", async (t) => {
    const page = await open(390, t, { height: 480 });
    await until(
      page,
      `document.querySelector("main sl-document-list")?.getAttribute("state") === "ready"`,
    );
    const before: Scrolled = await page.evaluate(SCROLL);
    assert.equal(before.page.scrollHeight, before.page.height, "the page is the viewport tall");
    assert.equal(before.page.scrollWidth, before.page.width, "the page is the viewport wide");
    assert.ok(before.main.overflows, "the main pane's view overflows it");
    await page.evaluate(`document.querySelector("main").scrollTop = 10000`);
    const after: Scrolled = await page.evaluate(SCROLL);
    assert.equal(after.page.y, 0, "the window doesn't scroll");
    assert.ok(after.main.scrolled > 0, "the main pane scrolls");
    near(after.tabs, after.mainTop, "the tab row stays at the main pane's top");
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
