// An item's details in the built client, by real keys, pointer, and focus. They are closed at
// first; Details, I, Close, and Escape show and hide them, and Help lists I while an item shows.
// They stand beside the content where the view itself has 51em across and 24em down, whatever the
// layout and the window, and else lie over it as a drawer or, in a small window, the whole of it.
// Beside, they stay open from item to item on the tab last chosen, until a reload; over, they go
// with the item. They close as the room goes and are back with it, and open ones over the content
// stay open beside it. None of it draws the content anew or loses its place. Opening beside leaves
// the focus; over, the dialog holds it; and a focus that was inside goes back to what opened them.
// Escape closes what lies on top first, I is a letter in a field, and both work from a player. The
// tabs go by press and by arrows, each panel at its own place, and Metadata holds what is known,
// how far the item is read in the words of a context's list. At every width Help lists I, and I
// works from the header's open menu.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { SETTLED, launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import {
  CONTEXTS,
  ITEMS,
  LONG_FILE,
  LONG_ITEM,
  LONG_ITEM_FIXTURE,
  PICTURE,
  WIDELY_PLACED,
} from "./support/api.ts";
import type { Placed } from "./support/api.ts";
import { click, clickAt, mounted, press, reload } from "./support/app.ts";
import { openIn, resize, settled } from "./support/arranged.ts";
import type { Case, Opening } from "./support/arranged.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";
import { shownFiles } from "./support/files.ts";

const INTELLIGENCE = CONTEXTS.intelligence.id;

const MANY = Array.from({ length: 24 }, (_, at) => ({
  ...CONTEXTS.tour,
  id: `9b1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c${String(at + 10)}`,
  name: `relay-station-${String(at + 1)}`,
}));

const MANY_PLACED: Placed = { ...WIDELY_PLACED, contexts: MANY.map(({ id }) => id) };

let browser: Browser;
let app: Served;

