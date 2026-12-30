// The layouts, in the built client over the fixture API. The page is held to every cell of the
// table (src/arrangement.ts): in each layout, wide and narrow and on either side of 48rem, its
// parts stand in the table's rows, edge to edge, over the whole viewport, the list of all chats in
// the part the table names, and of a context's own parts those it names; a part left out is out of
// sight, out of the Tab order, and out of the accessibility tree. The side pane collapsed, the
// strip stays. Settings begins with the row Layout and opens on the chosen one; a choice holds at
// once behind the dialog, draws no view anew, is stored, reaches another tab, and is there before
// the first paint of a reload; a stored value that means nothing is standard, and with a storage
// that refuses a choice it holds for the page's life. Rows, actions, and keys are the same in
// either. The strip's two ways, links with an icon over the name and no key, mark the area the
// address is in, and lead to where the person last was in the other, its query too, or to the start
// of their own, by the pointer and by Tab and Enter; after a reload each starts anew. A chat, an
// item, and a context deleted here are never led to, one deleted once its view was left too. At
// 390, 768, and 1280px, light and dark, with a long name, a deep path, and a hundred chats, nothing
// scrolls sideways and the strip stands still.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { ARRANGEMENTS, LAYOUTS } from "../../src/arrangement.ts";
import type { Arrangement, Layout, Part } from "../../src/arrangement.ts";
import { CHATS, CONTEXTS, DEEP_CONTEXTS, DEEP_FIXTURE, ITEMS, manyChats } from "./support/api.ts";
import type { Chat, FixtureOptions, Meeting } from "./support/api.ts";
import { click, clickAt, mounted, openWith, press, reload } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

interface Case {
  after(fn: () => Promise<void>): void;
}

const KEY = "mikoshi.layout";
const HERE = CONTEXTS.psyops;
const CHAT = CHATS.psyops.session;
const DEEP = DEEP_CONTEXTS.relays;

const LONG: Chat = {
  ...structuredClone(CHATS.psyops),
  session: {
    ...CHAT,
    id: "99999999-0000-4000-8000-000000000002",
    context_id: DEEP.id,
    name: "Which of the carriers may still deliver to the northern quay? ".repeat(4).slice(0, 200),
  },
};

const FIXTURE: FixtureOptions = {
  ...DEEP_FIXTURE,
  chats: [...(manyChats(DEEP).chats ?? []), LONG],
};

let browser: Browser;
let app: Served;

before(async () => {
  browser = await launch();
  app = await serveBuild({ fixture: FIXTURE });
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

interface Opening {
  served?: Served;
  width?: number;
  scheme?: "light" | "dark";
  layout?: Layout;
  script?: string;
}

const VIEW = `document.querySelector("main").firstElementChild`;
const ROOTED = `document.documentElement.getAttribute("data-layout")`;

const settled = (page: Page): Promise<unknown> =>
  until(
    page,
    `!navigation.transition && ${VIEW}?.localName.startsWith("app-") &&
      document.querySelector('body > header [data-keys="s"]').hasAttribute("aria-keyshortcuts") &&
      document.querySelector("sl-drawer").matches(":state(docked), :state(drawer)")`,
  );

async function open(
  t: Case,
  path: string,
  { served = app, width = 1280, scheme = "light", layout = "places", script = "" }: Opening = {},
): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: scheme }],
    });
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.cdp("Page.enable");
    await page.cdp("Page.addScriptToEvaluateOnNewDocument", {
      source: `try {
        if (!sessionStorage.getItem("opened")) {
          sessionStorage.setItem("opened", "yes");
          localStorage.clear();
          localStorage.setItem("${KEY}", "${layout}");
        }
      } catch {}
      ${script}`,
    });
  });
  t.after(() => page.close());
  await page.goto(`${served.origin}${served.base}${path}`);
  await settled(page);
  return page;
}

const resize = (page: Page, width: number): Promise<unknown> =>
  page.cdp("Emulation.setDeviceMetricsOverride", {
    width,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });

