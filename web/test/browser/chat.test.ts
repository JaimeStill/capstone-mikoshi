// The chat views against the fixture API's sessions. The chat sessions view lists the context's own
// chats, the latest active first, in the rows of the list of all chats, without the path and
// without those of the contexts beneath, each opening its session's view. A session's view shows
// its turns in sl-chat-thread: the person's messages as Markdown, their line breaks kept, the
// answer as Markdown, and each tool call and output, the history tool's among them, as verbose
// items. A message sent from the sessions view's composer creates a session and opens its view,
// where the answer streams: its text grows in place, shown as streaming, a sub-agent's tagged text
// stays out of the thread, the tool call and its output join, and `done` ends it quietly, the
// committed turns read back after a reload. The answer belongs to the page: navigating to an item
// and back mid-answer finds it still streaming, with what it streamed so far. A message sent from a
// session's view streams the same way, and an answer that ends with `error` shows its message, the
// person's back in the queue. A streamed answer cites items in the selected context: each `[hN]`
// links to the view of its first occurrence's item under the session's context, and the heading's
// Citations button opens a modal dialog, focus on its heading, where sl-citations lists each handle
// with every occurrence, the item by its name and linked, its source kind and span, the same after
// a reload as live, and a stored session's the same from its turns' citations, the lineage
// placeholder after them; following a link closes the dialog and navigates. Neither Citations nor
// Answers can be used while there is nothing to list, and each says why. In either composer Enter
// sends and Shift+Enter adds a newline, and an Enter an input method composes does neither. A
// session's view fills the main pane: its name and the toolbar at the top, the thread's frame the
// view's only scroll, a wheel over it leaving the pane in place, filling the space left it with its
// border whole and its scrollport, so its scrollbar, its whole height, at a session's start and
// overflowing; sending brings it to its end, a streamed answer is followed while the reader is at
// the end, and a reader scrolled up keeps their place; then the status bar, one line tall whether
// idle, answering, or waiting on decisions, the empty usage slot at its inline end and a long
// status cut to the line, and only token spacing about it, and the composer at the pane's foot; a
// session with citations and answers to save fits the pane at 1280×720, nothing after the composer
// but its two dialogs, its actions Citations, Answers, Rename, and Delete in that order; at 390px
// no part of it, nor of either dialog, reaches past the pane or the dialog sideways. In either
// composer, at 1280px and at 390px, the focused field's outline shows whole, inside the composer
// and the main pane. While an answer streams, the placeholder names the keys, and a message queued
// by Enter, plain, or by Ctrl+Enter (⌘+Enter on macOS), as an interrupt, shows in the queued strip
// directly above the composer until the stream announces it, the interrupt joining the answer's
// second turn and the plain one the run after it settles. The composer's stop control, and Escape
// while no modal dialog is open, cancel the answer: the thread keeps what was committed, the
// messages it took show as queued, after a reload too, and the next message's answer takes them
// ahead of its own. While an answer streams, a paused sub-agent's call waits, not decidable, at the
// end of its thread, and the agent select marks it; once the answer stops for decisions, each call
// it lists asks at the end of its agent's thread, slotted after its items inside its frame, the
// main agent's in the main thread and the named sub-agent's in its own, live and after a reload,
// each agent with one marked. The choices go into one draft that switching agents keeps; until each
// call is chosen it counts those chosen and links to the agent still waiting, the link switching to
// it; then the decisions, a denial with its note and an "always allow" approval, go together and
// resume the answer, which writes the rule. A stored session asks only its undecided calls, and a
// refusal shows its problem, the calls left as chosen. A decision waiting is a page notice: set
// when the answer stops while another route shows, or when a stored session's read finds one,
// announced in the polite live region, counted on the header's Notices button, and listed as a link
// to the session in its popover, following which closes it; sending the decisions clears it. The
// agent select, labelled Agent at the toolbar's start, holds only the main agent until a sub-agent
// starts, then names each with its target and status, changing in place as the answer's events
// arrive, the agent chosen and focus kept, and, chosen by keyboard, it shows one agent's thread at
// a time: a running sub-agent's live from its tagged events, a message to it queued with `to` and
// taken into its thread, and an ended one's from its transcript, after a reload kept by the query,
// its marks and citations linked under its target and its saved analysis linked, the composer
// disabled with a note until the main agent shows again. A sub-agent's result shows in the main
// thread as a collapsed line, "Sub-agent", its name, and its status: live from its end, its
// analysis linked under its target and named once read, its content filled by the session's read
// once the answer ends; and after a reload, a finished one's with its content and a failed one's
// with its error, no result read as the person's message, and a message redirected from an ended
// sub-agent read as the person's Markdown. Each answer the main agent commits with text, not one
// still streaming nor a sub-agent's, shows in the dialog the heading's Answers button opens, on the
// first unsaved answer's name, or on its heading once every answer is saved, previewed as plain
// text, its Markdown's marks dropped, and saves as an analysis under the name given, by Enter or
// the button, or under the default, then links to the analysis's item view, which shows its origin,
// following the link closing the dialog; a stored session's answers come from its read, and a
// refused save shows its problem in the dialog, the name kept. Each case serves the build with
// fixtures of its own, the scripted answer held after its opening text until the case releases it.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import {
  API,
  ANSWER,
  ASKING,
  ASKING_AGENTS,
  ASKING_MESSAGE,
  ANSWER_CITATIONS,
  ANSWER_ERROR,
  CHATS,
  CONTEXTS,
  DELEGATE,
  DELEGATE_CITATIONS,
  DELEGATING,
  DELEGATING_MESSAGE,
  FAILING_MESSAGE,
  HELD_CALL,
  ITEMS,
  QUEUED_ANSWER,
  REPORTED,
  REPORTED_AGENTS,
  TAPE_CITATIONS,
  deniedOutput,
  problem,
} from "./support/api.ts";
import { clickAt, mounted, openWith, press, reload } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

type Context = { after(fn: () => Promise<void> | void): void };

const CONTEXT = CONTEXTS.psyops.id;

interface Held {
  app: Served;
  release(): void;
}

async function serve(t: Context): Promise<Held> {
  let release = () => {};
  const answerHold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const app = await serveBuild({ fixture: { answerHold } });
  t.after(async () => {
    release();
    await app.stop();
  });
  return { app, release };
}

async function open(
  app: Served,
  path: string,
  tag: string,
  t: Context,
  { width = 1280, height = 720 } = {},
): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${app.base}${path}`);
  await mounted(page, tag);
  return page;
}

async function go(page: Page, app: Served, path: string, tag: string): Promise<void> {
  await page.evaluate(`void navigation.navigate(${JSON.stringify(`${app.base}${path}`)})`);
  await until(page, `location.pathname === ${JSON.stringify(`${app.base}${path}`)}`);
  await mounted(page, tag);
}

const SESSIONS_VIEW = `document.querySelector("main > app-chat")`;
const SESSION_VIEW = `document.querySelector("main > app-session")`;
const THREAD = `${SESSION_VIEW}?.querySelector("sl-chat-thread")`;

const ROWS = `[...${SESSIONS_VIEW}.querySelectorAll("sl-chat-list .row-main")]`;

interface Entry {
  id: string;
  name: string;
  quiet: string;
  waits: boolean;
}

const entries = (page: Page): Promise<Entry[]> =>
  page.evaluate(`${ROWS}.map((row) => ({
    id: row.dataset.key,
    name: row.querySelector(".row-name").textContent,
    quiet: row.querySelector(".row-quiet").textContent.trim(),
    waits: row.querySelector(".row-status") !== null,
  }))`);

interface Shown {
  kind: string;
  type: string;
  name: string | null;
  text: string;
  busy: boolean;
  strong: string[];
}

const shown = (page: Page): Promise<Shown[]> =>
  page.evaluate(`${THREAD}.updateComplete.then(() =>
    [...${THREAD}.shadowRoot.querySelectorAll("li.item")].map((item) => {
      const view = item.firstElementChild;
      return {
        kind: item.classList[1],
        type: view.localName === "article" ? "message" : (view.classList[1] ?? view.classList[0]),
        name: view.querySelector("code.name, summary > .name")?.textContent ?? null,
        text: (view.querySelector(".content") ?? view).textContent.replace(/\\s+/g, " ").trim(),
        busy: view.getAttribute("aria-busy") === "true",
        strong: [...view.querySelectorAll(".markdown strong")].map((strong) => strong.textContent),
      };
    }))`);

const text = (page: Page, selector: string): Promise<string> =>
  page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ""`);

const composer = (view: string) => `${view}?.querySelector("sl-composer")`;

async function send(page: Page, view: string, message: string): Promise<void> {
  const element = composer(view);
  await until(page, `${element} && !${element}.disabled && !${element}.busy`);
  await page.evaluate(`${element}.updateComplete.then(() =>
    ${element}.shadowRoot.querySelector("textarea").focus())`);
  await page.cdp("Input.insertText", { text: message });
  await until(page, `${element}.value === ${JSON.stringify(message)}`);
  await clickAt(page, `${element}.shadowRoot.querySelector("button.action")`);
}

const threadShows = (page: Page, condition: string): Promise<unknown> =>
  until(
    page,
    `${THREAD}?.shadowRoot && (() => {
      const items = [...${THREAD}.shadowRoot.querySelectorAll("li.item")];
      return ${condition};
    })()`,
  );

const opening = ANSWER.opening.join("");
const closing = "Ghost Tape No. 2 was added on 6 November [h3]. Its voice matches [h4].";

const answered = (message: string): Shown[] => [
  { kind: "user", type: "message", name: null, text: message, busy: false, strong: [] },
  { kind: "assistant", type: "message", name: null, text: opening, busy: false, strong: [] },
  { kind: "verbose", type: "function_call", name: "history", text: "", busy: false, strong: [] },
  {
    kind: "verbose",
    type: "function_call_output",
    name: "history",
    text: "",
    busy: false,
    strong: [],
  },
  {
    kind: "assistant",
    type: "message",
    name: null,
    text: closing,
    busy: false,
    strong: ["6 November"],
  },
];

const said = (items: Shown[]) => items.map(({ kind, text }) => [kind, text]);

const interruptKey = async (page: Page): Promise<"Ctrl+Enter" | "Meta+Enter"> =>
  (await page.evaluate(
    `/mac|iphone|ipad/i.test(navigator.userAgentData?.platform ?? navigator.platform)`,
  ))
    ? "Meta+Enter"
    : "Ctrl+Enter";

const withoutBodies = (items: Shown[]): Shown[] =>
  items.map((item) => (item.kind === "verbose" ? { ...item, text: "" } : item));

test("the Chat tab lists the context's own chats, the latest active first, without the path", async (t) => {
  const { app } = await serve(t);
  const page = await open(app, `contexts/${CONTEXT}/chat`, "app-chat", t);
  await until(page, `${ROWS}.length === 3`);
  const listed = await entries(page);
  assert.deepEqual(
    listed.map(({ id }) => id),
    [CHATS.latest, CHATS.quiet, CHATS.psyops].map(({ session }) => session.id),
  );
  assert.match(listed[0].name, /^Chat of /);
  assert.equal(listed[2].name, "What do the ghost tapes say?");
  for (const { quiet } of listed) assert.match(quiet, /^\w{3} \d{1,2}, \d{4}$/);
  assert.equal(
    await page.evaluate(
      `${SESSIONS_VIEW}.querySelector("sl-chat-list :is(input, .row sl-context-path)") === null`,
    ),
    true,
  );
  await page.evaluate(`${ROWS}[0].focus()`);
  await press(page, "ArrowUp");
  await press(page, "End");
  await press(page, "Enter");
  await mounted(page, "app-session");
  assert.equal(
    await page.evaluate("location.pathname"),
    `${app.base}contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`,
  );
});

test("the Chat tab leaves out the chats of the contexts beneath, and marks those that wait", async (t) => {
  const { app } = await serve(t);
  const page = await open(app, `contexts/${CONTEXTS.share.id}/chat`, "app-chat", t);
  await until(page, `${ROWS}.length > 0`);
  assert.deepEqual(
    (await entries(page)).map(({ id }) => id),
    [CHATS.share.session.id],
  );
  await go(page, app, `contexts/${CONTEXTS.intelligence.id}/chat`, "app-chat");
  await until(page, `${ROWS}.length === 2`);
  assert.deepEqual(
    (await entries(page)).filter(({ waits }) => waits).map(({ id }) => id),
    [CHATS.asking.session.id],
  );
});

