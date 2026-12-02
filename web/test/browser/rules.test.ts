// The side pane's Tool rules action and its dialog, over a fixture API of each case's own. The
// action, a glyph button named Tool rules with its hint and no key, follows Delete, disabled until
// the selected context's path is read, and opens the dialog by the show-modal command, filling the
// cap, its header, body, and empty actions row in place. The dialog names the selected context by
// its path and lists its own rules in the order added, each its effect and tool, a keyed rule its
// argument and its targets' paths, and a Remove; then the inherited rules under each ancestor's
// path, nearest first; and says so when there are none of either. Each distinct target is read
// once, and one whose path can't be read shows as its id. A rule an "always" approval writes shows
// the next time the dialog opens, as it reads the rules afresh. Remove deletes its rule with no
// confirm step and the dialog reads the rules again; a refused remove shows its problem in the
// dialog's reserved alert, moving nothing, and keeps the rule listed. At 390px and 1280px,
// a long rule list scrolls inside its frame while the header and actions stay, nothing scrolls
// sideways, and a long target path breaks only after a "/".

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import {
  API,
  ASKING_AGENTS,
  CHATS,
  CONTEXTS,
  DEEP_CONTEXTS,
  DEEP_FIXTURE,
  DEEP_RULES,
  UNKNOWN_TARGET,
} from "./support/api.ts";
import type { FixtureOptions } from "./support/api.ts";
import { click, clickAt, mounted, openWith, press } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

type Context = { after(fn: () => Promise<void>): void };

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
  requests: string[];
}

async function open(
  path: string,
  t: Context,
  { width = 1280, fixture = {}, tag = "app-context" } = {} as {
    width?: number;
    fixture?: FixtureOptions;
    tag?: string;
  },
): Promise<Opened> {
  const app = await serveBuild({ fixture });
  t.after(() => app.stop());
  const requests: string[] = [];
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    page.on("Network.requestWillBeSent", ({ request }: { request: { url: string } }) =>
      requests.push(request.url),
    );
    await page.cdp("Network.enable");
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, tag);
  await page.evaluate(`Promise.all(["sl-drawer", "sl-context-tree", "sl-tool-rules"].map((tag) =>
    customElements.whenDefined(tag)))`);
  return { page, app, requests };
}

const BUTTON = `document.querySelector('sl-drawer [data-action="rules"]')`;
const DIALOG = `document.querySelector("dialog#context-rules")`;
const RULES = `${DIALOG}.querySelector("sl-tool-rules")`;
const DRAWER = `document.querySelector("sl-drawer")`;
const DRAWER_DIALOG = `${DRAWER}.shadowRoot.querySelector("dialog")`;

async function openRules(page: Page): Promise<void> {
  await until(page, `!${BUTTON}.disabled`);
  if (await page.evaluate(`${DRAWER}.matches(":state(drawer)") && !${DRAWER}.open`)) {
    await click(page, `body > header [commandfor="contexts"]`);
    await until(page, `${DRAWER_DIALOG}?.matches(":modal")`);
    await page.evaluate(`Promise.all(${DRAWER_DIALOG}.getAnimations({ subtree: true })
      .map((animation) => animation.finished))`);
  }
  await clickAt(page, BUTTON);
  await until(page, `${DIALOG}.matches(":modal")`);
  await until(
    page,
    `${RULES}.rules !== undefined || ${DIALOG}.querySelector(".rules-problem").textContent !== ""`,
  );
  await page.evaluate(`${RULES}.updateComplete`);
}

async function closeRules(page: Page): Promise<void> {
  await press(page, "Escape");
  await until(page, `!${DIALOG}.open`);
}

const WORDS = `(element) => {
  const parts = [];
  const walk = (node) => {
    if (node.localName === "sl-context-path") parts.push(node.text);
    else if (node.nodeType === Node.TEXT_NODE) parts.push(node.data);
    else if (node.localName !== "button" && node.localName !== "div") node.childNodes.forEach(walk);
  };
  walk(element);
  return parts.join("").replace(/\\s+/g, " ").trim();
}`;