before(async () => {
  browser = await launch();
  app = await serveBuild({
    fixture: { items: [LONG_FILE, PICTURE, MANY_PLACED], contexts: MANY },
  });
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

const pathOf = ({ item }: Placed) => `contexts/${INTELLIGENCE}/items/${item.id}`;

const VIEWER = `document.querySelector("main .item-content")`;
const BODY = `${VIEWER}.shadowRoot.querySelector(".body")`;
const DETAILS = "main .action-bar-actions > [data-action=details]";
const BUTTON = `document.querySelector("${DETAILS}")`;
const CLOSE = ".item-details-close";

const ready = async (page: Page): Promise<void> => {
  await settled(page);
  await until(page, `${VIEWER}?.state === "ready" && !${BUTTON}.ariaDisabled`);
  await page.evaluate(SETTLED);
};

async function open(t: Case, placed: Placed, opening: Opening = {}): Promise<Page> {
  const page = await openIn(t, browser, app, pathOf(placed), { layout: "standard", ...opening });
  await ready(page);
  return page;
}

const HOW = `(() => {
  const beside = document.querySelector("main section.item-details");
  const over = document.querySelector("main dialog.item-details");
  if (over.matches(":modal")) {
    return over.getBoundingClientRect().width >= innerWidth ? "whole" : "drawer";
  }
  return beside.checkVisibility() ? "beside" : "closed";
})()`;

async function stand(page: Page, how: string): Promise<void> {
  await until(
    page,
    `${HOW} === ${JSON.stringify(how)} &&
      ${BUTTON}.getAttribute("aria-pressed") === "${String(how !== "closed")}"`,
  );
}

const TAB = `document.querySelector(".item-details [role=tab][aria-selected=true]").textContent`;

const FOCUSED = `(() => {
  const { activeElement } = document;
  return activeElement.id || activeElement.dataset.action || activeElement.localName;
})()`;

const goes = async (page: Page, path: string, tag = "app-item"): Promise<void> => {
  await page.evaluate(`navigation.navigate(new URL(${JSON.stringify(path)}, document.baseURI).href)
    .finished.then(() => undefined)`);
  await mounted(page, tag);
};

const roomOf = (page: Page): Promise<{ across: number; down: number }> =>
  page.evaluate(`(() => {
    const view = document.querySelector("main > app-item");
    const { width, height } = view.getBoundingClientRect();
    return { across: width - 2 * parseFloat(getComputedStyle(view).paddingLeft), down: height };
  })()`);

test("they are closed at first, and Details, I, Close, and Escape show and hide them", async (t) => {
  for (const [width, how] of [
    [1280, "beside"],
    [768, "drawer"],
    [390, "whole"],
  ] as const) {
    const page = await open(t, ITEMS.contact, { width });
    await stand(page, "closed");
    await click(page, DETAILS);
    await stand(page, how);
    await press(page, "i");
    await stand(page, "closed");
    await press(page, "i");
    await stand(page, how);
    await click(page, CLOSE);
    await stand(page, "closed");
    await press(page, "i");
    await stand(page, how);
    await press(page, "Escape");
    await stand(page, "closed");
    if (how !== "beside") continue;
    await click(page, DETAILS);
    await stand(page, how);
    await click(page, DETAILS);
    await stand(page, "closed");
  }
});

test("a press beside the drawer closes it", async (t) => {
  const page = await open(t, ITEMS.contact, { width: 768 });
  await press(page, "i");
  await stand(page, "drawer");
  for (const type of ["mousePressed", "mouseReleased"]) {
    await page.cdp("Input.dispatchMouseEvent", {
      type,
      x: 40,
      y: 400,
      button: "left",
      clickCount: 1,
    });
  }
  await stand(page, "closed");
});

test("Help lists I while an item shows, and no longer once it is left", async (t) => {
  const page = await open(t, ITEMS.contact);
  const listed = async (): Promise<boolean> => {
    await press(page, "?");
    await until(page, `document.querySelector("dialog:modal .help-app tr") !== null`);
    await page.evaluate(SETTLED);
    const isListed: boolean = await page.evaluate(
      `document.querySelector("dialog:modal .help-app").textContent
        .includes("Show or hide a file's details")`,
    );
    await press(page, "Escape");
    await until(page, `document.querySelector("dialog:modal") === null`);
    return isListed;
  };
  assert.equal(await listed(), true);
  await goes(page, `contexts/${INTELLIGENCE}`, "app-context");
  assert.equal(await listed(), false);
});

for (const width of [320, 390, 768, 1280]) {
  test(`at ${width}px the header leaves I alone: Help lists it, and it works from the open menu`, async (t) => {
    const page = await open(t, ITEMS.contact, { width });
    const isShown = (selector: string) =>
      `document.querySelector("${selector}")?.checkVisibility() === true`;
    const hasMenu: boolean = await page.evaluate(isShown(".header-more"));
    assert.equal(hasMenu, width < 768);
    const opensMenu = async () => {
      await click(page, ".header-more");
      await until(page, `document.activeElement.role === "menuitem"`);
    };
    if (hasMenu) {
      await opensMenu();
      await press(page, "?");
    } else await click(page, "[commandfor=help]");
    await until(page, isShown("#help"));
    const rows = `[...document
      .querySelectorAll("#help .help-app tr")].map((row) => [...row.cells]
        .map((cell) => cell.textContent.trim()).join(" "))`;
    await until(page, `${rows}.includes("I Show or hide a file's details")`);
    await press(page, "Escape");
    await until(page, `!${isShown("#help")}`);
    if (hasMenu) await opensMenu();
    await press(page, "i");
    await stand(page, width === 1280 ? "beside" : width === 768 ? "drawer" : "whole");
    assert.equal(await page.evaluate(isShown("#header-menu")), false);
    await press(page, "Escape");
    await stand(page, "closed");
    if (hasMenu) await until(page, `document.activeElement.matches(".header-more")`);
  });
}

test("a list and the details say the same of how far each item is read", async (t) => {
  const page = await openIn(t, browser, app, `contexts/${INTELLIGENCE}`, { layout: "standard" });
  const listed = (await shownFiles(page)).map(({ id, status }) => [id, status || "Ready"]);
  assert.ok(new Set(listed.map(([, says]) => says)).size > 2, "of more than two states");
  await goes(page, pathOf(ITEMS.contact));
  await ready(page);
  await press(page, "i");
  for (const [id, says] of listed) {
    await goes(page, `contexts/${INTELLIGENCE}/items/${id}`);
    const status = `document.querySelector('.item-facts [data-field="status"] dd')?.textContent`;
    await until(page, `document.querySelector("main > app-item").getAttribute("item") === "${id}"`);
    await until(page, `${status} !== undefined`);
    assert.equal(await page.evaluate(status), says, id);
  }
});

describe("where they stand", () => {
  test("in places at 1280px they stand beside, with scroll bars that take room", async (t) => {
    const page = await open(t, LONG_FILE, { layout: "places" });
    const bar: number = await page.evaluate(`${BODY}.offsetWidth - ${BODY}.clientWidth`);
    assert.ok(bar > 0, "a scroll bar takes room");
    assert.ok((await roomOf(page)).across >= 816);
    await press(page, "i");
    await stand(page, "beside");
    const [content, details]: number[] = await page.evaluate(`[".item-content", ".item-details"]
      .map((part) => document.querySelector("main " + part).getBoundingClientRect().width)`);
    assert.ok(content >= 512, `32em for the content: ${content}`);
    assert.equal(details, 304);
  });

  for (const layout of ["standard", "places"] as const) {
    test(`in ${layout} the view's own room decides: 51em across, and 24em down`, async (t) => {
      const page = await open(t, ITEMS.contact, { layout });
      await press(page, "i");
      const room = {
        across: async (at: number) => {
          await resize(page, at);
          return (await roomOf(page)).across >= 816;
        },
        down: async (at: number) => {
          await resize(page, 1280, at);
          return (await roomOf(page)).down >= 384;
        },
      };
      for (const [side, from] of [
        ["across", 1280],
        ["down", 720],
      ] as const) {
        let least = from;
        while (await room[side](least - 1)) least -= 1;
        await stand(page, "closed");
        assert.ok(least < from && (await room[side](least)));
        await stand(page, "beside");
      }
    });
  }

  test("a window under 27em is covered whole, under the item's name, and one of 27em isn't", async (t) => {
    const page = await open(t, ITEMS.contact, { width: 431 });
    await press(page, "i");
    await stand(page, "whole");
    const name = `document.querySelector(".item-details-name")`;
    assert.equal(await page.evaluate(`${name}.innerText`), ITEMS.contact.item.name);
    await resize(page, 432);
    await stand(page, "drawer");
    assert.equal(await page.evaluate(`${name}.checkVisibility()`), false);
  });
});

describe("how long they stay", () => {
  test("beside, from item to item on the tab last chosen, until a reload", async (t) => {
    const page = await open(t, ITEMS.contact);
    await press(page, "i");
    await click(page, "#item-tab-events");
    await goes(page, pathOf(ITEMS.plan));
    await ready(page);
    await stand(page, "beside");
    assert.equal(await page.evaluate(TAB), "Events");
    await press(page, "Escape");
    await stand(page, "closed");
    await press(page, "i");
    await stand(page, "beside");
    await reload(page);
    await ready(page);
    await stand(page, "closed");
    assert.equal(await page.evaluate(TAB), "Metadata");
  });

  test("over the content, they go with the item", async (t) => {
    const page = await open(t, ITEMS.contact, { width: 768 });
    await press(page, "i");
    await stand(page, "drawer");
    await goes(page, pathOf(ITEMS.plan));
    await ready(page);
    await stand(page, "closed");
  });

  test("they close as the room goes and are back with it, and those over stay open beside", async (t) => {
    const page = await open(t, ITEMS.contact);
    await press(page, "i");
    await stand(page, "beside");
    await resize(page, 768);
    await stand(page, "closed");
    await resize(page, 1280);
    await stand(page, "beside");
    await press(page, "i");
    await resize(page, 768);
    await page.evaluate(SETTLED);
    await press(page, "i");
    await stand(page, "drawer");
    await resize(page, 1280);
    await stand(page, "beside");
  });
});

describe("the content", () => {
  const FIRST = `(() => {
    const line = ${BODY}.getBoundingClientRect().top;
    return [...${BODY}.querySelectorAll("h2")]
      .find((heading) => heading.getBoundingClientRect().bottom > line + 1).textContent;
  })()`;

  test("a text keeps the line at its top through opening, closing, and a change of room", async (t) => {
    const page = await open(t, LONG_FILE);
    await page.evaluate(`{
      window.drawn = ${BODY};
      [...drawn.querySelectorAll("h2")][60].scrollIntoView();
    }`);
    await page.evaluate(SETTLED);
    const first: string = await page.evaluate(FIRST);
    assert.equal(first, "Watch 61");
    const holds = async (what: string): Promise<void> => {
      await page.evaluate(SETTLED);
      assert.equal(await page.evaluate(FIRST), first, what);
      assert.ok(await page.evaluate(`window.drawn === ${BODY}`), `${what}: drawn once`);
    };
    await press(page, "i");
    await stand(page, "beside");
    await holds("opened");
    await resize(page, 768);
    await stand(page, "closed");
    await holds("no room");
    await resize(page, 1280);
    await stand(page, "beside");
    await holds("room again");
    await press(page, "i");
    await stand(page, "closed");
    await holds("closed");
  });

  test("a PDF's frame is loaded once, and a sound plays on", async (t) => {
    for (const [placed, part] of [
      [ITEMS.plan, "iframe"],
      [ITEMS.tape1, "audio"],
    ] as const) {
      const page = await open(t, placed);
      await until(page, `(window.part = ${VIEWER}.shadowRoot.querySelector("${part}"))`);
      await until(page, "window.part.readyState !== 0");
      await page.evaluate(`{
        window.lost = 0;
        for (const type of ["load", "loadstart", "emptied", "pause"]) {
          part.addEventListener(type, () => (window.lost += 1));
        }
        new MutationObserver((changes) => {
          if (changes.some(({ removedNodes }) => [...removedNodes].some((it) => it.contains(part))))
            window.lost += 1;
        }).observe(${VIEWER}.shadowRoot, { childList: true, subtree: true });
        new MutationObserver(() => (window.lost += 1))
          .observe(document.querySelector("main .item-shown"), { childList: true });
      }`);
      if (part === "audio") {
        await page.cdp("Runtime.evaluate", {
          expression: "window.part.loop = true; void window.part.play()",
          userGesture: true,
        });
        await until(page, "window.part.currentTime > 0");
      }
      await press(page, "i");
      for (const [width, how] of [
        [1280, "beside"],
        [768, "closed"],
        [1280, "beside"],
      ] as const) {
        await resize(page, width);
        await stand(page, how);
      }
      await press(page, "i");
      await stand(page, "closed");
      await page.evaluate(SETTLED);
      assert.deepEqual(
        await page.evaluate(
          `[window.lost, window.part === ${VIEWER}.shadowRoot.querySelector("${part}"), window.part.paused ?? null]`,
        ),
        [0, true, part === "audio" ? false : null],
        part,
      );
    }
  });
});

describe("the focus", () => {
  test("beside, opening leaves it, and closing gives one that was inside back", async (t) => {
    const page = await open(t, LONG_FILE);
    await page.evaluate(`${BODY}.focus()`);
    await press(page, "i");
    await stand(page, "beside");
    assert.ok(await page.evaluate(`${VIEWER}.shadowRoot.activeElement === ${BODY}`));
    await press(page, "Escape");
    await stand(page, "closed");
    assert.ok(await page.evaluate(`${VIEWER}.shadowRoot.activeElement === ${BODY}`), "left alone");
    await press(page, "i");
    await click(page, "#item-tab-events");
    await press(page, "Escape");
    await stand(page, "closed");
    assert.ok(await page.evaluate(`${VIEWER}.shadowRoot.activeElement === ${BODY}`), "given back");
  });

  test("a focus inside goes to Details when nothing had it before, or the room goes", async (t) => {
    const page = await open(t, ITEMS.contact);
    await press(page, "i");
    await stand(page, "beside");
    await click(page, CLOSE);
    await stand(page, "closed");
    assert.equal(await page.evaluate(FOCUSED), "details");
    await page.evaluate("document.activeElement.blur()");
    await press(page, "i");
    await click(page, "#item-tab-events");
    await resize(page, 700);
    await stand(page, "closed");
    await page.evaluate(SETTLED);
    assert.equal(await page.evaluate(FOCUSED), "details");
  });

  test("over, it goes to the chosen tab, stays inside, and comes back", async (t) => {
    const page = await open(t, ITEMS.contact, { width: 768 });
    await click(page, DETAILS);
    await stand(page, "drawer");
    assert.equal(await page.evaluate(FOCUSED), "item-tab-metadata");
    await press(page, "ArrowRight");
    await press(page, "Escape");
    await stand(page, "closed");
    assert.equal(await page.evaluate(FOCUSED), "details");
    await page.evaluate("document.activeElement.blur()");
    await press(page, "i");
    await stand(page, "drawer");
    assert.equal(await page.evaluate(FOCUSED), "item-tab-events", "the tab last chosen");
    for (let step = 0; step < 6; step += 1) {
      await press(page, "Tab");
      const at: string = await page.evaluate(`document.activeElement === document.body ||
        document.activeElement.closest("dialog.item-details") !== null ? "inside" : ${FOCUSED}`);
      assert.equal(at, "inside");
    }
    await press(page, "Escape");
    await stand(page, "closed");
    assert.equal(await page.evaluate(FOCUSED), "details");
  });

  test("it stays where it is as room comes for open ones", async (t) => {
    const page = await open(t, ITEMS.contact, { width: 768 });
    await press(page, "i");
    await press(page, "ArrowRight");
    await resize(page, 1280);
    await stand(page, "beside");
    await page.evaluate(SETTLED);
    assert.equal(await page.evaluate(FOCUSED), "item-tab-events");
  });
});

describe("the keys", () => {
  test("Escape closes a menu and a dialog first, then the details", async (t) => {
    const page = await open(t, ITEMS.contact);
    await press(page, "i");
    await page.evaluate(`{
      const menu = document.createElement("div");
      menu.id = "a-menu";
      menu.popover = "auto";
      document.body.append(menu);
      menu.showPopover();
    }`);
    await press(page, "Escape");
    await until(page, `!document.getElementById("a-menu").matches(":popover-open")`);
    await stand(page, "beside");
    await click(page, "main .action-bar-actions > [data-action=delete]");
    await until(page, `document.getElementById("item-delete").matches(":modal")`);
    await press(page, "Escape");
    await until(page, `!document.getElementById("item-delete").open`);
    await stand(page, "beside");
    await press(page, "Escape");
    await stand(page, "closed");
  });

  test("in a field I is a letter, and Escape leaves the field alone first", async (t) => {
    const page = await open(t, ITEMS.contact);
    const FIELD = `document.querySelector('body > header form[role="search"] input')`;
    await clickAt(page, FIELD);
    await press(page, "i");
    assert.equal(await page.evaluate(`${FIELD}.value`), "i");
    await stand(page, "closed");
    await page.evaluate("document.activeElement.blur()");
    await press(page, "i");
    await clickAt(page, FIELD);
    await press(page, "Escape");
    await stand(page, "beside");
  });

  test("both work while a sound's player has the focus", async (t) => {
    const page = await open(t, ITEMS.tape1);
    const play = `${VIEWER}.shadowRoot.querySelector("button.play")`;
    await until(page, play);
    await page.evaluate(`${play}.focus()`);
    assert.ok(await page.evaluate(`${VIEWER}.shadowRoot.activeElement === ${play}`));
    await press(page, "i");
    await stand(page, "beside");
    await press(page, "Escape");
    await stand(page, "closed");
  });
});

test("the tabs go by press and by arrows, each panel at its own place", async (t) => {
  const page = await open(t, ITEMS.plan, { height: 560 });
  await press(page, "i");
  await click(page, "#item-tab-metadata");
  for (const [key, tab] of [
    ["ArrowRight", "Events"],
    ["ArrowRight", "Metadata"],
    ["ArrowLeft", "Events"],
    ["Home", "Metadata"],
    ["End", "Events"],
  ] as const) {
    await press(page, key);
    assert.equal(await page.evaluate(TAB), tab, key);
    assert.equal(await page.evaluate("document.activeElement.textContent"), tab);
    assert.deepEqual(
      await page.evaluate(`[...document.querySelectorAll(".item-details [role=tabpanel]")]
        .filter((panel) => panel.checkVisibility())
        .map((panel) => document.getElementById(panel.getAttribute("aria-labelledby")).textContent)`),
      [tab],
    );
  }
  const EVENTS = `document.getElementById("item-panel-events")`;
  await until(page, `${EVENTS}.scrollHeight > ${EVENTS}.clientHeight`);
  await page.evaluate(`${EVENTS}.scrollTop = 60`);
  await click(page, "#item-tab-metadata");
  assert.equal(await page.evaluate(`document.getElementById("item-panel-metadata").scrollTop`), 0);
  await click(page, "#item-tab-events");
  assert.equal(await page.evaluate(`${EVENTS}.scrollTop`), 60);
});

describe("Metadata holds what is known, and no row for the rest", () => {
  const facts = async (page: Page): Promise<Record<string, string>> => {
    await press(page, "i");
    await stand(page, "beside");
    await until(
      page,
      `[...document.querySelectorAll(".item-details sl-context-path")]
        .every((path) => path.matches(":state(named)"))`,
    );
    return page.evaluate(`Object.fromEntries([...document.querySelectorAll(".item-facts > div")]
      .map((row) => {
        const paths = [...row.querySelectorAll("li")]
          .map((it) => it.querySelector("sl-context-path")?.text ?? it.textContent);
        const value = paths.length > 0 ? paths.join("; ") : row.querySelector("dd").innerText;
        return [row.querySelector("dt").textContent, value];
      }))`);
  };

  const ADDED = /^Nov \d{1,2}, 2026, \d{1,2}:00\s[AP]M$/;

  test("of a sound, its length", async (t) => {
    const { Added, ...rest } = await facts(await open(t, ITEMS.tape1));
    assert.match(Added, ADDED);
    assert.deepEqual(Object.keys(rest), ["Kind", "Size", "Status", "Length", "Context"]);
    assert.equal(rest.Kind, "Audio");
    assert.equal(rest.Length, "5m 12s");
    assert.equal(rest.Context, "share/psyops");
    assert.equal(rest.Status, "Ready");
  });

  test("of a record and an analysis, their type", async (t) => {
    const record = await facts(await open(t, ITEMS.contact));
    assert.deepEqual(Object.keys(record), ["Kind", "Type", "Size", "Added", "Status", "Context"]);
    assert.deepEqual([record.Kind, record.Type, record.Status], ["JSON", "Record", "Read in part"]);
    const analysis = await facts(await open(t, ITEMS.summary));
    assert.equal(analysis.Type, "Analysis");
  });

  test("of a picture, its size", async (t) => {
    const page = await open(t, PICTURE);
    await until(page, `${VIEWER}.shadowRoot.querySelector("img")?.complete`);
    assert.equal((await facts(page))["Picture size"], "3 × 2");
  });

  test("of an item in 24 contexts, the paths of 20, and how many more", async (t) => {
    const { Contexts } = await facts(await open(t, MANY_PLACED));
    const lines = Contexts.split("; ");
    assert.deepEqual(
      lines.slice(0, 20),
      MANY.slice(0, 20).map(({ name }) => name),
    );
    assert.deepEqual(lines.slice(20), ["and 4 more"]);
  });
});

test("what Metadata knows late, a picture's size and the contexts' paths, moves nothing that shows", async (t) => {
  const placed = { ...PICTURE, contexts: LONG_ITEM.contexts };
  const late = await serveBuild({ fixture: { ...LONG_ITEM_FIXTURE, items: [placed] } });
  t.after(() => late.stop());
  const [deep] = placed.contexts;
  const script = `{
    const read = window.fetch;
    window.fetch = async (...request) => {
      const url = String(request[0]?.url ?? request[0]);
      if (url.includes("/items/") && url.endsWith("/content")) await window.painted;
      if (url.includes("/contexts/${deep}/path") && window.opened) await window.known;
      return read(...request);
    };
    window.painted = new Promise((resolve) => (window.paint = resolve));
    window.known = new Promise((resolve) => (window.know = resolve));
    window.tops = {};
    const see = () => {
      const panel = document.getElementById("item-panel-metadata");
      const parts = panel?.checkVisibility() ? panel.querySelectorAll(".item-facts > div, li") : [];
      for (const [at, part] of [...parts].entries()) {
        if (!part.checkVisibility({ visibilityProperty: true }) || !part.innerText.trim() &&
            !part.querySelector("sl-context-path")?.shadowRoot?.textContent.trim()) continue;
        const name = part.dataset.field ?? "path " + at;
        (window.tops[name] ??= new Set()).add(part.offsetTop);
      }
      requestAnimationFrame(see);
    };
    requestAnimationFrame(see);
  }`;
  const page = await openIn(
    t,
    browser,
    late,
    `contexts/${CONTEXTS.views.id}/items/${placed.item.id}`,
    {
      layout: "standard",
      script,
    },
  );
  await settled(page);
  await until(page, `document.querySelector("main .item-rows") && !${BUTTON}.ariaDisabled`);
  await page.evaluate("void (window.opened = true)");
  await press(page, "i");
  await stand(page, "beside");
  await page.evaluate("new Promise((done) => setTimeout(done, 300))");
  await page.evaluate("window.paint()");
  await until(page, `document.querySelector('[data-field="picture"] dd').textContent === "3 × 2"`);
  await page.evaluate("window.know()");
  await until(
    page,
    `document.querySelector(".item-fact-paths > li:last-child")
      .checkVisibility({ visibilityProperty: true })`,
  );
  await page.evaluate(SETTLED);
  const tops: [string, number][] = await page.evaluate(
    `Object.entries(window.tops).map(([name, tops]) => [name, tops.size])`,
  );
  assert.equal(tops.length, 27, tops.join(" "));
  assert.deepEqual(
    tops.filter(([, count]) => count > 1),
    [],
  );
});

for (const layout of ["standard", "places"] as const) {
  test(`in ${layout} nothing in them runs sideways, at 390px, 768px, and 1280px`, async (t) => {
    for (const width of [390, 768, 1280]) {
      const page = await open(t, MANY_PLACED, { width, layout });
      await press(page, "i");
      for (const tab of ["metadata", "events"]) {
        await click(page, `#item-tab-${tab}`);
        await page.evaluate(SETTLED);
        assert.deepEqual(
          await page.evaluate(`[document.documentElement, document.querySelector("main"),
            ...document.querySelectorAll("main > app-item, .item-details, .item-details *")]
            .filter((part) => part.checkVisibility() && !part.closest("[popover]") &&
              part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).display !== "inline")
            .map((part) => part.className || part.localName)`),
          [],
          `${tab} at ${width}px`,
        );
      }
    }
  });
}
