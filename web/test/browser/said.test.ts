// What was said in the chats, found by the field of the list of all chats. It stands beneath the
// chats found by name and context, under a heading of its own, each row its chat, context, time,
// who said it, and a passage; it comes later and moves nothing over it, a page at a time. Words too
// short for it, a search that takes too long or fails, and nothing found each say so there, the
// names staying. Only the newest words' answer shows. A press opens the chat at that turn, a call
// waiting under its end or not, and a reload keeps it there; the same one again, in the chat that
// is open, goes back to the turn, and one said since the chat was opened is read; a turn that the
// chat doesn't hold, and one looked for while a sub-agent shows, is said, the chat at its end. At
// 390px and 1280px, light and dark, long names, deep paths, and passages without a space go nowhere
// sideways.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import {
  API,
  ASKING_AGENTS,
  CHATS,
  CONTEXTS,
  DEEP_CONTEXTS,
  DEEP_FIXTURE,
  LONG_TALK,
  problem,
} from "./support/api.ts";
import type { Answer, Chat, FixtureOptions } from "./support/api.ts";
import { clickAt, mounted, openWith, press, reload } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

interface Case {
  after(fn: () => Promise<void>): void;
}

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

async function serve(t: Case, fixture: FixtureOptions = {}): Promise<Served> {
  const served = await serveBuild({ fixture: { chats: [LONG_TALK], ...fixture } });
  t.after(() => served.stop());
  return served;
}

async function open(
  t: Case,
  served: Served,
  path: string,
  { width = 1280, scheme = "light" } = {},
): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.cdp("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: scheme }],
    });
    await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  });
  t.after(() => page.close());
  await page.goto(`${served.origin}${served.base}${path}`);
  return page;
}

const LIST = `document.querySelector("main sl-chat-list")`;
const FIELD = `${LIST}.querySelector("input")`;
const NAMES = `[...(${LIST}?.querySelectorAll('[data-half="chats"] .row-main') ?? [])]`;
const SAID = `[...(${LIST}?.querySelectorAll('[data-half="said"] .row-main') ?? [])]`;
const FOCUSED = "document.activeElement";
const THREAD = `document.querySelector("main > app-session sl-chat-thread")`;
const FRAME = `${THREAD}.shadowRoot.querySelector(".frame")`;
const ALERT = `document.querySelector("main .session-problem").textContent`;

const says = (page: Page, text: string) =>
  until(
    page,
    `${LIST}?.querySelector(".chat-list-region").innerText.replace(/\\s+/g, " ")
      .includes(${JSON.stringify(text)})`,
  );

const button = (word: string) =>
  `[...${LIST}.querySelectorAll(".chat-list-region button")].find((it) =>
    it.textContent.trim() === ${JSON.stringify(word)})`;

const type = (page: Page, text: string) => page.cdp("Input.insertText", { text });

const pause = (page: Page, ms: number) =>
  page.evaluate(`new Promise((done) => setTimeout(done, ${ms}))`);

const goTo = (page: Page, path: string) =>
  page.evaluate(`navigation.navigate(new URL(${JSON.stringify(path)}, document.baseURI).href)
    .finished.then(() => undefined)`);

const LONG_PATH = `contexts/${LONG_TALK.session.context_id}/chat/${LONG_TALK.session.id}`;

async function topOf(page: Page, text: string): Promise<number> {
  await mounted(page, "app-session");
  await until(
    page,
    `${THREAD}?.checkVisibility({ visibilityProperty: true }) &&
      ${THREAD}.shadowRoot.querySelectorAll("li.item").length > 0`,
  );
  await pause(page, 200);
  return page.evaluate(`(() => {
    const item = [...${THREAD}.shadowRoot.querySelectorAll("li.item")].find((it) =>
      it.textContent.includes(${JSON.stringify(text)}));
    return item.getBoundingClientRect().top - ${FRAME}.getBoundingClientRect().top;
  })()`);
}

