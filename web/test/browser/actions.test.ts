// The actions on a context in the bar of its view, over a fixture API of each case's own, so one
// case's changes never reach another's. Each dialog opens with focus on its first field, Name,
// Move on its tree's current row, and Delete on its heading, never on its Close, whose hint stays
// hidden. New context creates an explicit or a query context under the selected explicit context,
// and the created context's view opens, its node under its parent; the filter editor offers route
// and kind every operator and duration every one but like, each value typed with nothing to pick
// from, and a refused filter shows the server's problem and marks the failing condition by its
// index. Every action stands, and one that can't be used says why. A context another tab has
// deleted is said to be gone in the dialog and then in its view, the person staying; one renamed
// or deleted while the page is out of sight is so once the page returns; and a dialog acts on its
// context whatever the width and the layout become. Rename and Move show the server's 409 for a
// sibling's name. Move's own tree opens down to the context's place, offers neither the context,
// with what is beneath it, nor a query context, and the move goes under the row that showed as
// chosen, whatever is pressed after; once one lands, the node shows in its new place and the
// view's path updates. Delete says the contexts beneath and the chats in all of them, both read
// before it can be pressed, its dialog keeping its size as they arrive at either width; a count
// held, refused, or incomplete leaves nothing to delete and says why, with Try again; a number,
// a name, or a place that changed before the delete deletes nothing and is asked with anew, its
// button still for half a second; a dialog closed before its delete is sent sends none; and once
// the context and its subtree are gone the parent's view opens.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { API, CHATS, CONTEXTS, problem } from "./support/api.ts";
import type { Counting, Filing } from "./support/api.ts";
import {
  act,
  canDo,
  click,
  clickAt,
  contextAction,
  mounted,
  openWith,
  press,
  shownPath,
} from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import { sight } from "./support/waiting.ts";
import type { Served } from "./support/build.ts";

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

interface Opened {
  page: Page;
  app: Served;
}

async function open(
  path: string,
  t: { after(fn: () => Promise<void>): void },
  counting?: Counting,
  filing?: Filing,
): Promise<Opened> {
  const app = await serveBuild({ fixture: { counting, filing } });
  t.after(() => app.stop());
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, "app-context");
  await ready(page);
  return { page, app };
}

async function ready(page: Page): Promise<void> {
  await until(page, canDo("rules"));
}

const VIEW_PATH = "main > app-context .context-tabs .context-path sl-context-path";

const TREE = `document.querySelector("sl-drawer .side-tree").shadowRoot`;
const MOVE_TREE = `document.querySelector("#context-move sl-context-tree").shadowRoot`;

const ROWS = (tree: string) => `[...${tree}.querySelectorAll('[role="treeitem"]')]`;
const NAME = (row: string) => `${row}.querySelector(":scope > .row .name").textContent`;
const row = (tree: string, name: string) =>
  `${ROWS(tree)}.find((row) => ${NAME("row")} === ${JSON.stringify(name)})`;

async function showing(page: Page, tree: string, names: string[]): Promise<void> {
  await until(
    page,
    `JSON.stringify(${ROWS(tree)}.map((row) => ${NAME("row")})) === ${JSON.stringify(JSON.stringify(names))}`,
  );
}

const EDITOR = `document.querySelector("#context-create sl-filter-editor")`;
const CONDITION = (n: number) => `${EDITOR}.shadowRoot.querySelector('li[data-index="${n}"]')`;

async function openDialog(page: Page, action: string): Promise<void> {
  await act(page, action);
  await until(page, `document.querySelector("#context-${action}").open`);
}

async function fill(page: Page, element: string, text: string): Promise<void> {
  await page.evaluate(`(() => { const field = ${element}; field.focus(); field.select(); })()`);
  await page.cdp("Input.insertText", { text });
}