test("a context's own chats that can't be read say why, and are read again", async (t) => {
  let refusals = 1;
  const app = await serveBuild({
    fixture: { listing: () => (refusals-- > 0 ? problem(503, "unreachable") : undefined) },
  });
  t.after(() => app.stop());
  const page = await open(app, `contexts/${CONTEXT}/chat`, "app-chat", t);
  const region = `${SESSIONS_VIEW}.querySelector(".chat-list-region")`;
  await until(
    page,
    `${region}.innerText.includes("Couldn't read the chats. Service Unavailable: unreachable")`,
  );
  await clickAt(page, `${region}.querySelector("button")`);
  await until(page, `${ROWS}.length === 3`);
  assert.equal(await page.evaluate(`document.activeElement === ${region}`), true);
});

test("a context with no chats says so", async (t) => {
  const { app } = await serve(t);
  const page = await open(app, `contexts/${CONTEXTS.tour.id}/chat`, "app-chat", t);
  await until(
    page,
    `${SESSIONS_VIEW}.querySelector(".chat-list-empty")?.textContent.trim() ===
      "No chats in this context yet. Ask below about what it holds."`,
  );
});

test("a session's view shows its turns: messages as text, the answer as Markdown, and each tool call and output", async (t) => {
  const { app } = await serve(t);
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`,
    "app-session",
    t,
  );
  await threadShows(page, "items.length === 7");
  const items = await shown(page);
  assert.deepEqual(
    items.map(({ kind, type, name }) => [kind, type, name]),
    [
      ["user", "message", null],
      ["user", "message", null],
      ["verbose", "function_call", "search"],
      ["verbose", "function_call_output", "search"],
      ["verbose", "function_call", "history"],
      ["verbose", "function_call_output", "history"],
      ["assistant", "message", null],
    ],
  );
  assert.equal(items[0].text, "What do the ghost tapes say?");
  assert.match(items[5].text, /mikoshi\.item\.created/, "the history tool's output");
  assert.equal(items[6].text, "Both tapes play the same message in a different voice [h1] [h2].");
  assert.equal(await page.evaluate(`${THREAD}.verbose`), true);
});

test("a message from the sessions view creates a session, opens its view, and streams the answer there", async (t) => {
  const { app, release } = await serve(t);
  const page = await open(app, `contexts/${CONTEXT}/chat`, "app-chat", t);
  const message = "What was added to psyops?";
  await send(page, SESSIONS_VIEW, message);
  await mounted(page, "app-session");
  const path: string = await page.evaluate("location.pathname");
  assert.match(path, new RegExp(`^${app.base}contexts/${CONTEXT}/chat/[0-9a-f-]{36}$`));
  await threadShows(
    page,
    `items.length === 2 && items[1].textContent.includes(${JSON.stringify(opening)})`,
  );
  const streaming = await shown(page);
  assert.deepEqual(
    streaming.map(({ kind, busy }) => [kind, busy]),
    [
      ["user", false],
      ["assistant", true],
    ],
  );
  assert.equal(streaming[0].text, message);
  assert.equal(await text(page, "main > app-session .session-status"), "Answering…");
  assert.equal(await page.evaluate(`${composer(SESSION_VIEW)}.busy`), true);
  release();
  await until(page, `${composer(SESSION_VIEW)}.busy === false`);
  assert.deepEqual(withoutBodies(await shown(page)), answered(message));
  const all = await shown(page);
  assert.ok(
    !all.some((item) => item.text.includes(ANSWER.subagent)),
    "a sub-agent's text stays out of the thread",
  );
  assert.equal(await text(page, "main > app-session .session-status"), "");
  assert.equal(await text(page, "main > app-session .session-problem"), "");

  await reload(page);
  await mounted(page, "app-session");
  await threadShows(page, "items.length === 5");
  assert.deepEqual(withoutBodies(await shown(page)), answered(message), "read back");

  await go(page, app, `contexts/${CONTEXT}/chat`, "app-chat");
  await until(page, `${ROWS}.length === 4`);
  const [newest] = await entries(page);
  assert.ok(path.endsWith(`/${newest.id}`), "the new session lists first");
});

test("an answer streams on while an item shows, and its session's view shows it still streaming", async (t) => {
  const { app, release } = await serve(t);
  const page = await open(app, `contexts/${CONTEXT}/chat`, "app-chat", t);
  const message = "Which tapes are new?";
  await send(page, SESSIONS_VIEW, message);
  await mounted(page, "app-session");
  const path: string = await page.evaluate("location.pathname");
  const session = path.slice(path.lastIndexOf("/") + 1);
  await threadShows(page, `items[1]?.textContent.includes(${JSON.stringify(opening)})`);

  await go(page, app, `contexts/${CONTEXT}/items/${ITEMS.tape1.item.id}`, "app-item");
  await go(page, app, `contexts/${CONTEXT}/chat/${session}`, "app-session");
  await threadShows(page, "items.length === 2");
  const back = await shown(page);
  assert.deepEqual(
    back.map(({ kind, text, busy }) => [kind, text, busy]),
    [
      ["user", message, false],
      ["assistant", opening, true],
    ],
  );
  assert.equal(await text(page, "main > app-session .session-status"), "Answering…");

  release();
  await until(page, `${composer(SESSION_VIEW)}.busy === false`);
  assert.deepEqual(withoutBodies(await shown(page)), answered(message));
});

test("a message from a session's view streams its answer after the turns, and an error shows its message", async (t) => {
  const { app, release } = await serve(t);
  release();
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.quiet.session.id}`,
    "app-session",
    t,
  );
  const message = "Summarize the tapes.";
  await send(page, SESSION_VIEW, message);
  await until(page, `${composer(SESSION_VIEW)}.busy === false && ${THREAD}.items.length === 5`);
  assert.deepEqual(withoutBodies(await shown(page)), answered(message));

  await send(page, SESSION_VIEW, FAILING_MESSAGE);
  await until(page, `${SESSION_VIEW}.querySelector(".session-problem").textContent !== ""`);
  assert.equal(await text(page, "main > app-session .session-problem"), ANSWER_ERROR.message);
  await queuedShown(page, 1);
  assert.deepEqual(
    (await waiting(page)).map(({ text }) => text),
    [FAILING_MESSAGE],
    "the message waits in the queue, where the service keeps it",
  );
  assert.equal((await shown(page)).length, 5, "nothing of the failed answer was committed");
  assert.equal(await page.evaluate(`${composer(SESSION_VIEW)}.busy`), false);
});

interface Mark {
  text: string;
  href: string;
}

const marks = (page: Page): Promise<Mark[]> =>
  page.evaluate(`[...${THREAD}.shadowRoot.querySelectorAll("li.item.assistant .markdown a")]
    .map((link) => ({ text: link.textContent, href: link.href }))`);

const CITATIONS = `${SESSION_VIEW}?.querySelector("sl-citations")`;

interface Listed {
  handle: string;
  occurrences: { item: string; name: string; href: string; meta: string }[];
}

const listed = (page: Page): Promise<Listed[]> =>
  page.evaluate(`${CITATIONS}.updateComplete.then(() =>
    [...${CITATIONS}.shadowRoot.querySelectorAll("li[data-handle]")].map((entry) => ({
      handle: entry.dataset.handle,
      occurrences: [...entry.querySelectorAll("li.occurrence")].map((occurrence) => ({
        item: occurrence.dataset.item,
        name: occurrence.querySelector("a").textContent,
        href: occurrence.querySelector("a").href,
        meta: occurrence.querySelector(".occurrence-meta").textContent,
      })),
    })))`);

const opener = (dialog: string) =>
  `${SESSION_VIEW}?.querySelector('.chat-actions > [data-action="${dialog.replace("session-", "")}"]')`;

const usable = (dialog: string) =>
  `(${opener(dialog)} !== null && ${opener(dialog)}?.ariaDisabled !== "true")`;

const DIALOG = (dialog: string) => `${SESSION_VIEW}?.querySelector("dialog#${dialog}")`;

const named = (page: Page, count: number): Promise<unknown> =>
  until(
    page,
    `${CITATIONS}?.shadowRoot && ${usable("session-citations")} &&
      Object.keys(${CITATIONS}.names).length === ${count}`,
  );

interface Opened {
  open: boolean;
  modal: boolean;
  focus: string;
  label: string | null;
  hint: string;
}

const FOCUS = (dialog: string): string => `(() => {
  const active = document.activeElement;
  const field = active?.shadowRoot?.activeElement;
  if (active === ${DIALOG(dialog)}.querySelector(".dialog-header h2")) return "heading";
  if (field?.matches("input.name")) return "name " + field.closest("li").dataset.seq;
  return active?.localName ?? "";
})()`;

async function openDialog(page: Page, dialog: string, focus = "heading"): Promise<Opened> {
  await until(page, usable(dialog));
  await page.evaluate(`(() => {
    const dialog = ${DIALOG(dialog)};
    window.dialogToggled = false;
    dialog.addEventListener("toggle", function opened(event) {
      if (event.newState !== "open") return;
      window.dialogToggled = true;
      dialog.removeEventListener("toggle", opened);
    });
  })()`);
  await clickAt(page, opener(dialog));
  await until(page, `${DIALOG(dialog)}.open && window.dialogToggled`);
  await until(page, `${FOCUS(dialog)} === ${JSON.stringify(focus)}`);
  return page.evaluate(`(() => {
    const dialog = ${DIALOG(dialog)};
    const button = ${opener(dialog)};
    return {
      open: dialog.open,
      modal: dialog.matches(":modal"),
      focus: ${FOCUS(dialog)},
      label: button.getAttribute("aria-label"),
      hint: document.getElementById(button.getAttribute("interestfor")).textContent,
    };
  })()`);
}

const opened = (label: string, focus = "heading"): Opened => ({
  open: true,
  modal: true,
  focus,
  label,
  hint: label,
});

const NAMES: Record<string, string> = Object.fromEntries(
  Object.values(ITEMS).map(({ item }) => [item.id, item.name]),
);

const expected = (app: Served, citations: typeof ANSWER_CITATIONS): Listed[] =>
  citations.map(({ handle, occurrences }) => ({
    handle,
    occurrences: occurrences.map(({ item_id, source, span }) => ({
      item: item_id,
      name: NAMES[item_id],
      href: `${app.origin}${app.base}contexts/${CONTEXT}/items/${item_id}`,
      meta: `${source}, bytes ${span.start}–${span.end}`,
    })),
  }));

test("a streamed answer cites items in the selected context: its [hN] links and its citations point at them", async (t) => {
  const { app, release } = await serve(t);
  const page = await open(app, `contexts/${CONTEXT}/chat`, "app-chat", t);
  await send(page, SESSIONS_VIEW, "Where do the tapes come from?");
  await mounted(page, "app-session");
  release();
  await until(page, `${composer(SESSION_VIEW)}.busy === false`);
  const item = (id: string) => `${app.origin}${app.base}contexts/${CONTEXT}/items/${id}`;
  const cited = [ITEMS.tape2.item.id, ITEMS.tape1.item.id];
  for (const id of cited) {
    assert.ok(
      Object.values(ITEMS).some(
        ({ item, contexts }) => item.id === id && contexts.includes(CONTEXT),
      ),
      "each cited item is in the session's context",
    );
  }
  const live = await marks(page);
  assert.deepEqual(live, [
    { text: "h3", href: item(cited[0]) },
    { text: "h4", href: item(cited[1]) },
  ]);
  const last = (await shown(page)).at(-1);
  assert.equal(last?.text, closing, "a linked mark reads as written");
  await named(page, 2);
  assert.deepEqual(await openDialog(page, "session-citations"), opened("Citations"));
  assert.deepEqual(await listed(page), expected(app, ANSWER_CITATIONS));

  await reload(page);
  await mounted(page, "app-session");
  await threadShows(page, "items.length === 5");
  assert.deepEqual(await marks(page), live, "read back");
  await named(page, 2);
  assert.deepEqual(await openDialog(page, "session-citations"), opened("Citations"));
  assert.deepEqual(await listed(page), expected(app, ANSWER_CITATIONS), "read back");
  await press(page, "Escape");
  await until(page, `!${DIALOG("session-citations")}.open`);

  await clickAt(page, `${THREAD}.shadowRoot.querySelector("li.item.assistant .markdown a")`);
  await mounted(page, "app-item");
  assert.equal(
    await page.evaluate("location.pathname"),
    `${app.base}contexts/${CONTEXT}/items/${cited[0]}`,
  );
});