const goes = async (page: Page, path: string): Promise<void> => {
  await page.evaluate(`navigation.navigate(new URL(${JSON.stringify(path)}, document.baseURI).href)
    .finished.then(() => undefined)`);
  await settled(page);
};

const PARTS: Record<Part, string> = {
  header: "body > header",
  strip: "body > .strip",
  pane: "sl-drawer .side-pane",
  view: "body > main",
};

interface Box {
  part: Part;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const boxes = (page: Page): Promise<Box[]> =>
  page.evaluate(`Object.entries(${JSON.stringify(PARTS)}).flatMap(([part, selector]) => {
    const element = document.querySelector(selector);
    const { left, right, top, bottom, width, height } =
      (part === "pane" ? element.closest("sl-drawer") : element).getBoundingClientRect();
    return element.checkVisibility({ visibilityProperty: true }) && width > 0 && height > 0
      ? [{ part, left, right, top, bottom }]
      : [];
  })`);

function rowsOf(parts: Box[]): Box[][] {
  const rows = Map.groupBy(parts, ({ top }) => Math.round(top));
  return [...rows.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, row]) => row.sort((a, b) => a.left - b.left));
}

function tiles(rows: Box[][], width: number, at: string): void {
  let foot = 0;
  for (const row of rows) {
    let edge = 0;
    for (const { part, left, right, top, bottom } of row) {
      assert.ok(Math.abs(left - edge) < 0.5, `${at}: ${part} meets what is before it`);
      assert.ok(Math.abs(top - foot) < 0.5, `${at}: ${part} meets what is over it`);
      assert.ok(Math.abs(bottom - row[0].bottom) < 0.5, `${at}: ${part} is as tall as its row`);
      edge = right;
    }
    assert.ok(Math.abs(edge - width) < 0.5, `${at}: the row reaches the viewport's edge`);
    foot = row[0].bottom;
  }
  assert.ok(Math.abs(foot - 720) < 0.5, `${at}: the rows reach the viewport's foot`);
}

const stands = (page: Page, selector: string): Promise<boolean> =>
  page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})]
    .some((part) => part.checkVisibility({ visibilityProperty: true }))`);

async function reads(page: Page, name: string): Promise<boolean> {
  const { nodes }: { nodes: { role?: { value: string }; name?: { value: string } }[] } =
    await page.cdp("Accessibility.getFullAXTree");
  return nodes.some((node) => node.role?.value === "navigation" && node.name?.value === name);
}

describe("the page stands as the table says", () => {
  for (const layout of LAYOUTS) {
    for (const [breadth, widths] of [
      ["wide", [1280, 768]],
      ["narrow", [767, 390]],
    ] as const) {
      for (const width of widths) {
        test(`${layout}, ${breadth}, at ${width}px`, async (t) => {
          const at = `${layout}, ${width}px`;
          const cell: Arrangement = ARRANGEMENTS[layout][breadth];
          const page = await open(t, `contexts/${HERE.id}/chat`, { width, layout });
          const rows = rowsOf(await boxes(page));
          assert.deepEqual(
            rows.map((row) => row.map(({ part }) => part)),
            cell.rows,
            at,
          );
          tiles(rows, width, at);
          const hasStrip = cell.rows.flat().includes("strip");
          assert.equal(await reads(page, "Areas"), hasStrip, `${at}: the strip is told`);
          await until(page, `document.querySelector("main sl-chat-list .row") !== null`);
          assert.deepEqual(
            {
              tabs: await stands(page, "main .context-tabs nav"),
              allChats: await stands(page, "main .context-chats"),
              ownChats: await stands(page, "main sl-chat-list"),
            },
            cell.context,
            `${at}: a context's own parts`,
          );
          await goes(page, "chats");
          assert.deepEqual(
            {
              pane: await stands(page, "sl-drawer sl-chat-list"),
              view: await stands(page, "main sl-chat-list"),
            },
            { pane: cell.chats === "pane", view: cell.chats === "view" },
            `${at}: the list of all chats`,
          );
        });
      }
    }
  }

  test("with the side pane put away, the strip stays beside the view", async (t) => {
    const page = await open(t, "");
    await press(page, "c");
    await until(page, `document.body.classList.contains("side-collapsed")`);
    const rows = rowsOf(await boxes(page));
    assert.deepEqual(
      rows.map((row) => row.map(({ part }) => part)),
      [["header"], ["strip", "view"]],
    );
    tiles(rows, 1280, "collapsed");
  });

  test("across 48rem, the open page goes from one cell to the other", async (t) => {
    const page = await open(t, "");
    for (const [width, breadth] of [
      [390, "narrow"],
      [1280, "wide"],
    ] as const) {
      await resize(page, width);
      await until(
        page,
        `document.querySelector("sl-drawer").matches(
        ":state(${breadth === "wide" ? "docked" : "drawer"})")`,
      );
      assert.deepEqual(
        rowsOf(await boxes(page)).map((row) => row.map(({ part }) => part)),
        ARRANGEMENTS.places[breadth].rows,
      );
    }
  });
});

