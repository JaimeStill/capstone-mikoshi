// The walk: every address of the client, opened in each layout at 390, 768, and 1280px, in the
// built client over the fixture API, with a name of 200 characters, a path five deep, a hundred
// chats, and long unsent messages. At each the page stands in the table's cells
// (src/arrangement.ts), with the list of all chats and a context's own parts where the table has
// them; nothing shifts as it arrives; nothing goes past an edge or scrolls sideways, light or dark,
// no text or control stands under anything, and the page itself doesn't scroll. Tab reaches the
// same controls in the same order in either layout, but for those the table leaves out, each in
// sight as it takes the focus, and the rows and the header's keys are the same. A long item stands
// so too with its details open, on either tab; where they lie over the view, only what is in them
// is looked at for cover and reached by Tab. The eight keys that Help shows, and the ninth, I, on
// an item, do the same in either layout. By the keyboard alone, in each layout at each width, why
// an item of a long name failed is read whole, and what is known of it. By the keyboard alone, in
// each layout at each width, calls that wait are read, allowed always, given a reason, chosen on,
// and sent, in two agents' threads, and one decided elsewhere keeps its room and the focus; no
// choice moves anything, and once all is sent the focus is on the thread. A screen joins the walk
// by a line in ADDRESSES.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { ARRANGEMENTS, LAYOUTS } from "../../src/arrangement.ts";
import type { Arrangement, Layout } from "../../src/arrangement.ts";
import { areaOf } from "../../src/areas.ts";
import {
  API,
  CHATS,
  CONTEXTS,
  DEEP_CONTEXTS,
  DEEP_FIXTURE,
  ITEMS,
  LONG_CHAT,
  LONG_ITEM,
  LONG_ITEM_FIXTURE,
  LONG_ITEM_REASON,
  LONG_TEXT,
  manyChats,
  problem,
} from "./support/api.ts";
import type { Chat, Resuming } from "./support/api.ts";
import { click, mounted, press } from "./support/app.ts";
import { boxes, openIn, reads, rowsOf, settled, stands, tiles } from "./support/arranged.ts";
import type { Case } from "./support/arranged.ts";
import { serveBuild } from "./support/build.ts";
import { RUN_LENGTH } from "./support/relay.ts";
import type { Served } from "./support/build.ts";
import {
  CARD,
  DEEP_WAITING,
  VIEW,
  control,
  entry,
  openChat,
  sentAll,
  shown,
  sight,
  takes,
  waitingCall,
  waits,
} from "./support/waiting.ts";
import type { Control } from "./support/waiting.ts";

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
  fill?: (page: Page) => Promise<void>;
  then?: (page: Page) => Promise<void>;
  settledOnce?: string;
}

const DETAILS = `[...document.querySelectorAll("main .item-details")]
  .find((details) => details.checkVisibility())`;

const PATHS_NAMED = `[...document.querySelectorAll(".item-details sl-context-path")]
  .every((path) => path.matches(":state(named)"))`;

const detailsOn =
  (tab: "metadata" | "events") =>
  async (page: Page): Promise<void> => {
    await until(
      page,
      `!document.querySelector("main .action-bar [data-action=details]").ariaDisabled`,
    );
    await press(page, "i");
    await until(page, DETAILS);
    await click(page, `#item-tab-${tab}`);
    await until(
      page,
      tab === "metadata" ? PATHS_NAMED : `document.querySelector(".item-run").tabIndex === 0`,
    );
  };

const LONG_ITEM_PATH = `contexts/${DEEP}/items/${LONG_ITEM.item.id}`;

const pathOf = ({ session: { id, context_id } }: Chat): string =>
  `contexts/${context_id}/chat/${id}`;