const isAtEnd = (page: Page): Promise<boolean> =>
  page.evaluate(`${FRAME}.scrollHeight - ${FRAME}.clientHeight - ${FRAME}.scrollTop < 2`);

describe("what was said", () => {
  test("stands beneath the names, each its chat, context, time, speaker, and passage", async (t) => {
    const page = await open(t, await serve(t), "chats?q=tapes");
    await until(page, `${SAID}.length > 0`);
    const headings = await page.evaluate(
      `[...${LIST}.querySelectorAll("h3")].map((it) => it.textContent)`,
    );
    assert.deepEqual(headings, ["Names and contexts", "Messages and answers"]);
    assert.equal(
      await page.evaluate(`${FIELD}.ariaLabel`),
      "Find a chat by its name, its context, or words from a message or an answer",
    );
    const rows: string[][] = await page.evaluate(`${SAID}.map((row) => [
      row.querySelector(".row-name").textContent,
      row.querySelector("sl-context-path").shadowRoot.textContent,
      row.querySelector("time").textContent,
      row.querySelector(".chat-list-passage").textContent,
    ])`);
    const found = rows.filter(([name]) => name === CHATS.psyops.session.name);
    assert.deepEqual(found, [
      [
        "What do the ghost tapes say?",
        "share/psyops",
        "Nov 10, 2026",
        "Main agent: Both tapes play the same message in a different voice [h1] [h2].",
      ],
      [
        "What do the ghost tapes say?",
        "share/psyops",
        "Nov 10, 2026",
        "You: What do the ghost tapes say?",
      ],
    ]);
    assert.match(
      await page.evaluate(`${LIST}.querySelector('[role="status"]').textContent`),
      /^\d chats found by name or context, and more in messages and answers$/,
    );
  });

  test("comes a page at a time, and the focus goes on to the first row added", async (t) => {
    const page = await open(t, await serve(t), "chats?q=brake");
    await until(page, `${SAID}.length === 5`);
    await says(page, "No name or context has “brake”.");
    await page.evaluate(`${button("More messages and answers")}.focus()`);
    await press(page, "Enter");
    await until(page, `${SAID}.length === 8 && ${FOCUSED} === ${SAID}[5]`);
    assert.equal(await page.evaluate(`${button("More messages and answers")} === undefined`), true);
  });

  test("moves nothing over it as it comes, and says meanwhile that it looks", async (t) => {
    let release: (answer: undefined) => void = () => {};
    const held = new Promise<undefined>((resolve) => (release = resolve));
    const page = await open(t, await serve(t, { saying: () => held }), "chats?q=tapes");
    await until(page, `${NAMES}.length > 0`);
    await says(page, "Searching messages and answers…");
    const boxes = () =>
      page.evaluate(`[...${NAMES}, ...${LIST}.querySelectorAll("h3, .chat-list-head")].map((it) =>
        Object.values(it.getBoundingClientRect().toJSON()))`);
    const before = await boxes();
    release(undefined);
    await until(page, `${SAID}.length > 0`);
    assert.deepEqual(await boxes(), before);
  });

  test("shows for the newest words alone, though older ones answer last", async (t) => {
    const waiting = new Map<string, () => void>();
    const saying = (query: URLSearchParams) =>
      new Promise<undefined>((resolve) =>
        waiting.set(query.get("q") ?? "", () => resolve(undefined)),
      );
    const page = await open(t, await serve(t, { saying }), "chats");
    await until(page, `${NAMES}.length > 0`);
    assert.equal(waiting.size, 0, "nothing is searched without words");
    await page.evaluate(`${FIELD}.focus()`);
    const asked = async (words: string) => {
      await type(page, words);
      for (let tries = 0; !waiting.has(await page.evaluate(`${FIELD}.value`)); tries += 1) {
        assert.ok(tries < 100, words);
        await pause(page, 50);
      }
    };
    await asked("brake");
    await asked("s");
    await page.evaluate(`${FIELD}.value = ""`);
    await asked("crane");
    waiting.get("crane")?.();
    await until(page, `${SAID}.length === 1`);
    waiting.get("brake")?.();
    waiting.get("brakes")?.();
    await pause(page, 200);
    assert.match(
      await page.evaluate(`${SAID}[0].querySelector(".chat-list-passage").textContent`),
      /^Main agent: Answer 5: the second crane was inspected/,
    );
    assert.equal(await page.evaluate(`${SAID}.length`), 1);
  });

  test("isn't searched for a letter alone, and says what it takes", async (t) => {
    let asked = 0;
    const saying = () => {
      asked += 1;
      return undefined;
    };
    const page = await open(t, await serve(t, { saying }), "chats?q=p");
    await until(page, `${NAMES}.length > 0`);
    await says(page, "Type two letters of a word to look here too.");
    await pause(page, 500);
    assert.equal(asked, 0);
  });

  for (const [name, answer, why] of [
    [
      "too slow",
      problem(504, "the search took too long and was ended"),
      "Couldn't search messages and answers. It took too long.",
    ],
    [
      "failed",
      problem(503, "unreachable"),
      "Couldn't search messages and answers. Service Unavailable: unreachable",
    ],
  ] satisfies [string, Answer, string][]) {
    test(`${name}, it says so with the names staying, and is tried again`, async (t) => {
      let refusals = 1;
      const saying = () => (refusals-- > 0 ? answer : undefined);
      const page = await open(t, await serve(t, { saying }), "chats?q=tapes");
      await says(page, why);
      const names = await page.evaluate(`${NAMES}.length`);
      assert.ok(Number(names) > 0);
      await clickAt(page, button("Try again"));
      await until(page, `${SAID}.length > 0`);
      assert.equal(await page.evaluate(`${NAMES}.length`), names);
      assert.equal(await page.evaluate(`${FOCUSED} === ${FIELD}`), true);
    });
  }

  test("holds when the names can't be read", async (t) => {
    const listing = () => problem(503, "unreachable");
    const page = await open(t, await serve(t, { listing }), "chats?q=crane");
    await until(page, `${SAID}.length === 1`);
    await says(page, "Couldn't read the chats. Service Unavailable: unreachable");
  });

  test("with nothing found there or by name, says so where each looked, and once for both", async (t) => {
    const page = await open(t, await serve(t), "chats?q=psyops");
    await until(page, `${NAMES}.length > 0`);
    await says(page, "No message or answer has “psyops”.");
    await page.goto((await page.evaluate("location.href")).replace("psyops", "zeppelin"));
    await says(page, "No chats found for “zeppelin”.");
    assert.equal(await page.evaluate(`${LIST}.querySelectorAll("h3").length`), 0);
  });

  test("the arrows go from the names through it, and Enter in the field opens the first row", async (t) => {
    const page = await open(t, await serve(t), "chats?q=tapes");
    await until(page, `${SAID}.length > 0`);
    await page.evaluate(`${NAMES}.at(-1).focus()`);
    await press(page, "ArrowDown");
    assert.equal(await page.evaluate(`${FOCUSED} === ${SAID}[0]`), true);
    assert.equal(
      await page.evaluate(`[...${NAMES}, ...${SAID}].filter((it) => it.tabIndex === 0).length`),
      1,
    );
    await press(page, "ArrowUp");
    assert.equal(await page.evaluate(`${FOCUSED} === ${NAMES}.at(-1)`), true);
    await page.goto((await page.evaluate("location.href")).replace("tapes", "crane"));
    await until(page, `${SAID}.length === 1`);
    await page.evaluate(`${FIELD}.focus()`);
    await press(page, "Enter");
    await mounted(page, "app-session");
    assert.equal(await page.evaluate("location.search"), "?turn=5");
  });
});

