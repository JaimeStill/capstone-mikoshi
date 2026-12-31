// The routes: each mounts its view with its path params as attributes, `context` on every
// context-scoped view, `session` on a session's, and `item` on an item's, by a deep link and again
// after a reload; a path no route matches shows the not-found view. Each context-scoped view opens
// with the context's path of names, read from the fixture API, and its tab row of two, Context and
// Chat, the current view's link aria-current="page": context on a context's view, chat on its
// sessions and on one session, and none on its search or an item's; the signal-flow view has no tab
// row and no placeholder, its region the latency waterfall. Each view's placeholder, where it has
// one, names its view, its tasks, and their elements.
// The side pane shows the selected context's path of names: "root" at the base and when the first
// view has no context, the route's context's at a context-scoped view, and the last one's at the
// signal-flow view. A nested explicit context and a query context show their paths of names, and a
// context the API doesn't know shows its id, in the tab row and the side pane. In the modal drawer,
// at 390px, selecting the tree's root row opens the root context's view and closes the drawer.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { CONTEXTS } from "./support/api.ts";
import { click, clickAt, mounted, openWith, reload, route, shownPath } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

const ROOT = "00000000-0000-0000-0000-000000000000";
const CONTEXT = CONTEXTS.psyops.id;
const PATHS: Record<string, string> = { [ROOT]: "root", [CONTEXT]: "share/psyops" };
const SESSION = "7d4e9b2a-1c3f-4a5b-9d8e-6f7a8b9c0d1e";
const ITEM = "b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e";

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

async function open(
  path: string,
  t: { after(fn: () => Promise<void>): void },
  width = 1280,
): Promise<Page> {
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
  return page;
}

interface Shown {
  attributes: Record<string, string>;
  tabs: boolean;
  links: { text: string; href: string; current: string | null }[];
  placeholder: string;
}

const shown = (page: Page): Promise<Shown> =>
  page.evaluate(`(() => {
    const view = document.querySelector("main").firstElementChild;
    return {
      attributes: Object.fromEntries(
        [...view.attributes]
          .filter(({ name }) => name !== "class")
          .map(({ name, value }) => [name, value]),
      ),
      tabs: view.querySelector(".context-tabs") !== null,
      links: [...view.querySelectorAll(".context-tabs nav a")].map((link) => ({
        text: link.textContent,
        href: link.href,
        current: link.getAttribute("aria-current"),
      })),
      placeholder: view.querySelector(".placeholder")?.innerText ?? "",
    };
  })()`);

const VIEW_PATH = "main > * .context-tabs .context-path sl-context-path";

const selected = (page: Page): Promise<string> =>
  page.evaluate(`document.querySelector("sl-drawer .side-tree").selected`);

async function go(page: Page, path: string, tag: string): Promise<void> {
  await page.evaluate(`void navigation.navigate(${JSON.stringify(`${app.base}${path}`)})`);
  await until(page, `location.pathname === ${JSON.stringify(`${app.base}${path}`)}`);
  await mounted(page, tag);
}

const tabs = (context: string, current: string | null) => {
  const base = `${app.origin}${app.base}`;
  const views = [
    ["Context", context === ROOT ? base : `${base}contexts/${context}`, "context"],
    ["Chat", `${base}contexts/${context}/chat`, "chat"],
  ];
  return views.map(([text, href, view]) => ({
    text,
    href,
    current: view === current ? "page" : null,
  }));
};

const NEW = "a new element in web/src/components";