async function choose(page: Page, select: string, value: string): Promise<void> {
  await page.evaluate(`(() => {
    const select = ${select};
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
}

async function submit(page: Page, action: string): Promise<void> {
  await click(page, `#context-${action} button[type=submit]`);
}

const problemOf = (action: string) =>
  `document.querySelector("#context-${action} .context-problem").textContent`;

async function refused(page: Page, action: string, text: string): Promise<string> {
  await until(page, `${problemOf(action)}.includes(${JSON.stringify(text)})`);
  assert.equal(await page.evaluate(`document.querySelector("#context-${action}").open`), true);
  return page.evaluate(problemOf(action));
}

async function closed(page: Page, action: string): Promise<void> {
  await until(page, `!document.querySelector("#context-${action}").open`);
}

async function at(page: Page, app: Served, id: string): Promise<void> {
  const path = id === CONTEXTS.root.id ? app.base : `${app.base}contexts/${id}`;
  await until(page, `location.pathname === ${JSON.stringify(path)}`);
  await mounted(page, "app-context");
}

const contextId = (page: Page): Promise<string> =>
  page.evaluate(`location.pathname.split("/").at(-1)`);

async function post(page: Page, path: string, body: unknown): Promise<{ id: string }> {
  return page.evaluate(`fetch(${JSON.stringify(`${API}${path}`)}, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: ${JSON.stringify(JSON.stringify(body))},
  }).then((response) => response.json())`);
}

const STATES = `[...document.querySelectorAll("main .action-bar-actions > [data-action]")]
  .filter((button) => button.checkVisibility())
  .map((button) => [button.dataset.action, button.ariaDisabled === "true"
    ? button.getAttribute("aria-description")
    : ""])`;

test("every action stands at the root and on a query context, those that can't be used saying why", async (t) => {
  const { page, app } = await open("", t);
  const fixed = "The root can't be changed.";
  assert.deepEqual(await page.evaluate(STATES), [
    ["create", ""],
    ["rename", fixed],
    ["move", fixed],
    ["rules", ""],
    ["delete", fixed],
  ]);
  for (const action of ["rename", "move", "delete"]) {
    await clickAt(page, contextAction(action));
    assert.equal(await page.evaluate(`document.querySelector("dialog[open]")`), null, action);
  }
  await page.goto(`${app.origin}${app.base}contexts/${CONTEXTS.audio.id}`);
  await mounted(page, "app-context");
  await ready(page);
  assert.deepEqual(await page.evaluate(STATES), [
    ["create", "A query context has none beneath it."],
    ["rename", ""],
    ["move", ""],
    ["rules", ""],
    ["delete", ""],
  ]);
  await clickAt(page, contextAction("create"));
  assert.equal(await page.evaluate(`document.querySelector("dialog[open]")`), null);
});

test("each action's dialog opens with focus on its Name field, Move's on its tree's current row, or Delete's on its heading, never on its Close", async (t) => {
  const { page } = await open(`contexts/${CONTEXTS.intelligence.id}`, t);
  const FOCUS = `(() => {
    const active = document.activeElement;
    const row = active.shadowRoot?.activeElement;
    return row ? \`\${active.localName}:\${row.getAttribute("tabindex")}\` : active.id;
  })()`;
  for (const [action, focus] of [
    ["create", "context-create-name"],
    ["rename", "context-rename-name"],
    ["move", "sl-context-tree:0"],
    ["delete", "context-delete-title"],
  ]) {
    await openDialog(page, action);
    await until(page, `${FOCUS} === ${JSON.stringify(focus)}`);
    const opened: { focus: string; hint: boolean } = await page.evaluate(`({
      focus: ${FOCUS},
      hint: document.querySelector("#context-${action}-close-hint").matches(":popover-open"),
    })`);
    assert.deepEqual(opened, { focus, hint: false }, action);
    await press(page, "Escape");
    await closed(page, action);
  }
});

test("New context creates an explicit context under the selected one, which opens and shows under its parent", async (t) => {
  const { page, app } = await open(`contexts/${CONTEXTS.intelligence.id}`, t);
  await openDialog(page, "create");
  assert.equal(
    await shownPath(page, "#context-create .context-subject sl-context-path"),
    "share/intelligence",
  );
  assert.equal(await page.evaluate(`${EDITOR}.hidden`), true, "an explicit context has no filter");
  await fill(page, `document.querySelector("#context-create-name")`, "vlf-channel-shift");
  await submit(page, "create");
  await closed(page, "create");
  await until(
    page,
    `location.pathname !== ${JSON.stringify(`${app.base}contexts/${CONTEXTS.intelligence.id}`)}`,
  );
  const id = await contextId(page);
  await at(page, app, id);
  assert.equal(await shownPath(page, VIEW_PATH), "share/intelligence/vlf-channel-shift");
  await showing(page, TREE, [
    "root",
    "share",
    "intelligence",
    "vlf-channel-shift",
    "psyops",
    "tour",
    "More",
  ]);
  await until(page, `${row(TREE, "vlf-channel-shift")}.getAttribute("aria-selected") === "true"`);

  await page.goto(`${app.origin}${app.base}contexts/${CONTEXTS.intelligence.id}`);
  await mounted(page, "app-context");
  await ready(page);
  await openDialog(page, "create");
  await fill(page, `document.querySelector("#context-create-name")`, "vlf-channel-shift");
  await submit(page, "create");
  assert.match(
    await refused(page, "create", "a sibling context already has that name"),
    /^Conflict: /,
  );
});

test("a query context's filter offers each field its type's operators, and a refused condition shows by its index", async (t) => {
  const { page, app } = await open(`contexts/${CONTEXTS.views.id}`, t);
  await openDialog(page, "create");
  await fill(page, `document.querySelector("#context-create-name")`, "long-audio");
  await click(page, `#context-create input[name=kind][value=query]`);
  await until(page, `!${EDITOR}.hidden`);
  const operators = (n: number): Promise<string[]> =>
    page.evaluate(`[...${CONDITION(n)}.querySelectorAll("select.op option")].map((o) => o.value)`);
  const fields: string[] = await page.evaluate(
    `[...${CONDITION(0)}.querySelectorAll("select.field option")].map((o) => o.value)`,
  );
  assert.deepEqual(fields, ["route", "kind", "duration"]);
  const textOperators = ["eq", "ne", "gt", "ge", "lt", "le", "like", "in", "null", "notnull"];
  const numberOperators = ["eq", "ne", "gt", "ge", "lt", "le", "in", "null", "notnull"];
  for (const [field, offered] of [
    ["route", textOperators],
    ["kind", textOperators],
    ["duration", numberOperators],
  ] as const) {
    await choose(page, `${CONDITION(0)}.querySelector("select.field")`, field);
    await until(
      page,
      `${CONDITION(0)}.querySelector("select.op option[value=like]") ${field === "duration" ? "===" : "!=="} null`,
    );
    assert.deepEqual(await operators(0), offered, `${field}'s operators`);
    for (const op of ["eq", "in"]) {
      await choose(page, `${CONDITION(0)}.querySelector("select.op")`, op);
      const label = op === "in" ? "Values, comma-separated, condition 1" : "Value, condition 1";
      await until(
        page,
        `${CONDITION(0)}.querySelector(".value")?.getAttribute("aria-label") === ${JSON.stringify(label)}`,
      );
      assert.deepEqual(
        await page.evaluate(`[...${CONDITION(0)}.querySelectorAll(
          "datalist, select.value, fieldset.values, input[type=checkbox]",
        )].map((element) => element.localName)`),
        [],
        `${field} ${op} offers no values to pick from`,
      );
      assert.equal(
        await page.evaluate(`${CONDITION(0)}.querySelector("input.value").hasAttribute("list")`),
        false,
        `${field} ${op} suggests no values`,
      );
    }
    await choose(page, `${CONDITION(0)}.querySelector("select.op")`, "eq");
  }
  assert.equal(await page.evaluate(`${CONDITION(0)}.querySelector("input.value").type`), "number");

  await choose(page, `${CONDITION(0)}.querySelector("select.field")`, "route");
  await fill(page, `${CONDITION(0)}.querySelector("input.value")`, "audio");
  await page.evaluate(`${EDITOR}.shadowRoot.querySelector("button.add").click()`);
  await until(page, `${CONDITION(1)} !== null`);
  await choose(page, `${CONDITION(1)}.querySelector("select.field")`, "duration");
  await choose(page, `${CONDITION(1)}.querySelector("select.op")`, "gt");
  await submit(page, "create");
  const text = await refused(page, "create", "filter[1]");
  assert.match(
    text,
    /^The server refused condition 2 \(filter\[1\]\)\. Bad Request: invalid context: filter\[1\]: op "gt" takes exactly one value/,
  );
  assert.equal(await page.evaluate(`${CONDITION(1)}.getAttribute("aria-invalid")`), "true");
  assert.equal(await page.evaluate(`${CONDITION(0)}.hasAttribute("aria-invalid")`), false);
  assert.equal(
    await page.evaluate(`${CONDITION(1)}.querySelector(".refused").textContent`),
    "Refused",
  );

  await fill(page, `${CONDITION(1)}.querySelector("input.value")`, "90");
  await submit(page, "create");
  await closed(page, "create");
  await until(
    page,
    `location.pathname !== ${JSON.stringify(`${app.base}contexts/${CONTEXTS.views.id}`)}`,
  );
  await mounted(page, "app-context");
  assert.equal(await shownPath(page, VIEW_PATH), "views/long-audio");
  await showing(page, TREE, ["root", "share", "tour", "views", "audio", "long-audio"]);
  assert.equal(
    await page.evaluate(`${row(TREE, "long-audio")}.querySelector(".kind").textContent`),
    "Query",
  );
  const filter = await page.evaluate(
    `fetch(${JSON.stringify(`${API}contexts/`)} + location.pathname.split("/").at(-1) + "/path").then((r) => r.json()).then((path) => path.at(-1).filter)`,
  );
  assert.deepEqual(filter, [
    { field: "route", op: "eq", value: "audio" },
    { field: "duration", op: "gt", value: 90 },
  ]);
});

test("Rename shows a sibling's name refused, then renames in place, the paths updated", async (t) => {
  const { page } = await open(`contexts/${CONTEXTS.psyops.id}`, t);
  await showing(page, TREE, ["root", "share", "intelligence", "psyops", "tour", "More"]);
  await openDialog(page, "rename");
  assert.equal(
    await page.evaluate(`document.querySelector("#context-rename-name").value`),
    "psyops",
  );
  await fill(page, `document.querySelector("#context-rename-name")`, "intelligence");
  await submit(page, "rename");
  assert.equal(
    await refused(page, "rename", "a sibling context already has that name"),
    "Conflict: a sibling context already has that name",
  );
  await fill(page, `document.querySelector("#context-rename-name")`, "information-advantage");
  await submit(page, "rename");
  await closed(page, "rename");
  await until(page, `${row(TREE, "information-advantage")} !== undefined`);
  await showing(page, TREE, [
    "root",
    "share",
    "information-advantage",
    "intelligence",
    "tour",
    "More",
  ]);
  await until(
    page,
    `document.querySelector(${JSON.stringify(VIEW_PATH)}).text === "share/information-advantage"`,
  );
  assert.equal(
    await page.evaluate(`location.pathname.endsWith(${JSON.stringify(CONTEXTS.psyops.id)})`),
    true,
  );
});

const MOVE_TARGET = `document.querySelector("#context-move .context-target sl-context-path").text`;
const MOVE_FOCUS = `(() => {
  const row = ${MOVE_TREE}.activeElement;
  return row ? ${NAME("row")} : null;
})()`;

test("Move opens its tree down to the context, offers neither it nor a query context, shows a 409, then moves it, the paths updated", async (t) => {
  const { page } = await open(`contexts/${CONTEXTS.psyops.id}`, t);
  await post(page, "contexts", {
    parent_id: CONTEXTS.views.id,
    name: "psyops",
    kind: "explicit",
    filter: null,
  });
  await openDialog(page, "move");
  await showing(page, MOVE_TREE, ["root", "share", "intelligence", "tour", "More"]);
  await until(page, `${MOVE_FOCUS} === "share"`);
  assert.equal(await page.evaluate(MOVE_TARGET), "none chosen");
  assert.equal(
    await page.evaluate(`document.querySelector("#context-move button[type=submit]").disabled`),
    true,
    "Move waits for a parent",
  );
  await clickAt(page, `${row(MOVE_TREE, "More")}.querySelector(".name")`);
  await showing(page, MOVE_TREE, ["root", "share", "intelligence", "tour", "views"]);
  await clickAt(page, `${row(MOVE_TREE, "views")}.querySelector(".toggle")`);
  await showing(page, MOVE_TREE, ["root", "share", "intelligence", "tour", "views", "psyops"]);
  await clickAt(page, `${row(MOVE_TREE, "views")}.querySelector(".name")`);
  await submit(page, "move");
  assert.equal(
    await refused(page, "move", "sibling"),
    "Conflict: a sibling context already has that name",
  );
  await clickAt(page, `${row(MOVE_TREE, "tour")}.querySelector(".name")`);
  await submit(page, "move");
  await closed(page, "move");
  await until(page, `document.querySelector(${JSON.stringify(VIEW_PATH)}).text === "tour/psyops"`);
  await until(page, `${ROWS(TREE)}.filter((row) => ${NAME("row")} === "psyops").length === 1`);
  const shown: string[] = await page.evaluate(`${ROWS(TREE)}.map((row) => ${NAME("row")})`);
  assert.deepEqual(shown.slice(0, 6), ["root", "share", "intelligence", "tour", "psyops", "More"]);
  await until(page, `${row(TREE, "psyops")}.getAttribute("aria-selected") === "true"`);
});

test("Move doesn't offer what is beneath the context", async (t) => {
  const { page } = await open(`contexts/${CONTEXTS.share.id}`, t);
  await openDialog(page, "move");
  await showing(page, MOVE_TREE, ["root", "tour", "More"]);
  await clickAt(page, `${row(MOVE_TREE, "More")}.querySelector(".name")`);
  await showing(page, MOVE_TREE, ["root", "tour", "views"]);
});

test("a move goes under the row that showed as chosen at the press, whose path shows with it", async (t) => {
  let go = (): void => undefined;
  const hold = new Promise<void>((resolve) => (go = resolve));
  const { page } = await open(
    `contexts/${CONTEXTS.psyops.id}`,
    t,
    undefined,
    (method, path, { id }) => {
      const isTour = path === "contexts/:id/path" && id === CONTEXTS.tour.id;
      return isTour || path === "contexts/:id/move" ? { hold } : undefined;
    },
  );
  await openDialog(page, "move");
  await showing(page, MOVE_TREE, ["root", "share", "intelligence", "tour", "More"]);
  await clickAt(page, `${row(MOVE_TREE, "intelligence")}.querySelector(".name")`);
  await until(page, `${MOVE_TARGET} === "share/intelligence"`);
  await clickAt(page, `${row(MOVE_TREE, "tour")}.querySelector(".name")`);
  await until(page, `${row(MOVE_TREE, "tour")}.ariaSelected === "true"`);
  assert.equal(await page.evaluate(MOVE_TARGET), "tour");
  await submit(page, "move");
  await until(page, `document.querySelector("#context-move button[type=submit]").disabled`);
  await clickAt(page, `${row(MOVE_TREE, "intelligence")}.querySelector(".name")`);
  assert.deepEqual(
    await page.evaluate(`${MOVE_TREE}.host.updateComplete.then(() =>
      [${MOVE_TARGET}, ${row(MOVE_TREE, "tour")}.ariaSelected])`),
    ["tour", "true"],
  );
  go();
  await closed(page, "move");
  await until(page, `document.querySelector(${JSON.stringify(VIEW_PATH)}).text === "tour/psyops"`);
});

const DELETE = `document.querySelector("#context-delete")`;
const COSTS = `${DELETE}.querySelector(".context-costs-now")`;
const DELETE_BUTTON = `${DELETE}.querySelector("button[type=submit]")`;

const costs = (page: Page): Promise<string[]> =>
  page.evaluate(`[...${COSTS}.querySelectorAll("p")].map((line) => line.textContent)`);

const deletable = (page: Page): Promise<unknown> => until(page, `!${DELETE_BUTTON}.disabled`);

const undeletable = async (page: Page): Promise<void> => {
  assert.equal(await page.evaluate(`${DELETE_BUTTON}.disabled`), true);
};

const quietly = (page: Page): Promise<unknown> =>
  page.evaluate(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))`);

const size = (page: Page): Promise<number[]> =>
  page.evaluate(`(() => {
    const { top, height, width } = ${DELETE}.getBoundingClientRect();
    return [top, height, width, ${DELETE_BUTTON}.getBoundingClientRect().top];
  })()`);

const STAY =
  "Their tool rules go too. Files and saved analyses stay in Mikoshi, and only leave these contexts.";
const CHANGED = "Nothing was deleted: the context changed. This is what goes now.";

const exists = (page: Page, id: string): Promise<boolean> =>
  page.evaluate(`fetch(${JSON.stringify(`${API}contexts/${id}/path`)}).then(({ ok }) => ok)`);

test("Delete says the contexts beneath and the chats in all of them, then opens the parent", async (t) => {
  const { page, app } = await open(`contexts/${CONTEXTS.share.id}`, t);
  await showing(page, TREE, ["root", "share", "tour", "More"]);
  await post(page, "contexts", {
    parent_id: CONTEXTS.intelligence.id,
    name: "deeper",
    kind: "explicit",
    filter: null,
  });
  await openDialog(page, "delete");
  assert.equal(await shownPath(page, "#context-delete .context-subject sl-context-path"), "share");
  await deletable(page);
  assert.deepEqual(await costs(page), [
    "It has 3 contexts beneath it, which go too.",
    `${Object.keys(CHATS).length} chats in it and beneath it go too, with everything said in them.`,
    STAY,
  ]);
  await submit(page, "delete");
  await closed(page, "delete");
  await at(page, app, CONTEXTS.root.id);
  assert.equal(await shownPath(page, VIEW_PATH), "root");
  await showing(page, TREE, ["root", "tour", "More"]);

  await clickAt(page, `${row(TREE, "tour")}.querySelector(".name")`);
  await at(page, app, CONTEXTS.tour.id);
  await ready(page);
  await openDialog(page, "delete");
  await deletable(page);
  assert.deepEqual((await costs(page)).slice(0, 2), [
    "No context is beneath it.",
    "No chat is in it.",
  ]);
  await submit(page, "delete");
  await closed(page, "delete");
  await at(page, app, CONTEXTS.root.id);
  await showing(page, TREE, ["root", "More"]);
});

test("Delete names the chats of a context with nothing beneath it", async (t) => {
  const { page } = await open(`contexts/${CONTEXTS.psyops.id}`, t);
  await openDialog(page, "delete");
  await deletable(page);
  assert.deepEqual((await costs(page)).slice(0, 2), [
    "No context is beneath it.",
    "3 chats in it go too, with everything said in them.",
  ]);
});

for (const [width, height] of [
  [1280, 720],
  [390, 720],
]) {
  test(`Delete can't be pressed until both counts arrive, its dialog keeping its size, at ${width}`, async (t) => {
    let release = () => {};
    const held = new Promise<undefined>((resolve) => {
      release = () => resolve(undefined);
    });
    let refusing = true;
    const { page } = await open(`contexts/${CONTEXTS.share.id}`, t, async (route) => {
      if (route !== "chats") return undefined;
      await held;
      return refusing ? problem(409, "the count is refused") : undefined;
    });
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await quietly(page);
    await clickAt(page, contextAction("delete"));
    await until(page, `${DELETE}.open`);
    assert.deepEqual(await costs(page), ["Counting the contexts beneath it and the chats…"]);
    await undeletable(page);
    const counting = await size(page);

    release();
    await until(page, `${COSTS}.querySelector("button") !== null`);
    assert.deepEqual(await costs(page), [
      "The chats in it couldn't be counted. Conflict: the count is refused",
      "Nothing can be deleted until what goes is known.",
    ]);
    await undeletable(page);
    assert.deepEqual(await size(page), counting);
    await page.evaluate(`${DELETE}.querySelector("form").requestSubmit()`);
    assert.equal(await exists(page, CONTEXTS.share.id), true);

    refusing = false;
    await clickAt(page, `${COSTS}.querySelector("button")`);
    await deletable(page);
    assert.equal((await costs(page)).length, 3);
    assert.deepEqual(await size(page), counting);
    assert.equal(
      await page.evaluate(`document.documentElement.scrollWidth <= innerWidth &&
        ${DELETE}.querySelector(".dialog-body").scrollWidth <= ${DELETE}.querySelector(".dialog-body").clientWidth`),
      true,
    );
  });
}