test("a stored session's citations show from its turns, each mark linked", async (t) => {
  const { app } = await serve(t);
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`,
    "app-session",
    t,
  );
  await threadShows(page, "items.length === 7");
  const item = (id: string) => `${app.origin}${app.base}contexts/${CONTEXT}/items/${id}`;
  assert.deepEqual(await marks(page), [
    { text: "h1", href: item(ITEMS.tape1.item.id) },
    { text: "h2", href: item(ITEMS.tape2.item.id) },
  ]);
  await named(page, 2);
  assert.deepEqual(await openDialog(page, "session-citations"), opened("Citations"));
  assert.deepEqual(await listed(page), expected(app, TAPE_CITATIONS));
  assert.equal(
    await page.evaluate(`${DIALOG("session-citations")}.querySelector(".placeholder") !== null`),
    true,
    "the lineage placeholder follows the citations",
  );

  await clickAt(
    page,
    `${CITATIONS}.shadowRoot.querySelector('li[data-handle="h2"] li.occurrence a')`,
  );
  await mounted(page, "app-item");
  assert.equal(
    await page.evaluate("location.pathname"),
    `${app.base}contexts/${CONTEXT}/items/${TAPE_CITATIONS[1].occurrences[0].item_id}`,
  );
  assert.equal(
    await page.evaluate(`document.querySelector("dialog:modal")`),
    null,
    "following a link closes the dialog",
  );
});

test("a session that cites nothing shows no citations", async (t) => {
  const { app } = await serve(t);
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.quiet.session.id}`,
    "app-session",
    t,
  );
  await until(page, `${composer(SESSION_VIEW)} && !${composer(SESSION_VIEW)}.disabled`);
  assert.deepEqual(
    await page.evaluate(`({
      citations: ${usable("session-citations")},
      answers: ${usable("session-answers")},
    })`),
    { citations: false, answers: false },
    "neither Citations nor Answers can be used while there is nothing to list",
  );
});

async function draft(page: Page, message: string, view = SESSION_VIEW): Promise<void> {
  const element = composer(view);
  await page.evaluate(`${element}.updateComplete.then(() =>
    ${element}.shadowRoot.querySelector("textarea").focus())`);
  await page.cdp("Input.insertText", { text: message });
  await until(page, `${element}.value === ${JSON.stringify(message)}`);
}

const composing = (page: Page, init: string, keyCode?: number): Promise<boolean> =>
  page.evaluate(`(() => {
    const field = ${composer(SESSION_VIEW)}.shadowRoot.querySelector("textarea");
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      code: "Enter",
      bubbles: true,
      composed: true,
      cancelable: true,
      ${init}
    });
    ${keyCode === undefined ? "" : `Object.defineProperty(event, "keyCode", { value: ${keyCode} });`}
    return field.dispatchEvent(event);
  })()`);

test("in either composer, Enter sends and Shift+Enter adds a newline, and a key an input method composes does neither", async (t) => {
  const { app, release } = await serve(t);
  release();
  const page = await open(app, `contexts/${CONTEXT}/chat`, "app-chat", t);
  const first = "What was added to psyops?";
  await until(page, `${composer(SESSIONS_VIEW)} && !${composer(SESSIONS_VIEW)}.disabled`);
  await draft(page, first, SESSIONS_VIEW);
  await press(page, "Enter");
  await mounted(page, "app-session");
  await until(page, `${composer(SESSION_VIEW)}.busy === false && ${THREAD}.items.length === 5`);
  assert.deepEqual(withoutBodies(await shown(page)), answered(first));

  await draft(page, "Line one");
  await press(page, "Shift+Enter");
  await page.cdp("Input.insertText", { text: "line two" });
  await until(page, `${composer(SESSION_VIEW)}.value === "Line one\\nline two"`);
  assert.equal(await page.evaluate(`${THREAD}.items.length`), 5, "Shift+Enter sent nothing");

  assert.equal(await composing(page, "isComposing: true"), true, "composing passes Enter on");
  assert.equal(await composing(page, "", 229), true, "keyCode 229 passes Enter on");
  assert.equal(await page.evaluate(`${composer(SESSION_VIEW)}.value`), "Line one\nline two");
  assert.equal(await page.evaluate(`${THREAD}.items.length`), 5, "composing sent nothing");

  await press(page, "Enter");
  await until(page, `${composer(SESSION_VIEW)}.busy === false && ${THREAD}.items.length === 10`);
  assert.equal(await page.evaluate(`${composer(SESSION_VIEW)}.value`), "");
  assert.deepEqual(said(withoutBodies(await shown(page))).slice(5, 7), [
    ["user", "Line oneline two"],
    ["assistant", opening],
  ]);
  assert.equal(
    await page.evaluate(`${THREAD}.shadowRoot.querySelectorAll("li.user")[1]
      .querySelector(".markdown").innerText.trim()`),
    "Line one\nline two",
    "the message keeps its line break",
  );
});

const WORK = SESSION_VIEW;
const FRAME = `${THREAD}.shadowRoot.querySelector(".frame")`;

interface Layout {
  parts: string[];
  headings: number;
  mainScrolls: boolean;
  mainScrollTop: number;
  workFills: boolean;
  composerAtFoot: boolean;
  toolbarAboveThread: boolean;
  threadScrolls: boolean;
}

const layout = (page: Page): Promise<Layout> =>
  page.evaluate(`(() => {
    const main = document.querySelector("main");
    const work = ${WORK};
    const box = (element) => element.getBoundingClientRect();
    const frame = ${FRAME};
    const style = getComputedStyle(main);
    const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    return {
      parts: [...work.children]
        .filter((part) => !part.hidden && part.localName !== "dialog")
        .map((part) => part.classList[0] ?? part.localName),
      headings: [...work.querySelectorAll("h1, h2, h3")].filter((heading) =>
        heading.checkVisibility()).length,
      mainScrolls: main.scrollHeight > main.clientHeight,
      mainScrollTop: main.scrollTop,
      workFills: Math.abs(box(work).height - (main.clientHeight - padding)) <= 1,
      composerAtFoot:
        Math.abs(box(${composer(SESSION_VIEW)}).bottom - (box(main).bottom - parseFloat(style.paddingBottom))) <= 1,
      toolbarAboveThread:
        box(work.querySelector(".session-toolbar")).bottom <= box(frame).top,
      threadScrolls: frame.scrollHeight > frame.clientHeight,
    };
  })()`);

test("a session's view fills the main pane: the toolbar at the top, the thread scrolling alone, the composer at the foot", async (t) => {
  const { app } = await serve(t);
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.quiet.session.id}`,
    "app-session",
    t,
    { height: 480 },
  );
  await until(page, `${composer(SESSION_VIEW)} && !${composer(SESSION_VIEW)}.disabled`);
  const quiet = await layout(page);
  assert.deepEqual(quiet.parts, [
    "context-tabs",
    "chat-head",
    "session-toolbar",
    "session-thread",
    "session-bar",
    "session-problem",
    "session-composer",
  ]);
  assert.equal(quiet.headings, 1, "its name alone over the thread");
  assert.equal(quiet.mainScrolls, false, "the main pane holds the view without scrolling");
  assert.equal(
    quiet.workFills,
    true,
    "the work column is the main pane's height inside its padding",
  );
  assert.equal(
    quiet.composerAtFoot,
    true,
    "the composer sits at the pane's foot, inside its padding",
  );
  assert.equal(quiet.toolbarAboveThread, true);

  await go(page, app, `contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`, "app-session");
  await threadShows(page, "items.length === 7");
  const stored = await layout(page);
  assert.equal(
    stored.workFills,
    true,
    "the work column is the main pane's height inside its padding",
  );
  assert.equal(
    stored.composerAtFoot,
    true,
    "the composer sits at the pane's foot, inside its padding",
  );
  assert.equal(stored.threadScrolls, true, "the thread scrolls on its own");
  const end: number = await page.evaluate(`${FRAME}.scrollTop`);
  const { x, y }: { x: number; y: number } = await page.evaluate(`(() => {
    const thread = ${THREAD}.getBoundingClientRect();
    const shown = ${FRAME}.getBoundingClientRect();
    const top = Math.max(thread.top, shown.top);
    const bottom = Math.min(thread.bottom, shown.bottom);
    return { x: thread.x + thread.width / 2, y: (top + bottom) / 2 };
  })()`);
  await page.cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: -200 });
  await until(page, `${FRAME}.scrollTop < ${end}`);
  assert.equal(
    await page.evaluate(`document.querySelector("main").scrollTop`),
    0,
    "the wheel over the thread scrolls the thread, not the pane",
  );
});

interface FrameShown {
  fills: boolean;
  spaced: boolean;
  border: number[];
  inner: boolean;
  scrolls: boolean;
  outer: string[];
}

const frameShown = (page: Page): Promise<FrameShown> =>
  page.evaluate(`(() => {
    const box = (element) => element.getBoundingClientRect();
    const main = document.querySelector("main");
    const work = ${WORK};
    const thread = ${THREAD};
    const frame = ${FRAME};
    const style = getComputedStyle(frame);
    const border = ["Top", "Right", "Bottom", "Left"].map((side) =>
      parseFloat(style["border" + side + "Width"]));
    const gap = parseFloat(getComputedStyle(work).rowGap);
    const toolbar = box(work.querySelector(".session-toolbar"));
    const bar = box(work.querySelector(".session-bar"));
    return {
      fills: ["top", "right", "bottom", "left"].every((side) =>
        Math.abs(box(frame)[side] - box(thread)[side]) <= 1),
      spaced: box(thread).top - toolbar.bottom <= gap + 1 && bar.top - box(thread).bottom <= gap + 1 &&
        box(thread).top >= box(main).top && box(thread).bottom <= box(main).bottom,
      border,
      inner: Math.abs(frame.clientHeight - (box(frame).height - border[0] - border[2])) <= 1,
      scrolls: frame.scrollHeight > frame.clientHeight,
      outer: [main, work, thread]
        .filter((part) => part.scrollHeight > part.clientHeight + 1)
        .map((part) => part.localName),
    };
  })()`);

test("the thread is the view's only scroll: its frame fills the space, its border whole and its scrollbar its height, at a session's start and overflowing", async (t) => {
  const { app } = await serve(t);
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.quiet.session.id}`,
    "app-session",
    t,
    { height: 480 },
  );
  await until(page, `${composer(SESSION_VIEW)} && !${composer(SESSION_VIEW)}.disabled`);
  const empty = await frameShown(page);
  assert.equal(empty.fills, true, "at a session's start the frame fills the thread's space");
  assert.equal(empty.spaced, true, "the thread takes the height between the toolbar and the bar");
  assert.ok(
    empty.border.every((width) => width > 0),
    `the frame's border is whole: ${empty.border}`,
  );
  assert.equal(empty.scrolls, false);
  assert.deepEqual(empty.outer, [], "nothing around the thread scrolls");

  await go(page, app, `contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`, "app-session");
  await threadShows(page, "items.length === 7");
  const full = await frameShown(page);
  assert.equal(full.fills, true, "overflowing, the frame still fills the thread's space");
  assert.equal(full.spaced, true);
  assert.ok(
    full.border.every((width) => width > 0),
    "overflowing, the border stays whole",
  );
  assert.equal(full.scrolls, true, "the frame itself scrolls");
  assert.equal(full.inner, true, "the frame's scrollport, and so its scrollbar, spans its height");
  assert.deepEqual(full.outer, [], "nothing around the thread scrolls");
});

const AT_END = `(() => {
  const frame = ${FRAME};
  return frame.scrollHeight - frame.clientHeight - frame.scrollTop <= 2;
})()`;

async function wheel(page: Page, deltaY: number): Promise<void> {
  const { x, y }: { x: number; y: number } = await page.evaluate(`(() => {
    const frame = ${FRAME}.getBoundingClientRect();
    return { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
  })()`);
  await page.cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY });
}

