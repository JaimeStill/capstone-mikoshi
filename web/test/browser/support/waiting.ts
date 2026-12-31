// The card of the calls that wait for a person, for the tests that press it: chats whose calls
// wait, made of the calls and the sub-agents a case names; a page that opens one, with its
// requests for a path or for the decisions to hold, or to fail; and the presses, each by the
// pointer once the button takes one, as a person's would be.

import { until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import type { Decision } from "../../../src/components/pending-calls.ts";
import { CONTEXTS, DEEP_CONTEXTS, UNKNOWN_TARGET } from "./api.ts";
import type { Chat, Context, FixtureOptions, Pending } from "./api.ts";
import { clickAt, mounted, openWith } from "./app.ts";
import { serveBuild } from "./build.ts";
import type { Served } from "./build.ts";

/** The session's view, as a page expression. */
export const VIEW = `document.querySelector("main > app-session")`;

/** The card, as a page expression. */
export const CARD = `${VIEW}?.querySelector("sl-waiting-calls")`;

/** The entry of the call `id` in the card, as a page expression. */
export const entry = (id: string): string =>
  `${CARD}?.shadowRoot?.querySelector(${JSON.stringify(`li[data-call="${id}"]`)})`;

/** What decides a call, by the class of its control. */
export type Control = "approve" | "deny" | "allows" | "add-reason";

/** The control `name` of the call `id`, as a page expression. */
export const control = (id: string, name: Control): string =>
  `${entry(id)}?.querySelector(".${name}")`;

/** Resolves once the card shows the calls `ids`, in that order, and no other. */
export const waits = (page: Page, ids: readonly string[]): Promise<unknown> =>
  until(
    page,
    `JSON.stringify([...(${CARD}?.shadowRoot?.querySelectorAll("li[data-call]") ?? [])]
      .map((entry) => entry.dataset.call)) === ${JSON.stringify(JSON.stringify(ids))}`,
  );

/** Whether the control `name` of the call `id` takes a press, as a page expression. */
export const takes = (id: string, name: Control): string =>
  `${control(id, name)}?.ariaDisabled === "false"`;

/** Brings the control `name` of the call `id` into view and resolves once it takes a press. */
export async function ready(page: Page, id: string, name: Control): Promise<void> {
  await until(
    page,
    `(() => {
      const it = ${control(id, name)};
      if (!it) return false;
      const frame = ${VIEW}.querySelector("sl-chat-thread").shadowRoot.querySelector(".frame");
      const [box, room] = [it.getBoundingClientRect(), frame.getBoundingClientRect()];
      if (box.top < room.top || box.bottom > room.bottom) it.scrollIntoView({ block: "center" });
      else return ${name === "add-reason" ? "true" : takes(id, name)};
      return false;
    })()`,
  );
}

/** Presses the control `name` of the call `id` with the pointer, once it takes a press. */
export async function press(page: Page, id: string, name: Control): Promise<void> {
  await ready(page, id, name);
  await clickAt(page, control(id, name));
  await page.evaluate(`${CARD}?.updateComplete`);
}

/** Opens the reason of the call `id`, unless it is open, and types `text` in it. */
export async function reason(page: Page, id: string, text: string): Promise<void> {
  const field = `${entry(id)}.querySelector("textarea")`;
  if (await page.evaluate(`${field} === null`)) {
    await ready(page, id, "deny");
    await press(page, id, "add-reason");
  }
  await until(page, `${field} !== null`);
  await page.evaluate(`${field}.focus()`);
  await page.cdp("Input.insertText", { text });
  await until(page, `${field}.value.endsWith(${JSON.stringify(text)})`);
}

/** What the card shows of the call `id`. */
export interface Shown {
  tool: string;
  tag: string | null;
  isWarned: boolean;
  whose: string;
  place: string | null;
  adds: string;
  always: string;
  line: string;
  approve: string;
  deny: string;
  chosen: "approve" | "deny" | null;
  isAlways: boolean;
  reason: string | null;
  why: string | null;
  isGone: boolean;
}

/** Reads what the card shows of the call `id`. */
export const shown = (page: Page, id: string): Promise<Shown> =>
  page.evaluate(`${CARD}.updateComplete.then(async () => {
    const entry = ${entry(id)};
    await Promise.all([...entry.querySelectorAll("sl-context-path")].map((it) => it.updateComplete));
    const read = (node) => {
      if (node instanceof Text) return node.data;
      if (node.ariaHidden === "true") return "";
      const inner = node.shadowRoot ?? node;
      return [...inner.childNodes].filter((it) => it instanceof Element || it instanceof Text)
        .map(read).join("");
    };
    const text = (selector) => {
      const part = entry.querySelector(selector);
      return part?.checkVisibility({ visibilityProperty: true })
        ? read(part).replace(/\\s+/g, " ").trim()
        : null;
    };
    const chosen = entry.querySelector(".decides[aria-pressed=true]");
    return {
      tool: text(".tool"),
      tag: text(".warning"),
      isWarned: entry.matches(".warned"),
      whose: text(".whose"),
      place: text(".place"),
      adds: text(".adds"),
      always: text(".always > span"),
      line: text(".line"),
      approve: text(".approve"),
      deny: text(".deny"),
      chosen: chosen && (chosen.matches(".approve") ? "approve" : "deny"),
      isAlways: entry.querySelector(".allows")?.checked ?? false,
      reason: entry.querySelector("textarea")?.value ?? null,
      why: text(".why"),
      isGone: entry.matches("[data-gone]") && text(".gone-note") !== null,
    };
  })`);

/** The decisions of each request the page sent, in order. */
export const sent = (page: Page): Promise<Decision[][]> => page.evaluate("window.sent");

/** The decisions of each request the page sent, once it has sent `count` and each is answered. */
export async function sentAll(page: Page, count: number): Promise<Decision[][]> {
  await until(page, `window.sent.length >= ${count} && !${CARD}?.busy`);
  return sent(page);
}

/** Shows the thread of the sub-agent `agent`, or the main agent's for "". */
export async function pick(page: Page, agent: string): Promise<void> {
  const select = `${VIEW}.querySelector(".session-agents")`;
  await until(
    page,
    `[...(${select}?.options ?? [])].some((option) => option.value === ${JSON.stringify(agent)})`,
  );
  await page.evaluate(`(() => {
    ${select}.value = ${JSON.stringify(agent)};
    ${select}.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
}

/** A sub-agent of a chat made by `waitingChat`. */
export interface Agent {
  id: string;
  name: string;
  target: string;
}

const idOf = (n: number) => `e2000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;

let made = 0;

/** A call that waits, of the sub-agent `agent` or, for null, of the main agent. */
export const waitingCall = (
  name: string,
  given: unknown,
  agent: string | null = null,
  id = idOf((made += 1)),
): Pending => ({ id, call_id: `call-${id}`, agent, name, arguments: JSON.stringify(given) });

/** A chat in `context` in which `pending` wait, with the sub-agents `agents`. */
export const waitingChat = (
  context: Context,
  pending: Pending[],
  agents: readonly Agent[] = [],
  name = "Send the new berth times to Schedules",
): Chat => ({
  session: {
    id: idOf((made += 1)),
    context_id: context.id,
    name,
    saved: false,
    created_at: "2026-12-03T08:00:00Z",
    active_at: "2026-12-03T08:00:00Z",
  },
  turns: [
    {
      seq: 1,
      items: [
        {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "Send the new berth times there." }],
        },
        {
          type: "message",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text: "The calls that need you stand below." }],
        },
      ],
      created_at: "2026-12-03T08:00:00Z",
      citations: [],
    },
  ],
  pending,
  children: agents.map((agent) => ({
    ...agent,
    call_id: `call-${agent.id}`,
    turn: 1,
    status: "paused",
    item_id: null,
    started_at: "2026-12-03T08:00:00Z",
    ended_at: null,
  })),
  transcripts: Object.fromEntries(agents.map(({ id }) => [id, []])),
});