const routes: {
  name: string;
  path: string;
  tag: string;
  attributes: Record<string, string>;
  current: string | null;
  says: string[];
}[] = [
  {
    name: "the root context at the base",
    path: "",
    tag: "app-context",
    attributes: { context: ROOT },
    current: "context",
    says: [],
  },
  {
    name: "a context's view",
    path: `contexts/${CONTEXT}`,
    tag: "app-context",
    attributes: { context: CONTEXT },
    current: "context",
    says: [],
  },
  {
    name: "the root context by its id",
    path: `contexts/${ROOT}`,
    tag: "app-context",
    attributes: { context: ROOT },
    current: "context",
    says: [],
  },
  {
    name: "a context's search",
    path: `contexts/${CONTEXT}/search`,
    tag: "app-search",
    attributes: { context: CONTEXT },
    current: null,
    says: [],
  },
  {
    name: "a context's chat sessions",
    path: `contexts/${CONTEXT}/chat`,
    tag: "app-chat",
    attributes: { context: CONTEXT },
    current: "chat",
    says: [],
  },
  {
    name: "one chat session",
    path: `contexts/${CONTEXT}/chat/${SESSION}`,
    tag: "app-session",
    attributes: { context: CONTEXT, session: SESSION },
    current: "chat",
    says: [
      "a chat's lineage walk, a placeholder",
      "lineage task fills it",
      `the lineage walk, ${NEW}`,
    ],
  },
  {
    name: "an item seen from a context",
    path: `contexts/${CONTEXT}/items/${ITEM}`,
    tag: "app-item",
    attributes: { context: CONTEXT, item: ITEM },
    current: null,
    says: [
      "the item view's versions and lineage, a placeholder",
      "standing-analyses task fills it",
      "the analysis's versions",
      "lineage task adds to it",
      `the lineage walk, ${NEW}`,
    ],
  },
];

describe("each context-scoped route", () => {
  for (const { name, path, tag, attributes, current, says } of routes) {
    test(`${name} mounts ${tag} by a deep link and after a reload, with its tab row and any placeholder`, async (t) => {
      const page = await open(path, t);
      for (const attempt of ["deep link", "reload"]) {
        if (attempt === "reload") await reload(page);
        await mounted(page, tag);
        assert.deepEqual(await route(page), { path: `${app.base}${path}`, tag }, attempt);
        const view = await shown(page);
        assert.deepEqual(view.attributes, attributes, attempt);
        const context = attributes.context;
        assert.ok(view.tabs, `${attempt}: a tab row`);
        assert.equal(await shownPath(page, VIEW_PATH), PATHS[context], attempt);
        assert.deepEqual(view.links, tabs(context, current), attempt);
        for (const text of says) {
          assert.ok(view.placeholder.includes(text), `${attempt}: the placeholder says ${text}`);
        }
        assert.equal(await selected(page), context, attempt);
      }
    });
  }
});

test("the signal-flow view mounts by a deep link and after a reload, with no tab row", async (t) => {
  const page = await open("signals", t);
  for (const attempt of ["deep link", "reload"]) {
    if (attempt === "reload") await reload(page);
    await mounted(page, "app-signals");
    assert.deepEqual(
      await route(page),
      { path: `${app.base}signals`, tag: "app-signals" },
      attempt,
    );
    const view = await shown(page);
    assert.deepEqual(view.attributes, {}, attempt);
    assert.equal(view.tabs, false, `${attempt}: no path`);
    assert.deepEqual(view.links, [], `${attempt}: no tab row`);
    assert.equal(view.placeholder, "", `${attempt}: no placeholder`);
    assert.equal(
      await page.evaluate(
        `document.querySelector("main > app-signals .view-region > sl-waterfall") !== null`,
      ),
      true,
      `${attempt}: its region holds the waterfall`,
    );
  }
});

test("a path no route matches shows the not-found view", async (t) => {
  for (const path of [
    "contexts",
    `contexts/${CONTEXT}/settings`,
    `contexts/${CONTEXT}/chat/${SESSION}/more`,
    `contexts/${CONTEXT}/items`,
    "signals/now",
  ]) {
    const page = await open(path, t);
    await mounted(page, "app-not-found");
    assert.deepEqual(await route(page), { path: `${app.base}${path}`, tag: "app-not-found" });
  }
});

