// The two panes under the header: at 1280px the side pane, the sl-drawer labelled Contexts, is
// docked against the viewport's inline start, its block end, and the header's foot, and the main
// pane meets it, no gap between them, the header and the main pane reaching the viewport's inline
// end; frameless, the docked side pane shows no frame and no heading, its heading still its name.
// At 390px the drawer is a modal dialog the header's Contexts button opens and Escape closes, focus
// back on the button, its heading shown, and the main pane fills the row, and nothing reaches past
// the viewport. At either width the main pane, the router's outlet, holds the view's head across
// its whole width inside its own padding, not the 80ch reading column, and Help and Settings still
// open on ? and S. The page itself never scrolls, and the side pane's tree scrolls in its own
// region under the header, which stays in place. Docked, the Contexts button and C collapse the
// side pane, the main pane taking its width, and show it again, and T does so no longer; the choice
// holds across a reload, and with a storage that throws the button still works for the page's life.
// The button's aria-expanded says whether the side pane shows. The side pane holds the context tree
// alone, and a view's head names its context only where no open tree does; there a long path breaks
// only after a "/", never inside a name, and the head, the actions in it, reaches past no edge. The
// headings Items and Search are unseen, and take the focus on arrival, unless the tree has it. The
// root context's view at the base shows the path "root", read from the fixture API, a tab row
// linking the root's context and chat views with the context link current, then its heading and
// list, and no upload section.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { LAYOUTS } from "../../src/arrangement.ts";
import type { Layout as LayoutName } from "../../src/arrangement.ts";
import { CONTEXTS, ITEMS, DEEP_CONTEXTS, DEEP_FIXTURE } from "./support/api.ts";
import {
  canDo,
  click,
  clickAt,
  cutNames,
  mounted,
  openWith,
  pathLines,
  press,
  reload,
  shownPath,
} from "./support/app.ts";
import { chooseLayout } from "./support/arranged.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";
import { LISTED } from "./support/files.ts";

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
  served?: Served;
  height?: number;
  path?: string;
  script?: string;
}

