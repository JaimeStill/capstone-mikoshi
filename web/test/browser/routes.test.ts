// The routes: each mounts its view with its path params as attributes, `context` on every
// context-scoped view, `session` on a session's, and `item` on an item's, by a deep link and again
// after a reload; a path no route matches shows the not-found view. Each context-scoped view opens
// with the context's path and its tab row, the current view's link aria-current="page": context on
// a context's view, search on its search, chat on its sessions and on one session, and none on an
// item's; the signal-flow view has no tab row. Each view's placeholder names its view, its tasks,
// and their elements. The side pane names the selected context: the root at the base and when the
// first view has no context, the route's context at a context-scoped view, and the last one at the
// signal-flow view. In the modal drawer, at 390px, following the side pane's link to the root
// context closes the drawer.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { click, mounted, openWith, reload, route } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

const ROOT = "00000000-0000-0000-0000-000000000000";
const CONTEXT = "3f2c8a1e-5b7d-4c9a-8e6f-1a2b3c4d5e6f";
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
  path: string | null;
  links: { text: string; href: string; current: string | null }[];
  placeholder: string;
}

const shown = (page: Page): Promise<Shown> =>
  page.evaluate(`(() => {
    const view = document.querySelector("main").firstElementChild;
    return {
      attributes: Object.fromEntries([...view.attributes].map(({ name, value }) => [name, value])),
      path: view.querySelector(".context-tabs .context-path")?.textContent ?? null,
      links: [...view.querySelectorAll(".context-tabs nav a")].map((link) => ({
        text: link.textContent,
        href: link.href,
        current: link.getAttribute("aria-current"),
      })),
      placeholder: view.querySelector(".placeholder").innerText,
    };
  })()`);

async function selected(page: Page): Promise<string> {
  await until(page, `document.querySelector("sl-drawer .context-selected")?.textContent !== ""`);
  return page.evaluate(`document.querySelector("sl-drawer .context-selected").textContent`);
}

async function go(page: Page, path: string, tag: string): Promise<void> {
  await page.evaluate(`void navigation.navigate(${JSON.stringify(`${app.base}${path}`)})`);
  await until(page, `location.pathname === ${JSON.stringify(`${app.base}${path}`)}`);
  await mounted(page, tag);
}

const tabs = (context: string, current: string | null) => {
  const base = `${app.origin}${app.base}`;
  const views = [
    ["Context", context === ROOT ? base : `${base}contexts/${context}`, "context"],
    ["Search", `${base}contexts/${context}/search`, "search"],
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
    says: ["the context view, a placeholder"],
  },
  {
    name: "a context's view",
    path: `contexts/${CONTEXT}`,
    tag: "app-context",
    attributes: { context: CONTEXT },
    current: "context",
    says: [
      "the context view, a placeholder",
      "items-client task fills it",
      "sl-upload-dropzone",
      "sl-document-list",
      "signal-flow task adds to it",
      "sl-event-log",
    ],
  },
  {
    name: "the root context by its id",
    path: `contexts/${ROOT}`,
    tag: "app-context",
    attributes: { context: ROOT },
    current: "context",
    says: ["the context view, a placeholder"],
  },
  {
    name: "a context's search",
    path: `contexts/${CONTEXT}/search`,
    tag: "app-search",
    attributes: { context: CONTEXT },
    current: "search",
    says: [
      "the search view, a placeholder",
      "chat-client task fills it",
      "sl-search-results",
      `the facet filters, ${NEW}`,
      "lineage task adds to it",
      `the lineage walk, ${NEW}`,
    ],
  },
  {
    name: "a context's chat sessions",
    path: `contexts/${CONTEXT}/chat`,
    tag: "app-chat",
    attributes: { context: CONTEXT },
    current: "chat",
    says: [
      "the chat sessions view, a placeholder",
      "chat-client task fills it",
      "sl-chat-thread",
      "sl-composer",
      `the citations, ${NEW}`,
    ],
  },
  {
    name: "one chat session",
    path: `contexts/${CONTEXT}/chat/${SESSION}`,
    tag: "app-session",
    attributes: { context: CONTEXT, session: SESSION },
    current: "chat",
    says: [
      "a chat session's view, a placeholder",
      "chat-client task fills it",
      "sl-chat-thread",
      "sl-composer",
      `the citations, ${NEW}`,
      "lineage task adds to it",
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
      "the item view, a placeholder",
      "items-client task fills it",
      "sl-artifact-viewer",
      `the analysis origin, ${NEW}`,
      "standing-analyses task adds to it",
      "the analysis's versions",
      "signal-flow task adds to it",
      "sl-stage-timeline",
      "lineage task adds to it",
      `the lineage walk, ${NEW}`,
    ],
  },
];

describe("each context-scoped route", () => {
  for (const { name, path, tag, attributes, current, says } of routes) {
    test(`${name} mounts ${tag} by a deep link and after a reload, with its tab row and placeholder`, async (t) => {
      const page = await open(path, t);
      for (const attempt of ["deep link", "reload"]) {
        if (attempt === "reload") await reload(page);
        await mounted(page, tag);
        assert.deepEqual(await route(page), { path: `${app.base}${path}`, tag }, attempt);
        const view = await shown(page);
        assert.deepEqual(view.attributes, attributes, attempt);
        const context = attributes.context;
        assert.equal(view.path, context === ROOT ? "root" : context, attempt);
        assert.deepEqual(view.links, tabs(context, current), attempt);
        for (const text of says) {
          assert.ok(view.placeholder.includes(text), `${attempt}: the placeholder says ${text}`);
        }
        assert.equal(await selected(page), context === ROOT ? "root" : context, attempt);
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
    assert.equal(view.path, null, `${attempt}: no path`);
    assert.deepEqual(view.links, [], `${attempt}: no tab row`);
    for (const text of [
      "the signal-flow view, over event-relay's stream, a placeholder",
      "signal-flow task fills it",
      "sl-event-log",
      "sl-stage-timeline",
      `the latency waterfall, ${NEW}`,
    ]) {
      assert.ok(view.placeholder.includes(text), `${attempt}: the placeholder says ${text}`);
    }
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

describe("the side pane's selection", () => {
  test("names the root at the base", async (t) => {
    const page = await open("", t);
    await mounted(page, "app-context");
    assert.equal(await selected(page), "root");
  });

  test("names the root at the signal-flow view when no context was selected first", async (t) => {
    const page = await open("signals", t);
    await mounted(page, "app-signals");
    assert.equal(await selected(page), "root");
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
    assert.equal(await selected(page), "root");
  });

  test("in the modal drawer, following its link to the root context closes the drawer", async (t) => {
    const page = await open(`contexts/${CONTEXT}`, t, 390);
    await mounted(page, "app-context");
    await page.evaluate(`customElements.whenDefined("sl-drawer")`);
    assert.equal(await selected(page), CONTEXT);
    await click(page, `body > header [commandfor="contexts"]`);
    await until(
      page,
      `document.querySelector("sl-drawer").shadowRoot.querySelector("dialog")?.matches(":modal")`,
    );
    await until(
      page,
      `(() => {
        const link = document.querySelector("sl-drawer .context-selection a");
        const { x, y, width, height } = link.getBoundingClientRect();
        return document.elementFromPoint(x + width / 2, y + height / 2) === link;
      })()`,
    );
    await click(page, `sl-drawer .context-selection a`);
    await until(page, `location.pathname === ${JSON.stringify(app.base)}`);
    await mounted(page, "app-context");
    await until(page, `!document.querySelector("sl-drawer").open`);
    assert.equal(await selected(page), "root");
  });
});