describe("a press on it", () => {
  for (const width of [390, 1280]) {
    test(`at ${width}px opens the chat at that turn, and a reload and Back keep both`, async (t) => {
      const page = await open(t, await serve(t), "chats?q=crane", { width });
      await until(page, `${SAID}.length === 1`);
      await clickAt(page, `${SAID}[0]`);
      const top = await topOf(page, "Question 5:");
      assert.ok(Math.abs(top) < 24, `the turn stands ${top}px under the thread's top`);
      assert.equal(await page.evaluate(ALERT), "");
      await reload(page);
      assert.ok(Math.abs((await topOf(page, "Question 5:")) - top) < 2);
      await page.evaluate("history.back()");
      await mounted(page, "app-chats");
      await until(page, `${SAID}.length === 1`);
    });

    test(`at ${width}px a turn near the end stays in sight over the call that waits`, async (t) => {
      const page = await open(t, await serve(t), `${LONG_PATH}?turn=29`, { width });
      const top = await topOf(page, "Question 29:");
      const height: number = await page.evaluate(`${FRAME}.clientHeight`);
      assert.ok(
        top > -2 && top < height / 2,
        `the turn stands ${top}px under the top of ${height}`,
      );
    });
  }

  test("again, in the chat that is open, goes back to the turn, one after another too", async (t) => {
    const page = await open(t, await serve(t), `${LONG_PATH}?turn=5`);
    const top = await topOf(page, "Question 5:");
    await page.evaluate(`void (window.view = document.querySelector("main > app-session"))`);
    for (const [turn, away] of [
      [5, `${FRAME}.scrollHeight`],
      [5, "0"],
      [20, "0"],
      [5, `${FRAME}.scrollHeight`],
    ] as const) {
      await page.evaluate(`void (${FRAME}.scrollTop = ${away})`);
      await pause(page, 100);
      await goTo(page, `${LONG_PATH}?turn=${turn}`);
      const at = await topOf(page, `Question ${turn}:`);
      assert.ok(Math.abs(at - top) < 2, `turn ${turn} stands ${at}px under the thread's top`);
    }
    assert.equal(
      await page.evaluate(`window.view === document.querySelector("main > app-session")`),
      true,
      "no view is drawn anew",
    );
  });

  test("said elsewhere since the chat was opened reads the chat again", async (t) => {
    const { id, context_id } = CHATS.quiet.session;
    const path = `contexts/${context_id}/chat/${id}`;
    const page = await open(t, await serve(t), path);
    await mounted(page, "app-session");
    await until(page, `!document.querySelector("main sl-composer").disabled`);
    await page.evaluate(`fetch(${JSON.stringify(`${API}contexts/${context_id}/sessions/${id}/messages`)}, {
      method: "POST", body: JSON.stringify({ text: "Said in another tab" }),
    }).then((response) => response.text())`);
    await goTo(page, `${path}?turn=1`);
    await until(page, `${THREAD}.shadowRoot.textContent.includes("Said in another tab")`);
    assert.equal(await page.evaluate(ALERT), "");
    await goTo(page, `${path}?turn=99`);
    await until(page, `${ALERT}.startsWith("What you looked for is no longer in this chat.")`);
  });

  test("said elsewhere since an answer ended here reads the chat again", async (t) => {
    const { id, context_id } = CHATS.quiet.session;
    const path = `contexts/${context_id}/chat/${id}`;
    const page = await open(t, await serve(t), path);
    await mounted(page, "app-session");
    await until(page, `document.querySelector("main sl-composer")?.disabled === false`);
    await page.evaluate(`document.querySelector("main sl-composer").focus()`);
    await type(page, "Said here");
    await press(page, "Enter");
    const status = `document.querySelector("main .session-status").textContent`;
    await until(page, `${THREAD}.shadowRoot.textContent.includes("Said here") && ${status} === ""`);
    const turns = (): Promise<number> =>
      page.evaluate(`fetch(${JSON.stringify(`${API}contexts/${context_id}/sessions/${id}`)})
        .then((response) => response.json()).then(({ turns }) => turns.at(-1).seq)`);
    const here = await turns();
    await page.evaluate(`fetch(${JSON.stringify(`${API}contexts/${context_id}/sessions/${id}/messages`)}, {
      method: "POST", body: JSON.stringify({ text: "Said in another tab" }),
    }).then((response) => response.text())`);
    assert.ok((await turns()) > here);
    await goTo(page, `${path}?turn=${here + 1}`);
    await until(page, `${THREAD}.shadowRoot.textContent.includes("Said in another tab")`);
    await pause(page, 200);
    assert.equal(await page.evaluate(ALERT), "");
  });

  test("for a turn the chat doesn't hold says so, at its end", async (t) => {
    const page = await open(t, await serve(t), `${LONG_PATH}?turn=99`);
    await topOf(page, "Question 30:");
    assert.equal(
      await page.evaluate(ALERT),
      "What you looked for is no longer in this chat. This is its end.",
    );
    assert.equal(await isAtEnd(page), true);
  });

  test("while a sub-agent shows says where it is, and the main agent chosen clears it", async (t) => {
    const { id, context_id } = CHATS.asking.session;
    const page = await open(
      t,
      await serve(t),
      `contexts/${context_id}/chat/${id}?turn=1&agent=${ASKING_AGENTS.held.id}`,
    );
    await mounted(page, "app-session");
    await until(page, `${ALERT}.includes("in the main agent's part of this chat")`);
    await page.evaluate(`(() => {
      const agents = document.querySelector("main .session-agents");
      agents.value = "";
      agents.dispatchEvent(new Event("change"));
    })()`);
    await until(page, `${ALERT} === "" && location.search === ""`);
  });

  test("gives way to the end once a message is sent", async (t) => {
    const page = await open(t, await serve(t), `${LONG_PATH}?turn=5`);
    await topOf(page, "Question 5:");
    await page.evaluate(`document.querySelector("main sl-composer").focus()`);
    await type(page, "And the third?");
    await press(page, "Enter");
    await until(page, `location.search === ""`);
    await until(
      page,
      `${THREAD}.shadowRoot.textContent.includes("And the third?") ||
      document.querySelector("main .session-queued").textContent.includes("And the third?")`,
    );
  });
});