async function open(
  width: number,
  t: { after(fn: () => Promise<void>): void },
  { served = app, height = 720, path = "", script }: Opening = {},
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
  await page.goto(`${served.origin}${served.base}${path}`);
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
  head: { left: number; right: number };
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
      head: box(document.querySelector("main > app-context > .context-tabs")),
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
  const { inside, main, head } = await layout(page);
  assert.ok(inside.left > main.left, "the main pane pads its content off its start");
  near(head.left, inside.left, "the view's head starts inside the main pane's padding");
  assert.ok(
    Math.abs(head.right - inside.right) < 1,
    "the view's head spans the main pane inside its padding and scrollbar",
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

  test("the side pane holds the context tree alone", async (t) => {
    const page = await open(1280, t, { path: `contexts/${CONTEXTS.psyops.id}` });
    await until(page, canDo("rename"));
    const side: {
      shown: string[];
      tree: string | null;
      placeholder: boolean;
      links: number;
    } = await page.evaluate(`(() => {
      const drawer = document.querySelector("sl-drawer");
      const shown = [...drawer.querySelectorAll(".side-pane > *")].filter((part) => part.checkVisibility());
      return {
        shown: [...shown].map((part) => part.localName === "button" ? part.getAttribute("aria-label") : part.localName),
        tree: drawer.querySelector("sl-context-tree").shadowRoot.querySelector('[role="tree"]')?.getAttribute("aria-label") ?? null,
        placeholder: drawer.querySelector(".placeholder") !== null,
        links: drawer.querySelectorAll("a").length,
      };
    })()`);
    assert.deepEqual(side.shown, ["sl-context-tree"]);
    assert.equal(side.tree, "Context tree");
    assert.equal(side.placeholder, false);
    assert.equal(side.links, 0, "no link to the root context");
    assert.equal(
      await shownPath(page, "main .context-tabs .context-path sl-context-path"),
      "share/psyops",
    );
  });

  test("frameless, the docked side pane draws no frame and no heading, the heading its name", async (t) => {
    const page = await open(1280, t);
    const frame: {
      border: number[];
      radius: number;
      heading: { width: number; height: number };
      name: string | null;
      pane: { left: number; right: number; top: number; bottom: number };
    } = await page.evaluate(FRAME);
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
    assert.equal(await stored(page), "false");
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

  test("T leaves the side pane as it is and opens the list of all chats", async (t) => {
    const page = await open(1280, t);
    await page.evaluate(`localStorage.removeItem(${JSON.stringify(COLLAPSED_KEY)})`);
    await docked(page, true);
    assert.equal(await page.evaluate(`${OPENER}.getAttribute("aria-keyshortcuts")`), "C");
    await press(page, "t");
    await mounted(page, "app-chats");
    assert.deepEqual(
      await page.evaluate(`[
        document.body.classList.contains("side-collapsed"),
        ${OPENER}.getAttribute("aria-expanded"),
        document.querySelector("sl-drawer").matches(":state(docked)"),
      ]`),
      [false, "true", true],
    );
    assert.equal(await stored(page), null);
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

  test("the header and the panes reach past no edge of the viewport", async (t) => {
    const page = await open(390, t);
    await until(page, LISTED);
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

const DEEP_NAMES = [
  "tour",
  "exercise-quiet-harbor",
  "signals-collection-cell",
  "vlf-channel-shift",
];

const HEAD = `{
  const head = document.querySelector("main .context-tabs");
  const path = head.querySelector(".context-path");
  const actions = [...head.querySelectorAll(".action-bar-actions > *")].filter((it) => it.checkVisibility());
  const box = head.getBoundingClientRect();
  ({
    path: path.checkVisibility(),
    under: actions.every((it) => it.getBoundingClientRect().top >= path.getBoundingClientRect().bottom),
    fits: head.scrollWidth <= head.clientWidth && document.documentElement.scrollWidth <= innerWidth,
    inside: actions.every((it) => it.getBoundingClientRect().right <= box.right + 0.5),
  });
}`;

for (const width of [1280, 768, 390]) {
  test(`at ${width}px, a view's head breaks a long path only after a "/", the actions under it, nothing reaching past its edges`, async (t) => {
    const served = await serveBuild({ fixture: DEEP_FIXTURE });
    t.after(() => served.stop());
    const page = await open(width, t, { served, path: `contexts/${DEEP_CONTEXTS.shift.id}` });
    if (width !== 390) {
      await until(page, `document.querySelector("sl-drawer").matches(":state(docked)")`);
      assert.equal((await page.evaluate(HEAD)).path, false, "the open tree names the context");
      await press(page, "c");
      await docked(page, false);
    }
    const path = `document.querySelector("main .context-tabs .context-path sl-context-path")`;
    await until(page, `${path}.checkVisibility()`);
    const lines = await pathLines(page, path);
    assert.equal(lines.join(""), DEEP_NAMES.join("/"));
    if (width === 390) assert.ok(lines.length > 1, "the path takes more than one line");
    assert.deepEqual(await cutNames(page, path), [], lines.join(" | "));
    assert.deepEqual(await page.evaluate(HEAD), {
      path: true,
      under: true,
      fits: true,
      inside: true,
    });
  });
}

test("a view's head names its context only where no open tree does, in either layout", async (t) => {
  const served = await serveBuild();
  t.after(() => served.stop());
  const page = await open(1280, t, { served, path: `contexts/${CONTEXTS.psyops.id}` });
  const named = `document.querySelector("main .context-path").checkVisibility()`;
  const chooses = async (layout: LayoutName) => {
    await press(page, "s");
    await until(page, `document.querySelector("#settings").open`);
    await chooseLayout(page, layout);
    await press(page, "Escape");
    await until(page, `document.documentElement.dataset.layout === "${layout}"`);
  };
  for (const layout of LAYOUTS) {
    await chooses(layout);
    assert.equal(await page.evaluate(named), false, `${layout}, the tree open`);
    await press(page, "c");
    await until(page, `document.body.classList.contains("side-collapsed")`);
    assert.equal(await page.evaluate(named), true, `${layout}, the pane collapsed`);
    await press(page, "c");
    await until(page, `!document.body.classList.contains("side-collapsed")`);
  }
  await page.evaluate(`navigation.navigate(new URL("contexts/${CONTEXTS.psyops.id}/chat",
    document.baseURI).href).finished.then(() => undefined)`);
  await mounted(page, "app-chat");
  assert.equal(await page.evaluate(named), true, "places, under New chat");
  await page.evaluate(`navigation.navigate(new URL(
    "contexts/${CONTEXTS.psyops.id}/items/${ITEMS.tape1.item.id}",
    document.baseURI).href).finished.then(() => undefined)`);
  await mounted(page, "app-item");
  assert.equal(await page.evaluate(named), true, "places, under a file's name");
  await chooses("standard");
  assert.equal(await page.evaluate(named), false, "standard, over a file's name, the tree open");
  await press(page, "c");
  await until(page, named);
});

for (const [name, path, heading] of [
  ["Files", `contexts/${CONTEXTS.psyops.id}`, "Files"],
  ["Search", `contexts/${CONTEXTS.psyops.id}/search?q=tapes`, "Search"],
]) {
  test(`the heading ${name} is unseen, and focused on arrival, not from the tree`, async (t) => {
    const page = await open(1280, t);
    const FOCUSED = `document.activeElement.matches("h2") ? document.activeElement.textContent : document.activeElement.localName`;
    await page.evaluate(`navigation.navigate(new URL(${JSON.stringify(path)}, document.baseURI).href)
      .finished.then(() => undefined)`);
    await until(page, `(${FOCUSED}) === "${heading}"`);
    const box: { width: number; height: number } = await page.evaluate(
      `{ const { width, height } = document.activeElement.getBoundingClientRect(); ({ width, height }); }`,
    );
    assert.ok(box.width <= 1 && box.height <= 1, JSON.stringify(box));
    if (name === "Files") {
      const root = `document.querySelector("sl-drawer .side-tree").shadowRoot.querySelector('[role="treeitem"] > .row .name')`;
      await clickAt(page, root);
      await until(
        page,
        `document.querySelector("main > app-context")?.getAttribute("context") === "${CONTEXTS.root.id}"`,
      );
      await until(page, LISTED);
      assert.equal(await page.evaluate(FOCUSED), "sl-context-tree");
    }
  });
}

test("at 390px, a context chosen in the drawer closes it, and its view's heading takes the focus", async (t) => {
  const page = await open(390, t);
  await press(page, "c");
  await until(page, `document.activeElement.matches(".side-tree")`);
  await press(page, "ArrowDown");
  await press(page, "Enter");
  await until(page, `location.pathname.endsWith("${CONTEXTS.share.id}")`);
  await until(page, `!document.querySelector("sl-drawer").open`);
  await until(
    page,
    `document.activeElement.matches("main > app-context[context='${CONTEXTS.share.id}'] h2")`,
  );
  await page.evaluate("new Promise((done) => setTimeout(done, 200))");
  assert.equal(await page.evaluate(`document.activeElement.textContent`), "Files");
});

interface Scrolled {
  page: { height: number; scrollHeight: number; width: number; scrollWidth: number; y: number };
  tree: { overflows: boolean; scrolled: number };
  header: number;
  treeTop: number;
}

const SCROLL = `(() => {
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
    tree: { overflows: tree.scrollHeight > tree.clientHeight, scrolled: tree.scrollTop },
    header: top(document.querySelector("body > header")),
    treeTop: top(tree),
  };
})()`;

test("docked, at a short viewport, the page never scrolls; the side pane's tree scrolls in its own region", async (t) => {
  const page = await open(800, t, { height: 160, path: `contexts/${CONTEXTS.psyops.id}` });
  await until(
    page,
    `document.querySelector("sl-drawer .side-tree").shadowRoot.querySelector('[aria-selected="true"]')`,
  );
  const before: Scrolled = await page.evaluate(SCROLL);
  assert.equal(before.page.scrollHeight, before.page.height, "the page is the viewport tall");
  assert.equal(before.page.scrollWidth, before.page.width, "the page is the viewport wide");
  assert.ok(before.tree.overflows, "the tree overflows its region");
  await page.evaluate(`(() => {
    const tree = document.querySelector("sl-drawer .side-tree");
    tree.scrollTop = tree.scrollHeight;
    window.scrollTo(0, 10000);
  })()`);
  const after: Scrolled = await page.evaluate(SCROLL);
  assert.equal(after.page.y, 0, "the window doesn't scroll");
  assert.ok(after.tree.scrolled > 0, "the tree scrolls");
  assert.equal(after.header, before.header, "the header stays");
  assert.equal(after.treeTop, before.treeTop, "the tree's region stays");
});

test("the root context's view shows its path, its tab row with the context link current, its heading and list, and no upload section", async (t) => {
  const page = await open(1280, t);
  const path = await shownPath(
    page,
    "main > app-context .context-tabs .context-path sl-context-path",
  );
  const view: {
    label: string;
    links: { text: string; href: string; current: string | null }[];
    headings: string[];
    list: boolean;
    upload: boolean;
  } = await page.evaluate(`(() => {
    const view = document.querySelector("main > app-context");
    return {
      label: view.querySelector(".context-tabs nav").getAttribute("aria-label"),
      links: [...view.querySelectorAll(".context-tabs nav a")].map((link) => ({
        text: link.textContent,
        href: link.href,
        current: link.getAttribute("aria-current"),
      })),
      headings: [...view.querySelectorAll("h2")].map((heading) => heading.textContent),
      list: view.querySelector(".context-items") !== null,
      upload: view.querySelector("sl-upload-dropzone, .upload-status, .upload-note") !== null,
    };
  })()`);
  const base = `${app.origin}${app.base}`;
  assert.equal(path, "root");
  assert.equal(view.label, "Context views");
  assert.deepEqual(view.links, [
    { text: "Context", href: base, current: "page" },
    { text: "Chat", href: `${base}contexts/${ROOT}/chat`, current: null },
  ]);
  assert.deepEqual(
    { headings: view.headings, list: view.list, upload: view.upload },
    { headings: ["Files"], list: true, upload: false },
    "the view shows its Items heading over its list, and no upload section",
  );
});