/** A name as long as one may be, 200 characters. */
export const LONG_NAME = "Which of the carriers may still deliver to the northern quay? "
  .repeat(4)
  .slice(0, 200);

const HARVESTER: Agent = {
  id: "e3000000-0000-4000-8000-000000000003",
  name: LONG_NAME,
  target: DEEP_CONTEXTS.shift.id,
};

const startsIn = (target: string, instruction: string): Pending =>
  waitingCall("start_subagent", { target, name: "Berth planner", instruction });

const twin = startsIn(CONTEXTS.psyops.id, "Note the new berth times there.");

/** Chats five deep, named by 200 characters, for a server's `chats` option beside DEEP_FIXTURE:
 * `three`, whose main agent waits on three calls, a long one that acts outside the chat's context,
 * one that may, its target being unknown, and one inside, and whose sub-agent, named by 200
 * characters too, waits on one of its own; and `pair`, two calls that share a `call_id`. */
export const DEEP_WAITING = {
  three: waitingChat(
    DEEP_CONTEXTS.relays,
    [
      startsIn(CONTEXTS.psyops.id, `${"Read each report. ".repeat(60)}${"x".repeat(400)}`),
      startsIn(UNKNOWN_TARGET, "Note the new berth times there."),
      waitingCall("read", { item: "winter-rota.csv" }),
      waitingCall("read", { item: "berths.csv" }, HARVESTER.id),
    ],
    [HARVESTER],
    LONG_NAME,
  ),
  pair: waitingChat(
    DEEP_CONTEXTS.relays,
    [twin, { ...startsIn(CONTEXTS.share.id, "Note them there too."), call_id: twin.call_id }],
    [],
    LONG_NAME,
  ),
};