const CHOICE = `document.querySelector("#settings .layout-choice")`;
const CHOSEN = `${CHOICE}.querySelector(":checked").value`;
const OPEN = `document.querySelector("#settings").open`;
const stored = (page: Page): Promise<string | null> =>
  page.evaluate(`localStorage.getItem("${KEY}")`);

async function settings(page: Page): Promise<void> {
  await press(page, "s");
  await until(page, OPEN);
}

describe("Settings' row Layout", () => {
  test("it begins Settings, which opens on the chosen one, and a choice holds at once behind the dialog", async (t) => {
    const page = await open(t, `contexts/${HERE.id}`, { layout: "standard" });
    await page.evaluate(`void (window.view = ${VIEW})`);
    await settings(page);
    assert.deepEqual(
      await page.evaluate(`({
        first: document.querySelector("#settings .dialog-body").firstElementChild === ${CHOICE},
        legend: ${CHOICE}.querySelector("legend").textContent,
        names: [...${CHOICE}.querySelectorAll("label")].map((label) => label.textContent.trim()),
        focused: document.activeElement.value,
      })`),
      { first: true, legend: "Layout", names: [...LAYOUTS], focused: "standard" },
    );
    assert.equal(await stands(page, ".strip"), false);
    await press(page, "ArrowRight");
    assert.equal(await page.evaluate(ROOTED), "places");
    assert.equal(await stands(page, ".strip"), true);
    assert.equal(await page.evaluate(OPEN), true);
    assert.equal(await stored(page), "places");
    assert.equal(await page.evaluate(`${VIEW} === window.view`), true, "no view is drawn anew");
    await press(page, "Escape");
    await until(page, `!${OPEN}`);
    await settings(page);
    assert.equal(await page.evaluate("document.activeElement.value"), "places");
    await clickAt(page, `${CHOICE}.querySelector("label")`);
    await until(page, `${ROOTED} === "standard"`);
    assert.equal(await stands(page, ".strip"), false);
    assert.equal(await stored(page), "standard");
  });

  test("a choice reaches the browser's other tab, its row too, and one cleared is standard", async (t) => {
    const page = await open(t, "", { layout: "standard" });
    const other = await open(t, "chats", { layout: "standard" });
    await settings(page);
    await press(page, "ArrowRight");
    await until(other, `${ROOTED} === "places"`);
    await settings(other);
    assert.equal(await other.evaluate("document.activeElement.value"), "places");
    await page.evaluate("localStorage.clear()");
    await until(other, `${ROOTED} === "standard" && ${CHOSEN} === "standard"`);
  });

  test("without a choice, or with a stored value that means nothing, it is standard", async (t) => {
    const page = await open(t, "");
    for (const value of [null, "", "Places", "tabs"]) {
      await page.evaluate(
        value === null
          ? `localStorage.removeItem("${KEY}")`
          : `localStorage.setItem("${KEY}", ${JSON.stringify(value)})`,
      );
      await reload(page);
      await settled(page);
      assert.deepEqual(await page.evaluate(`[${ROOTED}, ${CHOSEN}]`), ["standard", "standard"]);
      assert.equal(await stands(page, ".strip"), false, String(value));
    }
  });

  test("with a storage that refuses it, a choice holds while the page is open", async (t) => {
    const page = await open(t, "", {
      script: `Object.defineProperty(window, "localStorage", {
        get() { throw new DOMException("denied", "SecurityError"); },
      });`,
    });
    assert.equal(await page.evaluate(ROOTED), "standard");
    await settings(page);
    await press(page, "ArrowRight");
    assert.equal(await page.evaluate(ROOTED), "places");
    await press(page, "Escape");
    await until(page, `!${OPEN}`);
    await goes(page, "chats");
    assert.equal(await stands(page, ".strip"), true);
    await settings(page);
    assert.equal(await page.evaluate("document.activeElement.value"), "places");
  });

  test("a reload draws the layout chosen from the first paint, with the current area marked", async (t) => {
    const page = await open(t, "chats");
    await page.cdp("Page.addScriptToEvaluateOnNewDocument", {
      source: `new PerformanceObserver((list) => {
        window.firstPaint ??= list.getEntries()[0].startTime;
      }).observe({ type: "paint", buffered: true });
      new MutationObserver(() => {
        const way = document.querySelector('.strip [data-area="chats"][aria-current]');
        if (${ROOTED} === "places" && way) window.drawnAt ??= performance.now();
      }).observe(document, { attributes: true, childList: true, subtree: true });`,
    });
    await reload(page);
    await settled(page);
    await until(page, "window.firstPaint !== undefined");
    const { firstPaint, drawnAt }: { firstPaint: number; drawnAt: number } = await page.evaluate(
      "({ firstPaint, drawnAt })",
    );
    assert.ok(drawnAt < firstPaint, `drawn at ${drawnAt}, first painted at ${firstPaint}`);
  });

  test("Help lists the same eight keys in either layout, and no way of the strip has one", async (t) => {
    const page = await open(t, "");
    const keys: string[][] = [];
    for (const layout of LAYOUTS) {
      await settings(page);
      await clickAt(page, `${CHOICE}.querySelector('[value="${layout}"]')`);
      await press(page, "Escape");
      await until(page, `!${OPEN}`);
      await press(page, "?");
      const rows = `document.querySelector("sl-shortcuts").shadowRoot.querySelectorAll("tbody tr")`;
      await until(page, `document.querySelector("#help").open && ${rows}.length > 0`);
      keys.push(await page.evaluate(`[...${rows}].map((row) => row.textContent.trim())`));
      await press(page, "Escape");
      await until(page, `!document.querySelector("#help").open`);
    }
    assert.equal(keys[0].length, 8);
    assert.deepEqual(keys[1], keys[0]);
    assert.equal(
      await page.evaluate(`document.querySelector(".strip :is([data-keys], kbd)")`),
      null,
    );
  });
});