interface Row {
  id: string;
  words: string;
  remove: { label: string; disabled: boolean; hint: string } | null;
}

interface Shown {
  subject: string;
  own: Row[];
  empty: string | null;
  groups: { context: string; from: string; rules: Row[] }[];
  inheritedEmpty: string | null;
}

const shown = (page: Page): Promise<Shown> =>
  page.evaluate(`${RULES}.updateComplete.then(() => {
    const words = ${WORDS};
    const root = ${RULES}.shadowRoot;
    const rows = (parent) => [...parent.querySelectorAll("li.rule")].map((row) => {
      const remove = row.querySelector("button.remove");
      return {
        id: row.dataset.rule,
        words: words(row.querySelector(".words")),
        remove: remove && {
          label: remove.getAttribute("aria-label"),
          disabled: remove.disabled,
          hint: root.getElementById(remove.getAttribute("interestfor"))?.textContent ?? "",
        },
      };
    });
    return {
      subject: ${DIALOG}.querySelector(".context-subject sl-context-path").text,
      own: rows(root.querySelector(".own")),
      empty: root.querySelector(".own .empty")?.textContent ?? null,
      groups: [...root.querySelectorAll(".group")].map((group) => ({
        context: group.dataset.context,
        from: words(group.querySelector("h4")),
        rules: rows(group),
      })),
      inheritedEmpty: root.querySelector(".inherited .empty")?.textContent ?? null,
    };
  })`);

const FINDINGS_PATH = [
  "tour",
  "exercise-quiet-harbor",
  "signals-collection-cell",
  "vlf-channel-shift",
  "northern-relay-stations-review",
  "after-action-findings-summary",
  "recommendations-for-the-cell",
].join("/");

