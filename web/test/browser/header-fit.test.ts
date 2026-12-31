// The header's one row, at every width from 320 to 1600px: in the font of the page, in a wide one,
// at 200% text size, and in the compact space, each with a count of three digits on Notices, its
// parts stand on one row, inside it, and over none of each other, as it narrows a pixel at a time
// and as it widens again, the same at a width either way. As room goes the keys' caps go, then the
// field for a button, then Signals and Help together, Settings, and Upload into a menu. An action
// that has the focus as it goes into the menu, or comes out, never loses it, a dialog it opened
// open or not. Every key of the header works at each width, in the menu, and from the search that
// has the row, and Help lists each once. The arrows, Home, and End go through the menu, and Escape
// and Tab close it. The app's name leads to the root.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { CONTEXTS } from "./support/api.ts";
import { click, mounted, press } from "./support/app.ts";
import { openIn, resize, settled } from "./support/arranged.ts";
import type { Case } from "./support/arranged.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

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

async function open(t: Case, width: number, path = ""): Promise<Page> {
  const page = await openIn(t, browser, app, path, { width });
  await settled(page);
  return page;
}

const ACTIVE = `(document.activeElement.ariaLabel ?? document.activeElement.textContent.trim())`;

const ITEM = `document.activeElement.querySelector('span:not([aria-hidden])')?.textContent`;

const isIn = (text: string): string => `${ACTIVE} === ${JSON.stringify(text)}`;

const MEASURE = `(() => {
  const header = document.querySelector("body > header");
  const isSeen = (it) => it.checkVisibility();
  const parts = [...header.querySelectorAll(
    ":scope > button, h1, input, .header-actions > button")].filter(isSeen);
  const row = header.getBoundingClientRect();
  const box = (it) => it.getBoundingClientRect();
  const name = (it) => it.ariaLabel ?? it.textContent;
  const faults = parts.flatMap((it, at) => {
    const { left, right, top, bottom } = box(it);
    const before = parts[at - 1];
    return [
      ...(left < row.left || right > row.right + 0.5 ? [name(it) + " is out"] : []),
      ...(top < row.top || bottom > row.bottom ? [name(it) + " is over or under the row"] : []),
      ...(before && box(before).right > left ? [name(it) + " is on " + name(before)] : []),
      ...(before && (box(before).bottom < top + 1 || box(before).top > bottom - 1)
        ? [name(it) + " is on a line of its own"] : []),
    ];
  });
  const count = header.querySelector(".notices-count");
  const beside = parts.filter((it) => !it.contains(count));
  for (const it of beside) {
    if (box(it).right > box(count).left + 0.5 && box(it).left < box(count).right - 0.5) {
      faults.push("the count is on " + name(it));
    }
  }
  return {
    faults,
    form: [
      [...header.querySelectorAll("kbd")].some(isSeen) ? "caps" : "",
      isSeen(header.querySelector("input")) ? "field" : "",
      ...[...header.querySelectorAll(".header-actions > button")].filter(isSeen).map(name),
    ].filter(Boolean).join(", "),
  };
})()`;

const WIDTHS = Array.from({ length: 1600 - 320 + 1 }, (_, at) => 1600 - at);

const ALL = "Upload, Notices, Signals, Help, Settings";
const FORMS = [
  `caps, field, ${ALL}`,
  `field, ${ALL}`,
  `Search, ${ALL}`,
  "Search, Upload, Notices, Settings, More of the app",
  "Search, Upload, Notices, More of the app",
  "Search, Notices, More of the app",
];

interface Setting {
  name: string;
  text?: number;
  style?: string;
  space?: string;
}

const SETTINGS: readonly Setting[] = [
  { name: "in the page's font" },
  {
    name: "in a wide font",
    style: `header, header * { font-family: "DejaVu Sans"; letter-spacing: 0.08em }`,
  },
  { name: "at 200% text size", text: 32 },
  { name: "in the compact space", space: "compact" },
];