test("sending brings the thread to its end, a streamed answer is followed while the reader is at the end, and a reader scrolled up keeps their place", async (t) => {
  const psyops = `contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`;
  const followed = await serve(t);
  const page = await open(followed.app, psyops, "app-session", t, { height: 480 });
  await threadShows(page, "items.length === 7");
  await until(page, AT_END);
  const end: number = await page.evaluate(`${FRAME}.scrollTop`);
  await wheel(page, -200);
  await until(page, `${FRAME}.scrollTop < ${end}`);
  await send(page, SESSION_VIEW, "Follow the answer.");
  await threadShows(page, "items.length === 9");
  await until(page, AT_END);
  followed.release();
  await until(page, `${composer(SESSION_VIEW)}.busy === false`);
  await threadShows(page, "items.length === 12");
  assert.equal(await page.evaluate(AT_END), true, "the answer is followed to its end");

  const kept = await serve(t);
  const scrolled = await open(kept.app, psyops, "app-session", t, { height: 480 });
  await threadShows(scrolled, "items.length === 7");
  await send(scrolled, SESSION_VIEW, "Keep my place.");
  await threadShows(scrolled, "items.length === 9");
  await until(scrolled, AT_END);
  const top: number = await scrolled.evaluate(`${FRAME}.scrollTop`);
  await wheel(scrolled, -200);
  await until(scrolled, `${FRAME}.scrollTop < ${top}`);
  const place: number = await scrolled.evaluate(`${FRAME}.scrollTop`);
  kept.release();
  await until(scrolled, `${composer(SESSION_VIEW)}.busy === false`);
  await threadShows(scrolled, "items.length === 12");
  assert.equal(
    await scrolled.evaluate(`${FRAME}.scrollTop`),
    place,
    "a reader scrolled up keeps their place as the answer streams on",
  );
  assert.equal(await scrolled.evaluate(AT_END), false);
});

const ASKING_TEXT = "The answer waits for your decisions.";

interface Foot {
  gap: number;
  barGap: number;
  endedBetween: boolean;
  bound: number;
  bar: number;
  line: number;
  threadReachesFoot: boolean;
  usageAtEnd: boolean;
  usageEmpty: boolean;
}

const foot = (page: Page): Promise<Foot> =>
  page.evaluate(`(() => {
    const work = ${WORK};
    const box = (element) => element.getBoundingClientRect();
    const thread = ${THREAD};
    const frame = ${FRAME};
    const bar = work.querySelector(".session-bar");
    const status = bar.querySelector(".session-status");
    const usage = bar.querySelector(".session-usage");
    const probe = (style) => {
      const element = document.createElement("div");
      element.style.cssText = style;
      bar.append(element);
      const size = box(element);
      element.remove();
      return size;
    };
    const line = probe("block-size: 1lh").height;
    const space = probe("inline-size: var(--space-2xs)").width;
    const decisions = thread.querySelector(".session-decisions");
    const last = decisions.hidden ? frame.querySelector("ol, .empty-thread") : decisions;
    return {
      gap: box(${composer(SESSION_VIEW)}).top - box(thread).bottom,
      barGap: box(bar).top - box(thread).bottom,
      endedBetween: (() => {
        const ended = work.querySelector(".agent-ended");
        return ended.hidden || (box(ended).top >= box(bar).bottom &&
          box(ended).bottom <= box(${composer(SESSION_VIEW)}).top);
      })(),
      bound: line + space + 0.5,
      bar: box(bar).height,
      line,
      threadReachesFoot:
        Math.abs(box(frame).top - box(thread).top) <= 1 &&
        Math.abs(box(frame).bottom - box(thread).bottom) <= 1 &&
        box(last).bottom <= box(frame).bottom + 1,
      usageAtEnd:
        Math.abs(box(usage).right - box(bar).right) <= 1 && box(usage).left >= box(status).right,
      usageEmpty: usage.textContent === "",
    };
  })()`);

test("under the thread only the one-line status bar, the usage slot at its end, whatever the answer's state", async (t) => {
  const { app, release } = await serve(t);
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.quiet.session.id}`,
    "app-session",
    t,
  );
  await until(page, `${composer(SESSION_VIEW)} && !${composer(SESSION_VIEW)}.disabled`);
  const idle = await foot(page);
  assert.equal(idle.threadReachesFoot, true, "the thread's frame fills the space left it");
  assert.ok(idle.gap <= idle.bound, `${idle.gap}px under the thread, at most ${idle.bound}px`);
  assert.ok(idle.gap >= idle.bar, "the bar sits between the thread and the composer");
  assert.ok(Math.abs(idle.bar - idle.line) <= 0.5, "the bar is one line tall");
  assert.equal(idle.usageAtEnd, true, "the usage slot sits at the bar's inline end");
  assert.equal(idle.usageEmpty, true, "the usage slot is empty");

  await send(page, SESSION_VIEW, ASKING_MESSAGE);
  await until(
    page,
    `${SESSION_VIEW}.querySelector(".session-status").textContent === "Answering…"`,
  );
  const answering = await foot(page);
  assert.equal(answering.bar, idle.bar, "answering, the bar keeps its height");
  assert.equal(answering.gap, idle.gap);

  release();
  await asking(page, 1);
  await until(
    page,
    `${SESSION_VIEW}.querySelector(".session-status").textContent === ${JSON.stringify(ASKING_TEXT)}`,
  );
  await until(page, AT_END);
  const waiting = await foot(page);
  assert.equal(waiting.bar, idle.bar, "with decisions waiting, the bar keeps its height");
  assert.equal(waiting.gap, idle.gap);
  assert.equal(waiting.threadReachesFoot, true, "the decisions sit inside the frame");

  await go(page, app, `contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`, "app-session");
  await threadShows(page, "items.length === 7");
  const stored = await foot(page);
  assert.ok(stored.gap <= stored.bound, "with content, the same spacing under the thread");
  assert.equal(stored.bar, idle.bar);

  await go(page, app, DELEGATED, "app-session");
  await send(page, SESSION_VIEW, DELEGATING_MESSAGE);
  await until(page, `${composer(SESSION_VIEW)}.busy === false`);
  await agentShows(page, DELEGATE.id, "finished");
  await pick(page, DELEGATE.id);
  await until(page, `!${SESSION_VIEW}.querySelector(".agent-ended").hidden`);
  const ended = await foot(page);
  assert.equal(
    ended.barGap,
    idle.barGap,
    "an ended sub-agent shown, the bar stays under the thread",
  );
  assert.equal(ended.bar, idle.bar);
  assert.equal(ended.endedBetween, true, "the ended note sits under the bar, above the composer");
});

test("at 390px, a long status is cut to the bar's one line", async (t) => {
  const { app } = await serve(t);
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.quiet.session.id}`,
    "app-session",
    t,
    { width: 390, height: 720 },
  );
  await until(page, `${composer(SESSION_VIEW)} && !${composer(SESSION_VIEW)}.disabled`);
  const before = await foot(page);
  await page.evaluate(
    `${SESSION_VIEW}.querySelector(".session-status").textContent = ${JSON.stringify(
      `${ASKING_TEXT} ${ASKING_TEXT}`,
    )}`,
  );
  const after = await foot(page);
  assert.ok(Math.abs(after.bar - after.line) <= 0.5, "the bar stays one line tall");
  assert.equal(after.bar, before.bar);
  assert.equal(
    await page.evaluate(`(() => {
      const status = ${SESSION_VIEW}.querySelector(".session-status");
      return status.scrollWidth > status.clientWidth;
    })()`),
    true,
    "the text is cut, not wrapped",
  );
});

test("a session with citations and answers to save fits the main pane at 1280×720: nothing follows the work column", async (t) => {
  const { app } = await serve(t);
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`,
    "app-session",
    t,
  );
  await threadShows(page, "items.length === 7");
  await named(page, 2);
  await until(page, usable("session-answers"));
  const psyops = await layout(page);
  assert.deepEqual(
    await page.evaluate(`(() => {
      const children = [...${SESSION_VIEW}.children];
      const after = children.slice(children.indexOf(${composer(SESSION_VIEW)}) + 1);
      return after.map((child) => child.localName + (child.open ? " open" : ""));
    })()`),
    ["dialog", "dialog"],
    "after the composer, only the two dialogs, closed",
  );
  assert.equal(psyops.mainScrolls, false, "the main pane doesn't scroll");
  assert.equal(
    psyops.workFills,
    true,
    "the work column is the main pane's height inside its padding",
  );
  assert.equal(
    psyops.composerAtFoot,
    true,
    "the composer sits at the pane's foot, inside its padding",
  );
  assert.deepEqual(
    await page.evaluate(`[...${SESSION_VIEW}.querySelectorAll(".chat-actions > button")]
      .filter((button) => button.checkVisibility())
      .map((button) => button.getAttribute("aria-label"))`),
    ["Citations", "Answers", "Rename", "Delete"],
    "the actions in order",
  );
});

test("at 390px, no part of a session's view scrolls sideways", async (t) => {
  const { app } = await serve(t);
  for (const path of [
    `contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`,
    `contexts/${CHATS.asking.session.context_id}/chat/${CHATS.asking.session.id}`,
  ]) {
    const page = await open(app, path, "app-session", t, { width: 390, height: 720 });
    await until(page, `${composer(SESSION_VIEW)} && !${composer(SESSION_VIEW)}.disabled`);
    await agents(page);
    const wide: string[] = await page.evaluate(`(() => {
      const main = document.querySelector("main").getBoundingClientRect();
      const parts = [...${SESSION_VIEW}.querySelectorAll(
        ".session-work > *, .session-thread > *, .session-toolbar > *, .session-toolbar-start *, .chat-head > *, .chat-actions > *",
      )];
      return parts
        .filter((part) => {
          if (!part.checkVisibility()) return false;
          const box = part.getBoundingClientRect();
          const outside = box.left < main.left - 0.5 || box.right > main.right + 0.5;
          return outside || (part.localName !== "sl-composer" && part.scrollWidth > part.clientWidth + 1);
        })
        .map((part) => part.className || part.localName);
    })()`);
    assert.deepEqual(wide, [], `${path}: every part within the main pane`);
    assert.equal(
      await page.evaluate(`(() => {
        const main = document.querySelector("main");
        return main.scrollWidth <= main.clientWidth &&
          document.documentElement.scrollWidth <= innerWidth;
      })()`),
      true,
      `${path}: nothing scrolls sideways`,
    );
  }

  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`,
    "app-session",
    t,
    { width: 390, height: 720 },
  );
  await named(page, 2);
  for (const [dialog, focus] of [
    ["session-citations", "heading"],
    ["session-answers", "name 3"],
  ]) {
    await openDialog(page, dialog, focus);
    const wide: string[] = await page.evaluate(`(() => {
      const dialog = ${DIALOG(dialog)};
      const box = dialog.getBoundingClientRect();
      const parts = [dialog, ...dialog.querySelectorAll("*")];
      for (const host of dialog.querySelectorAll("sl-citations, sl-answer-saves")) {
        parts.push(...host.shadowRoot.querySelectorAll("*"));
      }
      return parts
        .filter((part) => {
          if (!part.checkVisibility() || part.localName === "svg" || part.closest?.("svg")) return false;
          const at = part.getBoundingClientRect();
          return at.left < Math.max(box.left, 0) - 0.5 || at.right > Math.min(box.right, innerWidth) + 0.5 ||
            part.scrollWidth > part.clientWidth + 1;
        })
        .map((part) => part.className || part.localName);
    })()`);
    assert.deepEqual(wide, [], `${dialog}: every part within the dialog, inside the viewport`);
    await press(page, "Escape");
    await until(page, `!${DIALOG(dialog)}.open`);
  }
});

test("in either composer, at 1280px and at 390px, the focused field's outline shows whole", async (t) => {
  const { app } = await serve(t);
  for (const [path, tag, view] of [
    [`contexts/${CONTEXT}/chat`, "app-chat", SESSIONS_VIEW],
    [`contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`, "app-session", SESSION_VIEW],
  ]) {
    for (const narrow of [false, true]) {
      const at = `${path} at ${narrow ? "390px" : "1280px"}`;
      const page = await open(app, path, tag, t, narrow ? { width: 390, height: 720 } : {});
      await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
      const element = composer(view);
      await until(page, `${element} && !${element}.disabled`);
      await page.evaluate(`${element}.updateComplete.then(() =>
        ${element}.shadowRoot.querySelector("textarea").focus())`);
      await page.evaluate(`${element}.scrollIntoView({ block: "nearest" })`);
      const shown: { outline: string; clipped: string[] } = await page.evaluate(`(() => {
        const field = ${element}.shadowRoot.querySelector("textarea");
        const style = getComputedStyle(field);
        const reach = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        const at = field.getBoundingClientRect();
        const ring = {
          left: at.left - reach,
          top: at.top - reach,
          right: at.right + reach,
          bottom: at.bottom + reach,
        };
        const visible = (box) => {
          const rect = box.getBoundingClientRect();
          const left = rect.left + box.clientLeft;
          const top = rect.top + box.clientTop;
          return { left, top, right: left + box.clientWidth, bottom: top + box.clientHeight };
        };
        const boxes = { composer: visible(${element}), main: visible(document.querySelector("main")) };
        return {
          outline: field.matches(":focus-visible") ? style.outlineStyle : "none",
          clipped: Object.entries(boxes)
            .filter(([, box]) => ring.left < box.left - 0.5 || ring.top < box.top - 0.5 ||
              ring.right > box.right + 0.5 || ring.bottom > box.bottom + 0.5)
            .map(([name]) => name),
        };
      })()`);
      assert.equal(shown.outline, "solid", `${at}: the focused field shows its outline`);
      assert.deepEqual(shown.clipped, [], `${at}: the outline lies inside the visible box`);
    }
  }
});