test("Tool rules follows Delete, a glyph button with its hint and no key, disabled until the path is read", async (t) => {
  const { page, app } = await open(`contexts/${CONTEXTS.psyops.id}`, t);
  await until(page, `!${BUTTON}.disabled`);
  assert.deepEqual(
    await page.evaluate(`(() => {
      const button = ${BUTTON};
      const hint = document.getElementById(button.getAttribute("interestfor"));
      return {
        actions: [...document.querySelectorAll("sl-drawer .context-actions button")]
          .map((action) => action.getAttribute("aria-label")),
        hint: hint.textContent.trim(),
        popover: hint.getAttribute("popover"),
        keys: button.hasAttribute("data-keys") || button.hasAttribute("aria-keyshortcuts"),
        text: button.textContent.trim(),
        commandfor: button.getAttribute("commandfor"),
        command: button.getAttribute("command"),
      };
    })()`),
    {
      actions: ["New context", "Rename", "Move", "Delete", "Tool rules"],
      hint: "Tool rules",
      popover: "hint",
      keys: false,
      text: "",
      commandfor: "context-rules",
      command: "show-modal",
    },
  );
  const held: string[] = [];
  let released = false;
  const proceed = (requestId: string) =>
    page.cdp("Fetch.continueRequest", { requestId }).catch(() => {});
  page.on("Fetch.requestPaused", ({ requestId }: { requestId: string }) => {
    if (released) void proceed(requestId);
    else held.push(requestId);
  });
  await page.cdp("Fetch.enable", {
    patterns: [{ urlPattern: `*/api/contexts/${CONTEXTS.share.id}/path` }],
  });
  await page.evaluate(
    `void navigation.navigate(new URL(${JSON.stringify(`contexts/${CONTEXTS.share.id}`)}, document.baseURI))`,
  );
  await until(page, `location.pathname.endsWith(${JSON.stringify(CONTEXTS.share.id)})`);
  while (held.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(
    await page.evaluate(`${BUTTON}.disabled`),
    true,
    "disabled while the next context's path is read",
  );
  released = true;
  for (const requestId of held) await proceed(requestId);
  await until(page, `!${BUTTON}.disabled`);
  await page.cdp("Fetch.disable");

  await page.goto(`${app.origin}${app.base}`);
  await mounted(page, "app-context");
  await until(page, `!${BUTTON}.disabled`);
  assert.equal(await page.evaluate(`${BUTTON}.hidden`), false, "the root offers it too");
});

test("the dialog fills the cap, its header, body, and actions row in place, and opens on its heading", async (t) => {
  const { page } = await open(`contexts/${CONTEXTS.psyops.id}`, t);
  await openRules(page);
  assert.deepEqual(
    await page.evaluate(`(() => {
      const dialog = ${DIALOG};
      const width = dialog.getBoundingClientRect().width;
      dialog.style.inlineSize = "100vw";
      const cap = dialog.getBoundingClientRect().width;
      dialog.style.inlineSize = "";
      return {
        wide: dialog.classList.contains("dialog-wide") && width === cap,
        rows: [...dialog.children].map((child) => child.className),
        title: dialog.querySelector("h2").textContent,
        focused: document.activeElement.id,
      };
    })()`),
    {
      wide: true,
      rows: ["dialog-header", "dialog-body", "dialog-actions"],
      title: "Tool rules",
      focused: "context-rules-title",
    },
  );
  await closeRules(page);
  assert.equal(await page.evaluate(`document.activeElement === ${BUTTON}`), true);
});

test("with no rules, the dialog says so of its own and of its ancestors'", async (t) => {
  const { page } = await open(`contexts/${CONTEXTS.psyops.id}`, t);
  await openRules(page);
  assert.deepEqual(await shown(page), {
    subject: "share/psyops",
    own: [],
    empty: "No rules on this context.",
    groups: [],
    inheritedEmpty: "No rules are inherited from its ancestors.",
  });
});

test("the dialog lists the own rules in the order added, the inherited under each ancestor, nearest first, each target read once", async (t) => {
  const { page, requests } = await open(`contexts/${DEEP_CONTEXTS.shift.id}`, t, {
    fixture: DEEP_FIXTURE,
  });
  await openRules(page);
  const rules = await shown(page);
  const own = DEEP_RULES[DEEP_CONTEXTS.shift.id];
  assert.equal(
    rules.subject,
    "tour/exercise-quiet-harbor/signals-collection-cell/vlf-channel-shift",
  );
  assert.deepEqual(
    rules.own.map(({ id }) => id),
    own.map(({ id }) => id),
    "in the order added",
  );
  assert.equal(rules.empty, null);
  assert.deepEqual(rules.own.slice(0, 5), [
    {
      id: own[0].id,
      words: "allow search",
      remove: { label: "Remove allow search", disabled: false, hint: "Remove" },
    },
    {
      id: own[1].id,
      words: `allow start_subagent target ${FINDINGS_PATH}`,
      remove: {
        label: `Remove allow start_subagent when target is ${FINDINGS_PATH}`,
        disabled: false,
        hint: "Remove",
      },
    },
    {
      id: own[2].id,
      words: "ask read",
      remove: { label: "Remove ask read", disabled: false, hint: "Remove" },
    },
    {
      id: own[3].id,
      words: "allow history",
      remove: { label: "Remove allow history", disabled: false, hint: "Remove" },
    },
    {
      id: own[4].id,
      words: `deny start_subagent target ${UNKNOWN_TARGET}`,
      remove: {
        label: `Remove deny start_subagent when target is ${UNKNOWN_TARGET}`,
        disabled: false,
        hint: "Remove",
      },
    },
  ]);
  assert.equal(
    rules.own[7].words,
    `allow start_subagent target share/psyops, ${FINDINGS_PATH.split("/").slice(0, 5).join("/")}`,
  );
  assert.deepEqual(
    rules.groups.map(({ context, from, rules }) => ({
      context,
      from,
      rules: rules.map(({ words, remove }) => [words, remove]),
    })),
    [
      {
        context: DEEP_CONTEXTS.cell.id,
        from: "From tour/exercise-quiet-harbor/signals-collection-cell",
        rules: [
          ["ask extract", null],
          [`allow start_subagent target ${FINDINGS_PATH}`, null],
        ],
      },
      {
        context: DEEP_CONTEXTS.harbor.id,
        from: "From tour/exercise-quiet-harbor",
        rules: [["deny save_analysis", null]],
      },
      {
        context: CONTEXTS.tour.id,
        from: "From tour",
        rules: [
          ["ask history", null],
          ["allow relay_to_subagent", null],
        ],
      },
      {
        context: CONTEXTS.root.id,
        from: "From root",
        rules: [
          ["allow stop_subagent", null],
          [`ask start_subagent target ${UNKNOWN_TARGET}`, null],
        ],
      },
    ],
  );
  assert.equal(rules.inheritedEmpty, null);
  const reads = requests
    .map((url) => new URL(url).pathname)
    .filter((path) => /\/contexts\/[^/]+\/path$/.test(path))
    .map((path) => path.split("/").at(-2));
  for (const target of [
    DEEP_CONTEXTS.findings.id,
    UNKNOWN_TARGET,
    CONTEXTS.psyops.id,
    DEEP_CONTEXTS.relays.id,
  ]) {
    assert.equal(reads.filter((id) => id === target).length, 1, `${target}'s path is read once`);
  }
});

test("a rule an always approval writes shows the next time the dialog opens", async (t) => {
  const context = CONTEXTS.intelligence.id;
  const session = CHATS.asking.session;
  const { page } = await open(`contexts/${context}/chat/${session.id}`, t, { tag: "app-session" });
  await openRules(page);
  assert.equal((await shown(page)).empty, "No rules on this context.");
  await closeRules(page);

  const decisions = `document.querySelector("main > app-session sl-call-decisions")`;
  const entry = (call: string) =>
    `${decisions}.shadowRoot.querySelector(${JSON.stringify(`li[data-call="${call}"]`)})`;
  const choose = async (element: string) => {
    await page.evaluate(`${decisions}.updateComplete.then(() =>
      (${element}).scrollIntoView({ block: "center" }))`);
    await clickAt(page, element);
  };
  const [waiting, , held] = CHATS.asking.pending;
  await until(page, `${decisions}?.shadowRoot?.querySelector('li[data-call]') != null`);
  await choose(`${entry(waiting.call_id)}.querySelector("input.approve")`);
  await choose(`${entry(waiting.call_id)}.querySelector("input.always")`);
  await choose(`${decisions}.shadowRoot.querySelector("a.elsewhere")`);
  await until(page, `location.search.includes(${JSON.stringify(ASKING_AGENTS.held.id)})`);
  await until(
    page,
    `document.querySelector("main > app-session sl-chat-thread").items.length === 2 &&
      ${decisions}.shadowRoot.querySelectorAll("li[data-call]").length === 1 &&
      ${entry(held.call_id)} != null`,
  );
  await choose(`${entry(held.call_id)}.querySelector("input.approve")`);
  await until(page, `!${decisions}.shadowRoot.querySelector("button.send").disabled`);
  await choose(`${decisions}.shadowRoot.querySelector("button.send")`);
  await until(page, `document.querySelector("main > app-session .session-decisions").hidden`);

  await openRules(page);
  const rules = await shown(page);
  assert.equal(rules.subject, "share/intelligence");
  assert.deepEqual(
    rules.own.map(({ words }) => words),
    ["allow history"],
  );
});

const removeOf = (rule: string) =>
  `${RULES}.shadowRoot.querySelector(${JSON.stringify(`li[data-rule="${rule}"] button.remove`)})`;

async function remove(page: Page, rule: string): Promise<void> {
  await page.evaluate(`(${removeOf(rule)}).scrollIntoView({ block: "center" })`);
  await clickAt(page, removeOf(rule));
}

const boxes = (page: Page): Promise<Record<string, { top: number; bottom: number }>> =>
  page.evaluate(`Object.fromEntries(
    ["sl-tool-rules", ".rules-status", ".rules-problem", ".dialog-actions"].map((selector) => {
      const { top, bottom } = ${DIALOG}.querySelector(selector).getBoundingClientRect();
      return [selector, { top, bottom }];
    }))`);

test("Remove deletes the rule at once and the dialog reads the rules again, the others and the inherited kept", async (t) => {
  const { page, requests } = await open(`contexts/${DEEP_CONTEXTS.shift.id}`, t, {
    fixture: DEEP_FIXTURE,
  });
  await openRules(page);
  const before = await shown(page);
  const own = DEEP_RULES[DEEP_CONTEXTS.shift.id];
  const reads = () =>
    requests.filter((url) =>
      new URL(url).pathname.endsWith(`/contexts/${DEEP_CONTEXTS.shift.id}/rules`),
    ).length;
  assert.equal(reads(), 1);
  await remove(page, own[1].id);
  await until(
    page,
    `${RULES}.shadowRoot.querySelector(${JSON.stringify(`li[data-rule="${own[1].id}"]`)}) === null`,
  );
  const after = await shown(page);
  assert.equal(reads(), 2, "the rules are read again");
  assert.deepEqual(
    after.own.map(({ id }) => id),
    own.filter(({ id }) => id !== own[1].id).map(({ id }) => id),
    "the others stay, in the order added",
  );
  assert.deepEqual(after.groups, before.groups, "the inherited rules stay");
  assert.deepEqual(
    await page.evaluate(`({
      modal: [...document.querySelectorAll("dialog")].filter((d) => d.matches(":modal"))
        .map((d) => d.id),
      problem: ${DIALOG}.querySelector(".rules-problem").textContent,
      removes: [...${RULES}.shadowRoot.querySelectorAll("button.remove")].every((b) => !b.disabled),
    })`),
    { modal: ["context-rules"], problem: "", removes: true },
    "no confirm step, no problem, and every Remove enabled again",
  );
  await closeRules(page);
  await openRules(page);
  assert.equal(
    (await shown(page)).own.some(({ id }) => id === own[1].id),
    false,
    "the rule stays removed",
  );
});

test("a refused remove shows its problem in the dialog's alert, moving nothing, and keeps the rule listed", async (t) => {
  const { page } = await open(`contexts/${DEEP_CONTEXTS.shift.id}`, t, {
    fixture: DEEP_FIXTURE,
  });
  await openRules(page);
  const own = DEEP_RULES[DEEP_CONTEXTS.shift.id];
  const gone = `${API}contexts/${DEEP_CONTEXTS.shift.id}/rules/${own[2].id}`;
  assert.equal(
    await page.evaluate(
      `fetch(${JSON.stringify(gone)}, { method: "DELETE" }).then((r) => r.status)`,
    ),
    204,
    "removed elsewhere",
  );
  const before = await boxes(page);
  await remove(page, own[2].id);
  const alert = `${DIALOG}.querySelector('.rules-problem[role="alert"]')`;
  await until(page, `${alert}.textContent !== ""`);
  assert.equal(await page.evaluate(`${alert}.textContent`), "Not Found: the rule does not exist");
  assert.deepEqual(await boxes(page), before, "the alert's arrival moves nothing");
  const rules = await shown(page);
  assert.deepEqual(
    rules.own.map(({ id }) => id),
    own.map(({ id }) => id),
    "the rule stays listed",
  );
  assert.equal(
    rules.own.every(({ remove }) => remove?.disabled === false),
    true,
    "Remove is enabled again",
  );
});

interface Layout {
  wide: string[];
  dialog: { top: number; bottom: number; left: number; right: number; scrolls: boolean };
  viewport: { width: number; height: number };
  header: { top: number; bottom: number };
  actions: { top: number; bottom: number };
  frame: { top: number; bottom: number; overflows: boolean; scrolled: number };
  body: { overflows: boolean };
}

const layout = (page: Page): Promise<Layout> =>
  page.evaluate(`(() => {
    const dialog = ${DIALOG};
    const edges = (element) => {
      const { top, bottom, left, right } = element.getBoundingClientRect();
      return { top, bottom, left, right };
    };
    const all = (root) => [...root.querySelectorAll("*")].flatMap((element) =>
      element.shadowRoot ? [element, ...all(element.shadowRoot)] : [element]);
    const frame = dialog.querySelector("sl-tool-rules");
    const body = dialog.querySelector(".dialog-body");
    const box = edges(dialog);
    return {
      wide: [dialog, ...all(dialog)]
        .filter((element) => {
          const { overflowX } = getComputedStyle(element);
          const { left, right, width } = element.getBoundingClientRect();
          const scrolls = overflowX !== "visible" && overflowX !== "clip" &&
            element.scrollWidth > element.clientWidth + 1;
          return scrolls || (width > 0 && (left < box.left - 1 || right > box.right + 1));
        })
        .map((element) => element.localName + (element.className ? "." + element.className : "")),
      dialog: { ...box, scrolls: dialog.scrollHeight > dialog.clientHeight },
      viewport: { width: innerWidth, height: innerHeight },
      header: (({ top, bottom }) => ({ top, bottom }))(edges(dialog.querySelector(".dialog-header"))),
      actions: (({ top, bottom }) => ({ top, bottom }))(edges(dialog.querySelector(".dialog-actions"))),
      frame: {
        top: edges(frame).top,
        bottom: edges(frame).bottom,
        overflows: frame.scrollHeight > frame.clientHeight,
        scrolled: frame.scrollTop,
      },
      body: { overflows: body.scrollHeight > body.clientHeight },
    };
  })()`);

for (const width of [390, 1280]) {
  test(`at ${width}px, the long rule list scrolls inside its frame, the header and actions in place, nothing sideways, a path broken only after a "/"`, async (t) => {
    const { page } = await open(`contexts/${DEEP_CONTEXTS.shift.id}`, t, {
      width,
      fixture: DEEP_FIXTURE,
    });
    await openRules(page);
    const before = await layout(page);
    assert.equal(before.frame.overflows, true, "the rules overflow their frame");
    assert.equal(before.body.overflows, false, "the body holds the frame");
    await page.evaluate(`${RULES}.scrollTop = 1e6`);
    const after = await layout(page);
    assert.ok(after.frame.scrolled > 0, "the rules scroll inside their frame");
    assert.deepEqual(after.wide, [], "nothing in the dialog is wider than its box");
    assert.ok(
      after.dialog.left >= 0 &&
        after.dialog.right <= after.viewport.width &&
        after.dialog.top >= 0 &&
        after.dialog.bottom <= after.viewport.height,
      "the dialog lies inside the viewport",
    );
    assert.equal(after.dialog.scrolls, false, "the dialog itself doesn't scroll");
    assert.deepEqual(after.header, before.header, "the header stays");
    assert.deepEqual(after.actions, before.actions, "the actions stay");
    assert.ok(after.header.bottom <= after.frame.top, "the header lies above the rules");
    assert.ok(after.frame.bottom <= after.actions.top, "the actions lie below the rules");

    const lines: string[] = await page.evaluate(`(() => {
      const row = ${RULES}.shadowRoot.querySelector(${JSON.stringify(`li[data-rule="${DEEP_RULES[DEEP_CONTEXTS.shift.id][1].id}"]`)});
      row.scrollIntoView({ block: "center" });
      const path = row.querySelector("sl-context-path");
      const walker = document.createTreeWalker(path.shadowRoot, NodeFilter.SHOW_TEXT);
      const lines = new Map();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (let at = 0; at < node.length; at += 1) {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 1);
          const top = Math.round(range.getBoundingClientRect().top);
          lines.set(top, (lines.get(top) ?? "") + node.data[at]);
        }
      }
      return [...lines.entries()].sort(([a], [b]) => a - b).map(([, text]) => text);
    })()`);
    assert.equal(lines.join(""), FINDINGS_PATH);
    if (width === 390) assert.ok(lines.length > 1, "the long path wraps at 390px");
    const names = FINDINGS_PATH.split("/");
    for (const line of lines) {
      assert.ok(
        line.split("/").every((name) => name === "" || names.includes(name)),
        `the line ${JSON.stringify(line)} holds whole names`,
      );
    }
  });
}
