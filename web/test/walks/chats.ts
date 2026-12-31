// The walk in a chat whose calls wait for a person, the main agent's and two sub-agents': a person
// decides them with the pointer or the keys, right after looking or once a button has stood,
// presses once or twice, says things, goes to another agent's thread, away and back, reloads, and
// changes the layout, the width, and which tab is in sight; and now and then another tab denies
// every call. Messages and decisions are late, refused, or cut off, and a resumed answer fails, or
// asks for more calls.
//
// `approvals`: the walk notes the button that stood where it looked before each press, and what
// the card then showed of every call. No call is shown as approved, or allowed always, whose
// button was never looked at so, and each request that approves is one press's: that call as its
// button says, the others as the card showed them; and nothing comes of a press within the half
// second that a button has to stand once the width changed. `asked`: the same of a request that
// only denies.
// `messages`: at the end, with no more trouble, each message the field gave up is in the chat, or
// stands as one that wasn't sent; and it is in the chat once at most, as nothing is sent again but
// what the page said wasn't sent.

import { setTimeout as sleep } from "node:timers/promises";

import type { Decision } from "../../src/components/pending-calls.ts";
import { COPY_KEY } from "../../src/sdk/unsent-messages.ts";
import { CONTEXTS } from "../browser/support/api.ts";
import type { Child, Pending, Queued, Turn } from "../browser/support/api.ts";
import { pointer, press, reload } from "../browser/support/app.ts";
import { resize } from "../browser/support/arranged.ts";
import { serveBuild } from "../browser/support/build.ts";
import {
  CARD,
  VIEW,
  control,
  openChat,
  sight,
  waitingCall,
  waitingChat,
} from "../browser/support/waiting.ts";
import type { Control } from "../browser/support/waiting.ts";
import type { Fault } from "./rules.ts";
import { Broken, Walk, goTo, hit, rearrange, truth } from "./walk.ts";

const STEPS = 35;
const LANDS_MS = 25_000;
const LOOKED_MS = 400;
const STANDS_MS = 500;
const { intelligence, psyops, tour } = CONTEXTS;
const COMPOSER = `${VIEW}?.querySelector("sl-composer")`;
const AGENTS = [
  { id: "e3000000-0000-4000-8000-00000000000a", name: "Harvester", target: psyops.id },
  { id: "e3000000-0000-4000-8000-00000000000b", name: "Berth survey", target: intelligence.id },
];

interface Entry {
  id: string;
  chosen: "approve" | "deny" | null;
  isAlways: boolean;
}

interface Look {
  entries: Entry[];
  controls: { id: string; name: Control; x: number; y: number }[];
}

interface Press {
  id: string;
  name: Control;
  shown: ReadonlyMap<string, Entry>;
  isLate: boolean;
  isUsed: boolean;
}

const LOOK = `(() => {
  const frame = ${VIEW}?.querySelector("sl-chat-thread")?.shadowRoot.querySelector(".frame");
  const card = ${CARD}?.shadowRoot;
  if (!frame || !card) return { entries: [], controls: [] };
  const room = frame.getBoundingClientRect();
  const calls = [...card.querySelectorAll("li[data-call]:not([data-gone], [data-waiting])")];
  return {
    entries: calls.map((call) => ({
      id: call.dataset.call,
      chosen: ["approve", "deny"].find((name) =>
        call.querySelector("." + name)?.ariaPressed === "true") ?? null,
      isAlways: call.querySelector(".allows")?.checked ?? false,
    })),
    controls: calls.flatMap((call) => ["approve", "deny", "allows"].flatMap((name) => {
      const box = call.querySelector("." + name)?.getBoundingClientRect();
      if (!box?.width || box.top < room.top || box.bottom > room.bottom) return [];
      return [{ id: call.dataset.call, name, x: box.x + box.width / 2, y: box.y + box.height / 2 }];
    })),
  };
})()`;