interface Waiting {
  text: string;
  interrupt: boolean;
  id: boolean;
}

const waiting = (page: Page): Promise<Waiting[]> =>
  page.evaluate(`[...${SESSION_VIEW}.querySelectorAll(".session-queued li")].map((entry) => ({
    text: entry.querySelector(".queued-text").textContent,
    interrupt: entry.querySelector(".queued-interrupt") !== null,
    id: entry.dataset.id !== undefined,
  }))`);

const queuedShown = (page: Page, count: number): Promise<unknown> =>
  until(
    page,
    `${SESSION_VIEW}.querySelectorAll(".session-queued li").length === ${count} &&
      ${SESSION_VIEW}.querySelector(".session-queued").hidden === ${count === 0}`,
  );

async function serverQueues(
  page: Page,
  session: string,
  count: number,
  context = CONTEXT,
): Promise<void> {
  const read = `fetch("${API}contexts/${context}/sessions/${session}")
    .then((response) => response.json())
    .then((body) => body.queued.length)`;
  for (let tries = 0; tries < 400; tries++) {
    if ((await page.evaluate(read)) === count) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`the session never held ${count} queued messages`);
}

test("messages sent while an answer streams show as queued, then take their place as the stream announces them", async (t) => {
  const { app, release } = await serve(t);
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.quiet.session.id}`,
    "app-session",
    t,
  );
  assert.equal(await page.evaluate(`${composer(SESSION_VIEW)}.placeholder`), "Ask a follow-up");
  const message = "What came in this week?";
  await send(page, SESSION_VIEW, message);
  await threadShows(page, `items[1]?.textContent.includes(${JSON.stringify(opening)})`);
  const interruptKeys = await interruptKey(page);
  assert.equal(
    await page.evaluate(`${composer(SESSION_VIEW)}.placeholder`),
    `Enter queues · ${interruptKeys === "Meta+Enter" ? "⌘" : "Ctrl"}+Enter interrupts`,
    "the placeholder names the keys while the answer streams",
  );
  assert.deepEqual(
    await page.evaluate(
      `[...${WORK}.querySelectorAll("button")].filter((button) => !button.closest(".chat-head") && button.checkVisibility()).map((button) => button.textContent.trim())`,
    ),
    [],
    "no buttons beside the composer: its keys queue and interrupt",
  );

  const plain = "Then list the transcripts.";
  await draft(page, plain);
  await press(page, "Enter");
  await queuedShown(page, 1);
  const interrupting = "Only the tapes, please.";
  await draft(page, interrupting);
  await press(page, interruptKeys);
  await queuedShown(page, 2);
  assert.deepEqual(await waiting(page), [
    { text: plain, interrupt: false, id: false },
    { text: interrupting, interrupt: true, id: false },
  ]);
  assert.equal(
    await page.evaluate(
      `(() => {
        let next = ${SESSION_VIEW}.querySelector(".session-queued").nextElementSibling;
        while (next.hidden) next = next.nextElementSibling;
        return next === ${composer(SESSION_VIEW)};
      })()`,
    ),
    true,
    "the queued strip sits directly above the composer",
  );
  assert.equal(await page.evaluate(`${composer(SESSION_VIEW)}.value`), "");
  assert.equal(await page.evaluate(`${composer(SESSION_VIEW)}.busy`), true, "still answering");
  assert.equal(await text(page, "main > app-session .session-problem"), "");

  release();
  await until(page, `${composer(SESSION_VIEW)}.busy === false`);
  await queuedShown(page, 0);
  const thread = [
    ["user", message],
    ["assistant", opening],
    ["verbose", ""],
    ["verbose", ""],
    ["user", interrupting],
    ["assistant", closing],
    ["user", plain],
    ["assistant", QUEUED_ANSWER],
  ];
  assert.deepEqual(said(withoutBodies(await shown(page))), thread);
  assert.equal(
    await page.evaluate(`${composer(SESSION_VIEW)}.placeholder`),
    "Ask a follow-up",
    "the placeholder drops the keys once the answer ends",
  );

  await reload(page);
  await mounted(page, "app-session");
  await threadShows(page, "items.length === 8");
  assert.deepEqual(said(withoutBodies(await shown(page))), thread, "read back");
  await queuedShown(page, 0);
});

test("the stop control cancels the answer: the thread keeps what was committed and its messages show as queued", async (t) => {
  const { app, release } = await serve(t);
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.quiet.session.id}`,
    "app-session",
    t,
  );
  const message = "Which tape is older?";
  await send(page, SESSION_VIEW, message);
  await threadShows(page, `items[1]?.textContent.includes(${JSON.stringify(opening)})`);
  const plain = "And who recorded it?";
  await draft(page, plain);
  await press(page, "Enter");
  await queuedShown(page, 1);

  await clickAt(page, `${composer(SESSION_VIEW)}.shadowRoot.querySelector("button.action")`);
  await until(page, `${composer(SESSION_VIEW)}.busy === false`);
  assert.equal(
    await text(page, "main > app-session .session-status"),
    "The answer stopped before it ended.",
  );
  assert.deepEqual(await shown(page), [], "nothing was committed");
  assert.deepEqual(
    (await waiting(page)).map(({ text, interrupt }) => ({ text, interrupt })),
    [
      { text: message, interrupt: false },
      { text: plain, interrupt: false },
    ],
  );

  await serverQueues(page, CHATS.quiet.session.id, 2);
  await reload(page);
  await mounted(page, "app-session");
  await queuedShown(page, 2);
  assert.deepEqual(
    (await waiting(page)).map(({ text, interrupt, id }) => ({ text, interrupt, id })),
    [
      { text: message, interrupt: false, id: true },
      { text: plain, interrupt: false, id: true },
    ],
    "read back",
  );

  release();
  const again = "Start over, then.";
  await send(page, SESSION_VIEW, again);
  await until(page, `${composer(SESSION_VIEW)}.busy === false && ${THREAD}.items.length === 7`);
  await queuedShown(page, 0);
  assert.deepEqual(said(withoutBodies(await shown(page))).slice(0, 4), [
    ["user", message],
    ["user", plain],
    ["user", again],
    ["assistant", opening],
  ]);
});

test("a read that comes before the stopped answer gave its messages back takes none of them away", async (t) => {
  let isStale = false;
  let staleReads = 0;
  const { session, turns } = CHATS.quiet;
  const app = await serveBuild({
    fixture: {
      answerHold: new Promise(() => {}),
      meeting: (route, id) => {
        if (!isStale || route !== "read" || id !== session.id) return undefined;
        staleReads += 1;
        return {
          status: 200,
          body: { ...session, turns, queued: [], pending: [], children: [] },
        };
      },
    },
  });
  t.after(() => app.stop());
  const page = await open(app, `contexts/${CONTEXT}/chat/${session.id}`, "app-session", t);
  const message = "Which tape is older?";
  await send(page, SESSION_VIEW, message);
  await threadShows(page, `items[1]?.textContent.includes(${JSON.stringify(opening)})`);
  await page.evaluate(`(() => {
    globalThis.fewest = Infinity;
    const strip = ${SESSION_VIEW}.querySelector(".session-queued");
    const count = () => (globalThis.fewest = Math.min(globalThis.fewest, strip.querySelectorAll("li").length));
    new MutationObserver(count).observe(strip, { childList: true, subtree: true });
  })()`);
  isStale = true;
  await clickAt(page, `${composer(SESSION_VIEW)}.shadowRoot.querySelector("button.action")`);
  await queuedShown(page, 1);
  while (staleReads < 2) await new Promise((resolve) => setTimeout(resolve, 5));
  isStale = false;
  await until(
    page,
    `${SESSION_VIEW}.querySelector(".session-queued li")?.dataset.id !== undefined`,
  );
  assert.deepEqual(await waiting(page), [{ text: message, interrupt: false, id: true }]);
  assert.equal(await page.evaluate("globalThis.fewest"), 1, "it stood there throughout");
});

test("Settings opened by S over a running answer and closed by Escape leaves the answer running", async (t) => {
  const { app } = await serve(t);
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.quiet.session.id}`,
    "app-session",
    t,
  );
  await send(page, SESSION_VIEW, "How long is each tape?");
  await threadShows(page, `items[1]?.textContent.includes(${JSON.stringify(opening)})`);
  await page.evaluate(`${SESSION_VIEW}.querySelector("a").focus()`);
  await press(page, "s");
  await until(page, `document.querySelector("#settings").matches(":modal")`);
  await press(page, "ArrowRight");
  assert.equal(
    await page.evaluate(`document.documentElement.getAttribute("data-layout")`),
    "places",
  );
  await press(page, "Escape");
  await until(page, `!document.querySelector("#settings").open`);
  await page.evaluate("localStorage.removeItem('mikoshi.layout')");
  assert.equal(await page.evaluate(`${composer(SESSION_VIEW)}.busy`), true, "still answering");
  assert.equal(await text(page, "main > app-session .session-status"), "Answering…");
});

test("Escape cancels a streaming answer, but not while a modal dialog is open", async (t) => {
  const { app } = await serve(t);
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.quiet.session.id}`,
    "app-session",
    t,
  );
  const message = "How long is each tape?";
  await send(page, SESSION_VIEW, message);
  await threadShows(page, `items[1]?.textContent.includes(${JSON.stringify(opening)})`);

  await page.evaluate(`document.querySelector("#help").showModal()`);
  await until(page, `document.querySelector("#help").matches(":modal")`);
  await press(page, "Escape");
  await until(page, `!document.querySelector("#help").open`);
  assert.equal(await page.evaluate(`${composer(SESSION_VIEW)}.busy`), true, "still answering");
  assert.equal(await text(page, "main > app-session .session-status"), "Answering…");

  await page.evaluate(`${SESSION_VIEW}.querySelector("a").focus()`);
  await press(page, "Escape");
  await until(page, `${composer(SESSION_VIEW)}.busy === false`);
  assert.equal(
    await text(page, "main > app-session .session-status"),
    "The answer stopped before it ended.",
  );
  assert.deepEqual(await waiting(page), [{ text: message, interrupt: false, id: true }]);

  await serverQueues(page, CHATS.quiet.session.id, 1);
  await send(page, SESSION_VIEW, "Once more.");
  await threadShows(page, `items.length === 3`);
  await draft(page, "Never mind.");
  await press(page, "Escape");
  await until(page, `${composer(SESSION_VIEW)}.busy === false`);
  assert.equal(await page.evaluate(`${composer(SESSION_VIEW)}.value`), "Never mind.");
  assert.deepEqual(
    (await waiting(page)).map(({ text }) => text),
    [message, "Once more."],
    "Escape in the composer cancels too",
  );
});

const DECISIONS = `${SESSION_VIEW}?.querySelector("sl-call-decisions")`;

const callEntry = (call: string) =>
  `${DECISIONS}.shadowRoot.querySelector(${JSON.stringify(`li[data-call="${call}"]`)})`;

interface Asked {
  call: string;
  tool: string;
  whose: string;
  args: string;
  waiting: boolean;
}

const asked = (page: Page): Promise<Asked[]> =>
  page.evaluate(`${DECISIONS}.updateComplete.then(() =>
    [...${DECISIONS}.shadowRoot.querySelectorAll("li[data-call]")].map((entry) => ({
      call: entry.dataset.call,
      tool: entry.querySelector(".tool").textContent,
      whose: entry.querySelector(".whose").textContent,
      args: entry.querySelector(".arguments").textContent,
      waiting: entry.hasAttribute("data-waiting"),
    })))`);