test("Delete deletes nothing when a number changed after it was shown, and asks with the new one", async (t) => {
  let change: (() => Promise<unknown>) | undefined;
  let deletes = 0;
  const { page, app } = await open(`contexts/${CONTEXTS.share.id}`, t, async (route) => {
    if (route !== "delete") return undefined;
    deletes += 1;
    const changing = change;
    change = undefined;
    await changing?.();
    return undefined;
  });
  const send = (path: string, body?: unknown) =>
    fetch(`${app.origin}${API}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  await openDialog(page, "delete");
  await deletable(page);

  change = () =>
    send("contexts", {
      parent_id: CONTEXTS.intelligence.id,
      name: "late",
      kind: "explicit",
      filter: null,
    });
  await submit(page, "delete");
  await until(page, `${COSTS}.textContent.includes("3 contexts")`);
  await undeletable(page);
  assert.deepEqual(await costs(page), [
    "It has 3 contexts beneath it, which go too.",
    "6 chats in it and beneath it go too, with everything said in them.",
    STAY,
    CHANGED,
  ]);
  assert.equal(await page.evaluate("document.activeElement.id"), "context-delete-title");
  assert.equal(await exists(page, CONTEXTS.share.id), true);
  assert.equal(deletes, 1);

  await deletable(page);
  await send(`contexts/${CONTEXTS.psyops.id}/sessions`);
  await submit(page, "delete");
  await until(page, `${COSTS}.textContent.includes("7 chats")`);
  assert.equal((await costs(page)).at(-1), CHANGED);
  assert.equal(await exists(page, CONTEXTS.share.id), true);
  assert.equal(deletes, 1, "a changed number of chats sends no delete");

  await deletable(page);
  await submit(page, "delete");
  await closed(page, "delete");
  await at(page, app, CONTEXTS.root.id);
  assert.equal(await exists(page, CONTEXTS.share.id), false);
});

test("Delete names the context as it is now, and asks again when another tab renames or moves it", async (t) => {
  const { page, app } = await open(`contexts/${CONTEXTS.psyops.id}`, t);
  const change = async (method: string, path: string, body: unknown) => {
    const answer = await fetch(`${app.origin}${API}contexts/${CONTEXTS.psyops.id}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.ok(answer.ok, `${answer.status}`);
  };
  const subject = `document.querySelector("#context-delete .context-subject sl-context-path").text`;
  await change("PUT", "", { name: "renamed-there" });
  await openDialog(page, "delete");
  await deletable(page);
  assert.equal(await page.evaluate(subject), "share/renamed-there");
  await change("POST", "/move", { parent_id: CONTEXTS.tour.id });
  await submit(page, "delete");
  await until(page, `${subject} === "tour/renamed-there"`);
  await until(page, `${COSTS}.textContent.includes(${JSON.stringify(CHANGED)})`);
  assert.equal(await exists(page, CONTEXTS.psyops.id), true);
  await deletable(page);
  await submit(page, "delete");
  await closed(page, "delete");
  await at(page, app, CONTEXTS.tour.id);
  assert.equal(await exists(page, CONTEXTS.psyops.id), false);
});