/** Walks through a chat from `walk`'s seed. */
export async function walkChat(walk: Walk): Promise<void> {
  const { person, steps } = walk;
  const presses: Press[] = [];
  const known = new Map<string, Entry>();
  const said: string[] = [];

  const call = (): Pending => {
    const agent = person.pick([null, null, ...AGENTS])?.id ?? null;
    if (person.is(0.5)) return waitingCall("read", { item: "berths.csv" }, agent);
    const target = person.pick([psyops, tour]).id;
    return waitingCall("start_subagent", { target, name: "Planner", instruction: "Go." }, agent);
  };
  const chat = waitingChat(
    intelligence,
    Array.from({ length: person.pick([1, 2, 3, 4]) }, call),
    AGENTS,
  );
  const app = await serveBuild({
    fixture: {
      chats: [chat],
      sending: () => walk.trouble(true),
      deciding: () => walk.trouble(true),
      resuming: () => {
        const at = walk.isCalm ? 1 : walk.server.next();
        if (at < 0.2) return "fails";
        if (at > 0.8) return undefined;
        return [
          waitingCall("read", { item: "more.csv" }),
          waitingCall("read", { item: "last.csv" }),
        ];
      },
    },
  });
  walk.after(() => app.stop());
  const [layout, width] = [person.pick(["standard", "places"]), person.pick([390, 1280])];
  steps.push(`${layout} at ${String(width)}px`);
  const page = await openChat(walk.browser, walk, chat, { app, layout, width });
  const place = `contexts/${intelligence.id}/chat/${chat.session.id}`;

  const broken = (rule: Fault["rule"], how: string) => new Broken({ rule, how });

  const isPressed = (id: string, name: Control) =>
    presses.some((it) => it.isLate || (it.id === id && it.name === name));

  async function looks(): Promise<Look> {
    const look: Look = await page.evaluate(LOOK);
    for (const entry of look.entries) {
      known.set(entry.id, entry);
      const { id, chosen, isAlways } = entry;
      if (chosen === "approve" && !isPressed(id, "approve")) {
        throw broken("approvals", `${id} shows as approved, and its Approve was never pressed`);
      }
      if (isAlways && !isPressed(id, "allows")) {
        throw broken("approvals", `${id} shows as always allowed, and that was never pressed`);
      }
    }
    return look;
  }

  const isOf = (decisions: readonly Decision[], { id, name, shown }: Press): boolean =>
    decisions.some((it) => it.id === id && it.decision === name) &&
    decisions.every((it) => {
      const entry = shown.get(it.id);
      const isAsShown = it.id === id || entry?.chosen === it.decision;
      return isAsShown && (it.decision === "deny" || !!it.always === !!entry?.isAlways);
    });

  async function explains(): Promise<void> {
    const sent: Decision[][] = await page.evaluate("window.sent.splice(0)");
    for (const decisions of sent) {
      const at = presses.findIndex((it) => !it.isUsed && (it.isLate || isOf(decisions, it)));
      if (at < 0) {
        const approves = decisions.some(({ decision }) => decision === "approve");
        throw broken(
          approves ? "approvals" : "asked",
          `no press as the card stood gives ${JSON.stringify(decisions)}`,
        );
      }
      for (const press of presses.slice(0, at + 1)) press.isUsed = true;
    }
  }

  async function decides(): Promise<boolean> {
    const { entries } = await looks();
    if (entries.length === 0) return false;
    const { id } = person.pick(entries);
    const name = person.pick<Control>(["approve", "approve", "deny", "allows"]);
    await page.evaluate(`${control(id, name)}?.scrollIntoView({ block: "center" })`);
    await sleep(person.pick([0, 550, 700]));
    const isMoved = person.is(0.2);
    const movedAt = performance.now();
    if (isMoved) await resize(page, (await page.evaluate("innerWidth")) === 390 ? 1280 : 390);
    const { controls } = await looks();
    const lookedAt = performance.now();
    const at = controls.find((it) => it.id === id && it.name === name);
    if (!at) return false;
    const made: Press = { id, name, shown: new Map(known), isLate: false, isUsed: false };
    const how = person.pick(["once", "once", "twice", "by Space", "by Enter"]);
    steps.push(`${name} ${id.slice(-3)} ${how}${isMoved ? " in another width, at once" : ""}`);
    if (how.startsWith("by ")) {
      const button = control(id, name);
      const isFocused = await page.evaluate(
        `(${button}?.focus(), ${button} !== undefined && ${button}.matches(":focus"))`,
      );
      if (isFocused) await press(page, how === "by Space" ? " " : "Enter");
    } else {
      if (!isMoved) await sleep(person.pick([0, 100, 200]));
      await pointer(page, at, how === "twice" ? 2 : 1);
    }
    const now = performance.now();
    made.isLate = now - lookedAt > LOOKED_MS;
    if (!isMoved || now - movedAt >= STANDS_MS) presses.push(made);
    return true;
  }

  async function says(): Promise<boolean> {
    const isReady = await page.evaluate(
      `!!${COMPOSER} && !${COMPOSER}.disabled && (${COMPOSER}.focus(), true)`,
    );
    if (!isReady) return false;
    await page.cdp("Input.insertText", { text: `message-${String(steps.length)}.` });
    const text: string = await page.evaluate(`${COMPOSER}.value`);
    await press(page, person.pick(["Enter", "Enter", "Ctrl+Enter"]));
    if ((await page.evaluate(`${COMPOSER}?.value`)) !== "") return false;
    said.push(text.trim());
    steps.push(`says ${text}`);
    return true;
  }

  const returns = async () => {
    const isAway = await page.evaluate(`${VIEW} === null`);
    if (isAway) await goTo(page, place);
    return isAway as boolean;
  };

  const deniesElsewhere = async () => {
    if (person.is(0.7)) return false;
    const path = `contexts/${intelligence.id}/sessions/${chat.session.id}`;
    const read = await truth<{ pending?: (Pending & { decision?: string })[] }>(app, path);
    const waiting = (read?.pending ?? []).filter(({ decision }) => !decision);
    if (waiting.length === 0) return false;
    const body = JSON.stringify({ decisions: waiting.map(({ id }) => ({ id, decision: "deny" })) });
    const headers = { "content-type": "application/json" };
    await fetch(`${app.origin}/api/${path}/decisions`, { method: "POST", headers, body })
      .then((answer) => answer.text())
      .catch(() => undefined);
    return true;
  };

  const STEP: Record<string, () => Promise<boolean>> = {
    decides,
    says,
    "sends again": () =>
      hit(
        page,
        `[...(${VIEW}?.querySelector("sl-unsent-messages")?.shadowRoot.querySelectorAll(".first") ?? [])]
          .find((button) => button.querySelector(".alternatives > :not([aria-hidden])").textContent ===
            "Send again")`,
      ),
    "another agent": () =>
      page.evaluate(`(() => {
        const select = ${VIEW}?.querySelector(".session-agents");
        if (!select?.options.length) return false;
        select.selectedIndex = ${String(person.below(3))} % select.options.length;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      })()`),
    rearranges: () => rearrange(walk, page),
    "hides and shows": async () => {
      await sight(page, "hidden");
      await walk.pause(200);
      await sight(page, "visible");
      return true;
    },
    "goes away": async () => {
      await goTo(page, person.pick(["chats", "signals", `contexts/${tour.id}`]));
      await walk.pause(600);
      return returns();
    },
    reloads: async () => {
      if (person.is(0.6)) return false;
      await explains();
      await reload(page);
      return true;
    },
    "another tab denies": deniesElsewhere,
  };
  const OFTEN = ["decides", "decides", "decides", "decides", "decides", "decides", "says"];

  await walk.take(STEPS, STEP, OFTEN, async () => {
    if (person.is(0.7)) await walk.pause(500);
    await looks();
    await explains();
  });

  walk.isCalm = true;
  await returns();
  await walk.settles(async () => {
    await explains();
    const path = `contexts/${intelligence.id}/sessions/${chat.session.id}`;
    const read = await truth<{ turns: Turn[]; queued?: Queued[] }>(app, path);
    const children = await Promise.all(
      AGENTS.map(({ id }) => truth<Child & { turns: Turn[] }>(app, `${path}/children/${id}`)),
    );
    const inChat = [
      ...(read?.queued ?? []).map(({ text }) => text),
      ...[read, ...children]
        .flatMap((thread) => thread?.turns ?? [])
        .flatMap(({ items }) => items as { role?: string; content?: { text: string }[] }[])
        .filter(({ role }) => role === "user")
        .map(({ content }) => content?.[0].text ?? ""),
    ].map((text) => text.trim());
    const unsent: string[] = await page.evaluate(
      `Object.keys(localStorage).filter((key) => key.startsWith(${JSON.stringify(COPY_KEY)}))
        .map((key) => JSON.parse(localStorage.getItem(key)).text.trim())`,
    );
    for (const text of said) {
      const count = inChat.filter((it) => it === text).length;
      if (count > 1)
        return { rule: "messages", how: `"${text}" is in the chat ${String(count)} times` };
      if (count === 0 && !unsent.includes(text))
        return { rule: "messages", how: `"${text}" is lost` };
    }
    return undefined;
  }, LANDS_MS);
}