const ADDRESSES: Address[] = [
  { name: "the root context", path: "", tag: "app-context" },
  { name: "a context", path: `contexts/${DEEP}`, tag: "app-context" },
  { name: "a search", path: `contexts/${CONTEXTS.root.id}/search?q=ghost`, tag: "app-search" },
  {
    name: "an item",
    path: `contexts/${DEEP}/items/${ITEMS.tape1.item.id}`,
    tag: "app-item",
  },
  { name: "an item that failed, each of its parts long", path: LONG_ITEM_PATH, tag: "app-item" },
  {
    name: "a long item's details, on Metadata",
    path: LONG_ITEM_PATH,
    tag: "app-item",
    then: detailsOn("metadata"),
  },
  {
    name: "a long item's details, on Events",
    path: LONG_ITEM_PATH,
    tag: "app-item",
    then: detailsOn("events"),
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
  {
    name: "a chat whose calls act outside its context, or may",
    path: pathOf(DEEP_WAITING.three),
    tag: "app-session",
  },
  {
    name: "a chat whose calls share a call id",
    path: pathOf(DEEP_WAITING.pair),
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
    settledOnce: `parseInt(document.querySelector("main .signals-status").textContent) >= ${RUN_LENGTH}`,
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
      ...LONG_ITEM_FIXTURE,
      chats: [
        LONG_CHAT,
        ...Object.values(DEEP_WAITING),
        ...(manyChats(DEEP_CONTEXTS.relays).chats ?? []),
      ],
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
  { path, tag, then }: Pick<Address, "path" | "tag" | "then">,
  layout: Layout,
  width: number,
): Promise<Page> {
  const page = await openIn(t, browser, app, path, {
    layout,
    width,
    script: `window.shifts = [];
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
  await mounted(page, tag);
  await settled(page);
  await until(page, `!document.querySelector("main [aria-busy=true]")`);
  await then?.(page);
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
    for (const it of deeply(document.querySelector("dialog:modal") ?? document.body)) {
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

const CONTEXT_ACTIONS = "[aria-label='Context actions']";
const LEFT_OUT = `.context-tabs nav, ${CONTEXT_ACTIONS}, .context-chats, .own-chats`;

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
  await page.evaluate(`{
    const start = document.querySelector("dialog:modal") ?? document.body;
    document.activeElement?.blur();
    getSelection().removeAllRanges();
    start.tabIndex = -1;
    start.focus();
    start.removeAttribute("tabindex");
    window.met = new Set();
  }`);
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
        const steady = (text: string) => (address.settledOnce ? text.replace(/\s*\d.*/, "") : text);
        const told: { rows: string[]; stops: string[]; keys: string[]; isCovered: boolean }[] = [];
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
          assert.deepEqual(shifted, [], `${layout}: what shifted`);
          await hold("open");
          const hasStrip = cell.rows.flat().includes("strip");
          const isCovered: boolean = await page.evaluate(
            `document.querySelector("dialog:modal") !== null`,
          );
          assert.equal(await reads(page, "Areas"), hasStrip && !isCovered);
          for (const [part, selector] of [
            ["tabs", "main .context-tabs nav"],
            ["allChats", "main .context-chats"],
            ["ownChats", "main .own-chats"],
          ] as const) {
            const isDrawn = await page.evaluate(`document.querySelector("${selector}") !== null`);
            assert.equal(await stands(page, selector), isDrawn && cell.context[part], part);
          }
          if (address.settledOnce) await until(page, address.settledOnce);
          assert.equal(
            await page.evaluate(`[...document.querySelectorAll(
              "main ${CONTEXT_ACTIONS} > :is([data-action], .action-more)")]
              .some((it) => it.checkVisibility())`),
            address.tag === "app-context" || (address.tag === "app-chat" && cell.context.tabs),
            `${layout}: the context's actions`,
          );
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
          assert.equal(
            reached.filter(({ isStrip }) => isStrip).length,
            hasStrip && !isCovered ? 2 : 0,
          );
          told.push({
            rows: (await rows(page, scope)).map(steady),
            stops: reached.filter(({ isScoped }) => isScoped).map(({ name }) => steady(name)),
            keys: await page.evaluate(KEYS),
            isCovered,
          });
          await address.fill?.(page);
          if (address.fill) await hold("filled");
        }
        const [first, ...others] = told;
        assert.ok(first.stops.length > (first.isCovered ? 2 : 7), first.stops.join(" | "));
        for (const other of others) assert.deepEqual(other, first);
      });
    }
  });
}

const isDetailsOpen = `${DETAILS} !== undefined`;