const asking = (page: Page, count: number): Promise<unknown> =>
  until(
    page,
    `${DECISIONS}?.shadowRoot && ${DECISIONS}.closest("section").hidden === false &&
      ${DECISIONS}.shadowRoot.querySelectorAll("li[data-call]").length === ${count}`,
  );

async function choose(page: Page, element: string): Promise<void> {
  await page.evaluate(`${DECISIONS}.updateComplete.then(() =>
    (${element}).scrollIntoView({ block: "center" }))`);
  await clickAt(page, element);
}

const sendButton = `${DECISIONS}.shadowRoot.querySelector("button.send")`;

const pretty = (text: string) => JSON.stringify(JSON.parse(text), null, 2);

interface Progress {
  progress: string | null;
  elsewhere: { text: string; href: string } | null;
  sendable: boolean | null;
}

const progress = (page: Page): Promise<Progress> =>
  page.evaluate(`${DECISIONS}.updateComplete.then(() => {
    const root = ${DECISIONS}.shadowRoot;
    const link = root.querySelector("a.elsewhere");
    const send = root.querySelector("button.send");
    return {
      progress: root.querySelector(".progress")?.textContent ?? null,
      elsewhere: link && { text: link.textContent.trim(), href: link.href },
      sendable: send ? !send.disabled : null,
    };
  })`);

const placedInFrame = (page: Page): Promise<boolean> =>
  page.evaluate(`(() => {
    const section = ${DECISIONS}.closest("section");
    const slot = section.assignedSlot;
    return section.parentElement === ${THREAD} &&
      slot?.name === "after" &&
      slot.closest(".frame") === ${FRAME} &&
      slot.parentElement.previousElementSibling.matches("ol.thread");
  })()`);

const NOTICES_BUTTON = `document.querySelector("body > header .notices-button")`;

interface NoticesShown {
  label: string | null;
  count: string | null;
  live: string;
  links: { text: string; href: string }[];
  empty: boolean;
}

const noticesShown = (page: Page): Promise<NoticesShown> =>
  page.evaluate(`(() => {
    const count = ${NOTICES_BUTTON}.querySelector(".notices-count");
    return {
      label: ${NOTICES_BUTTON}.getAttribute("aria-label"),
      count: count.hidden ? null : count.textContent,
      live: document.querySelector(".notices-live").textContent,
      links: [...document.querySelectorAll("#notices .notices-list a")].map((link) => ({
        text: link.textContent,
        href: link.href,
      })),
      empty: !document.querySelector("#notices .notices-empty").hidden,
    };
  })()`);

const SWITCH = `${SESSION_VIEW}?.querySelector("select.session-agents")`;

interface Agent {
  agent: string;
  text: string;
  selected: boolean;
}

const UNNAMED_TARGET = String.raw`/ · [0-9a-f]{8}-[0-9a-f]{4}-/`;

async function agents(page: Page): Promise<Agent[]> {
  await until(
    page,
    `${SWITCH} && [...${SWITCH}.options].every((option) => !${UNNAMED_TARGET}.test(option.text))`,
  );
  return page.evaluate(`[...${SWITCH}.options].map((option) => ({
    agent: option.value,
    text: option.text,
    selected: option.selected,
  }))`);
}

const agentShows = (page: Page, agent: string, status: string): Promise<unknown> =>
  until(
    page,
    `[...(${SWITCH}?.options ?? [])].some((option) => option.value === ${JSON.stringify(agent)} &&
      option.text.includes(${JSON.stringify(` · share/psyops · ${status}`)}))`,
  );

async function pick(page: Page, agent: string): Promise<void> {
  await page.evaluate(`${SWITCH}.focus()`);
  const index: number = await page.evaluate(
    `[...${SWITCH}.options].findIndex((option) => option.value === ${JSON.stringify(agent)})`,
  );
  assert.notEqual(index, -1, `the select has an option for ${agent || "the main agent"}`);
  for (let tries = 0; tries < 10; tries++) {
    const at: number = await page.evaluate(`${SWITCH}.selectedIndex`);
    if (at === index) break;
    await press(page, at < index ? "ArrowDown" : "ArrowUp");
  }
  await until(
    page,
    `${SWITCH}.value === ${JSON.stringify(agent)} &&
      (new URLSearchParams(location.search).get("agent") ?? "") === ${JSON.stringify(agent)}`,
  );
}

const SHARE = CONTEXTS.share.id;
const DELEGATED = `contexts/${SHARE}/chat/${CHATS.share.session.id}`;
const [BRIEF_CITED] = DELEGATE_CITATIONS[0].occurrences;

const subThread: [string, string, string | null][] = [
  ["user", DELEGATE.instruction, null],
  ["verbose", "function_call", "search"],
  ["verbose", "function_call_output", "search"],
];

const kinds = (items: Shown[]) =>
  items.map(({ kind, type, name, text }): [string, string, string | null] =>
    kind === "verbose" || kind === "result" ? [kind, type, name] : [kind, text, null],
  );

const MAIN_AGENT_ENTRY: Agent = { agent: "", text: "Main agent", selected: true };

test("the agent select shows a sub-agent's thread live from its events, and a message to it goes with `to`", async (t) => {
  const { app, release } = await serve(t);
  const page = await open(app, DELEGATED, "app-session", t);
  await until(page, `${composer(SESSION_VIEW)} && !${composer(SESSION_VIEW)}.disabled`);
  assert.deepEqual(
    await page.evaluate(`({
      label: ${SWITCH}.labels[0].firstChild.textContent,
      visible: ${SWITCH}.checkVisibility(),
      atStart: ${SWITCH}.closest(".session-toolbar-start") !== null,
    })`),
    { label: "Agent", visible: true, atStart: true },
    "a select labelled Agent at the toolbar's start",
  );
  assert.deepEqual(await agents(page), [MAIN_AGENT_ENTRY], "only the main agent until one starts");
  await send(page, SESSION_VIEW, DELEGATING_MESSAGE);
  await agentShows(page, DELEGATE.id, "running");
  assert.deepEqual(await agents(page), [
    MAIN_AGENT_ENTRY,
    {
      agent: DELEGATE.id,
      text: `${DELEGATE.name} · share/psyops · running`,
      selected: false,
    },
  ]);
  await threadShows(page, "items.length === 4");
  assert.deepEqual(kinds(await shown(page)), [
    ["user", DELEGATING_MESSAGE, null],
    ["assistant", DELEGATING.opening, null],
    ["verbose", "function_call", "start_subagent"],
    ["verbose", "function_call_output", "start_subagent"],
  ]);

  await pick(page, DELEGATE.id);
  await threadShows(page, "items.length === 3");
  assert.deepEqual(kinds(await shown(page)), subThread);
  assert.equal(
    await page.evaluate("new URLSearchParams(location.search).get('agent')"),
    DELEGATE.id,
    "the agent shown is in the query",
  );
  assert.equal(await page.evaluate(`${composer(SESSION_VIEW)}.busy`), true);

  const focus = "Start with the first tape.";
  await draft(page, focus);
  await press(page, "Enter");
  await queuedShown(page, 1);
  assert.deepEqual(
    await page.evaluate(`[...${SESSION_VIEW}.querySelectorAll(".session-queued li")].map((entry) =>
      [entry.querySelector(".queued-text").textContent, entry.querySelector(".queued-to")?.textContent])`),
    [[focus, `To ${DELEGATE.name}`]],
  );
  await serverQueues(page, CHATS.share.session.id, 1, SHARE);

  release();
  await threadShows(page, "items.length === 5");
  assert.deepEqual(kinds(await shown(page)), [
    ...subThread,
    ["user", focus, null],
    ["assistant", "The first tape opens with a numbers station [h1].", null],
  ]);
  await queuedShown(page, 0);
  await agentShows(page, DELEGATE.id, "finished");
  assert.deepEqual(
    await agents(page),
    [
      { ...MAIN_AGENT_ENTRY, selected: false },
      { agent: DELEGATE.id, text: `${DELEGATE.name} · share/psyops · finished`, selected: true },
    ],
    "the status changes in place, the sub-agent still chosen",
  );

  await pick(page, "");
  await threadShows(page, "items.length === 6");
  assert.deepEqual(kinds(await shown(page)).slice(-2), [
    ["result", "result", DELEGATE.name],
    ["assistant", DELEGATING.closing, null],
  ]);
  assert.equal(
    await page.evaluate("new URLSearchParams(location.search).has('agent')"),
    false,
    "the main agent shown leaves the query",
  );
});

test("an ended sub-agent reads from its transcript, links under its target, and takes no message", async (t) => {
  const { app, release } = await serve(t);
  release();
  const page = await open(app, DELEGATED, "app-session", t);
  await send(page, SESSION_VIEW, DELEGATING_MESSAGE);
  await until(page, `${composer(SESSION_VIEW)}.busy === false`);
  await agentShows(page, DELEGATE.id, "finished");
  assert.equal(
    await page.evaluate(`${SESSION_VIEW}.querySelector(".agent-ended").hidden`),
    true,
    "no note while the main agent shows",
  );
  assert.equal(await page.evaluate(`${composer(SESSION_VIEW)}.disabled`), false);

  await page.goto(`${app.origin}${app.base}${DELEGATED}?agent=${DELEGATE.id}`);
  await mounted(page, "app-session");
  await agentShows(page, DELEGATE.id, "finished");
  await threadShows(page, "items.length === 4");
  assert.deepEqual(
    await agents(page),
    [
      { ...MAIN_AGENT_ENTRY, selected: false },
      { agent: DELEGATE.id, text: `${DELEGATE.name} · share/psyops · finished`, selected: true },
    ],
    "the query's agent shows after a reload",
  );
  assert.deepEqual(kinds(await shown(page)), [
    ...subThread,
    ["assistant", "The first tape opens with a numbers station [h1].", null],
  ]);
  const under = (item: string) =>
    `${app.origin}${app.base}contexts/${DELEGATE.target}/items/${item}`;
  assert.deepEqual(await marks(page), [{ text: "h1", href: under(BRIEF_CITED.item_id) }]);
  await named(page, 1);
  assert.deepEqual(await listed(page), [
    {
      handle: "h1",
      occurrences: [
        {
          item: BRIEF_CITED.item_id,
          name: ITEMS.tape1.item.name,
          href: under(BRIEF_CITED.item_id),
          meta: `${BRIEF_CITED.source}, bytes ${BRIEF_CITED.span.start}–${BRIEF_CITED.span.end}`,
        },
      ],
    },
  ]);
  assert.deepEqual(
    await page.evaluate(`(() => {
      const link = ${SESSION_VIEW}.querySelector(".agent-analysis a");
      return { hidden: link.closest("p").hidden, text: link.textContent, href: link.href };
    })()`),
    { hidden: false, text: DELEGATE.name, href: under(DELEGATING.item_id) },
  );
  assert.deepEqual(
    await page.evaluate(`({
      disabled: ${composer(SESSION_VIEW)}.disabled,
      note: ${SESSION_VIEW}.querySelector(".agent-ended").hidden ? "" :
        ${SESSION_VIEW}.querySelector(".agent-ended").textContent,
      answers: !${usable("session-answers")},
    })`),
    {
      disabled: true,
      note: "This sub-agent has ended, so it takes no more messages: switch to the main agent to send one.",
      answers: true,
    },
  );

  await pick(page, "");
  await threadShows(page, "items.length === 6");
  assert.equal(await page.evaluate(`${composer(SESSION_VIEW)}.disabled`), false);
  assert.equal(await page.evaluate(`${SESSION_VIEW}.querySelector(".agent-ended").hidden`), true);
  assert.equal(
    await page.evaluate(`${SESSION_VIEW}.querySelector(".agent-analysis").hidden`),
    true,
  );
  assert.deepEqual(
    (await savable(page)).map(({ seq, text }) => [seq, text]),
    [
      [1, `Turn 1 ${DELEGATING.opening}`],
      [2, `Turn 2 ${DELEGATING.closing}`],
    ],
    "the main agent's answers save, a sub-agent's never",
  );
});

const SAVES = `${SESSION_VIEW}?.querySelector("sl-answer-saves")`;

const answerEntry = (seq: number) =>
  `${SAVES}.shadowRoot.querySelector(${JSON.stringify(`li[data-seq="${seq}"]`)})`;

interface Savable {
  seq: number;
  text: string;
  placeholder: string | null;
  saved: { text: string; href: string } | null;
}