describe("one row", { concurrency: true }, () => {
  for (const { name, text, style = "", space } of SETTINGS) {
    test(`${name}, from 1600 to 320px and back`, async (t) => {
      const page = await open(t, 1600);
      if (text) {
        await page.cdp("Page.setFontSizes", { fontSizes: { standard: text, fixed: text } });
      }
      await page.evaluate(`{
        const style = document.createElement("style");
        style.textContent = ${JSON.stringify(style)};
        document.head.append(style);
        ${space ? `document.documentElement.dataset.space = ${JSON.stringify(space)};` : ""}
        const count = document.querySelector(".notices-count");
        count.hidden = false;
        count.textContent = "128";
      }`);
      const sweep = async (widths: readonly number[]): Promise<Map<number, string>> => {
        const forms = new Map<number, string>();
        for (const width of widths) {
          await resize(page, width);
          const { faults, form }: { faults: string[]; form: string } = await page.evaluate(
            `new Promise((done) => requestAnimationFrame(() => setTimeout(() => done(${MEASURE}))))`,
          );
          assert.deepEqual(faults, [], `at ${width}px`);
          forms.set(width, form);
        }
        return forms;
      };
      const down = await sweep(WIDTHS);
      const met = [...down.values()].filter((form, at, all) => form !== all[at - 1]);
      assert.deepEqual(met, FORMS.slice(0, met.length), "each form once, in their order");
      assert.ok(met.length >= (text ? 6 : 4), `${met.length} forms`);
      const up = await sweep(WIDTHS.toReversed());
      assert.deepEqual(up, new Map([...down].toReversed()), "the same at a width either way");
    });
  }

  test("is measured anew as the type or the text size changes", async (t) => {
    const page = await open(t, 700);
    const caps = `document.querySelector("body > header .glyph-button kbd").checkVisibility()`;
    assert.equal(await page.evaluate(caps), true);
    await page.evaluate(`document.querySelector("body > header h1").style.letterSpacing = "0.5em"`);
    await until(page, `!${caps}`);
    assert.deepEqual(await page.evaluate(`${MEASURE}.faults`), []);
    await page.evaluate(`document.querySelector("body > header h1").style.letterSpacing = ""`);
    await until(page, caps);
  });
});

describe("the focus", () => {
  const goesTo = async (page: Page, name: string): Promise<void> => {
    await page.evaluate(`[...document.querySelectorAll("body > header .header-actions > button")]
      .find((it) => it.ariaLabel === ${JSON.stringify(name)}).focus()`);
    assert.ok(await page.evaluate(isIn(name)), name);
  };

  test("goes to the menu with an action, and comes out with one", async (t) => {
    const page = await open(t, 1280);
    for (const [from, name, to, stands] of [
      [1280, "Signals", 390, "More of the app"],
      [1280, "Help", 390, "More of the app"],
      [1280, "Settings", 390, "Settings"],
      [390, "Settings", 320, "More of the app"],
      [390, "Upload", 320, "More of the app"],
      [320, "More of the app", 1280, "Upload"],
      [320, "More of the app", 390, "More of the app"],
      [390, "Search", 320, "Search"],
      [390, "Notices", 1280, "Notices"],
    ] as const) {
      await resize(page, from);
      await until(
        page,
        `[...document.querySelectorAll("body > header .header-actions > button")]
        .some((it) => it.ariaLabel === ${JSON.stringify(name)} && it.checkVisibility())`,
      );
      await goesTo(page, name);
      await resize(page, to);
      await until(page, `${isIn(stands)} && document.activeElement.checkVisibility()`);
    }
  });

  test("goes from the menu's item to its action, the menu closed, and stays on one that stays", async (t) => {
    const page = await open(t, 320);
    const menu = `document.querySelector("#header-menu").matches(":popover-open")`;
    await click(page, ".header-more");
    await until(page, `${ITEM} === "Upload"`);
    await press(page, "ArrowDown");
    assert.equal(await page.evaluate(ITEM), "Signals");
    await resize(page, 390);
    await until(page, `!document.querySelector(".header-actions [data-keys=u]").hidden`);
    assert.ok(await page.evaluate(`${menu} && document.activeElement.role === "menuitem"`));
    await resize(page, 1280);
    await until(page, `!${menu} && ${isIn("Signals")} && document.activeElement.checkVisibility()`);
  });

  test("goes back from a dialog to what stands for what opened it", async (t) => {
    const page = await open(t, 390);
    for (const [from, to, stands] of [
      [390, 1280, "Help"],
      [1280, 390, "More of the app"],
      [390, 390, "More of the app"],
    ] as const) {
      await resize(page, from);
      await until(page, `document.querySelector(".header-more").hidden === ${from > 390}`);
      if (from === 390) {
        await click(page, ".header-more");
        await click(page, "#header-menu > button:nth-child(3)");
      } else await click(page, `body > header [commandfor="help"]`);
      await until(page, `document.querySelector("#help").matches(":modal")`);
      await resize(page, to);
      await until(page, `document.querySelector(".header-more").hidden === ${to > 390}`);
      await press(page, "Escape");
      await until(page, `!document.querySelector("#help").open && ${isIn(stands)}`);
    }
  });
});

