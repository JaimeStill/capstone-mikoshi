// The walk: every address of the client, opened in each layout at 390, 768, and 1280px, in the
// built client over the fixture API, with a name of 200 characters, a path five deep, a hundred
// chats, and long unsent messages, and held to the table of the layouts, to the page's edges, and
// to one place as it arrives (support/walk.ts); what is empty, or fails, or is longer still is
// walk-states.test.ts's. A long item stands so too with its details open, on either tab. The eight
// keys that Help shows, and on a sound the ninth and the tenth, I and V, do the same in either
// layout. By the keyboard alone, in each layout at each width, why an item of a long name failed is
// read whole, and what is known of it; and calls that wait are read, allowed always, given a
// reason, chosen on, and sent, in two agents' threads, and one decided elsewhere keeps its room and
// the focus; no choice moves anything, and once all is sent the focus is on the thread. A screen
// joins the walk by a line in ADDRESSES.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { LAYOUTS } from "../../src/arrangement.ts";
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
import { WIDTHS, fits, open, quiet, walks } from "./support/walk.ts";
import type { Address } from "./support/walk.ts";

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
    name: "a sound",
    path: `contexts/${DEEP}/items/${ITEMS.tape1.item.id}`,
    tag: "app-item",
    folds: { stop: "button Mute", layout: "places", width: 768 },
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

walks(ADDRESSES, () => ({ browser, app }));

const isDetailsOpen = `${DETAILS} !== undefined`;

for (const [name, address, listed] of [
  ["the eight keys that Help shows", ADDRESSES[1], "/?cfnstu"],
  ["on a sound the ten, I and V among them,", ADDRESSES[3], "/?cfinstuv"],
] as const) {
  test(`${name} do the same in either layout`, async (t) => {
    const isOpen = (id: string) =>
      `document.querySelector("#${id}").matches(":modal, :popover-open")`;
    for (const layout of LAYOUTS) {
      for (const width of [390, 1280]) {
        const page = await open(t, browser, app, address, layout, width);
        const at = `${layout}, ${width}px`;
        await press(page, "?");
        await until(page, isOpen("help"));
        const shown = `[...document.querySelectorAll("#help .help-app kbd")].map((key) => key.textContent.trim())`;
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
        if (listed.includes("v")) {
          const viewer = `document.querySelector("main .item-content")`;
          await until(page, `${viewer}.shadowRoot.querySelector(".look")`);
          await press(page, "v");
          await until(page, `${viewer}.look === "bars"`);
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

describe("by the keyboard alone", () => {
  for (const layout of LAYOUTS) {
    for (const width of WIDTHS) {
      const opening = { width, height: 720, layout };

      test(`${layout}, ${width}px: why an item failed is read whole, and what is known of it`, async (t) => {
        const page = await open(
          t,
          browser,
          app,
          { path: LONG_ITEM_PATH, tag: "app-item" },
          layout,
          width,
        );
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