const savable = (page: Page): Promise<Savable[]> =>
  page.evaluate(`${SAVES}.updateComplete.then(() =>
    [...${SAVES}.shadowRoot.querySelectorAll("li[data-seq]")].map((entry) => {
      const link = entry.querySelector(".saved a");
      return {
        seq: Number(entry.dataset.seq),
        text: entry.querySelector(".text").textContent.replace(/\\s+/g, " ").trim(),
        placeholder: entry.querySelector("input.name")?.placeholder ?? null,
        saved: link && { text: link.textContent, href: link.getAttribute("href") },
      };
    }))`);

async function nameAnswer(page: Page, seq: number, name: string): Promise<void> {
  await page.evaluate(`${answerEntry(seq)}.querySelector("input.name").focus()`);
  await page.cdp("Input.insertText", { text: name });
  await until(
    page,
    `${answerEntry(seq)}.querySelector("input.name").value === ${JSON.stringify(name)}`,
  );
}

const savedLink = (seq: number) => `${answerEntry(seq)}?.querySelector(".saved a")`;

interface ResultShown {
  line: string;
  open: boolean;
  href: string | null;
  label: string | null;
  content: string | null;
  strong: string[];
  error: string | null;
}

const results = (page: Page): Promise<ResultShown[]> =>
  page.evaluate(`${THREAD}.updateComplete.then(() =>
    [...${THREAD}.shadowRoot.querySelectorAll("li.result > details")].map((details) => ({
      line: details.querySelector("summary").textContent.replace(/\\s+/g, " ").trim(),
      open: details.open,
      href: details.querySelector(".link a")?.href ?? null,
      label: details.querySelector(".link")?.textContent.trim() ?? null,
      content: details.querySelector(".markdown")?.textContent.trim() ?? null,
      strong: [...details.querySelectorAll(".markdown strong")].map((strong) => strong.textContent),
      error: details.querySelector(".error")?.textContent ?? null,
    })))`);

const resultShows = (page: Page, condition: string): Promise<unknown> =>
  until(
    page,
    `${THREAD}?.shadowRoot && (() => {
      const lines = [...${THREAD}.shadowRoot.querySelectorAll("li.result > details")];
      return ${condition};
    })()`,
  );

test("a stored session's sub-agent results show as collapsed lines, each analysis linked under its target, and a redirected message as the person's Markdown", async (t) => {
  const { app } = await serve(t);
  const context = CHATS.reported.session.context_id;
  const page = await open(
    app,
    `contexts/${context}/chat/${CHATS.reported.session.id}`,
    "app-session",
    t,
  );
  await threadShows(page, "items.length === 10");
  await resultShows(
    page,
    `lines[0]?.querySelector(".link")?.textContent.trim() === ${JSON.stringify(ITEMS.brief.item.name)}`,
  );
  const { brief, sweep } = REPORTED_AGENTS;
  assert.deepEqual(await results(page), [
    {
      line: `Sub-agent ${brief.name} finished`,
      open: false,
      href: `${app.origin}${app.base}contexts/${brief.target}/items/${ITEMS.brief.item.id}`,
      label: ITEMS.brief.item.name,
      content: "The first tape opens with a numbers station.",
      strong: ["numbers station"],
      error: null,
    },
    {
      line: `Sub-agent ${sweep.name} failed`,
      open: false,
      href: null,
      label: null,
      content: null,
      strong: [],
      error: REPORTED.error,
    },
  ]);
  const people = (await shown(page)).filter(({ kind }) => kind === "user");
  assert.equal(people.length, 2, "no result reads as the person's message");
  assert.deepEqual(people[1].strong, ["slowly"], "the person's message renders as Markdown");
  assert.equal(
    await page.evaluate(`${THREAD}.shadowRoot.querySelectorAll("li.user")[1]
      .querySelector(".markdown").innerText.trim()`),
    REPORTED.redirected.replaceAll("**", ""),
    "the redirected message reads as the person's text, its line break kept",
  );
});

test("a sub-agent's result shows live as its line, its analysis linked, and its content once the answer ends", async (t) => {
  let release = () => {};
  const resultHold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const app = await serveBuild({ fixture: { resultHold } });
  t.after(async () => {
    release();
    await app.stop();
  });
  const page = await open(app, DELEGATED, "app-session", t);
  await send(page, SESSION_VIEW, DELEGATING_MESSAGE);
  await resultShows(
    page,
    `lines[0]?.querySelector(".link")?.textContent.trim() === ${JSON.stringify(ITEMS.brief.item.name)}`,
  );
  assert.equal(
    await page.evaluate(`${composer(SESSION_VIEW)}.busy`),
    true,
    "the line shows while the answer streams",
  );
  const href = `${app.origin}${app.base}contexts/${DELEGATE.target}/items/${DELEGATING.item_id}`;
  const [live] = await results(page);
  assert.deepEqual(live, {
    line: `Sub-agent ${DELEGATE.name} finished`,
    open: false,
    href,
    label: ITEMS.brief.item.name,
    content: null,
    strong: [],
    error: null,
  });

  release();
  await until(page, `${composer(SESSION_VIEW)}.busy === false`);
  await resultShows(page, `lines[0]?.querySelector(".markdown") != null`);
  const [read] = await results(page);
  assert.equal(read.content, DELEGATING.brief, "the session's read fills its content");
  assert.equal(read.href, href);
  assert.deepEqual(kinds(await shown(page)).slice(-2), [
    ["result", "result", DELEGATE.name],
    ["assistant", DELEGATING.closing, null],
  ]);
});

test("each answer the main agent commits saves as an analysis, by name or by default, linked to its item view", async (t) => {
  const { app, release } = await serve(t);
  const page = await open(app, `contexts/${CONTEXT}/chat`, "app-chat", t);
  const message = "What was added to psyops?";
  await send(page, SESSIONS_VIEW, message);
  await mounted(page, "app-session");
  await threadShows(page, `items.length === 2`);
  assert.equal(
    await page.evaluate(`!${usable("session-answers")}`),
    true,
    "no answer saves while its turn streams",
  );
  release();
  await until(page, `${composer(SESSION_VIEW)}.busy === false`);
  assert.deepEqual(
    await openDialog(page, "session-answers", "name 1"),
    opened("Answers", "name 1"),
    "the dialog opens on the first unsaved answer's name",
  );
  assert.deepEqual(await savable(page), [
    { seq: 1, text: `Turn 1 ${opening}`, placeholder: "answer-1.md", saved: null },
    { seq: 2, text: `Turn 2 ${closing}`, placeholder: "answer-2.md", saved: null },
  ]);
  assert.ok(ANSWER.closing.join("").includes("**6 November**"), "the answer's Markdown");

  await nameAnswer(page, 1, "history-note.md");
  await press(page, "Enter");
  await until(page, `${SAVES}.shadowRoot && ${savedLink(1)}`);
  await clickAt(page, `${answerEntry(2)}.querySelector("button.save")`);
  await until(page, `${SAVES}.shadowRoot && ${savedLink(2)}`);
  const saved = await savable(page);
  assert.deepEqual(
    saved.map(({ saved }) => saved?.text),
    ["history-note.md", "answer-2.md"],
  );
  for (const { saved: link } of saved) {
    assert.match(link!.href, new RegExp(`^contexts/${CONTEXT}/items/[0-9a-f-]{36}$`));
  }
  assert.equal(await text(page, "main > app-session .session-dialog-problem"), "");
  await press(page, "Escape");
  await until(page, `!${DIALOG("session-answers")}.open`);
  assert.deepEqual(
    await openDialog(page, "session-answers"),
    opened("Answers"),
    "with every answer saved, the dialog opens on its heading",
  );

  await clickAt(page, savedLink(2));
  await mounted(page, "app-item");
  assert.equal(await page.evaluate("location.pathname"), `${app.base}${saved[1].saved!.href}`);
  assert.equal(
    await page.evaluate(`document.querySelector("dialog:modal")`),
    null,
    "following the link closes the dialog",
  );
  const ORIGIN = `document.querySelector("main > app-item sl-analysis-origin")`;
  await until(page, `${ORIGIN}?.shadowRoot?.querySelector('[data-field="turn"]')`);
  const origin: Record<string, string> = await page.evaluate(`Object.fromEntries(
    [...${ORIGIN}.shadowRoot.querySelectorAll(".field")].map((field) =>
      [field.dataset.field, field.querySelector("dd").textContent.replace(/\\s+/g, " ").trim()]))`);
  assert.equal(origin.kind, "Saved answer");
  assert.equal(origin.turn, "2");
  assert.ok(origin.messages.includes(message), "the person's message the answer answered");
  assert.ok(origin.citations.includes("h3") && origin.citations.includes("h4"));
  assert.equal(await text(page, "main > app-item .item-name"), "answer-2.md");
});

test("a stored session's answers to save come from its read, a turn with no answer text left out", async (t) => {
  const { app } = await serve(t);
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`,
    "app-session",
    t,
  );
  assert.deepEqual(
    await openDialog(page, "session-answers", "name 3"),
    opened("Answers", "name 3"),
  );
  assert.deepEqual(await savable(page), [
    {
      seq: 3,
      text: "Turn 3 Both tapes play the same message in a different voice [h1] [h2].",
      placeholder: "answer-3.md",
      saved: null,
    },
  ]);
});

test("a refused save shows its problem, the name given kept", async (t) => {
  const { app } = await serve(t);
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.psyops.session.id}`,
    "app-session",
    t,
  );
  await openDialog(page, "session-answers", "name 3");
  await page.evaluate(`fetch("${API}contexts/${CONTEXT}?confirm=0", { method: "DELETE" })
    .then((response) => response.status)`);
  await nameAnswer(page, 3, "tapes.md");
  await clickAt(page, `${answerEntry(3)}.querySelector("button.save")`);
  const problem = `${DIALOG("session-answers")}.querySelector(".session-dialog-problem")`;
  await until(page, `${problem}.textContent !== ""`);
  assert.equal(await page.evaluate(`${problem}.textContent`), "Not Found");
  assert.equal(
    await page.evaluate(`${problem}.checkVisibility()`),
    true,
    "the refusal shows in the dialog",
  );
  assert.deepEqual(
    await page.evaluate(`${SAVES}.updateComplete.then(() => ({
      name: ${answerEntry(3)}.querySelector("input.name").value,
      saved: ${savedLink(3)} !== null,
      sendable: !${answerEntry(3)}.querySelector("button.save").disabled,
    }))`),
    { name: "tapes.md", saved: false, sendable: true },
  );
});

