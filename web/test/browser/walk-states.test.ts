// The walk (walk.test.ts, support/walk.ts) through what a screen shows when it has nothing, when it
// can't be read, and at its longest, but for the signal-flow view: a context six deep named by 200
// characters with a hundred files and an upload that waits for its file; an empty context; a query
// context that nothing fits; a context whose files, search, and chats can't be read; one that isn't
// there, and one deleted while it is open; a search with filters and a query past their lines that
// finds nothing, one that finds nothing beneath a deep context, and one that fails; and a chat and
// a file that can't be read or aren't there. Each list answers a moment late, and moves nothing. By
// the keyboard alone, in each layout at each width, the arrows go through a hundred files, each in
// sight as it takes the focus, and every dialog of those places opens from where it is offered,
// stays inside its edges with nothing in it covered, has each control in sight as Tab reaches it,
// and gives the focus back. In a low window the view scrolls, and its list keeps four lines.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { LAYOUTS } from "../../src/arrangement.ts";
import { CONTEXTS, LONG_CHAT } from "./support/api.ts";
import { press } from "./support/app.ts";
import { resize } from "./support/arranged.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";
import { FILE_ROWS } from "./support/files.ts";
import { PLACES, PLACES_FIXTURE, UNREAD_CHAT, WAITING_UPLOAD, goes } from "./support/places.ts";
import { sight } from "./support/waiting.ts";
import { WIDTHS, fits, open, quiet, stops, walks } from "./support/walk.ts";
import type { Address } from "./support/walk.ts";

const NOWHERE = "7c1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3cff";

const WORDS = encodeURIComponent("the carrier that was never heard ".repeat(6));

const FILTERS = `route%5Beq%5D=audio&kind%5Blike%5D=${"northern-relay-".repeat(8)}`;

const says =
  (text: string) =>
  async (page: Page): Promise<void> => {
    await until(page, `document.querySelector("main").innerText.includes(${JSON.stringify(text)})`);
  };

const lists =
  (text: string) =>
  async (page: Page): Promise<void> => {
    await until(
      page,
      `[...document.querySelectorAll("sl-chat-list")]
        .some((list) => list.innerText.includes(${JSON.stringify(text)}))`,
    );
  };

const LONG: Address = {
  name: "a long context's hundred files, a failed upload first",
  path: `contexts/${PLACES.long.id}`,
  tag: "app-context",
  script: WAITING_UPLOAD,
  then: says("Couldn't be uploaded"),
};

const UNFIT: Address = {
  name: "a query context that nothing fits",
  path: `contexts/${PLACES.unfit.id}`,
  tag: "app-context",
  then: says("See its filter"),
};

const FILTERED: Address = {
  name: "a search whose long filters leave nothing",
  path: `contexts/${PLACES.long.id}/search?q=ghost&${FILTERS}`,
  tag: "app-search",
  then: says("Clear the filters"),
};

const ADDRESSES: Address[] = [
  LONG,
  {
    name: "an empty context",
    path: `contexts/${PLACES.empty.id}`,
    tag: "app-context",
    then: says("Nothing is in this context yet."),
  },
  UNFIT,
  {
    name: "a context whose files can't be read",
    path: `contexts/${PLACES.unread.id}`,
    tag: "app-context",
    then: says("Couldn't read the files."),
  },
  {
    name: "a context that isn't there",
    path: `contexts/${NOWHERE}`,
    tag: "app-not-found",
    then: says("Nothing is at this place."),
  },
  {
    name: "a context deleted while it is open",
    path: `contexts/${PLACES.gone.id}`,
    tag: "app-context",
    then: async (page) => {
      const tree = `document.querySelector("sl-drawer sl-context-tree")`;
      await until(page, `JSON.stringify(${tree}.nodes ?? []).includes("${PLACES.gone.id}")`);
      goes(true);
      try {
        await sight(page, "visible");
        await says("This context is gone: it was deleted.")(page);
      } finally {
        goes(false);
      }
    },
  },
  FILTERED,
  {
    name: "a search of many words that finds nothing",
    path: `contexts/${PLACES.long.id}/search?q=${WORDS}`,
    tag: "app-search",
    then: says("Search all contexts"),
  },
  {
    name: "a search that fails",
    path: `contexts/${PLACES.unread.id}/search?q=${WORDS}`,
    tag: "app-search",
    then: says("Try again"),
  },
  {
    name: "a new chat in a context without any",
    path: `contexts/${PLACES.empty.id}/chat`,
    tag: "app-chat",
    then: says("sk below about what"),
  },
  {
    name: "a new chat in a context whose chats can't be read",
    path: `contexts/${PLACES.unread.id}/chat`,
    tag: "app-chat",
    then: async (page) => {
      const list = `document.querySelector("main .own-chats")`;
      await until(
        page,
        `!${list}.checkVisibility() || ${list}.innerText.includes("Couldn't read the chats.")`,
      );
    },
  },
  {
    name: "a chat that can't be read",
    path: `contexts/${PLACES.long.id}/chat/${UNREAD_CHAT.session.id}`,
    tag: "app-session",
    then: says("The store didn't answer in time"),
  },
  {
    name: "a chat that isn't there",
    path: `contexts/${PLACES.long.id}/chat/${NOWHERE}`,
    tag: "app-session",
    then: says("Nothing is at this place."),
  },
  {
    name: "the list of all chats, nothing found",
    path: `chats?q=${WORDS}&context=${PLACES.long.id}`,
    tag: "app-chats",
    then: lists("No chats found"),
  },
  {
    name: "the list of all chats that can't be read",
    path: `chats?context=${PLACES.unread.id}`,
    tag: "app-chats",
    then: lists("Couldn't read the chats."),
  },
  {
    name: "a file that isn't there",
    path: `contexts/${PLACES.long.id}/items/${NOWHERE}`,
    tag: "app-item",
    then: says("Nothing is at this place."),
  },
];