const NAMED = `document.querySelector('body > header input[type="search"]').placeholder === "Search share/psyops"`;

for (const action of ["create", "rename", "move", "delete", "rules"]) {
  test(`a dialog opened for ${action} on a context another tab has deleted says so, and sends nothing`, async (t) => {
    const { page, app } = await open(`contexts/${CONTEXTS.psyops.id}`, t);
    await until(page, NAMED);
    await fetch(`${app.origin}${API}contexts/${CONTEXTS.psyops.id}`, { method: "DELETE" });
    await openDialog(page, action);
    await until(
      page,
      `document.querySelector("#context-${action}").innerText.includes("This context is gone")`,
    );
    assert.equal(
      await page.evaluate(`document.querySelector("#context-${action} [type=submit]").disabled`),
      true,
    );
    await press(page, "Escape");
    await closed(page, action);
    await until(
      page,
      `document.querySelector("main .list-empty")?.innerText.startsWith("This context is gone: it was deleted.")`,
    );
    assert.equal(
      await page.evaluate("location.pathname"),
      `${app.base}contexts/${CONTEXTS.psyops.id}`,
      "the person stays",
    );
    const says: [string, string][] = await page.evaluate(STATES);
    assert.deepEqual(
      says.map(([, why]) => why),
      Array(5).fill("This context is gone: it was deleted."),
    );
    assert.equal(await page.evaluate(`${row(TREE, "psyops")} === undefined`), true);
    await clickAt(page, `document.querySelector("main .list-empty a")`);
    await at(page, app, CONTEXTS.root.id);
  });
}