describe("the keys", () => {
  const ways: readonly [string, number, (page: Page) => Promise<void>][] = [
    ["with every action in the row", 1280, async () => undefined],
    ["with some in the menu", 390, async () => undefined],
    ["with all four in the menu", 320, async () => undefined],
    [
      "from the open menu",
      320,
      async (page) => {
        await click(page, ".header-more");
        await until(page, `${ITEM} === "Upload"`);
      },
    ],
    [
      "from the search that has the row",
      390,
      async (page) => {
        await press(page, "/");
        await until(page, `document.activeElement.matches("body > header input")`);
        await press(page, "Tab");
        await until(page, isIn("Close the search"));
      },
    ],
  ];
  for (const [name, width, stand] of ways) {
    test(`work ${name}, and Help lists each once`, async (t) => {
      const page = await open(t, width);
      for (const [key, id, button] of [
        ["u", "upload", "Upload"],
        ["n", "notices", "Notices"],
        ["?", "help", "Help"],
        ["s", "settings", "Settings"],
      ] as const) {
        const isOpen = `document.querySelector("#${id}").matches(":modal, :popover-open")`;
        await stand(page);
        await press(page, key);
        await until(page, isOpen);
        if (id === "help") {
          const rows = `[...document.querySelector("sl-shortcuts").shadowRoot
            .querySelectorAll("tbody tr")].map((row) => [...row.cells]
              .map((cell) => cell.textContent.trim()).join(" ")).sort()`;
          assert.deepEqual(await page.evaluate(rows), [
            "/ Search",
            "? Help",
            "C Contexts",
            "F Signals",
            "N Notices",
            "S Settings",
            "T All chats",
            "U Upload",
          ]);
        }
        await press(page, "Escape");
        await until(page, `!${isOpen}`);
        await until(
          page,
          `document.activeElement.checkVisibility() &&
          (${isIn(button)} || ${isIn("More of the app")})`,
        );
      }
      await stand(page);
      await press(page, "c");
      const side =
        width < 768
          ? `document.querySelector("sl-drawer").open`
          : `document.body.classList.contains("side-collapsed")`;
      await until(page, side);
      await press(page, width < 768 ? "Escape" : "c");
      await until(page, `!${side} && ${isIn("Contexts")}`);
      await stand(page);
      await press(page, "f");
      await mounted(page, "app-signals");
      await stand(page);
      await press(page, "/");
      await until(page, `document.activeElement.matches("body > header input")`);
      assert.equal(await page.evaluate("document.activeElement.value"), "");
      await press(page, "Escape");
      await until(page, `!document.activeElement.matches("input")`);
      await stand(page);
      await press(page, "t");
      await mounted(page, "app-chats");
    });
  }
});

test("the arrows, Home, and End go through the menu, and Escape and Tab close it", async (t) => {
  const page = await open(t, 320);
  const menu = `document.querySelector("#header-menu").matches(":popover-open")`;
  const more = `document.querySelector(".header-more")`;
  await page.evaluate(`${more}.focus()`);
  await press(page, "Enter");
  await until(page, `${ITEM} === "Upload"`);
  for (const [key, name] of [
    ["ArrowDown", "Signals"],
    ["End", "Settings"],
    ["ArrowDown", "Settings"],
    ["ArrowUp", "Help"],
    ["Home", "Upload"],
    ["ArrowUp", "Upload"],
  ] as const) {
    await press(page, key);
    assert.equal(await page.evaluate(ITEM), name, key);
  }
  await press(page, "Escape");
  await until(page, `!${menu} && document.activeElement === ${more}`);
  await press(page, "Enter");
  await until(page, `${ITEM} === "Upload"`);
  await press(page, "Tab");
  await until(page, `!${menu}`);
  assert.notEqual(await page.evaluate("document.activeElement.localName"), "body");
  await click(page, ".header-more");
  await press(page, "End");
  await press(page, "Enter");
  await until(page, `document.querySelector("#settings").matches(":modal")`);
});

test("the app's name leads to the root", async (t) => {
  for (const width of [390, 1280]) {
    const page = await open(t, width, `contexts/${CONTEXTS.psyops.id}`);
    await click(page, "body > header h1 > a");
    await until(page, `location.pathname === ${JSON.stringify(app.base)}`);
    await mounted(page, "app-context");
  }
});