const WAY = (area: "contexts" | "chats") => `.strip [data-area="${area}"]`;

const ways = (page: Page): Promise<{ contexts: string; chats: string; here: string[] }> =>
  page.evaluate(`(() => {
    const href = (area) => {
      const link = document.querySelector('.strip [data-area="' + area + '"]');
      return link.href.slice(document.baseURI.length);
    };
    return {
      contexts: href("contexts"),
      chats: href("chats"),
      here: [...document.querySelectorAll('.strip [aria-current="true"]')]
        .map((link) => link.dataset.area),
    };
  })()`);

const at = (page: Page): Promise<string> =>
  page.evaluate(`location.href.slice(document.baseURI.length)`);

const pathOf = ({ id, context_id }: { id: string; context_id: string }) =>
  `contexts/${context_id}/chat/${id}`;

describe("the strip", () => {
  test("its ways are links, an icon over the name, the current one tinted with a bar at the outer edge", async (t) => {
    for (const width of [1280, 390]) {
      const page = await open(t, "chats", { width });
      const looks: {
        text: string;
        tag: string;
        iconOver: boolean;
        ground: string;
        bar: string;
      }[] = await page.evaluate(`[...document.querySelectorAll(".strip > *")].map((way) => {
        const icon = way.querySelector("svg").getBoundingClientRect();
        const name = way.querySelector("span").getBoundingClientRect();
        const bar = getComputedStyle(way, "::before");
        return {
          text: way.textContent.trim(),
          tag: way.localName,
          iconOver: icon.bottom <= name.top,
          ground: getComputedStyle(way).backgroundColor,
          bar: bar.content === "none" ? "" :
            parseFloat(bar.borderInlineStartWidth) > 0 ? "start" :
            parseFloat(bar.borderBlockStartWidth) > 0 ? "top" : "",
        };
      })`);
      assert.deepEqual(
        looks.map(({ text, tag, iconOver, bar }) => ({ text, tag, iconOver, bar })),
        [
          { text: "Contexts", tag: "a", iconOver: true, bar: "" },
          { text: "Chats", tag: "a", iconOver: true, bar: width === 390 ? "top" : "start" },
        ],
      );
      assert.notEqual(looks[0].ground, looks[1].ground, "the current one is tinted");
    }
  });

  test("the area of each address is marked, and Signals and an unknown address are in neither", async (t) => {
    const page = await open(t, "");
    const { origin, base } = app;
    for (const [path, here] of [
      ["", ["contexts"]],
      [`contexts/${HERE.id}`, ["contexts"]],
      [`contexts/${HERE.id}/search?q=ghost`, ["contexts"]],
      [`contexts/${HERE.id}/items/${ITEMS.tape1.item.id}`, ["contexts"]],
      ["chats", ["chats"]],
      [`contexts/${HERE.id}/chat`, ["chats"]],
      [pathOf(CHAT), ["chats"]],
      ["signals", []],
      ["nowhere", []],
    ] as [string, string[]][]) {
      await goes(page, path);
      assert.deepEqual((await ways(page)).here, here, path);
      await page.goto(`${origin}${base}${path}`);
      await settled(page);
      assert.deepEqual((await ways(page)).here, here, `${path}, opened`);
    }
  });

  test("a press goes to where the person last was in the area, its query too, and inside it to its start", async (t) => {
    const page = await open(t, "");
    const search = `contexts/${HERE.id}/search?q=ghost`;
    await goes(page, search);
    await click(page, WAY("chats"));
    await mounted(page, "app-chats");
    assert.equal(await at(page), "chats");
    await press(page, "Tab");
    await page.evaluate(`document.querySelector(".side-pane sl-chat-list input").focus()`);
    await page.cdp("Input.insertText", { text: "tapes" });
    await until(page, `location.search === "?q=tapes"`);
    await click(page, WAY("contexts"));
    await mounted(page, "app-search");
    assert.equal(await at(page), search);
    await click(page, WAY("chats"));
    await mounted(page, "app-chats");
    assert.equal(await at(page), "chats?q=tapes");
    await until(page, `document.querySelector(".side-pane sl-chat-list input").value === "tapes"`);
    await click(page, WAY("chats"));
    await until(page, `location.search === ""`);
    assert.equal(await at(page), "chats");
    await until(page, `document.querySelector(".side-pane sl-chat-list input").value === ""`);
    await click(page, WAY("contexts"));
    await mounted(page, "app-search");
    await click(page, WAY("contexts"));
    await mounted(page, "app-context");
    assert.equal(await at(page), `contexts/${HERE.id}`);
    await goes(page, "signals");
    assert.deepEqual(await ways(page), {
      contexts: `contexts/${HERE.id}`,
      chats: "chats",
      here: [],
    });
  });

  test("a chat is come back to, and Contexts then starts at the chat's context when never opened", async (t) => {
    const page = await open(t, pathOf(CHAT));
    assert.deepEqual(await ways(page), {
      contexts: `contexts/${CHAT.context_id}`,
      chats: "chats",
      here: ["chats"],
    });
    await click(page, WAY("contexts"));
    await mounted(page, "app-context");
    await click(page, WAY("chats"));
    await mounted(page, "app-session");
    assert.equal(await at(page), pathOf(CHAT));
  });

  test("after a reload each area starts anew", async (t) => {
    const page = await open(t, `chats?q=tapes`);
    await goes(page, `contexts/${HERE.id}/search?q=ghost`);
    assert.equal((await ways(page)).chats, "chats?q=tapes");
    await reload(page);
    await settled(page);
    assert.deepEqual(await ways(page), {
      contexts: `contexts/${HERE.id}`,
      chats: "chats",
      here: ["contexts"],
    });
  });

  test("Tab goes from the header into the strip, and Enter follows a way", async (t) => {
    for (const width of [1280, 390]) {
      const page = await open(t, "", { width });
      await page.evaluate(
        `document.querySelector('body > header [commandfor="settings"]').focus()`,
      );
      const focused = `document.activeElement.dataset.area`;
      await press(page, "Tab");
      assert.equal(await page.evaluate(focused), "contexts");
      await press(page, "Tab");
      assert.equal(await page.evaluate(focused), "chats");
      await press(page, "Enter");
      await mounted(page, "app-chats");
    }
    const page = await open(t, "", { layout: "standard" });
    await page.evaluate(`document.querySelector('body > header [commandfor="settings"]').focus()`);
    await press(page, "Tab");
    assert.equal(
      await page.evaluate(`document.activeElement.closest(".strip")`),
      null,
      "in standard Tab passes it by",
    );
  });
});

