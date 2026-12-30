// The walk: every address of the client, opened in each layout at 390, 768, and 1280px, in the
// built client over the fixture API, with a name of 200 characters, a path five deep, a hundred
// chats, and long unsent messages. At each the page stands in the table's cells
// (src/arrangement.ts), with the list of all chats and a context's own parts where the table has
// them; nothing shifts as it arrives; nothing goes past an edge or scrolls sideways, light or dark,
// no text or control stands under anything, and the page itself doesn't scroll. Tab reaches the
// same controls in the same order in either layout, but for those the table leaves out, each in
// sight as it takes the focus, and the rows and the header's keys are the same. The eight keys that
// Help shows do the same in either layout. A screen joins the walk by a line in ADDRESSES.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { ARRANGEMENTS, LAYOUTS } from "../../src/arrangement.ts";
import type { Arrangement, Layout } from "../../src/arrangement.ts";
import { areaOf } from "../../src/areas.ts";
import {
  CHATS,
  CONTEXTS,
  DEEP_CONTEXTS,
  DEEP_FIXTURE,
  ITEMS,
  LONG_CHAT,
  LONG_TEXT,
  manyChats,
  problem,
} from "./support/api.ts";
import { mounted, openWith, press } from "./support/app.ts";
import { boxes, reads, rowsOf, stands, tiles } from "./support/arranged.ts";
import { serveBuild } from "./support/build.ts";
import { RUN_LENGTH } from "./support/relay.ts";
import type { Served } from "./support/build.ts";

interface Case {
  after(fn: () => Promise<void>): void;
}

const DEEP = DEEP_CONTEXTS.relays.id;

const COMPOSER = `document.querySelector("main sl-composer")`;

async function writes(page: Page): Promise<void> {
  const strip = `document.querySelector("main sl-unsent-messages")`;
  await until(page, `${COMPOSER}?.disabled === false`);
  for (const count of [1, 2]) {
    await page.evaluate(`${COMPOSER}.focus()`);
    await page.cdp("Input.insertText", { text: LONG_TEXT });
    await press(page, "Enter");
    await until(page, `${strip}.messages.length === ${count} && !${COMPOSER}.disabled`);
  }
  await page.evaluate(`${COMPOSER}.focus()`);
  await page.cdp("Input.insertText", { text: LONG_TEXT });
}

interface Address {
  name: string;
  path: string;
  tag: string;
  /** What fills it as far as it goes, once it is open. */
  fill?: (page: Page) => Promise<void>;
  /** The classes of what moves in it as it arrives, none by default. */
  moves?: string[];
  /** What is true once all its rows have come, for one whose numbers differ each time. */
  live?: string;
}

const ADDRESSES: Address[] = [
  { name: "the root context", path: "", tag: "app-context" },
  { name: "a context", path: `contexts/${DEEP}`, tag: "app-context" },
  { name: "a search", path: `contexts/${CONTEXTS.root.id}/search?q=ghost`, tag: "app-search" },
  {
    name: "an item",
    path: `contexts/${DEEP}/items/${ITEMS.tape1.item.id}`,
    tag: "app-item",
    moves: ["item-content", "item-origin", "placeholder"],
  },
  { name: "a new chat", path: `contexts/${DEEP}/chat`, tag: "app-chat", fill: writes },
  {
    name: "a chat",
    path: `contexts/${DEEP}/chat/${LONG_CHAT.session.id}`,
    tag: "app-session",
    fill: writes,
  },
  {
    name: "a chat that waits for decisions",
    path: `contexts/${CHATS.asking.session.context_id}/chat/${CHATS.asking.session.id}`,
    tag: "app-session",
  },
  { name: "the list of all chats", path: "chats", tag: "app-chats" },
  {
    name: "the list of all chats, narrowed and searched",
    path: `chats?q=crane&context=${CONTEXTS.tour.id}`,
    tag: "app-chats",
  },
  {
    name: "the signals",
    path: "signals",
    tag: "app-signals",
    live: `parseInt(document.querySelector("main .signals-status").textContent) >= ${RUN_LENGTH}`,
  },
  { name: "an unknown address", path: "nowhere", tag: "app-not-found" },
];

let browser: Browser;
let app: Served;