test("a context that isn't there, or can't be, shows the not-found view, with the way to the root", async (t) => {
  for (const id of [SESSION, "no-uuid"]) {
    for (const rest of ["", "/chat", "/search?q=tapes"]) {
      const page = await open(`contexts/${id}${rest}`, t);
      await mounted(page, "app-not-found");
      assert.deepEqual(
        await page.evaluate(`[...document.querySelectorAll("main .view-region p")]
          .filter((line) => line.checkVisibility()).map((line) => line.textContent)`),
        ["Nothing is at this place. It may have been deleted.", "Go to the root context"],
      );
      assert.equal(
        await page.evaluate("location.pathname"),
        `${app.base}contexts/${id}${rest.split("?")[0]}`,
      );
      assert.equal(await selected(page), ROOT);
      await click(page, "main .view-region a");
      await mounted(page, "app-context");
      assert.equal(await page.evaluate("location.pathname"), app.base);
    }
  }
});

describe("the side pane's selection", () => {
  test("names the root at the base", async (t) => {
    const page = await open("", t);
    await mounted(page, "app-context");
    assert.equal(await selected(page), ROOT);
  });

  test("names the root at the signal-flow view when no context was selected first", async (t) => {
    const page = await open("signals", t);
    await mounted(page, "app-signals");
    assert.equal(await selected(page), ROOT);
  });

  test("follows each navigation and keeps the last context at the signal-flow view", async (t) => {
    const page = await open("", t);
    await mounted(page, "app-context");
    await go(page, `contexts/${CONTEXT}/search`, "app-search");
    assert.equal(await selected(page), CONTEXT);
    await go(page, "signals", "app-signals");
    assert.equal(await selected(page), CONTEXT);
    await go(page, "no/such/page", "app-not-found");
    assert.equal(await selected(page), CONTEXT);
    await go(page, "", "app-context");
    assert.equal(await selected(page), ROOT);
  });

  test("in the modal drawer, selecting the tree's root row opens the root and closes the drawer", async (t) => {
    const page = await open(`contexts/${CONTEXT}`, t, 390);
    await mounted(page, "app-context");
    await page.evaluate(`customElements.whenDefined("sl-drawer")`);
    assert.equal(await selected(page), CONTEXT);
    await click(page, `body > header [commandfor="contexts"]`);
    const dialog = `document.querySelector("sl-drawer").shadowRoot.querySelector("dialog")`;
    await until(page, `${dialog}?.matches(":modal")`);
    await page.evaluate(`Promise.all(${dialog}.getAnimations({ subtree: true })
      .map((animation) => animation.finished))`);
    const rootRow = `document.querySelector("sl-drawer .side-tree").shadowRoot.querySelector('[role="treeitem"] > .row .name')`;
    await until(page, `${rootRow}?.textContent === "root"`);
    await until(
      page,
      `(() => {
        const { x, y, width, height } = ${rootRow}.getBoundingClientRect();
        return width > 0 && document.elementFromPoint(x + width / 2, y + height / 2) === document.querySelector("sl-drawer .side-tree");
      })()`,
    );
    await clickAt(page, rootRow);
    await until(page, `location.pathname === ${JSON.stringify(app.base)}`);
    await mounted(page, "app-context");
    await until(page, `!document.querySelector("sl-drawer").open`);
    assert.equal(await selected(page), ROOT);
  });
});

describe("a context's path of names", () => {
  for (const [name, id, path] of [
    ["a nested explicit context", CONTEXTS.intelligence.id, "share/intelligence"],
    ["a query context", CONTEXTS.audio.id, "views/audio"],
    ["a top-level context", CONTEXTS.share.id, "share"],
  ]) {
    test(`${name} shows in the tab row and the side pane by a deep link and after a reload`, async (t) => {
      const page = await open(`contexts/${id}`, t);
      for (const attempt of ["deep link", "reload"]) {
        if (attempt === "reload") await reload(page);
        await mounted(page, "app-context");
        assert.equal(await shownPath(page, VIEW_PATH), path, `${attempt}: the tab row`);
        assert.equal(await selected(page), id, `${attempt}: the side pane`);
      }
    });
  }

  test("follows a navigation from a nested context to the root", async (t) => {
    const page = await open(`contexts/${CONTEXTS.intelligence.id}/chat`, t);
    await mounted(page, "app-chat");
    assert.equal(await selected(page), CONTEXTS.intelligence.id);
    await go(page, "", "app-context");
    assert.equal(await shownPath(page, VIEW_PATH), "root");
    assert.equal(await selected(page), ROOT);
  });
});