const WATCH = `(() => {
  window.sent = [];
  window.holds = [];
  const { fetch } = window;
  window.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/decisions")) window.sent.push((await request.clone().json()).decisions);
    const held = window.holds.find(({ part }) => request.url.includes(part));
    if (held) await held.until;
    if (held?.fails) throw new TypeError("Failed to fetch");
    return fetch(request);
  };
  window.hold = (part, fails = false) => {
    const held = { part, fails, ...Promise.withResolvers() };
    held.until = held.promise;
    held.go = () => {
      window.holds.splice(window.holds.indexOf(held), 1);
      held.resolve();
    };
    window.holds.push(held);
    return held;
  };
  for (const part of HELD) window.hold(part);
})()`;

/** Has each document that `page` loads keep, in `sent`, the decisions of each request, and hold
 * the requests whose address has one of the parts `held`, or a part that `hold(part)` names
 * later, until the `go()` of what `hold` gives. */
export async function watch(page: Page, held: readonly string[] = []): Promise<void> {
  const source = WATCH.replace("HELD", JSON.stringify(held));
  await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source });
}

/** How a chat is opened: the server that has it, or else the fixture's options beside the chat, the
 * requests held from the start by a part of their address, the window's size, the layout, and the
 * scheme. */
export interface Opening {
  app?: Served;
  fixture?: FixtureOptions;
  held?: readonly string[];
  width?: number;
  height?: number;
  layout?: string;
  scheme?: string;
}

/** Serves the build over a fixture that has `chat`, until the case `t` ends. */
export async function serveChat(
  t: { after(fn: () => Promise<void> | void): void },
  chat: Chat,
  fixture?: FixtureOptions,
): Promise<Served> {
  const app = await serveBuild({ fixture: { ...fixture, chats: [chat] } });
  t.after(() => app.stop());
  return app;
}

/** Has the page of `page` go out of sight, or come back into it, as far as a page can tell. */
export const sight = (page: Page, state: "hidden" | "visible"): Promise<unknown> =>
  page.evaluate(`(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: ${JSON.stringify(state)},
    });
    document.dispatchEvent(new Event("visibilitychange"));
  })()`);

/** Opens `chat` in a page of its own, which `watch` watches and which closes with the case `t`. */
export async function openChat(
  browser: Browser,
  t: { after(fn: () => Promise<void> | void): void },
  chat: Chat,
  {
    app: given,
    fixture,
    held = [],
    width = 1280,
    height = 800,
    layout = "standard",
    scheme = "light",
  }: Opening = {},
): Promise<Page> {
  const app = given ?? (await serveChat(t, chat, fixture));
  const page = await openWith(browser, "about:blank", async (blank) => {
    const metrics = { width, height, deviceScaleFactor: 1, mobile: false };
    await blank.cdp("Emulation.setDeviceMetricsOverride", metrics);
    await blank.cdp("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: scheme }],
    });
    await blank.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
    const chosen = `try { localStorage.setItem("mikoshi.layout", "${layout}"); } catch {}`;
    await blank.cdp("Page.addScriptToEvaluateOnNewDocument", { source: chosen });
    await watch(blank, held);
  });
  t.after(() => page.close());
  const { id, context_id } = chat.session;
  await page.goto(`${app.origin}${app.base}contexts/${context_id}/chat/${id}`);
  await mounted(page, "app-session");
  return page;
}