before(async () => {
  browser = await launch();
  app = await serveBuild({
    fixture: {
      ...DEEP_FIXTURE,
      chats: [LONG_CHAT, ...(manyChats(DEEP_CONTEXTS.relays).chats ?? [])],
      sending: () => ({ refused: problem(400, "the message is too long") }),
    },
  });
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

const scheme = (page: Page, value: "light" | "dark"): Promise<unknown> =>
  page.cdp("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value }],
  });

const quiet = (page: Page): Promise<unknown> =>
  page.evaluate("new Promise((done) => setTimeout(done, 300))");

async function open(
  t: Case,
  { path, tag }: Pick<Address, "path" | "tag">,
  layout: Layout,
  width: number,
): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await scheme(page, "light");
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.cdp("Page.enable");
    await page.cdp("Page.addScriptToEvaluateOnNewDocument", {
      source: `localStorage.clear();
        localStorage.setItem("mikoshi.layout", "${layout}");
        window.shifts = [];
        new PerformanceObserver((list) => {
          for (const { hadRecentInput, sources } of list.getEntries()) {
            if (hadRecentInput) continue;
            const view = document.querySelector("main");
            const parts = [...document.querySelectorAll("body > header *, .strip *"), view];
            shifts.push(...sources.map(({ node }) => node)
              .filter((node) => node && (view.contains(node) || parts.includes(node)))
              .map((node) => node.className || node.nodeName));
          }
        }).observe({ type: "layout-shift", buffered: true });`,
    });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, tag);
  await until(
    page,
    `!document.querySelector("main [aria-busy=true]") &&
      document.querySelector('body > header [data-keys="s"]').hasAttribute("aria-keyshortcuts") &&
      document.querySelector("sl-drawer").matches(":state(docked), :state(drawer)")`,
  );
  await quiet(page);
  return page;
}

const DEEPLY = `const deeply = (root, found = []) => {
  for (const it of root.querySelectorAll("*")) {
    if (it.checkVisibility({ visibilityProperty: true })) found.push(it);
    if (it.shadowRoot) deeply(it.shadowRoot, found);
  }
  return found;
};
const above = (it) => it.parentElement ?? it.getRootNode().host;
const within = (it, selector) => {
  for (let up = it; up; up = above(up)) if (up.matches(selector)) return true;
  return false;
};
const words = (it) => (it.innerText ?? it.textContent).replace(/\\s+/g, " ").trim();`;

const past = (page: Page): Promise<string[]> =>
  page.evaluate(`(() => {
    ${DEEPLY}
    const seen = [document.documentElement, ...deeply(document.body)]
      .filter((it) => !within(it, "svg, .visually-hidden, [popover]"));
    const isScrolled = (it) => {
      const { overflowX, textOverflow } = getComputedStyle(it);
      return overflowX !== "visible" && textOverflow !== "ellipsis" && it.clientWidth > 0 &&
        it.scrollWidth > it.clientWidth + 1;
    };
    const regionOf = (it) => {
      for (let up = it; up; up = above(up)) {
        if (up.matches("body > header, main, sl-drawer, .strip")) return up;
      }
      return document.documentElement;
    };
    const isOut = (it) => {
      const edge = regionOf(it).getBoundingClientRect();
      return [...it.childNodes].filter((node) => node.nodeType === 3 && node.data.trim())
        .some((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return [...range.getClientRects()].some(({ left, right }) =>
            left < Math.max(edge.left, 0) - 0.5 || right > Math.min(edge.right, innerWidth) + 0.5);
        }) && getComputedStyle(it).textOverflow !== "ellipsis";
    };
    return seen.filter((it) => isScrolled(it) || isOut(it))
      .map((it) => it.localName + "." + it.className);
  })()`);