describe("what was deleted is never led to", () => {
  const serve = async (t: Case, meeting?: Meeting): Promise<Served> => {
    const served = await serveBuild({ fixture: { meeting } });
    t.after(() => served.stop());
    return served;
  };

  const deletes = async (page: Page, id: string): Promise<void> => {
    await until(page, `document.querySelector("dialog#${id}").open`);
    await clickAt(page, `document.querySelector("dialog#${id} [type=submit]")`);
  };

  test("a chat, nor when the person goes back to it", async (t) => {
    const page = await open(t, pathOf(CHAT), { served: await serve(t) });
    await goes(page, `${pathOf(CHAT)}?agent=`);
    const action = `document.querySelector('main .chat-actions > [data-action="delete"]')`;
    await until(page, `${action} && !${action}.ariaDisabled`);
    await clickAt(page, action);
    await deletes(page, "chat-delete");
    await mounted(page, "app-chat");
    await page.evaluate("history.back()");
    await mounted(page, "app-session");
    assert.equal(await at(page), pathOf(CHAT));
    await click(page, WAY("contexts"));
    await mounted(page, "app-context");
    assert.equal((await ways(page)).chats, "chats");
  });

  test("a chat whose view was left before the service had deleted it", async (t) => {
    let answer = () => {};
    const hold = new Promise<undefined>((resolve) => (answer = () => resolve(undefined)));
    let send = () => {};
    const sent = new Promise<void>((resolve) => (send = resolve));
    const served = await serve(t, (route) => {
      if (route !== "delete") return undefined;
      send();
      return hold;
    });
    const page = await open(t, pathOf(CHAT), { served });
    const action = `document.querySelector('main .chat-actions > [data-action="delete"]')`;
    await until(page, `${action} && !${action}.ariaDisabled`);
    await clickAt(page, action);
    await deletes(page, "chat-delete");
    await sent;
    await goes(page, `contexts/${HERE.id}`);
    assert.equal((await ways(page)).chats, pathOf(CHAT));
    answer();
    await until(page, `document.querySelector('${WAY("chats")}').href.endsWith("/chats")`);
    assert.equal(await at(page), `contexts/${HERE.id}`);
  });

  test("an item, one whose view was left first too", async (t) => {
    const item = `contexts/${CONTEXTS.share.id}/items/${ITEMS.plan.item.id}`;
    const button = `document.querySelector("main .item-delete")`;
    for (const isLeft of [false, true]) {
      const page = await open(t, item, {
        served: await serve(t),
        script: `{
          const send = window.fetch;
          const held = new Promise((resolve) => (window.answer = resolve));
          window.fetch = async (...request) => {
            const answered = await send(...request);
            if ((request[1]?.method ?? request[0]?.method) === "DELETE") {
              window.isDeleted = true;
              await held;
            }
            return answered;
          };
        }`,
      });
      await until(page, `${button} && !${button}.disabled`);
      await clickAt(page, button);
      await deletes(page, "item-delete");
      await until(page, "window.isDeleted");
      if (!isLeft) {
        await page.evaluate("answer()");
        await mounted(page, "app-context");
      }
      await goes(page, "chats");
      if (isLeft) await page.evaluate("answer()");
      await until(
        page,
        `document.querySelector('${WAY("contexts")}').href.endsWith("contexts/${CONTEXTS.share.id}")`,
      );
    }
  });

  test("a context, with the chats and the items under it", async (t) => {
    const page = await open(t, pathOf(CHAT), { served: await serve(t) });
    await goes(page, `contexts/${HERE.id}/items/${ITEMS.tape1.item.id}`);
    const action = `document.querySelector('sl-drawer [data-action="delete"]')`;
    await until(page, `!${action}.disabled`);
    await clickAt(page, action);
    await until(page, `!document.querySelector("#context-delete [type=submit]").disabled`);
    await deletes(page, "context-delete");
    await until(page, `location.pathname.endsWith("contexts/${CONTEXTS.share.id}")`);
    await settled(page);
    assert.deepEqual(await ways(page), {
      contexts: `contexts/${CONTEXTS.share.id}`,
      chats: "chats",
      here: ["contexts"],
    });
    await page.evaluate("history.back()");
    await until(page, `location.pathname.includes("${HERE.id}")`);
    await until(page, `document.querySelector('${WAY("contexts")}').href === document.baseURI`);
  });
});