const LONG_ONES: Chat = {
  session: {
    ...LONG_TALK.session,
    id: "e0000000-0000-4000-8000-000000000009",
    context_id: DEEP_CONTEXTS.findings.id,
    name: "ghost-tape".repeat(20),
  },
  turns: [
    {
      seq: 1,
      items: [
        {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: `anchor${"x".repeat(300)}` }],
        },
      ],
      created_at: "2026-12-01T08:00:00Z",
      citations: [],
    },
  ],
};

for (const width of [390, 1280]) {
  for (const scheme of ["light", "dark"]) {
    test(`at ${width}px, ${scheme}, a long name, a deep path, and a passage with no space stay in the pane`, async (t) => {
      const served = await serve(t, { ...DEEP_FIXTURE, chats: [LONG_ONES, LONG_TALK] });
      const page = await open(t, served, `chats?q=anchor&context=${CONTEXTS.root.id}`, {
        width,
        scheme,
      });
      await until(page, `${SAID}.length === 1`);
      const wide: string[] = await page.evaluate(`[
        document.documentElement,
        ...document.querySelectorAll("main, main *:not(.visually-hidden, [popover], svg, svg *)"),
      ].filter((it) => it.checkVisibility() && it.scrollWidth > it.clientWidth + 1 &&
        getComputedStyle(it).display !== "inline").map((it) => it.className || it.localName)`);
      assert.deepEqual(wide, []);
      assert.equal(await page.evaluate(`document.documentElement.scrollHeight - innerHeight`), 0);
    });
  }
}