const covered = (page: Page): Promise<string[]> =>
  page.evaluate(
    `(() => {
    ${DEEPLY}
    const under = (it) => it.assignedSlot ?? above(it);
    const has = (outer, it) => {
      for (let up = it; up; up = under(up)) if (up === outer) return true;
      return false;
    };
    const cut = (it, { left, right, top, bottom }) => {
      const box = { left, right, top, bottom };
      for (let up = it; up; up = under(up)) {
        if (getComputedStyle(up).overflowY === "visible") continue;
        const edge = up.getBoundingClientRect();
        box.left = Math.max(box.left, edge.left + up.clientLeft);
        box.right = Math.min(box.right, edge.left + up.clientLeft + up.clientWidth);
        box.top = Math.max(box.top, edge.top + up.clientTop);
        box.bottom = Math.min(box.bottom, edge.top + up.clientTop + up.clientHeight);
      }
      return box;
    };
    const hit = (x, y) => {
      let it = document.elementFromPoint(x, y);
      while (it?.shadowRoot) {
        const inner = it.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === it) break;
        it = inner;
      }
      return it;
    };
    const drawn = (it) => it.matches("a, button, input, select, textarea, summary")
      ? [it.getBoundingClientRect()]
      : [...it.childNodes].filter((node) => node.nodeType === 3 && node.data.trim())
        .flatMap((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return [...range.getClientRects()];
        });
    const found = new Set();
    for (const it of deeply(document.body)) {
      if (within(it, "svg, option, .visually-hidden, [popover]")) continue;
      if (getComputedStyle(it).pointerEvents === "none") continue;
      for (const rect of drawn(it)) {
        const { left, right, top, bottom } = cut(it, rect);
        if (right - left < 2 * INSET || bottom - top < 2 * INSET) continue;
        for (const x of [left + INSET, (left + right) / 2, right - INSET]) {
          for (const y of [top + INSET, (top + bottom) / 2, bottom - INSET]) {
            const over = hit(x, y);
            if (over && (has(it, over) || has(over, it))) continue;
            found.add(it.localName + "." + it.className + " under " +
              (over ? over.localName + "." + over.className : "nothing"));
          }
        }
      }
    }
    return [...found];
  })()`.replaceAll("INSET", "3"),
  );

const LEFT_OUT = ".context-tabs nav, .context-chats, .own-chats";

const scopes = (path: string, width: number): string[] => [
  "body > header",
  "main",
  ...(path.startsWith("chats") ? ["sl-drawer sl-chat-list"] : []),
  ...(areaOf(path) !== "chats" && width >= 768 ? ["sl-drawer"] : []),
];

const rows = (page: Page, scope: string[]): Promise<string[]> =>
  page.evaluate(`(() => {
    ${DEEPLY}
    return deeply(document.body)
      .filter((it) => it.matches("li, tr") && within(it, ${JSON.stringify(scope.join(","))}))
      .filter((it) => !within(it, ${JSON.stringify(LEFT_OUT)}))
      .map(words);
  })()`);

interface Stop {
  name: string;
  isInSight: boolean;
  isStrip: boolean;
  isScoped: boolean;
}

async function stops(page: Page, scope: string[]): Promise<Stop[]> {
  await page.evaluate(`(document.activeElement?.blur(), getSelection().removeAllRanges(),
    document.body.tabIndex = -1, document.body.focus(), document.body.removeAttribute("tabindex"),
    void (window.met = new Set()))`);
  const found: Stop[] = [];
  for (let count = 0; count < 200; count += 1) {
    await press(page, "Tab");
    const stop: Stop | null = await page.evaluate(`(() => {
      ${DEEPLY}
      let it = document.activeElement;
      while (it?.shadowRoot?.activeElement) it = it.shadowRoot.activeElement;
      if (!it || it === document.body || met.has(it)) return null;
      met.add(it);
      const { left, right, top, bottom } = it.getBoundingClientRect();
      const isControl = it.matches("a, button, input, select, textarea, summary, [tabindex]");
      return {
        name: it.localName + " " + (it.ariaLabel || it.title || words(it)),
        isInSight: right > 0 && bottom > 0 && left < innerWidth && top < innerHeight &&
          it.checkVisibility({ visibilityProperty: true }),
        isStrip: within(it, ".strip"),
        isScoped: isControl && within(it, ${JSON.stringify(scope.join(","))}) &&
          !within(it, ${JSON.stringify(LEFT_OUT)}),
      };
    })()`);
    if (stop === null) return found;
    found.push(stop);
  }
  throw new Error("Tab goes on past 200 stops");
}

const KEYS = `[...document.querySelectorAll("body > header [data-keys]")]
  .map((it) => (it.ariaLabel ?? "") + " " + it.getAttribute("aria-keyshortcuts"))`;