for (const [name, address, listed] of [
  ["the eight keys that Help shows", ADDRESSES[1], "/?cfnstu"],
  ["on an item the nine, I among them,", ADDRESSES[3], "/?cfinstu"],
] as const) {
  test(`${name} do the same in either layout`, async (t) => {
    const isOpen = (id: string) =>
      `document.querySelector("#${id}").matches(":modal, :popover-open")`;
    for (const layout of LAYOUTS) {
      for (const width of [390, 1280]) {
        const page = await open(t, address, layout, width);
        const at = `${layout}, ${width}px`;
        await press(page, "?");
        await until(page, isOpen("help"));
        const shown = `[...document.querySelector("sl-shortcuts").shadowRoot
        .querySelectorAll("tbody tr kbd")].map((key) => key.textContent.trim())`;
        await until(page, `${shown}.length > 0`);
        const keys: string[] = await page.evaluate(shown);
        assert.deepEqual(keys.map((key) => key.toLowerCase()).sort(), listed.split(""), at);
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
        if (listed.includes("i")) {
          await press(page, "i");
          await until(page, isDetailsOpen);
          await press(page, "i");
          await until(page, `!(${isDetailsOpen})`);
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
}

const FRAME = `${VIEW}.querySelector("sl-chat-thread").shadowRoot.querySelector(".frame")`;

const FOCUSED = `${CARD}?.shadowRoot.activeElement`;

type Part = Control | "arguments" | "elsewhere";

async function tabTo(page: Page, name: Part, id?: string): Promise<string[]> {
  const reached: string[] = [];
  for (let count = 0; count < 120; count += 1) {
    await press(page, "Tab");
    const at: { part: string; call?: string } | null = await page.evaluate(`(() => {
      const it = ${FOCUSED};
      if (!it) return null;
      const part = ["allows", "add-reason", "approve", "deny", "arguments", "elsewhere"]
        .find((name) => it.classList.contains(name)) ?? it.localName;
      return { part, call: it.closest("li")?.dataset.call };
    })()`);
    if (at === null) continue;
    reached.push(at.part);
    if (at.part !== name || at.call !== id) continue;
    if (name === "arguments") return reached;
    const [above, beneath]: number[] = await page.evaluate(`(() => {
      const [box, room] = [${FOCUSED}, ${FRAME}].map((it) => it.getBoundingClientRect());
      return [room.top - box.top, box.bottom - room.bottom];
    })()`);
    assert.ok(above < 1 && beneath < 1, `${name} in sight: ${above}px above, ${beneath}px beneath`);
    return reached;
  }
  throw new Error(`Tab doesn't reach ${name}: ${reached.join(" ")}`);
}

const PLACES = `[...${CARD}.shadowRoot.querySelectorAll("li, li > *, .options > *, .line, button")]
  .filter((it) => it.checkVisibility({ visibilityProperty: true }))
  .map((it) => {
    const from = ${CARD}.getBoundingClientRect();
    const { left, top, width, height } = it.getBoundingClientRect();
    return [it.localName, left - from.left, top - from.top, width, height].join(" ");
  })`;

async function chooses(page: Page, id: string, name: "approve" | "deny"): Promise<void> {
  await until(page, takes(id, name));
  const before = await page.evaluate(PLACES);
  await press(page, "Enter");
  await until(page, `${control(id, name)}.ariaPressed === "true"`);
  await quiet(page);
  assert.deepEqual(await page.evaluate(PLACES), before, "a choice moves nothing");
  assert.equal(await page.evaluate(`${FOCUSED} === ${control(id, name)}`), true, "focus stays");
}

async function fits(page: Page, when: string): Promise<void> {
  for (const value of ["light", "dark"] as const) {
    await scheme(page, value);
    assert.deepEqual(await past(page), [], `${when}, ${value}: past an edge`);
  }
  assert.deepEqual(await covered(page), [], `${when}: covered`);
}

describe("by the keyboard alone", () => {
  for (const layout of LAYOUTS) {
    for (const width of [390, 768, 1280]) {
      const opening = { width, height: 720, layout };

      test(`${layout}, ${width}px: why an item failed is read whole, and what is known of it`, async (t) => {
        const page = await open(t, { path: LONG_ITEM_PATH, tag: "app-item" }, layout, width);
        await fits(page, "closed");
        const at = `document.activeElement`;
        const to = async (what: string): Promise<void> => {
          for (let count = 0; count < 60; count += 1) {
            if (await page.evaluate(what)) return;
            await press(page, "Tab");
          }
          throw new Error(`Tab doesn't reach ${what}`);
        };
        await to(`${at}.textContent === "See why"`);
        await press(page, "Enter");
        await until(page, `${at}.className === "item-run"`);
        assert.ok(
          await page.evaluate(`${at}.textContent.includes(${JSON.stringify(LONG_ITEM_REASON)})`),
        );
        await press(page, "End");
        await until(page, `${at}.scrollTop + ${at}.clientHeight >= ${at}.scrollHeight - 1`);
        await fits(page, "Events");
        await press(page, "Escape");
        await until(page, `!(${isDetailsOpen}) && ${at}.textContent === "See why"`);
        await press(page, "i");
        await until(page, isDetailsOpen);
        await to(`${at}.id === "item-tab-events"`);
        await press(page, "ArrowLeft");
        await until(
          page,
          `document.querySelector(".item-fact-paths > li:last-child")?.textContent === "and 5 more"`,
        );
        await until(page, PATHS_NAMED);
        await to(`${at}.id === "item-panel-metadata"`);
        await press(page, "End");
        const panel = `document.getElementById("item-panel-metadata")`;
        await until(
          page,
          `${panel}.scrollTop + ${panel}.clientHeight >= ${panel}.scrollHeight - 1`,
        );
        await fits(page, "Metadata");
      });

      test(`${layout}, ${width}px: calls are read, chosen on, and sent, in two agents' threads`, async (t) => {
        const chat = DEEP_WAITING.three;
        const [outside, unknown, inside, other] = chat.pending ?? [];
        const page = await openChat(browser, t, chat, { ...opening, fixture: DEEP_FIXTURE });
        await waits(page, [outside.id, unknown.id, inside.id]);
        await until(page, `${entry(outside.id)}.textContent.includes("Acts outside")`);

        await tabTo(page, "arguments", outside.id);
        await press(page, "End");
        await until(page, `${FOCUSED}.scrollTop > 0`);
        await tabTo(page, "allows", outside.id);
        await until(page, takes(outside.id, "allows"));
        await press(page, " ");
        await until(page, `${control(outside.id, "allows")}.checked`);
        await tabTo(page, "approve", outside.id);
        await chooses(page, outside.id, "approve");

        await tabTo(page, "allows", unknown.id);
        await quiet(page);
        await quiet(page);
        await press(page, " ");
        assert.equal((await shown(page, unknown.id)).isAlways, false, "its rule isn't known");
        await tabTo(page, "add-reason", unknown.id);
        await press(page, "Enter");
        await until(page, `${FOCUSED}?.localName === "textarea"`);
        await page.cdp("Input.insertText", { text: "Ask Rosa first." });
        await tabTo(page, "deny", unknown.id);
        await chooses(page, unknown.id, "deny");
        await fits(page, "a reason given");

        await tabTo(page, "approve", inside.id);
        await chooses(page, inside.id, "approve");
        await tabTo(page, "elsewhere");
        await press(page, "Enter");
        await waits(page, [other.id]);
        await fits(page, "the sub-agent's thread");
        await tabTo(page, "approve", other.id);
        await until(page, takes(other.id, "approve"));
        const { line, approve } = await shown(page, other.id);
        assert.match(
          line,
          /This sends all 4: 1 approved, 1 allowed always, 1 denied, and this one/,
        );
        assert.equal(approve, "Approve and send all");
        await press(page, "Enter");
        assert.deepEqual(await sentAll(page, 1), [
          [
            { id: outside.id, decision: "approve", always: true },
            { id: unknown.id, decision: "deny", note: "Ask Rosa first." },
            { id: inside.id, decision: "approve" },
            { id: other.id, decision: "approve" },
          ],
        ]);
        await until(page, `document.activeElement === ${VIEW}.querySelector("sl-chat-thread")`);
      });

      test(`${layout}, ${width}px: two calls that share a call id are denied, and one decided elsewhere keeps its room and the focus`, async (t) => {
        const chat = DEEP_WAITING.pair;
        const [first, second] = chat.pending ?? [];
        const next = waitingCall("read", { item: "berths.csv" });
        const goings: ReturnType<Resuming>[] = [[next]];
        const page = await openChat(browser, t, chat, {
          ...opening,
          fixture: { ...DEEP_FIXTURE, resuming: () => goings.shift() },
        });
        await waits(page, [first.id, second.id]);
        await until(page, `${entry(first.id)}.textContent.includes("Acts outside")`);
        assert.deepEqual(await tabTo(page, "deny", first.id), ["allows", "add-reason", "deny"]);
        await chooses(page, first.id, "deny");

        const { context_id, id } = chat.session;
        const tall = `[${entry(first.id)}, ${entry(second.id)}].map((it) => it.offsetHeight)`;
        const before = await page.evaluate(tall);
        await sight(page, "hidden");
        const decisions = [first, second].map((call) => ({ id: call.id, decision: "deny" }));
        await page.evaluate(`fetch("${API}contexts/${context_id}/sessions/${id}/decisions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: ${JSON.stringify(JSON.stringify({ decisions }))},
        }).then((answer) => answer.text()).then(() => void window.sent.splice(0))`);
        await sight(page, "visible");
        await waits(page, [first.id, second.id, next.id]);
        assert.equal((await shown(page, first.id)).isGone, true);
        assert.deepEqual(await page.evaluate(tall), before, "each keeps its room");
        assert.equal(await page.evaluate(`${FOCUSED} === ${entry(first.id)}`), true);
        await fits(page, "decided elsewhere");

        await tabTo(page, "deny", next.id);
        await until(page, takes(next.id, "deny"));
        await press(page, "Enter");
        assert.deepEqual(await sentAll(page, 1), [[{ id: next.id, decision: "deny" }]]);
        await until(page, `document.activeElement === ${VIEW}.querySelector("sl-chat-thread")`);
      });
    }
  }
});
