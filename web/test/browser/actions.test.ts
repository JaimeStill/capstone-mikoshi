// The side pane's actions on the selected context, over a fixture API of each case's own, so one
// case's changes never reach another's. Each dialog opens with focus on its first field, Name, Move
// on its tree's current row, and Delete on its heading, never on its Close, whose hint stays
// hidden. New context creates an explicit or a query context under the selected explicit context,
// and the created context's view opens, its node under its parent; the filter editor offers route
// and kind every operator and duration every one but like, each value typed with nothing to pick
// from, and a refused filter shows the server's problem and marks the failing condition by its
// index. A query context offers no New context and says why; the root offers no Rename, Move, or
// Delete. Rename and Move show the server's 409 for a sibling's name, a move into the context's own
// subtree, and a move under a query context, the new parent picked in a tree browser of the
// dialog's own; once one lands, the node shows in its new place and the side pane's and the view's
// paths update. Delete says the contexts beneath and the chats in all of them, both read before it
// can be pressed, its dialog keeping its size as they arrive at either width; a count held, refused,
// or incomplete leaves nothing to delete and says why, with Count again; a number that changed
// before the delete deletes nothing and is asked with anew, its button still for half a second; a
// dialog closed before its delete is sent sends none; and once the context and its subtree are gone
// the parent's view opens.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { API, CHATS, CONTEXTS, problem } from "./support/api.ts";
import type { Counting } from "./support/api.ts";
import { click, clickAt, mounted, openWith, press, shownPath } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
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
): Promise<Opened> {
  const app = await serveBuild({ fixture: { counting } });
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

const ACTION = (action: string) => `document.querySelector('sl-drawer [data-action="${action}"]')`;

async function ready(page: Page): Promise<void> {
  await until(page, `${ACTION("rename")}.hidden || !${ACTION("rename")}.disabled`);
}

const SIDE_PATH = "sl-drawer .context-selected sl-context-path";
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
  await click(page, `sl-drawer [data-action="${action}"]`);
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

test("the root offers New context alone, and a query context every action but New context, saying why", async (t) => {
  const { page, app } = await open("", t);
  const states = (): Promise<string[][]> =>
    page.evaluate(`["create", "rename", "move", "delete"].map((action) => {
      const button = document.querySelector('sl-drawer [data-action="' + action + '"]');
      return [action, button.hidden ? "hidden" : button.disabled ? "disabled" : "enabled"];
    })`);
  const note = () =>
    page.evaluate(`(() => {
      const note = document.querySelector("sl-drawer .context-actions-note");
      return note.hidden ? null : note.textContent;
    })()`);
  assert.deepEqual(await states(), [
    ["create", "enabled"],
    ["rename", "hidden"],
    ["move", "hidden"],
    ["delete", "hidden"],
  ]);
  assert.equal(await note(), null);
  assert.equal(await page.evaluate(`${ACTION("create")}.hasAttribute("aria-describedby")`), false);

  await page.goto(`${app.origin}${app.base}contexts/${CONTEXTS.audio.id}`);
  await mounted(page, "app-context");
  await ready(page);
  assert.deepEqual(await states(), [
    ["create", "disabled"],
    ["rename", "enabled"],
    ["move", "enabled"],
    ["delete", "enabled"],
  ]);
  assert.equal(await note(), "A query context is a leaf: no context is created under it.");
  assert.equal(
    await page.evaluate(
      `document.getElementById(${ACTION("create")}.getAttribute("aria-describedby")).textContent`,
    ),
    "A query context is a leaf: no context is created under it.",
  );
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
  assert.equal(await shownPath(page, SIDE_PATH), "share/intelligence/vlf-channel-shift");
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
  assert.equal(await shownPath(page, SIDE_PATH), "views/long-audio");
  await showing(page, TREE, ["root", "share", "tour", "views", "audio", "long-audio"]);
  assert.equal(
    await page.evaluate(`${row(TREE, "long-audio")}.querySelector(".kind").textContent`),
    "query",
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
    `document.querySelector(${JSON.stringify(SIDE_PATH)}).text === "share/information-advantage"`,
  );
  await until(
    page,
    `document.querySelector(${JSON.stringify(VIEW_PATH)}).text === "share/information-advantage"`,
  );
  assert.equal(
    await page.evaluate(`location.pathname.endsWith(${JSON.stringify(CONTEXTS.psyops.id)})`),
    true,
  );
});

test("Move picks the new parent in its own tree, shows each 409, then moves the node, the paths updated", async (t) => {
  const { page } = await open(`contexts/${CONTEXTS.share.id}`, t);
  await post(page, "contexts", {
    parent_id: CONTEXTS.views.id,
    name: "psyops",
    kind: "explicit",
    filter: null,
  });

  await openDialog(page, "move");
  await showing(page, MOVE_TREE, ["root", "share", "tour", "More"]);
  assert.equal(
    await page.evaluate(`document.querySelector("#context-move button[type=submit]").disabled`),
    true,
    "Move waits for a parent",
  );
  await clickAt(page, `${row(MOVE_TREE, "share")}.querySelector(".toggle")`);
  await showing(page, MOVE_TREE, ["root", "share", "intelligence", "psyops", "tour", "More"]);
  await clickAt(page, `${row(MOVE_TREE, "intelligence")}.querySelector(".name")`);
  await until(
    page,
    `document.querySelector("#context-move .context-target sl-context-path").text === "share/intelligence"`,
  );
  await submit(page, "move");
  assert.equal(
    await refused(page, "move", "own subtree"),
    "Conflict: a context is not moved into its own subtree",
  );
  await clickAt(page, `${row(MOVE_TREE, "More")}.querySelector(".name")`);
  await showing(page, MOVE_TREE, ["root", "share", "intelligence", "psyops", "tour", "views"]);
  await clickAt(page, `${row(MOVE_TREE, "views")}.querySelector(".toggle")`);
  await showing(page, MOVE_TREE, [
    "root",
    "share",
    "intelligence",
    "psyops",
    "tour",
    "views",
    "audio",
    "psyops",
  ]);
  await clickAt(page, `${row(MOVE_TREE, "audio")}.querySelector(".name")`);
  await submit(page, "move");
  assert.equal(
    await refused(page, "move", "leaf"),
    "Conflict: a query context is a leaf; no context is placed under one",
  );
  await page.evaluate(`document.querySelector("#context-move").close()`);

  await clickAt(page, `${row(TREE, "share")}.querySelector(".toggle")`);
  await showing(page, TREE, ["root", "share", "intelligence", "psyops", "tour", "More"]);
  await clickAt(page, `${row(TREE, "psyops")}.querySelector(".name")`);
  await until(page, `document.querySelector(${JSON.stringify(SIDE_PATH)}).text === "share/psyops"`);
  await ready(page);
  await openDialog(page, "move");
  await showing(page, MOVE_TREE, ["root", "share", "tour", "More"]);
  await clickAt(page, `${row(MOVE_TREE, "More")}.querySelector(".name")`);
  await showing(page, MOVE_TREE, ["root", "share", "tour", "views"]);
  await clickAt(page, `${row(MOVE_TREE, "views")}.querySelector(".name")`);
  await submit(page, "move");
  assert.equal(
    await refused(page, "move", "sibling"),
    "Conflict: a sibling context already has that name",
  );
  await clickAt(page, `${row(MOVE_TREE, "tour")}.querySelector(".name")`);
  await submit(page, "move");
  await closed(page, "move");
  await until(page, `document.querySelector(${JSON.stringify(SIDE_PATH)}).text === "tour/psyops"`);
  await until(page, `document.querySelector(${JSON.stringify(VIEW_PATH)}).text === "tour/psyops"`);
  await until(page, `${ROWS(TREE)}.filter((row) => ${NAME("row")} === "psyops").length === 1`);
  const shown: string[] = await page.evaluate(`${ROWS(TREE)}.map((row) => ${NAME("row")})`);
  assert.deepEqual(shown.slice(0, 6), ["root", "share", "intelligence", "tour", "psyops", "More"]);
  await until(page, `${row(TREE, "psyops")}.getAttribute("aria-selected") === "true"`);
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

const size = (page: Page): Promise<number[]> =>
  page.evaluate(`(() => {
    const { top, height, width } = ${DELETE}.getBoundingClientRect();
    return [top, height, width, ${DELETE_BUTTON}.getBoundingClientRect().top];
  })()`);

const STAY =
  "Their tool rules go too. Files and saved analyses stay in Mikoshi, and only leave these contexts.";
const CHANGED = "Nothing was deleted: the numbers changed. These are the numbers now.";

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
    "It has 3 contexts beneath it, which the delete removes too.",
    `${Object.keys(CHATS).length} chats in it and beneath it go too, with everything said in them.`,
    STAY,
  ]);
  await submit(page, "delete");
  await closed(page, "delete");
  await at(page, app, CONTEXTS.root.id);
  assert.equal(await shownPath(page, SIDE_PATH), "root");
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
    await page.evaluate(`document.querySelector('sl-drawer [data-action="delete"]').click()`);
    await until(page, `${DELETE}.open`);
    assert.deepEqual(await costs(page), ["Counting the contexts beneath it and the chats…"]);
    await undeletable(page);
    const counting = await size(page);

    release();
    await until(page, `${COSTS}.querySelector("button") !== null`);
    assert.deepEqual(await costs(page), [
      "The chats in it couldn't be counted. Conflict: the count is refused",
      "Nothing can be deleted until both are counted.",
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
    "It has 3 contexts beneath it, which the delete removes too.",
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