for (const address of ADDRESSES) {
  describe(address.name, () => {
    for (const width of [390, 768, 1280]) {
      test(`at ${width}px, stands as the table says, holds still, and is the same in either layout`, async (t) => {
        const scope = scopes(address.path, width);
        const steady = (text: string) => (address.live ? text.replace(/\s*\d.*/, "") : text);
        const told: { rows: string[]; stops: string[]; keys: string[] }[] = [];
        for (const layout of LAYOUTS) {
          const cell: Arrangement = ARRANGEMENTS[layout][width < 768 ? "narrow" : "wide"];
          const page = await open(t, address, layout, width);
          const hold = async (when: string): Promise<void> => {
            const at = `${layout}, ${when}`;
            const parts = rowsOf(await boxes(page));
            assert.deepEqual(
              parts.map((row) => row.map(({ part }) => part)),
              cell.rows,
              at,
            );
            tiles(parts, width, at);
            for (const value of ["light", "dark"] as const) {
              await scheme(page, value);
              assert.deepEqual(await past(page), [], `${at}, ${value}: past an edge`);
            }
            assert.deepEqual(await covered(page), [], `${at}: covered`);
            assert.deepEqual(
              await page.evaluate(`[document.documentElement.scrollHeight <= innerHeight,
                document.documentElement.scrollTop]`),
              [true, 0],
              `${at}: the page doesn't scroll`,
            );
          };
          const shifted: string[] = await page.evaluate("shifts");
          assert.deepEqual(
            shifted.filter((part) => !address.moves?.includes(part)),
            [],
            `${layout}: what shifted`,
          );
          await hold("open");
          const hasStrip = cell.rows.flat().includes("strip");
          assert.equal(await reads(page, "Areas"), hasStrip);
          for (const [part, selector] of [
            ["tabs", "main .context-tabs nav"],
            ["allChats", "main .context-chats"],
            ["ownChats", "main .own-chats"],
          ] as const) {
            const isDrawn = await page.evaluate(`document.querySelector("${selector}") !== null`);
            assert.equal(await stands(page, selector), isDrawn && cell.context[part], part);
          }
          if (address.live) await until(page, address.live);
          const isChats = areaOf(address.path) === "chats";
          assert.deepEqual(
            [
              await stands(page, "sl-drawer sl-chat-list"),
              await stands(page, "main sl-chat-list:not(.own-chats)"),
            ],
            [
              isChats && cell.chats === "pane",
              address.tag === "app-chats" && cell.chats === "view",
            ],
            `${layout}: the list of all chats`,
          );
          const reached = await stops(page, scope);
          assert.deepEqual(
            reached.filter(({ isInSight }) => !isInSight),
            [],
            `${layout}: Tab goes out of sight`,
          );
          assert.equal(reached.filter(({ isStrip }) => isStrip).length, hasStrip ? 2 : 0);
          told.push({
            rows: (await rows(page, scope)).map(steady),
            stops: reached.filter(({ isScoped }) => isScoped).map(({ name }) => steady(name)),
            keys: await page.evaluate(KEYS),
          });
          await address.fill?.(page);
          if (address.fill) await hold("filled");
        }
        const [first, ...others] = told;
        assert.ok(first.stops.length > 7, first.stops.join(" | "));
        for (const other of others) assert.deepEqual(other, first);
      });
    }
  });
}

test("the eight keys that Help shows do the same in either layout", async (t) => {
  const isOpen = (id: string) =>
    `document.querySelector("#${id}").matches(":modal, :popover-open")`;
  for (const layout of LAYOUTS) {
    for (const width of [390, 1280]) {
      const page = await open(t, ADDRESSES[1], layout, width);
      const at = `${layout}, ${width}px`;
      await press(page, "?");
      await until(page, isOpen("help"));
      const shown = `[...document.querySelector("sl-shortcuts").shadowRoot
        .querySelectorAll("tbody tr kbd")].map((key) => key.textContent.trim())`;
      await until(page, `${shown}.length > 0`);
      const keys: string[] = await page.evaluate(shown);
      assert.deepEqual(keys.map((key) => key.toLowerCase()).sort(), "/?cfnstu".split(""), at);
      await press(page, "Escape");
      await until(page, `!${isOpen("help")}`);
      for (const [key, id] of [
        ["u", "upload"],
        ["n", "notices"],
        ["s", "settings"],
      ] as const) {
        await press(page, key);
        await until(page, isOpen(id));
        await press(page, "Escape");
        await until(page, `!${isOpen(id)}`);
      }
      await press(page, "c");
      if (width === 390) {
        await until(page, `document.querySelector("sl-drawer").open`);
        await press(page, "Escape");
        await until(page, `!document.querySelector("sl-drawer").open`);
      } else {
        await until(page, `document.body.classList.contains("side-collapsed")`);
        await press(page, "c");
        await until(page, `!document.body.classList.contains("side-collapsed")`);
      }
      await press(page, "/");
      await until(page, `document.activeElement.matches("body > header input")`);
      await press(page, "Escape");
      await until(page, `!document.activeElement.matches("input")`);
      await press(page, "f");
      await mounted(page, "app-signals");
      await press(page, "t");
      await mounted(page, "app-chats");
    }
  }
});