let browser: Browser;
let app: Served;

before(async () => {
  browser = await launch();
  app = await serveBuild({ fixture: PLACES_FIXTURE });
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

walks(ADDRESSES, () => ({ browser, app }));

const AT = "document.activeElement";

const ROOM = `(() => {
  for (let up = ${AT}; up; up = up.assignedSlot ?? up.parentElement ?? up.getRootNode().host) {
    if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  }
})()`;

const TRAIL = 60;

async function to(page: Page, what: string): Promise<void> {
  for (let count = 0; count < TRAIL; count += 1) {
    if (await page.evaluate(what)) return;
    await press(page, "Tab");
  }
  throw new Error(`Tab doesn't reach ${what}`);
}

async function offers(page: Page, action: string): Promise<void> {
  const own = `document.querySelector('main .action-bar-actions > [data-action="${action}"]')`;
  await until(page, `${own} && ${own}.ariaDisabled !== "true"`);
  if (await page.evaluate(`${own}.checkVisibility()`)) return to(page, `${AT} === ${own}`);
  await to(page, `${AT}.matches("main .action-more")`);
  await press(page, "Enter");
  const isAt = `${AT}.matches('.action-menu:popover-open [data-action="${action}"]')`;
  await until(page, `${AT}.matches(".action-menu:popover-open [data-action]")`);
  for (let count = 0; count < 8 && !(await page.evaluate(isAt)); count += 1) {
    await press(page, "ArrowDown");
  }
  assert.equal(await page.evaluate(isAt), true, `${action} is in the menu`);
}

const MODAL = `document.querySelector("dialog:modal")`;

interface Dialog {
  name: string;
  opens: (page: Page) => Promise<void>;
  key?: "u" | "s" | "?";
  isReady?: string;
}

const action = (name: string, isReady?: string): Dialog => ({
  name,
  opens: (page) => offers(page, name),
  isReady,
});

const IS_TREE_READ = `[...${MODAL}.querySelectorAll("sl-context-tree")]
  .every((tree) => tree.shadowRoot.querySelector('[role="treeitem"]') &&
    !tree.matches(":state(loading)"))`;

const DIALOGS: [string, Address, Dialog[]][] = [
  [
    "a long context's",
    LONG,
    [
      action("create"),
      action("rename"),
      action("move", IS_TREE_READ),
      action("rules", `${MODAL}.querySelectorAll("li.row").length >= 30`),
      action("delete", `!${MODAL}.querySelector("[type=submit]").disabled`),
      { name: "Upload", opens: async () => {}, key: "u", isReady: IS_TREE_READ },
      { name: "Settings", opens: async () => {}, key: "s" },
      { name: "Help", opens: async () => {}, key: "?" },
    ],
  ],
  [
    "a query context's filter",
    UNFIT,
    [
      {
        name: "See its filter",
        opens: (page) => to(page, `${AT}.textContent.trim() === "See its filter"`),
      },
    ],
  ],
  ["a search's", FILTERED, [action("filters")]],
  [
    "a long chat's",
    {
      name: "a long chat",
      path: `contexts/${LONG_CHAT.session.context_id}/chat/${LONG_CHAT.session.id}`,
      tag: "app-session",
    },
    [
      action("answers"),
      action("rename"),
      action("delete", `!${MODAL}.querySelector("[type=submit]").disabled`),
    ],
  ],
];

describe("by the keyboard alone", () => {
  for (const layout of LAYOUTS) {
    for (const width of WIDTHS) {
      test(`${layout}, ${width}px: the arrows go through a hundred files, and Enter opens the last`, async (t) => {
        const page = await open(t, browser, app, LONG, layout, width);
        const pager = `document.querySelector("main .context-items sl-pagination")`;
        await to(
          page,
          `${AT} === ${pager} && ${AT}.shadowRoot.activeElement?.localName === "select"`,
        );
        await press(page, "End");
        await until(page, `${FILE_ROWS}.length === 100`);
        await quiet(page);
        await to(page, `${AT}.matches(".file-row > .row-main")`);
        const isInSight = `(() => {
          const row = ${AT}.closest(".file-row").getBoundingClientRect();
          const rooms = [${ROOM}, document.querySelector("main")]
            .map((it) => it.getBoundingClientRect());
          const top = Math.max(...rooms.map((room) => room.top));
          const bottom = Math.min(...rooms.map((room) => room.bottom));
          const shown = Math.min(row.bottom, bottom) - Math.max(row.top, top);
          return shown >= Math.min(row.height, 80) - 1;
        })()`;
        for (const [key, at] of [
          ["End", 99],
          ["ArrowUp", 98],
          ["Home", 0],
          ["ArrowDown", 1],
          ["End", 99],
        ] as const) {
          await press(page, key);
          await until(page, `${AT}.closest(".file-row") === ${FILE_ROWS}[${String(at)}]`);
          assert.equal(await page.evaluate(isInSight), true, `${key} leads to a row in sight`);
        }
        await fits(page, "a hundred files, at the end");
        const id: string = await page.evaluate(`${AT}.dataset.key`);
        await press(page, "Enter");
        await until(page, `location.pathname.endsWith("/items/${id}")`);
      });

      for (const [whose, address, dialogs] of DIALOGS) {
        test(`${layout}, ${width}px: ${whose} dialogs open from where they are offered, keep in their edges, and give the focus back`, async (t) => {
          const page = await open(t, browser, app, address, layout, width);
          for (const { name, opens, key, isReady } of dialogs) {
            await opens(page);
            await page.evaluate(`void (window.opener = ${AT})`);
            await press(page, key ?? "Enter");
            await until(page, `${MODAL} !== null`);
            if (isReady) await until(page, isReady);
            await quiet(page);
            await fits(page, name);
            const reached = await stops(page, ["dialog:modal"]);
            assert.ok(reached.length > 0, `${name} has something to reach`);
            assert.deepEqual(
              reached.filter(({ isInSight }) => !isInSight),
              [],
              `${name}: Tab goes out of sight`,
            );
            await press(page, "Escape");
            await until(page, `${MODAL} === null`);
            if (key === undefined) {
              await until(page, `${AT} === window.opener || ${AT}.matches("main .action-more")`);
            }
          }
        });
      }
    }
  }
});

const FINDS: Address = {
  name: "a search's matches",
  path: `contexts/${CONTEXTS.root.id}/search?q=ghost`,
  tag: "app-search",
};

const CHATS: Address = {
  name: "the list of all chats",
  path: `chats?context=${PLACES.long.id}`,
  tag: "app-chats",
};

const MATCHES = `document.querySelector("main .search-results").shadowRoot.querySelector(".matches")`;

for (const [address, height, list, foot] of [
  [LONG, 420, `${FILE_ROWS}[0]`, "main .context-items"],
  [FINDS, 260, MATCHES, "main .search-found"],
  [CHATS, 420, `document.querySelector("main .chat-list-region .row")`, "main sl-chat-list"],
] as const) {
  test(`in a window ${String(height)}px tall, ${address.name} keeps four lines, and scrolls to its foot`, async (t) => {
    for (const layout of LAYOUTS) {
      const page = await open(t, browser, app, address, layout, 390);
      await resize(page, 390, height);
      await quiet(page);
      await fits(page, layout);
      const { tall, line, over }: { tall: number; line: number; over: number } =
        await page.evaluate(`(() => {
          const view = document.querySelector("main > *");
          view.scrollTo(0, view.scrollHeight);
          let room = ${list};
          while (!/auto|scroll/.test(getComputedStyle(room).overflowY))
            room = room.assignedSlot ?? room.parentElement ?? room.getRootNode().host;
          return {
            tall: room.clientHeight,
            line: parseFloat(getComputedStyle(room).lineHeight),
            over: document.querySelector(${JSON.stringify(foot)}).getBoundingClientRect().bottom -
              document.querySelector("main").getBoundingClientRect().bottom,
          };
        })()`);
      assert.ok(tall >= 4 * line - 1, `${layout}: ${String(tall)}px of ${String(line)}px lines`);
      assert.ok(over <= 0, `${layout}: the foot is ${String(over)}px out of the pane`);
    }
  });
}

test("the count over Filters shows whole, and the step where nothing is found stands under what says so", async (t) => {
  for (const layout of LAYOUTS) {
    for (const width of WIDTHS) {
      const page = await open(t, browser, app, FILTERED, layout, width);
      const { above, between, line }: { above: number; between: number; line: number } =
        await page.evaluate(`(() => {
          const box = (selector) => document.querySelector(selector).getBoundingClientRect();
          return {
            above: box("main .search-filters-count").top - box("main > *").top,
            between: box("main .search-next").top - box("main .search-results").top,
            line: parseFloat(getComputedStyle(document.querySelector("main")).lineHeight),
          };
        })()`);
      const at = `${layout}, ${String(width)}px`;
      assert.ok(above >= 0, `${at}: the count is cut by ${String(-above)}px`);
      assert.ok(between <= 4 * line, `${at}: the step is ${String(between)}px down`);
    }
  }
});