const SIDEWAYS = `[document.documentElement, ...document.querySelectorAll(
    "body > header, body > .strip, .strip *, main, main > *, .side-pane, .side-pane > *")]
  .filter((part) => part.checkVisibility() && !part.closest("svg"))
  .filter((part) => {
    const { left, right } = part.getBoundingClientRect();
    return left < -0.5 || right > innerWidth + 0.5 || part.scrollWidth > part.clientWidth + 1 &&
      part.clientWidth > 0;
  })
  .map((part) => part.localName + "." + part.className)`;

for (const width of [390, 768, 1280]) {
  for (const scheme of ["light", "dark"] as const) {
    test(`at ${width}px, ${scheme}, nothing goes past the edges and the strip stands still, whatever is open`, async (t) => {
      const page = await open(t, "", { width, scheme });
      const strip = `(({ x, y, width, height }) => [x, y, width, height])(
        document.querySelector(".strip").getBoundingClientRect())`;
      const first: number[] = await page.evaluate(strip);
      for (const path of ["chats", pathOf(LONG.session), `contexts/${DEEP.id}/chat`, "signals"]) {
        await goes(page, path);
        await until(
          page,
          `!document.querySelector("main [aria-busy=true]") && (() => {
            const tree = document.querySelector("sl-drawer .side-tree");
            return tree.shadowRoot.querySelector('[aria-selected="true"]') &&
              !tree.matches(":state(loading)");
          })()`,
        );
        assert.deepEqual(await page.evaluate(SIDEWAYS), [], path);
        assert.deepEqual(await page.evaluate(strip), first, `${path}: the strip stands still`);
      }
      if (width === 768) {
        const main: number = await page.evaluate(
          `document.querySelector("main").getBoundingClientRect().width`,
        );
        assert.ok(main >= 450, `the view has ${main}px beside the strip and the pane`);
      }
    });
  }
}