test("each agent's calls wait at the end of its thread, its choices go into one draft, and Send decisions sends them all", async (t) => {
  const { app, release } = await serve(t);
  const page = await open(
    app,
    `contexts/${CONTEXT}/chat/${CHATS.quiet.session.id}`,
    "app-session",
    t,
  );
  await send(page, SESSION_VIEW, ASKING_MESSAGE);
  const [main, sub] = ASKING.asked;
  const { survey } = ASKING_AGENTS;
  await until(
    page,
    `[...(${SWITCH}?.options ?? [])].some((option) => option.value === ${JSON.stringify(survey.id)})`,
  );
  await pick(page, survey.id);
  await asking(page, 1);
  const subCall: Asked = {
    call: sub.call_id,
    tool: "extract",
    whose: `Sub-agent ${survey.name}, started by ${survey.call_id}`,
    args: pretty(sub.arguments),
    waiting: false,
  };
  assert.deepEqual(
    await asked(page),
    [{ ...subCall, waiting: true }],
    "a paused sub-agent's call waits in its thread while the answer streams",
  );
  assert.equal(
    await page.evaluate(`${DECISIONS}.updateComplete.then(() =>
      ${callEntry(sub.call_id)}.querySelector(".waiting-note").textContent)`),
    "Decidable once the answer stops.",
  );
  assert.deepEqual(await progress(page), { progress: null, elsewhere: null, sendable: null });
  assert.equal(
    await placedInFrame(page),
    true,
    "slotted after the thread's items, inside its frame",
  );
  assert.deepEqual(
    (await agents(page)).map(({ text }) => text),
    ["Main agent", `${survey.name} · share · paused · decision waiting`],
    "the paused sub-agent marked",
  );

  await pick(page, "");
  assert.equal(
    await page.evaluate(`${SESSION_VIEW}.querySelector(".session-decisions").hidden`),
    true,
    "the main agent waits on nothing yet",
  );
  release();
  await asking(page, 1);
  const mainCall: Asked = {
    call: main.call_id,
    tool: "start_subagent",
    whose: "The main agent",
    args: pretty(main.arguments),
    waiting: false,
  };
  assert.deepEqual(await asked(page), [mainCall], "the main agent's call in the main thread");
  assert.equal(await placedInFrame(page), true);
  assert.equal(
    await text(page, "main > app-session .session-status"),
    "The answer waits for your decisions.",
  );
  assert.equal(await page.evaluate(`${composer(SESSION_VIEW)}.busy`), false);
  assert.deepEqual(
    (await agents(page)).map(({ text }) => text),
    ["Main agent · decision waiting", `${survey.name} · share · paused · decision waiting`],
  );
  assert.deepEqual(
    await page.evaluate(
      `({ focused: document.activeElement === ${SWITCH}, value: ${SWITCH}.value })`,
    ),
    { focused: true, value: "" },
    "the options change in place, the select keeping focus and the main agent chosen",
  );
  const subHref = `${app.origin}${app.base}contexts/${CONTEXT}/chat/${CHATS.quiet.session.id}?agent=${survey.id}`;
  assert.deepEqual(await progress(page), {
    progress: "0 of 2 chosen",
    elsewhere: { text: `${survey.name} still waits for your choices`, href: subHref },
    sendable: false,
  });

  await reload(page);
  await mounted(page, "app-session");
  await asking(page, 1);
  assert.deepEqual(await asked(page), [mainCall], "read back, in the main thread");

  await choose(page, `${callEntry(main.call_id)}.querySelector("input.approve")`);
  assert.equal(
    await page.evaluate(`${DECISIONS}.updateComplete.then(() =>
      ${callEntry(main.call_id)}.querySelector("input.always").parentElement.textContent.trim())`),
    `Always allow sub-agents on ${CONTEXTS.intelligence.id}`,
  );
  await choose(page, `${callEntry(main.call_id)}.querySelector("input.deny")`);
  const note = "Not the signals yet.";
  await page.evaluate(`${DECISIONS}.updateComplete.then(() =>
    ${callEntry(main.call_id)}.querySelector("textarea").focus())`);
  await page.cdp("Input.insertText", { text: note });
  await until(
    page,
    `${callEntry(main.call_id)}.querySelector("textarea").value === ${JSON.stringify(note)}`,
  );
  assert.deepEqual(await progress(page), {
    progress: "1 of 2 chosen",
    elsewhere: { text: `${survey.name} still waits for your choices`, href: subHref },
    sendable: false,
  });

  await choose(page, `${DECISIONS}.shadowRoot.querySelector("a.elsewhere")`);
  await until(page, `location.href === ${JSON.stringify(subHref)}`);
  await asking(page, 1);
  assert.deepEqual(await asked(page), [subCall], "the sub-agent's call in its thread, read back");
  assert.equal(
    (await agents(page)).find(({ agent }) => agent === survey.id)?.selected,
    true,
    "the link switched to the sub-agent",
  );
  await choose(page, `${callEntry(sub.call_id)}.querySelector("input.approve")`);
  assert.equal(
    await page.evaluate(`${DECISIONS}.updateComplete.then(() =>
      ${callEntry(sub.call_id)}.querySelector("input.always").parentElement.textContent.trim())`),
    "Always allow extract",
  );
  await choose(page, `${callEntry(sub.call_id)}.querySelector("input.always")`);
  assert.deepEqual(await progress(page), {
    progress: "2 of 2 chosen",
    elsewhere: null,
    sendable: true,
  });

  await pick(page, "");
  await asking(page, 1);
  assert.deepEqual(
    await page.evaluate(`${DECISIONS}.updateComplete.then(() => ({
      denied: ${callEntry(main.call_id)}.querySelector("input.deny").checked,
      note: ${callEntry(main.call_id)}.querySelector("textarea").value,
    }))`),
    { denied: true, note },
    "switching agents keeps the draft",
  );
  await choose(page, sendButton);

  await until(
    page,
    `${composer(SESSION_VIEW)}.busy === false && ${THREAD}.items.length === 7 &&
      ${SESSION_VIEW}.querySelector(".session-decisions").hidden`,
  );
  const items = await shown(page);
  assert.deepEqual(
    items.map(({ kind, type, name }) => [kind, type, name]),
    [
      ["user", "message", null],
      ["assistant", "message", null],
      ["verbose", "function_call", "start_subagent"],
      ["verbose", "function_call", "start_subagent"],
      ["verbose", "function_call_output", "start_subagent"],
      ["verbose", "function_call_output", "start_subagent"],
      ["assistant", "message", null],
    ],
  );
  assert.equal(items.at(-1)?.text, ASKING.closing);
  assert.equal(await text(page, "main > app-session .session-problem"), "");
  assert.equal(await text(page, "main > app-session .session-status"), "");
  const outputs: string[] = await page.evaluate(
    `${THREAD}.items.filter((item) => item.type === "function_call_output").map((item) => item.output)`,
  );
  assert.deepEqual(outputs, [
    deniedOutput(note),
    JSON.stringify({ subagent_id: survey.id, status: "finished" }),
  ]);
  assert.deepEqual(
    (await agents(page)).map(({ text }) => text),
    ["Main agent", `${survey.name} · share · finished`],
    "no decision waits",
  );

  const rules = await page.evaluate(`fetch("${API}contexts/${survey.target}/rules")
    .then((response) => response.json())
    .then((body) => body.rules.map(({ tool, argument, values, effect }) => ({ tool, argument, values, effect })))`);
  assert.deepEqual(
    rules,
    [{ tool: "extract", effect: "allow" }],
    "the always rule, at the sub-agent's target",
  );

  await reload(page);
  await mounted(page, "app-session");
  await threadShows(page, `items.length === 7`);
  assert.equal(
    await page.evaluate(`${SESSION_VIEW}.querySelector(".session-decisions").hidden`),
    true,
    "nothing pending after a reload",
  );
});

test("a stored session asks only its undecided calls, each in its agent's thread, and a refused decision shows its problem, the choices kept", async (t) => {
  const { app } = await serve(t);
  const context = CONTEXTS.intelligence.id;
  const session = CHATS.asking.session.id;
  const page = await open(app, `contexts/${context}/chat/${session}`, "app-session", t);
  await asking(page, 1);
  const [waiting, , heldWaiting] = CHATS.asking.pending;
  const { held } = ASKING_AGENTS;
  assert.deepEqual(await asked(page), [
    {
      call: waiting.call_id,
      tool: "history",
      whose: "The main agent",
      args: pretty(waiting.arguments),
      waiting: false,
    },
  ]);
  const heldHref = `${app.origin}${app.base}contexts/${context}/chat/${session}?agent=${held.id}`;
  assert.deepEqual(await progress(page), {
    progress: "0 of 2 chosen",
    elsewhere: { text: `${held.name} still waits for your choices`, href: heldHref },
    sendable: false,
  });

  await page.evaluate(`fetch("${API}contexts/${context}/sessions/${session}/decisions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ decisions: [
      { call_id: ${JSON.stringify(waiting.call_id)}, decision: "approve" },
      { call_id: ${JSON.stringify(heldWaiting.call_id)}, decision: "approve" },
    ] }),
  }).then((response) => response.text())`);

  await choose(page, `${callEntry(waiting.call_id)}.querySelector("input.approve")`);
  await choose(page, `${DECISIONS}.shadowRoot.querySelector("a.elsewhere")`);
  await until(page, `location.href === ${JSON.stringify(heldHref)}`);
  await threadShows(page, "items.length === 2");
  await asking(page, 1);
  assert.deepEqual(await asked(page), [
    {
      call: heldWaiting.call_id,
      tool: HELD_CALL.name,
      whose: `Sub-agent ${held.name}, started by ${held.call_id}`,
      args: pretty(HELD_CALL.arguments),
      waiting: false,
    },
  ]);
  assert.equal(
    await placedInFrame(page),
    true,
    "slotted after the sub-agent's items, inside its frame",
  );
  await choose(page, `${callEntry(heldWaiting.call_id)}.querySelector("input.deny")`);
  await until(page, `!${sendButton}.disabled`);
  await choose(page, sendButton);
  await until(page, `${SESSION_VIEW}.querySelector(".session-problem").textContent !== ""`);
  assert.equal(
    await text(page, "main > app-session .session-problem"),
    "Conflict: decisions: the session has no pending call",
  );
  assert.deepEqual(
    await page.evaluate(`${DECISIONS}.updateComplete.then(() => ({
      hidden: ${DECISIONS}.closest("section").hidden,
      denied: ${callEntry(heldWaiting.call_id)}.querySelector("input.deny").checked,
      sendable: !${sendButton}.disabled,
    }))`),
    { hidden: false, denied: true, sendable: true },
    "the sub-agent's call stays as chosen",
  );
  await pick(page, "");
  await asking(page, 1);
  assert.equal(
    await page.evaluate(`${DECISIONS}.updateComplete.then(() =>
      ${callEntry(waiting.call_id)}.querySelector("input.approve").checked)`),
    true,
    "the main agent's call stays as chosen",
  );
});

test("a decision waiting is a page notice, announced and linked from the header while another route shows, cleared once decided", async (t) => {
  const { app, release } = await serve(t);
  const sessionPath = `contexts/${CONTEXT}/chat/${CHATS.quiet.session.id}`;
  const page = await open(app, sessionPath, "app-session", t);
  assert.deepEqual(await noticesShown(page), {
    label: "Notices",
    count: null,
    live: "",
    links: [],
    empty: true,
  });
  await send(page, SESSION_VIEW, ASKING_MESSAGE);
  const { survey } = ASKING_AGENTS;
  await until(
    page,
    `[...(${SWITCH}?.options ?? [])].some((option) => option.value === ${JSON.stringify(survey.id)})`,
  );
  await go(page, app, `contexts/${CONTEXT}`, "app-context");
  release();
  const notice = `2 calls wait for decisions: start_subagent (main agent), extract (${survey.name}), in “${ASKING_MESSAGE}”`;
  await until(page, `document.querySelector(".notices-live").textContent !== ""`);
  const sessionHref = `${app.origin}${app.base}${sessionPath}`;
  assert.deepEqual(await noticesShown(page), {
    label: "Notices, 1",
    count: "1",
    live: notice,
    links: [{ text: notice, href: sessionHref }],
    empty: false,
  });
  assert.equal(
    await page.evaluate(`document.querySelector(".notices-live").getAttribute("role")`),
    "status",
    "a polite live region",
  );

  await clickAt(page, NOTICES_BUTTON);
  await until(page, `document.querySelector("#notices").matches(":popover-open")`);
  await clickAt(page, `document.querySelector("#notices .notices-list a")`);
  await until(page, `location.href === ${JSON.stringify(sessionHref)}`);
  await mounted(page, "app-session");
  assert.equal(
    await page.evaluate(`document.querySelector("#notices").matches(":popover-open")`),
    false,
    "following the link closes the popover",
  );
  await asking(page, 1);
  assert.equal(await page.evaluate(`document.querySelector(".notices-live").textContent`), notice);

  await choose(page, `${callEntry(ASKING.asked[0].call_id)}.querySelector("input.approve")`);
  await choose(page, `${DECISIONS}.shadowRoot.querySelector("a.elsewhere")`);
  await asking(page, 1);
  await choose(page, `${callEntry(ASKING.asked[1].call_id)}.querySelector("input.approve")`);
  await until(page, `!${sendButton}.disabled`);
  await choose(page, sendButton);
  await until(page, `${NOTICES_BUTTON}.querySelector(".notices-count").hidden`);
  assert.deepEqual(await noticesShown(page), {
    label: "Notices",
    count: null,
    live: notice,
    links: [],
    empty: true,
  });
});

test("a stored session's undecided calls set its notice on its read", async (t) => {
  const { app } = await serve(t);
  const context = CONTEXTS.intelligence.id;
  const session = CHATS.asking.session.id;
  const page = await open(app, `contexts/${context}/chat/${session}`, "app-session", t);
  await asking(page, 1);
  const notice = `2 calls wait for decisions: history (main agent), extract (${ASKING_AGENTS.held.name}), in “Sweep the signals, then read their history.”`;
  await until(page, `${NOTICES_BUTTON}.querySelector(".notices-count").hidden === false`);
  assert.deepEqual(await noticesShown(page), {
    label: "Notices, 1",
    count: "1",
    live: notice,
    links: [{ text: notice, href: `${app.origin}${app.base}contexts/${context}/chat/${session}` }],
    empty: false,
  });
});
