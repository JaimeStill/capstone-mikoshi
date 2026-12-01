// The two panes under the header: at 1280px the side pane, the sl-drawer labelled Contexts, is
// docked against the viewport's inline start, its block end, and the header's foot, and the main
// pane meets it, no gap between them, the header and the main pane reaching the viewport's inline
// end; once the drawer draws frameless, as web-components v0.3.0's does, the docked side pane shows
// no frame and no heading, its heading still its name. At 390px the drawer is a modal dialog the
// header's Contexts button opens and Escape closes, focus back on the button, its heading shown,
// and the main pane fills the row; with text at 200% nothing reaches past the viewport. At either
// width the main pane, the router's outlet, holds the view across its whole width inside its own
// padding, not the 80ch reading column, and Help and Settings still open on ? and S. The app fills
// the viewport: the page itself never scrolls, the side pane's tree and the main pane scroll on
// their own, and the header and the view's tab row stay in place. Docked, the Contexts button and T
// collapse the side pane, the main pane taking its width, and show it again, and C does nothing;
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

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface Layout {
  width: number;
  height: number;
  mode: string;
  header: Box;
  drawer: Box & { display: string };
  main: Box;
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
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return { left, right, top, bottom };
    };
    const drawer = document.querySelector("sl-drawer");
    const main = document.querySelector("main");
    const opener = ${OPENER};
    const padding = getComputedStyle(main);
    const start = main.getBoundingClientRect().left + main.clientLeft;
    return {
      width: document.documentElement.clientWidth,
      height: document.documentElement.clientHeight,
      mode: drawer.matches(":state(docked)") ? "docked" : drawer.matches(":state(drawer)") ? "drawer" : "none",
      header: box(document.querySelector("body > header")),
      drawer: { ...box(drawer), display: getComputedStyle(drawer).display },
      main: box(main),
      inside: {
        left: start + parseFloat(padding.paddingLeft),
        right: start + main.clientWidth - parseFloat(padding.paddingRight),
      },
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
  const { width, drawer, main } = await layout(page);
  if (shown) {
    near(main.left, drawer.right, "the main pane meets the side pane");
  } else {
    assert.equal(drawer.display, "none", "the collapsed side pane takes no room");
    near(main.left, 0, "the main pane starts at the viewport's edge");
  }
  near(main.right, width, "the main pane ends at the viewport's edge");
}

async function inset(page: Page): Promise<void> {
  const { inside, main, view } = await layout(page);
  assert.ok(inside.left > main.left, "the main pane pads its content off its start");
  near(view.left, inside.left, "the view starts inside the main pane's padding");
  assert.ok(
    Math.abs(view.right - inside.right) < 1,
    "the view spans the main pane inside its padding and scrollbar",
  );
}

const FRAME = `(() => {
  const drawer = document.querySelector("sl-drawer");
  const aside = drawer.shadowRoot.querySelector("aside");
  const style = getComputedStyle(aside);
  const heading = aside.querySelector("header").getBoundingClientRect();
  const pane = document.querySelector("sl-drawer .side-pane").getBoundingClientRect();
  const host = drawer.getBoundingClientRect();
  const end = parseFloat(getComputedStyle(drawer).borderInlineEndWidth);
  return {
    frameless: "frameless" in drawer,
    border: ["Top", "Right", "Bottom", "Left"].map((side) => parseFloat(style["border" + side + "Width"])),
    radius: parseFloat(style.borderTopLeftRadius) + parseFloat(style.borderTopRightRadius),
    heading: { width: heading.width, height: heading.height },
    name: aside.getAttribute("aria-labelledby") === "title" ? aside.querySelector("#title").textContent : null,
    pane: {
      left: pane.left - host.left,
      right: host.right - end - pane.right,
      top: pane.top - host.top,
      bottom: host.bottom - pane.bottom,
    },
  };
})()`;