test("a context deleted while its Chat tab is open says so there, and what is typed stays", async (t) => {
  const { page, app } = await open(`contexts/${CONTEXTS.psyops.id}`, t);
  await until(page, NAMED);
  await page.evaluate(`navigation.navigate(new URL("contexts/${CONTEXTS.psyops.id}/chat",
    document.baseURI).href).finished.then(() => undefined)`);
  await mounted(page, "app-chat");
  const composer = `document.querySelector("main sl-composer")`;
  await until(page, `!${composer}.disabled`);
  await page.evaluate(`${composer}.updateComplete.then(() => ${composer}.focus())`);
  await page.cdp("Input.insertText", { text: "A draft" });
  await fetch(`${app.origin}${API}contexts/${CONTEXTS.psyops.id}`, { method: "DELETE" });
  await openDialog(page, "rename");
  await until(
    page,
    `document.querySelector("#context-rename").innerText.includes("This context is gone")`,
  );
  await press(page, "Escape");
  await until(
    page,
    `document.querySelector("main .own-chats").innerText.startsWith("This context is gone: it was deleted.")`,
  );
  assert.equal(await page.evaluate(`${composer}.value`), "A draft");
  assert.equal(await page.evaluate(`document.querySelector("main > app-chat") !== null`), true);
});