describe("at 1280px", () => {
  test("the side pane is docked against the viewport's edge and the header, the main pane meeting it", async (t) => {
    const page = await open(1280, t);
    const { width, height, mode, header, drawer, main, opener, expanded, popup } =
      await layout(page);
    assert.equal(mode, "docked");
    assert.notEqual(opener, "none", "the Contexts button shows");
    assert.equal(expanded, "true", "the Contexts button says the side pane shows");
    assert.equal(popup, null, "the docked side pane is no popup");
    near(header.left, 0, "the header starts at the viewport's edge");
    near(header.right, width, "the header ends at the viewport's edge");
    near(header.top, 0, "the header starts at the viewport's top");
    near(drawer.left, 0, "the side pane starts at the viewport's edge");
    near(drawer.top, header.bottom, "the side pane meets the header");
    near(drawer.bottom, height, "the side pane reaches the viewport's foot");
    near(main.left, drawer.right, "the main pane meets the side pane");
    near(main.top, header.bottom, "the main pane meets the header");
    near(main.right, width, "the main pane ends at the viewport's edge");
    near(main.bottom, height, "the main pane reaches the viewport's foot");
    await inset(page);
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

  test("the side pane's head breaks the selected path between its names, never inside one", async (t) => {
    const page = await open(1280, t, { path: `contexts/${CONTEXTS.intelligence.id}` });
    const selected = "sl-drawer .context-selected sl-context-path";
    assert.equal(await shownPath(page, selected), "share/intelligence");
    for (const width of ["auto", "16ch", "13ch"]) {
      const lines: string[] = await page.evaluate(`(() => {
        const path = document.querySelector(${JSON.stringify(selected)});
        path.closest(".side-head").style.inlineSize = ${JSON.stringify(width)};
        const walker = document.createTreeWalker(path.shadowRoot, NodeFilter.SHOW_TEXT);
        const lines = new Map();
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (let at = 0; at < node.length; at += 1) {
            const range = document.createRange();
            range.setStart(node, at);
            range.setEnd(node, at + 1);
            const top = Math.round(range.getBoundingClientRect().top);
            lines.set(top, (lines.get(top) ?? "") + node.data[at]);
          }
        }
        return [...lines.entries()].sort(([a], [b]) => a - b).map(([, text]) => text);
      })()`);
      assert.equal(lines.join(""), "share/intelligence", width);
      for (const line of lines) {
        assert.ok(
          line.split("/").every((name) => ["", "share", "intelligence"].includes(name)),
          `${width}: the line ${JSON.stringify(line)} holds whole names`,
        );
      }
    }
  });

  test("frameless, the docked side pane draws no frame and no heading, the heading its name", async (t) => {
    const page = await open(1280, t);
    const frame: {
      frameless: boolean;
      border: number[];
      radius: number;
      heading: { width: number; height: number };
      name: string | null;
      pane: { left: number; right: number; top: number; bottom: number };
    } = await page.evaluate(FRAME);
    if (!frame.frameless) {
      t.skip("web-components v0.2.0's sl-drawer has no frameless; v0.3.0's draws it");
      return;
    }
    assert.equal(
      await page.evaluate(`document.querySelector("sl-drawer").frameless`),
      true,
      "the side pane is frameless",
    );
    assert.deepEqual(frame.border, [0, 0, 0, 0], "the aside has no border");
    assert.equal(frame.radius, 0, "the aside has no radius");
    assert.ok(
      frame.heading.width <= 1 && frame.heading.height <= 1,
      "the heading is visually hidden",
    );
    assert.equal(frame.name, "Contexts", "the heading still names the aside");
    for (const [side, gap] of Object.entries(frame.pane)) {
      near(gap, 0, `the side pane's content meets the drawer's ${side} edge`);
    }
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

  test("the Contexts button and T collapse the side pane and show it again, the choice kept across a reload", async (t) => {
    const page = await open(1280, t);
    await page.evaluate(`localStorage.removeItem(${JSON.stringify(COLLAPSED_KEY)})`);
    await click(page, `body > header [commandfor="contexts"]`);
    await docked(page, false);
    assert.equal(await stored(page), "true");
    await reload(page);
    await settled(page);
    await docked(page, false);
    await press(page, "t");
    await docked(page, true);
    assert.equal(await stored(page), null);
    await press(page, "t");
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
    await press(page, "t");
    await docked(page, false);
    assert.equal(await page.evaluate(`document.activeElement === ${OPENER}`), true);
    await press(page, "t");
    await docked(page, true);
  });

  test("with a storage that throws, the Contexts button collapses the side pane for the page's life", async (t) => {
    const page = await open(1280, t, { script: NO_STORAGE });
    await docked(page, true);
    await press(page, "t");
    await docked(page, false);
    await click(page, `body > header [commandfor="contexts"]`);
    await docked(page, true);
    await press(page, "t");
    await docked(page, false);
    await reload(page);
    await settled(page);
    await docked(page, true);
  });

  test("C no longer collapses the side pane", async (t) => {
    const page = await open(1280, t);
    await page.evaluate(`localStorage.removeItem(${JSON.stringify(COLLAPSED_KEY)})`);
    await docked(page, true);
    assert.equal(await page.evaluate(`${OPENER}.getAttribute("aria-keyshortcuts")`), "T");
    await press(page, "c");
    await press(page, "t");
    await docked(page, false);
    await press(page, "c");
    await docked(page, false);
    assert.equal(await stored(page), "true");
  });
});

describe("at 390px", () => {
  test("the drawer is modal, the main pane fills the row, and the header's button shows", async (t) => {
    const page = await open(390, t);
    const { width, height, mode, header, drawer, main, opener, expanded, popup } =
      await layout(page);
    assert.equal(mode, "drawer");
    assert.equal(drawer.display, "contents", "the closed drawer takes no room");
    assert.notEqual(opener, "none", "the side pane's button shows");
    assert.equal(expanded, "false", "the Contexts button says the drawer is closed");
    assert.equal(popup, "dialog");
    near(header.left, 0, "the header starts at the viewport's edge");
    near(header.right, width, "the header ends at the viewport's edge");
    near(main.left, 0, "the main pane starts at the viewport's edge");
    near(main.right, width, "the main pane ends at the viewport's edge");
    near(main.top, header.bottom, "the main pane meets the header");
    near(main.bottom, height, "the main pane reaches the viewport's foot");
    await inset(page);
    assert.equal(await page.evaluate(`document.querySelector("sl-drawer").open`), false);
  });

  test("the header's button opens the drawer, and Escape closes it, focus back on the button", async (t) => {
    const page = await open(390, t);
    await click(page, `body > header [commandfor="contexts"]`);
    await until(
      page,
      `document.querySelector("sl-drawer").shadowRoot.querySelector("dialog")?.matches(":modal")`,
    );
    const shown: {
      open: boolean;
      heading: string;
      visible: boolean;
      tree: number;
      expanded: string;
    } = await page.evaluate(`({
      open: document.querySelector("sl-drawer").open,
      heading: document.querySelector("sl-drawer").shadowRoot.querySelector("dialog h2").textContent,
      visible: (({ width, height }) => width > 1 && height > 1)(
        document.querySelector("sl-drawer").shadowRoot.querySelector("dialog h2").getBoundingClientRect(),
      ),
      tree: document.querySelector("sl-drawer .side-tree").getBoundingClientRect().width,
      expanded: ${OPENER}.getAttribute("aria-expanded"),
    })`);
    assert.equal(shown.open, true);
    assert.equal(shown.heading, "Contexts");
    assert.ok(shown.visible, "the modal drawer's heading shows");
    assert.ok(shown.tree > 0, "the context tree shows in the drawer");
    assert.equal(shown.expanded, "true");
    await press(page, "Escape");
    await until(page, `!document.querySelector("sl-drawer").open`);
    assert.equal(await page.evaluate(`document.activeElement === ${OPENER}`), true);
    assert.equal(await page.evaluate(`${OPENER}.getAttribute("aria-expanded")`), "false");
  });

  test("T opens the drawer, and a collapse stored at a wide viewport leaves it working", async (t) => {
    const page = await open(390, t, {
      script: `try { localStorage.setItem(${JSON.stringify(COLLAPSED_KEY)}, "true"); } catch {}`,
    });
    await press(page, "t");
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

  test("with text at 200%, the header and the panes reach past no edge of the viewport", async (t) => {
    const page = await open(390, t);
    await page.cdp("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
    await until(
      page,
      `document.querySelector("main sl-document-list")?.getAttribute("state") === "ready"`,
    );
    const { width, header, main } = await layout(page);
    const fits: { page: boolean; header: boolean; main: boolean } = await page.evaluate(`({
      page: document.documentElement.scrollWidth <= innerWidth,
      header: [...document.querySelectorAll("body > header *")]
        .filter((part) => part.checkVisibility())
        .every((part) => {
          const { left, right } = part.getBoundingClientRect();
          return left >= -0.5 && right <= innerWidth + 0.5;
        }),
      main: document.querySelector("main").scrollWidth <= document.querySelector("main").clientWidth,
    })`);
    assert.deepEqual(fits, { page: true, header: true, main: true });
    near(header.right, width, "the header ends at the viewport's edge");
    near(main.right, width, "the main pane ends at the viewport's edge");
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
    const page = await open(800, t, { height: 300, path: `contexts/${CONTEXTS.psyops.id}` });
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