test("a context renamed in another tab is named so by the dialog opened on it, and then by its view", async (t) => {
  const { page, app } = await open(`contexts/${CONTEXTS.psyops.id}`, t);
  await until(page, NAMED);
  await fetch(`${app.origin}${API}contexts/${CONTEXTS.psyops.id}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "renamed-there" }),
  });
  await openDialog(page, "create");
  await until(
    page,
    `document.querySelector("#context-create .context-subject sl-context-path").text === "share/renamed-there"`,
  );
  await until(
    page,
    `document.querySelector(${JSON.stringify(VIEW_PATH)}).text === "share/renamed-there"`,
  );
});

test("a context renamed or deleted elsewhere while the page is out of sight is read again as it returns", async (t) => {
  const { page, app } = await open(`contexts/${CONTEXTS.psyops.id}`, t);
  await until(page, NAMED);
  const context = `${app.origin}${API}contexts/${CONTEXTS.psyops.id}`;
  await sight(page, "hidden");
  const renamed = await fetch(context, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "renamed-elsewhere" }),
  });
  assert.equal(renamed.status, 200);
  await sight(page, "visible");
  await until(page, `${row(TREE, "renamed-elsewhere")} !== undefined`);
  assert.equal(await shownPath(page, VIEW_PATH), "share/renamed-elsewhere");

  await sight(page, "hidden");
  assert.equal((await fetch(context, { method: "DELETE" })).ok, true);
  await sight(page, "visible");
  await until(
    page,
    `document.querySelector("main .list-empty")?.innerText.startsWith("This context is gone: it was deleted.")`,
  );
});

test("a chat's row that has the focus as its context is found deleted leaves it on the tab's heading", async (t) => {
  const { page, app } = await open(`contexts/${CONTEXTS.psyops.id}`, t);
  await until(page, NAMED);
  await click(page, 'main .context-tabs a[href$="/chat"]');
  await mounted(page, "app-chat");
  const chats = `document.querySelector("main .own-chats")`;
  await until(page, `${chats}?.querySelector(".row-main")`);
  await page.evaluate(`${chats}.querySelector(".row-main").focus()`);
  await sight(page, "hidden");
  await fetch(`${app.origin}${API}contexts/${CONTEXTS.psyops.id}`, { method: "DELETE" });
  await sight(page, "visible");
  await until(page, `${chats}.innerText.startsWith("This context is gone: it was deleted.")`);
  assert.equal(await page.evaluate(`document.activeElement.matches("main .chat-tab-title")`), true);
});

test("Move stays refused on a context found deleted, whatever parent is chosen after", async (t) => {
  const { page, app } = await open(`contexts/${CONTEXTS.psyops.id}`, t);
  await until(page, NAMED);
  await fetch(`${app.origin}${API}contexts/${CONTEXTS.psyops.id}`, { method: "DELETE" });
  await openDialog(page, "move");
  await refused(page, "move", "This context is gone");
  await showing(page, MOVE_TREE, ["root", "share", "intelligence", "tour", "More"]);
  await clickAt(page, `${row(MOVE_TREE, "tour")}.querySelector(".name")`);
  await until(page, `${MOVE_TARGET} === "tour"`);
  assert.equal(
    await page.evaluate(`document.querySelector("#context-move button[type=submit]").disabled`),
    true,
  );
});

test("a dialog acts on its context while the width and the layout change, and gives the focus back", async (t) => {
  const { page, app } = await open(`contexts/${CONTEXTS.psyops.id}`, t);
  await openDialog(page, "rename");
  const resized = async (width: number, layout: string) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const other = await openWith(browser, `${app.origin}${app.base}`, async () => {});
    await other.evaluate(`localStorage.setItem("mikoshi.layout", ${JSON.stringify(layout)})`);
    await other.close();
    await quietly(page);
  };
  await resized(390, "places");
  await until(page, `document.documentElement.dataset.layout === "places"`);
  assert.equal(await page.evaluate(`document.querySelector("#context-rename").open`), true);
  await fill(page, `document.querySelector("#context-rename-name")`, "renamed-here");
  await submit(page, "rename");
  await closed(page, "rename");
  await until(
    page,
    `document.querySelector(${JSON.stringify(VIEW_PATH)}).text === "share/renamed-here"`,
  );
  await until(
    page,
    `document.activeElement !== document.body && document.activeElement.checkVisibility()`,
  );
  assert.equal(await exists(page, CONTEXTS.psyops.id), true);
});

test("Delete sends nothing once its dialog is closed", async (t) => {
  let release = () => {};
  let holding: Promise<undefined> | undefined;
  let deletes = 0;
  let recounts = 0;
  const { page } = await open(`contexts/${CONTEXTS.share.id}`, t, async (route) => {
    if (route === "delete") deletes += 1;
    if (route === "chats" && holding) {
      recounts += 1;
      await holding;
    }
    return undefined;
  });
  await openDialog(page, "delete");
  await deletable(page);
  holding = new Promise((resolve) => {
    release = () => resolve(undefined);
  });
  await submit(page, "delete");
  await undeletable(page);
  while (recounts === 0) await new Promise((resolve) => setTimeout(resolve, 10));
  await press(page, "Escape");
  await closed(page, "delete");
  release();
  holding = undefined;
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(deletes, 0, "a closed dialog sends no delete");
  await openDialog(page, "delete");
  await deletable(page);
  assert.equal((await costs(page)).length, 3);
  assert.equal(deletes, 0);
  assert.equal(await exists(page, CONTEXTS.share.id), true);
});

test("a delete answered after the person has gone to Signals leaves them there", async (t) => {
  const held = Promise.withResolvers<undefined>();
  let deletes = 0;
  const { page, app } = await open(`contexts/${CONTEXTS.psyops.id}`, t, (route) => {
    if (route !== "delete") return undefined;
    deletes += 1;
    return held.promise;
  });
  await until(page, NAMED);
  await openDialog(page, "delete");
  await deletable(page);
  await submit(page, "delete");
  while (deletes === 0) await new Promise((resolve) => setTimeout(resolve, 10));
  await press(page, "Escape");
  await closed(page, "delete");
  await press(page, "f");
  await mounted(page, "app-signals");
  held.resolve(undefined);
  await until(page, `${row(TREE, "psyops")} === undefined`);
  await quietly(page);
  await mounted(page, "app-signals");
  assert.equal(await page.evaluate("location.pathname"), `${app.base}signals`);
  const field = `document.querySelector('body > header input[type="search"]')`;
  await until(page, `${field}.placeholder === "Search share"`);
});
