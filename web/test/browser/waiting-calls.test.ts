// The card of the calls that wait for a person, in the built client over the fixture API, pressed
// by the pointer and the keys: a call that acts outside the chat's context, or may, has a red
// frame and a tag by the tool's name, and one inside neither; a path being read, or that can't be,
// is never taken for inside or outside; relay_to_subagent and stop_subagent act where the
// sub-agent they name works. "Always allow" says its rule and where that goes, and can't be ticked
// while either isn't known. One press decides a call alone; with several, in any thread, a press
// is kept and can be changed, and the last sends exactly the choices that the line over it counts.
// A press as a call arrives, as its place becomes known, or as a context is renamed decides
// nothing, and no press, key held, or second click decides another call. By the keyboard alone a
// call is read and decided; its buttons' descriptions tell it whole; it takes no focus as it
// arrives, and is announced once. What a model wrote shows as text that can't pass for the card's
// own words, nor push its tag, its place, or its buttons away; and at each width, in both layouts,
// nothing scrolls sideways or moves as a path arrives, one longer than the room kept for it
// scrolling there, whatever the width of the letters.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import {
  ASKING_AGENTS,
  CONTEXTS,
  DEEP_CONTEXTS,
  DEEP_FIXTURE,
  UNKNOWN_TARGET,
} from "./support/api.ts";
import type { Pending } from "./support/api.ts";
import { canDo, clickAt, contextAction, press as key } from "./support/app.ts";
import { chooseLayout } from "./support/arranged.ts";
import {
  CARD,
  LONG_NAME,
  VIEW,
  control,
  entry,
  openChat,
  pick,
  press,
  ready,
  reason,
  sent,
  sentAll,
  shown,
  takes,
  waitingCall,
  waitingChat,
  waits,
} from "./support/waiting.ts";
import type { Agent } from "./support/waiting.ts";

let browser: Browser;

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const { share, intelligence, psyops } = CONTEXTS;
const { survey } = ASKING_AGENTS;

const PSYOPS_PATH = `${psyops.id}/path`;
const OUTSIDE = "Acts outside share/intelligence";
const MAY = "May act outside share/intelligence";

const starts = (target: unknown, instruction = "Note the new berth times there."): Pending =>
  waitingCall("start_subagent", { target, name: "Berth planner", instruction });

const reads = (item = "winter-rota.csv", agent: string | null = null): Pending =>
  waitingCall("read", { item }, agent);

const SWEEP: Agent = { id: survey.id, name: "Tape survey", target: psyops.id };
const NEAR: Agent = {
  id: "e3000000-0000-4000-8000-000000000002",
  name: "Berth survey",
  target: intelligence.id,
};

const go = (page: Page, held = "window.held"): Promise<unknown> => page.evaluate(`${held}.go()`);

const settle = (page: Page, ms: number): Promise<unknown> =>
  page.evaluate(`new Promise((resolve) => setTimeout(resolve, ${ms}))`);

const isTaken = (page: Page, id: string, name: Parameters<typeof takes>[1]): Promise<boolean> =>
  page.evaluate(takes(id, name));

async function pressAt(page: Page, element: string, count = 1): Promise<void> {
  const at: { x: number; y: number } = await page.evaluate(`(() => {
    const { x, y, width, height } = ${element}.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  })()`);
  const mouse = { ...at, button: "left", clickCount: count };
  await page.cdp("Input.dispatchMouseEvent", { type: "mousePressed", buttons: 1, ...mouse });
  await page.cdp("Input.dispatchMouseEvent", { type: "mouseReleased", buttons: 0, ...mouse });
}

for (const [where, context, tag, isWarned] of [
  ["inside", share, null, false],
  ["outside", intelligence, OUTSIDE, true],
] as const) {
  test(`a call that acts ${where} the chat's context shows so, and one press approves it`, async (t) => {
    const call = starts(psyops.id);
    const page = await openChat(browser, t, waitingChat(context, [call]));
    await waits(page, [call.id]);
    await ready(page, call.id, "approve");
    const said = await shown(page, call.id);
    assert.deepEqual(said, {
      tool: "start_subagent",
      tag,
      isWarned,
      whose: "The main agent",
      place: "target: share/psyops",
      adds: `Adds a rule to ${context === share ? "share" : "share/intelligence"} and everything below it.`,
      always: "Always allow “start_subagent when target is share/psyops”",
      line: `${isWarned ? `${OUTSIDE}, in share/psyops. ` : ""}Nothing runs until you decide.`,
      approve: "Approve",
      deny: "Deny",
      chosen: null,
      isAlways: false,
      reason: null,
      why: null,
      isGone: false,
    });
    const colors: string[] = await page.evaluate(`(() => {
      const probe = document.createElement("i");
      probe.style.color = "var(--color-danger, var(--red))";
      ${entry(call.id)}.append(probe);
      const danger = getComputedStyle(probe).color;
      probe.remove();
      return [getComputedStyle(${entry(call.id)}).borderTopColor, danger];
    })()`);
    assert.equal(colors[0] === colors[1], isWarned, "the frame is red only outside");
    await press(page, call.id, "approve");
    assert.deepEqual(await sentAll(page, 1), [[{ id: call.id, decision: "approve" }]]);
  });
}

test("until its path is read a call may act outside, and nothing is claimed but that", async (t) => {
  const call = starts(psyops.id);
  const page = await openChat(browser, t, waitingChat(share, [call]), { held: [PSYOPS_PATH] });
  await waits(page, [call.id]);
  await ready(page, call.id, "approve");
  const before = await shown(page, call.id);
  assert.equal(before.tag, "May act outside share");
  assert.equal(before.isWarned, true);
  assert.equal(before.place, "target: a context whose name is being read");
  assert.equal(before.adds, "Reading which rule that adds…");
  assert.equal(await isTaken(page, call.id, "allows"), false);
  await pressAt(page, control(call.id, "allows"));
  assert.equal((await shown(page, call.id)).isAlways, false);

  const top = await page.evaluate(`${control(call.id, "approve")}.getBoundingClientRect().top`);
  await go(page, "window.holds[0]");
  await until(page, `!${entry(call.id)}.matches(".warned")`);
  await pressAt(page, control(call.id, "approve"));
  assert.deepEqual(await sent(page), [], "a press as the place becomes known is not taken");
  const { tag, isWarned, place } = await shown(page, call.id);
  assert.deepEqual(
    { tag, isWarned, place },
    { tag: null, isWarned: false, place: "target: share/psyops" },
  );
  assert.equal(
    await page.evaluate(`${control(call.id, "approve")}.getBoundingClientRect().top`),
    top,
    "the button stays where it was",
  );
  await press(page, call.id, "approve");
  assert.equal((await sentAll(page, 1)).length, 1);
});

test("a target that can't be read, or isn't named, leaves the call one that may act outside", async (t) => {
  const calls = [starts(UNKNOWN_TARGET), starts(7)];
  const page = await openChat(browser, t, waitingChat(intelligence, calls));
  await waits(
    page,
    calls.map(({ id }) => id),
  );
  for (const [{ id }, place] of [
    [calls[0], "target: a context that is gone, or whose name can't be read"],
    [calls[1], "target: a context that the call doesn't name"],
  ] as const) {
    await until(page, `${entry(id)}.querySelector(".adds").textContent.includes("can't be told")`);
    await ready(page, id, "approve");
    const said = await shown(page, id);
    assert.deepEqual([said.tag, said.isWarned, said.place], [MAY, true, place]);
    assert.equal(said.adds, "It can't be told which rule this adds.");
    assert.equal(await isTaken(page, id, "allows"), false);
  }
});

test("relay_to_subagent and stop_subagent act where the sub-agent they name works", async (t) => {
  const calls = [
    waitingCall("relay_to_subagent", { subagent_id: SWEEP.id, message: "Go on." }),
    waitingCall("stop_subagent", { subagent_id: NEAR.id }),
    waitingCall("stop_subagent", { subagent_id: UNKNOWN_TARGET }),
  ];
  const page = await openChat(browser, t, waitingChat(intelligence, calls, [SWEEP, NEAR]));
  await waits(
    page,
    calls.map(({ id }) => id),
  );
  await until(page, `${entry(calls[0].id)}.querySelector(".place .given") !== null`);
  const said = await Promise.all(calls.map(({ id }) => shown(page, id)));
  assert.deepEqual(
    said.map(({ tag, place }) => [tag, place]),
    [
      [OUTSIDE, "the sub-agent works in: share/psyops"],
      [null, "the sub-agent works in: share/intelligence"],
      [MAY, "acts on: a sub-agent that this chat doesn't list"],
    ],
  );
});

test("a sub-agent's call acts where it works, and one of nobody known says so in the main thread", async (t) => {
  const own = reads("tapes.csv", SWEEP.id);
  const unknown = reads("ferries.csv", UNKNOWN_TARGET);
  const page = await openChat(browser, t, waitingChat(intelligence, [own, unknown], [SWEEP]));
  await waits(page, [unknown.id]);
  const nobody = await shown(page, unknown.id);
  assert.equal(nobody.whose, "It can't be told which agent asks");
  assert.deepEqual([nobody.tag, nobody.isWarned], [MAY, true]);
  assert.equal(nobody.adds, "It can't be told where the rule would go.");
  assert.equal(await isTaken(page, unknown.id, "allows"), false);
  await pick(page, SWEEP.id);
  await waits(page, [own.id]);
  await until(page, `${entry(own.id)}.querySelector(".place .given") !== null`);
  const { whose, tag, place, adds, always } = await shown(page, own.id);
  assert.deepEqual(
    { whose, tag, place, adds, always },
    {
      whose: "Sub-agent Tape survey",
      tag: OUTSIDE,
      place: "works in: share/psyops",
      adds: "Adds a rule to share/psyops and everything below it.",
      always: "Always allow “read”",
    },
  );
});

test("always allow, ticked before the press, goes with an approval and never with a denial", async (t) => {
  for (const [name, decision] of [
    ["approve", { decision: "approve", always: true }],
    ["deny", { decision: "deny" }],
  ] as const) {
    const call = reads();
    const page = await openChat(browser, t, waitingChat(intelligence, [call]));
    await press(page, call.id, "allows");
    assert.equal((await shown(page, call.id)).isAlways, true);
    assert.deepEqual(await sent(page), [], "ticking it decides nothing");
    await press(page, call.id, name);
    assert.deepEqual(await sentAll(page, 1), [[{ id: call.id, ...decision }]]);
  }
});

test("with several, a press is kept and can be changed, and the last sends what its line counts", async (t) => {
  const calls = [reads("a.csv"), starts(psyops.id), reads("c.csv")];
  const [first, second, third] = calls;
  const page = await openChat(browser, t, waitingChat(intelligence, calls));
  await waits(
    page,
    calls.map(({ id }) => id),
  );
  assert.equal((await shown(page, first.id)).line, "Nothing is sent until all 3 are decided.");
  assert.equal((await shown(page, first.id)).approve, "Approve this one");
  await press(page, first.id, "approve");
  assert.equal(
    (await shown(page, first.id)).line,
    "Approved. You can change it until all are decided.",
  );
  await press(page, first.id, "deny");
  assert.equal((await shown(page, first.id)).chosen, "deny");
  await pressAt(page, control(first.id, "allows"));
  assert.equal((await shown(page, first.id)).isAlways, false, "a denial is never for always");
  await press(page, first.id, "approve");
  await press(page, first.id, "allows");
  await press(page, third.id, "deny");
  await reason(page, third.id, "Not that one.");
  assert.deepEqual(await sent(page), []);

  await ready(page, second.id, "approve");
  const last = await shown(page, second.id);
  assert.match(last.line, / This sends all 3: 1 allowed always, 1 denied, and this one\./);
  assert.deepEqual([last.approve, last.deny], ["Approve and send all", "Deny and send all"]);
  await press(page, second.id, "approve");
  assert.deepEqual(await sentAll(page, 1), [
    [
      { id: first.id, decision: "approve", always: true },
      { id: second.id, decision: "approve" },
      { id: third.id, decision: "deny", note: "Not that one." },
    ],
  ]);
});

test("the last line counts the choices out of view, and moves on as they come into it", async (t) => {
  const calls = [reads("a.csv"), reads("b.csv")];
  const page = await openChat(browser, t, waitingChat(intelligence, calls), { height: 600 });
  await press(page, calls[0].id, "approve");
  await ready(page, calls[1].id, "approve");
  const last = `${entry(calls[1].id)}.querySelector(".line > span").textContent`;
  await page.evaluate(`${control(calls[1].id, "deny")}.scrollIntoView({ block: "center" })`);
  await settle(page, 300);
  await until(
    page,
    `${last} === "This sends all 2: 1 approved, and this one. 1 of them is out of view."`,
  );
  await page.evaluate(
    `${entry(calls[0].id)}.querySelector(".arguments").scrollIntoView({ block: "start" })`,
  );
  await settle(page, 300);
  await until(page, `${last} === "This sends all 2: 1 approved, and this one."`);
});

test("a call that waits in another thread keeps the press, and its choice counts as out of view", async (t) => {
  const main = reads("a.csv");
  const sub = reads("b.csv", NEAR.id);
  const page = await openChat(browser, t, waitingChat(intelligence, [main, sub], [NEAR]));
  await waits(page, [main.id]);
  await press(page, main.id, "approve");
  assert.deepEqual(await sent(page), []);
  const link = `${CARD}.shadowRoot.querySelector("a.elsewhere")`;
  assert.equal(await page.evaluate(`${link}.textContent`), "Berth survey: 0 of 1 calls decided");
  await page.evaluate(`${link}.scrollIntoView({ block: "center" })`);
  await clickAt(page, link);
  await waits(page, [sub.id]);
  assert.equal(
    (await shown(page, sub.id)).line,
    "This sends all 2: 1 approved, and this one. 1 of them is out of view.",
  );
  await press(page, sub.id, "deny");
  assert.deepEqual(await sentAll(page, 1), [
    [
      { id: main.id, decision: "approve" },
      { id: sub.id, decision: "deny" },
    ],
  ]);
});

test("a press as the call arrives is not taken, nor is a second click's on another call", async (t) => {
  const calls = [reads("a.csv"), reads("b.csv")];
  const page = await openChat(browser, t, waitingChat(intelligence, calls));
  await until(page, `${control(calls[0].id, "approve")} != null`);
  await page.evaluate(`${control(calls[0].id, "approve")}.click()`);
  assert.equal((await shown(page, calls[0].id)).chosen, null);
  await ready(page, calls[0].id, "approve");
  await pressAt(page, control(calls[0].id, "approve"));
  await pressAt(page, control(calls[0].id, "approve"), 2);
  await settle(page, 200);
  assert.equal((await shown(page, calls[0].id)).chosen, "approve");
  assert.equal((await shown(page, calls[1].id)).chosen, null);
  assert.equal(await isTaken(page, calls[1].id, "deny"), false, "what the last press does is new");
  assert.deepEqual(await sent(page), []);
});

test("another layout, width, or agent shown holds each press for half a second anew", async (t) => {
  const calls = [reads("a.csv"), reads("b.csv", NEAR.id)];
  const [call, other] = calls;
  const page = await openChat(browser, t, waitingChat(intelligence, calls, [NEAR]));
  const changes: Record<string, () => Promise<unknown>> = {
    layout: () => chooseLayout(page, "places"),
    width: () =>
      page.cdp("Emulation.setDeviceMetricsOverride", {
        width: 900,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
      }),
  };
  for (const [name, change] of Object.entries(changes)) {
    await ready(page, call.id, "approve");
    await page.evaluate(`(() => {
      window.isHeld = false;
      new MutationObserver((_, watching) => {
        if (${takes(call.id, "approve")}) return;
        window.isHeld = true;
        watching.disconnect();
      }).observe(${control(call.id, "approve")}, { attributeFilter: ["aria-disabled"] });
    })()`);
    await change();
    await until(page, "window.isHeld").catch(() => assert.fail(`${name} holds nothing`));
  }
  await ready(page, call.id, "approve");
  await pick(page, NEAR.id);
  await waits(page, [other.id]);
  await page.evaluate(`${control(other.id, "approve")}.click()`);
  assert.equal((await shown(page, other.id)).chosen, null);
  await press(page, other.id, "approve");
  assert.equal((await shown(page, other.id)).chosen, "approve");
});

test("opening the reason holds no press back, its field takes the focus, and it goes with a denial", async (t) => {
  const call = reads();
  const page = await openChat(browser, t, waitingChat(intelligence, [call]), { height: 1400 });
  await ready(page, call.id, "deny");
  await page.evaluate(`(() => {
    window.wasHeld = false;
    new MutationObserver(() => {
      if (!(${takes(call.id, "deny")})) window.wasHeld = true;
    }).observe(${control(call.id, "deny")}, { attributeFilter: ["aria-disabled"] });
  })()`);
  await clickAt(page, control(call.id, "add-reason"));
  await until(page, `${CARD}.shadowRoot.activeElement?.localName === "textarea"`);
  await settle(page, 200);
  assert.equal(await page.evaluate("window.wasHeld"), false);
  await page.cdp("Input.insertText", { text: "Ask Rosa first." });
  await until(page, `${entry(call.id)}.querySelector("textarea").value !== ""`);
  await press(page, call.id, "deny");
  assert.deepEqual(await sentAll(page, 1), [
    [{ id: call.id, decision: "deny", note: "Ask Rosa first." }],
  ]);
});

test("the keyboard reaches each control in turn and decides, and a key held decides nothing", async (t) => {
  const calls = [reads("a.csv"), reads("b.csv")];
  const [first, second] = calls;
  const page = await openChat(browser, t, waitingChat(intelligence, calls), { height: 1400 });
  await ready(page, first.id, "approve");
  const active = `${CARD}.shadowRoot.activeElement`;
  await page.evaluate(`${VIEW}.querySelector(".session-agents").focus()`);
  const reached: string[] = [];
  for (let at = 0; at < 24 && reached.at(-1) !== "deny"; at += 1) {
    await key(page, "Tab");
    const name: string | null = await page.evaluate(`${active}?.closest("li")?.dataset.call
      === ${JSON.stringify(first.id)} ? ${active}.classList[1] ?? ${active}.classList[0] : null`);
    if (name !== null) reached.push(name);
  }
  assert.deepEqual(reached, ["allows", "add-reason", "approve", "deny"]);

  await page.evaluate(`${control(first.id, "approve")}.focus()`);
  await settle(page, 100);
  await until(page, takes(first.id, "approve"));
  const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" };
  for (let held = 0; held < 8; held += 1) {
    await page.cdp("Input.dispatchKeyEvent", { type: "keyDown", ...enter, autoRepeat: held > 0 });
  }
  await page.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...enter });
  await settle(page, 700);
  assert.equal((await shown(page, first.id)).chosen, null, "a key held");
  await until(page, takes(first.id, "approve"));
  await key(page, "Enter");
  await until(page, `${control(first.id, "approve")}.ariaPressed === "true"`);
  await settle(page, 700);
  assert.equal((await shown(page, second.id)).chosen, null);
  assert.deepEqual(await sent(page), []);

  await page.evaluate(`${control(second.id, "deny")}.focus()`);
  await settle(page, 100);
  await until(page, takes(second.id, "deny"));
  await key(page, "Enter");
  assert.deepEqual(await sentAll(page, 1), [
    [
      { id: first.id, decision: "approve" },
      { id: second.id, decision: "deny" },
    ],
  ]);
});

test("a call long enough to scroll can be reached and read by the keyboard", async (t) => {
  const call = starts(psyops.id, "Read each report. ".repeat(200));
  const page = await openChat(browser, t, waitingChat(intelligence, [call]));
  const box = `${entry(call.id)}?.querySelector(".arguments")`;
  await until(page, `${box}?.tabIndex === 0`);
  assert.equal(
    await page.evaluate(
      `${entry(call.id)}.querySelector(".goes-on").checkVisibility({ visibilityProperty: true })`,
    ),
    true,
  );
  const [height, room]: number[] = await page.evaluate(
    `[${box}.clientHeight, 10 * parseFloat(getComputedStyle(${box}).lineHeight) + 32]`,
  );
  assert.ok(height <= room, `${height}px, at most ${room}px`);
  await page.evaluate(`${box}.focus()`);
  await key(page, "End");
  await until(page, `${box}.scrollTop + ${box}.clientHeight >= ${box}.scrollHeight - 2`);
});

test("renaming the chat's context holds the press, and the tag says the new name", async (t) => {
  const call = starts(psyops.id);
  const page = await openChat(browser, t, waitingChat(intelligence, [call]));
  await ready(page, call.id, "approve");
  const dialog = `document.querySelector("dialog#context-rename")`;
  await page.evaluate(`navigation.navigate(new URL("contexts/${intelligence.id}", document.baseURI).href)
    .finished.then(() => undefined)`);
  await until(page, canDo("rename"));
  await clickAt(page, contextAction("rename"));
  await until(page, `${dialog}.open`);
  await page.evaluate("void history.back()");
  await until(page, `${entry(call.id)}?.checkVisibility()`);
  await page.evaluate(`${dialog}.querySelector("input[name=name]").value = "renamed"`);
  await until(page, `!${dialog}.querySelector("[type=submit]").disabled`);
  await clickAt(page, `${dialog}.querySelector("[type=submit]")`);
  await until(page, `!${dialog}.open`);
  await until(
    page,
    `${entry(call.id)}.querySelector(".warning sl-context-path").shadowRoot.textContent.includes("renamed")`,
  );
  await pressAt(page, control(call.id, "approve"));
  assert.deepEqual(await sent(page), []);
  assert.equal((await shown(page, call.id)).tag, "Acts outside share/renamed");
  await press(page, call.id, "approve");
  assert.equal((await sentAll(page, 1)).length, 1);
});

test("while the decisions are sent nothing can be pressed, and refused, only the last is open", async (t) => {
  const calls = [reads("a.csv"), reads("b.csv")];
  const [first, second] = calls;
  const page = await openChat(browser, t, waitingChat(intelligence, calls), {
    fixture: { resuming: () => "fails" },
  });
  await press(page, first.id, "approve");
  await ready(page, second.id, "approve");
  await page.evaluate(`void (window.held = window.hold("/decisions"))`);
  await press(page, second.id, "approve");
  await until(page, `${CARD}.busy`);
  await settle(page, 700);
  for (const { id } of calls) {
    for (const name of ["approve", "deny", "allows"] as const) {
      assert.equal(await isTaken(page, id, name), false, `${name} while the decisions are sent`);
    }
  }
  await pressAt(page, control(second.id, "deny"));
  await go(page);
  await until(
    page,
    `!${CARD}.busy && ${VIEW}.querySelector(".session-problem").textContent !== ""`,
  );
  await waits(page, [first.id, second.id]);
  assert.equal((await shown(page, first.id)).chosen, "approve");
  assert.equal((await shown(page, second.id)).chosen, null);
  assert.equal((await sent(page)).length, 1);
});

test("the buttons' descriptions tell the call whole, and it takes no focus and is announced once", async (t) => {
  const call = starts(psyops.id);
  const page = await openChat(browser, t, waitingChat(intelligence, [call]), {
    held: [PSYOPS_PATH],
  });
  await page.evaluate(`(() => {
    window.told = [];
    const live = document.querySelector(".notices-live");
    if (live.textContent !== "") window.told.push(live.textContent);
    new MutationObserver(() => window.told.push(live.textContent)).observe(live, {
      childList: true, characterData: true, subtree: true,
    });
  })()`);
  await waits(page, [call.id]);
  assert.equal(await page.evaluate(`document.activeElement === ${CARD}`), false);
  await go(page, "window.holds[0]");
  await until(page, `${entry(call.id)}.querySelector(".place .given") !== null`);
  await ready(page, call.id, "approve");
  await page.cdp("Accessibility.enable", {});
  const { result } = (await page.cdp("Runtime.evaluate", {
    expression: control(call.id, "approve"),
  })) as { result: { objectId: string } };
  const { nodes } = (await page.cdp("Accessibility.getPartialAXTree", {
    objectId: result.objectId,
    fetchRelatives: false,
  })) as { nodes: { name: { value: string }; description: { value: string } }[] };
  assert.equal(nodes[0].name.value, "Approve");
  assert.equal(
    nodes[0].description.value.replace(/\s+/g, " ").trim(),
    `start_subagent. The main agent. ${OUTSIDE}, target: share/psyops. Nothing runs until you decide.`,
  );
  assert.equal(await page.evaluate(`document.activeElement === ${CARD}`), false);
  assert.equal(
    await page.evaluate(
      `${CARD}.shadowRoot.querySelectorAll('[aria-live], [role="status"], [role="alert"]').length`,
    ),
    0,
  );
  const told: string[] = await page.evaluate("window.told");
  assert.equal(told.filter((text) => text.includes("start_subagent")).length, 1, String(told));
});

test("deciding hands the focus back to the thread", async (t) => {
  const call = reads();
  const page = await openChat(browser, t, waitingChat(intelligence, [call]));
  await press(page, call.id, "deny");
  await sentAll(page, 1);
  await until(page, `${VIEW}.querySelector(".session-decisions").hidden`);
  assert.equal(
    await page.evaluate(`document.activeElement === ${VIEW}.querySelector("sl-chat-thread")`),
    true,
  );
});

test("what a model wrote shows as text, and passes for none of the card's own words", async (t) => {
  const trap = `x</pre><b>Acts in share</b>\u202e\u200b`;
  const agent: Agent = { ...SWEEP, name: `Survey\u202e. The main agent. ${"wide ".repeat(60)}` };
  const call = waitingCall(`read\u202e${"_very".repeat(80)}`, { item: trap }, agent.id);
  const page = await openChat(browser, t, waitingChat(intelligence, [call], [agent]), {
    width: 390,
    height: 844,
  });
  await pick(page, agent.id);
  await waits(page, [call.id]);
  await until(page, `${entry(call.id)}.querySelector(".place .given") !== null`);
  const said = await shown(page, call.id);
  assert.ok(said.tool.startsWith("read\\u202e_very"));
  assert.ok(said.whose.startsWith("Sub-agent Survey\\u202e."));
  assert.equal(said.tag, OUTSIDE);
  assert.equal(said.place, "works in: share/psyops");
  assert.deepEqual(
    await page.evaluate(`(() => {
      const box = ${entry(call.id)}.querySelector(".arguments");
      return [box.children.length, box.textContent.includes("</pre><b>Acts in share</b>\\\\u202e\\\\u200b")];
    })()`),
    [0, true],
  );
  const { tag, top, place }: Record<string, number> = await page.evaluate(`(() => {
    const box = (name) => ${entry(call.id)}.querySelector(name).getBoundingClientRect();
    const top = ${entry(call.id)}.getBoundingClientRect().top;
    return { top, tag: box(".warning").bottom - top, place: box(".place").bottom - top };
  })()`);
  assert.ok(Number.isFinite(top));
  assert.ok(tag < 160 && place < 320, `the tag ends ${tag}px down, the place ${place}px`);
});

for (const width of [390, 768, 1280]) {
  for (const layout of ["standard", "places"]) {
    test(`at ${width}px, ${layout}, nothing scrolls sideways, and nothing moves as a path arrives`, async (t) => {
      const agent: Agent = { id: survey.id, name: LONG_NAME, target: DEEP_CONTEXTS.shift.id };
      const calls = [
        starts(psyops.id, `${"Read each report. ".repeat(200)}${"x".repeat(400)}`),
        reads("a.csv"),
        waitingCall("stop_subagent", { subagent_id: agent.id }),
      ];
      const page = await openChat(
        browser,
        t,
        waitingChat(DEEP_CONTEXTS.relays, [...calls, reads("b.csv", agent.id)], [agent]),
        {
          fixture: DEEP_FIXTURE,
          held: [PSYOPS_PATH],
          width,
          height: 800,
          layout,
        },
      );
      const ids = calls.map(({ id }) => id);
      await waits(page, ids);
      const places = () =>
        page.evaluate(`${CARD}.updateComplete.then(() => {
          const from = ${entry(ids[0])}.getBoundingClientRect().top;
          return [...${CARD}.shadowRoot.querySelectorAll("li, li > *, .options > *, .line, button")]
            .filter((it) => it.checkVisibility())
            .map((it) => {
              const { left, top, width, height } = it.getBoundingClientRect();
              return [it.className.replace("warned", ""), left, top - from, width, height];
            });
        })`);
      const sideways = () =>
        page.evaluate(`(() => {
          const wide = [];
          const look = (root) => {
            for (const it of root.querySelectorAll("*")) {
              if (it.matches(".visually-hidden, .session-agents")) continue;
              const scrolls = getComputedStyle(it).overflowX !== "visible";
              if (scrolls && it.clientWidth > 0 && it.scrollWidth > it.clientWidth + 1)
                wide.push(it.localName + "." + it.className);
              if (it.shadowRoot) look(it.shadowRoot);
            }
          };
          look(${VIEW});
          const { left, right } = ${CARD}.getBoundingClientRect();
          for (const it of ${CARD}.shadowRoot.querySelectorAll(".call *")) {
            const box = it.getBoundingClientRect();
            if (box.width > 0 && !it.closest("pre") && (box.left < left - 1 || box.right > right + 1))
              wide.push("out: " + it.localName + "." + it.className);
          }
          return wide;
        })()`);
      const before = await places();
      assert.deepEqual(await sideways(), []);
      await go(page, "window.holds[0]");
      await until(
        page,
        `${entry(ids[0])}.querySelector(".warning").textContent.startsWith("Acts outside")`,
      );
      assert.deepEqual(await sideways(), []);
      assert.deepEqual(await places(), before, "each part of each call keeps its box");
      await pick(page, agent.id);
      await until(page, `${CARD}.shadowRoot.querySelectorAll("li[data-call]").length === 1`);
      assert.deepEqual(await sideways(), []);
    });
  }
}

test("a long call opens at its beginning, its tool and its tag in view", async (t) => {
  const call = starts(psyops.id, "Read each report. ".repeat(200));
  const page = await openChat(browser, t, waitingChat(intelligence, [call]), { height: 720 });
  await waits(page, [call.id]);
  await until(
    page,
    `(() => {
      const frame = ${VIEW}.querySelector("sl-chat-thread").shadowRoot.querySelector(".frame");
      const [room, tag] = [frame, ${entry(call.id)}.querySelector(".warning")].map((it) =>
        it.getBoundingClientRect());
      return tag.top >= room.top && tag.bottom <= room.bottom;
    })()`,
  );
});

const DRAWN = `(() => {
  window.drawn = [];
  const { fetch } = window;
  window.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.includes(PART)) await new Promise((resolve) => setTimeout(resolve, WAIT));
    return fetch(request);
  };
  const look = () => {
    const card = document.querySelector("main > app-session sl-waiting-calls");
    if (card) card.style.letterSpacing = SPACING;
    const entry = card?.shadowRoot?.querySelector("li[data-call]");
    if (entry?.checkVisibility()) {
      const from = entry.getBoundingClientRect().top;
      const now = JSON.stringify([
        card.getBoundingClientRect().height,
        ...[...entry.querySelectorAll(".decides, .allows")].map((it) => {
          const { top, left, width, height } = it.getBoundingClientRect();
          return [top - from, left, width, height];
        }),
      ]);
      if (window.drawn.at(-1) !== now) window.drawn.push(now);
    }
    requestAnimationFrame(look);
  };
  look();
})()`;

const SPACED = ["-0.06em", "0.05em", "0.12em", "0.3em"];

for (const width of [390, 768, 1280]) {
  for (const [when, part, wait, spacing] of [
    ["at once", DEEP_CONTEXTS.relays.id, 0, ""],
    ["after 100ms", DEEP_CONTEXTS.relays.id, 100, ""],
    ["after 2s", DEEP_CONTEXTS.relays.id, 2000, ""],
    ["after 2s, the chat's own", "", 2000, ""],
    ...SPACED.flatMap((spacing) =>
      [
        ["after 600ms", DEEP_CONTEXTS.relays.id],
        ["after 600ms, the chat's own", ""],
      ].map(
        ([when, part]) => [`${when}, in letters ${spacing} apart,`, part, 600, spacing] as const,
      ),
    ),
  ] as const) {
    test(`at ${width}px, a path five deep that arrives ${when} moves nothing in the card once it shows`, async (t) => {
      const { relays } = DEEP_CONTEXTS;
      const [at, target] = part === "" ? [relays, psyops] : [intelligence, relays];
      const call = starts(target.id);
      const chat = waitingChat(at, [call]);
      const page = await openChat(browser, t, chat, { fixture: DEEP_FIXTURE, width });
      const source = DRAWN.replace("PART", JSON.stringify(`${part}/path`))
        .replace("WAIT", String(wait))
        .replace("SPACING", JSON.stringify(spacing));
      await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source });
      await page.goto(await page.evaluate("location.href"));
      if (wait > 300) {
        await until(page, `${entry(call.id)}?.querySelector(".warning") != null`);
        assert.match((await shown(page, call.id)).tag ?? "", /^May act outside/);
      }
      await until(
        page,
        `${entry(call.id)}?.querySelector(".place sl-context-path")?.shadowRoot.textContent
          .includes(${JSON.stringify(target.name)})`,
      );
      await settle(page, 300);
      assert.match((await shown(page, call.id)).tag ?? "", /^Acts outside/);
      const shapes: string[] = await page.evaluate("window.drawn");
      assert.deepEqual(shapes.slice(1), [], `drawn once, and as it stays: ${shapes[0]}`);
      const spaced = `getComputedStyle(${entry(call.id)}).letterSpacing`;
      assert.equal((await page.evaluate(spaced)) !== "normal", spacing !== "");
      const isLate = await page.evaluate(`${entry(call.id)}.querySelector(".held") !== null`);
      assert.equal(isLate, wait > 300, "whole from the first when the path comes in time");
      const more = await page.evaluate(`${entry(call.id)}.querySelectorAll("[data-more]").length`);
      assert.equal(more, 0, "all of it shows");
      await press(page, call.id, "approve");
      assert.equal((await sentAll(page, 1)).length, 1);
    });
  }
}

test("a late path longer than its room scrolls in it, by the keyboard too, and moves nothing", async (t) => {
  const long = Array.from({ length: 12 }, (_, n) => `the-section-number-${n}-of-the-archive`);
  const far = { ...psyops, id: "4d9a3f5b-7a6e-4c1d-8f4b-5e0a8b1c3dff", name: long.join("-") };
  const call = starts(far.id);
  const page = await openChat(browser, t, waitingChat(intelligence, [call]), {
    fixture: { contexts: [far] },
    held: [`${far.id}/path`],
    width: 390,
  });
  await waits(page, [call.id]);
  const height = `${entry(call.id)}.getBoundingClientRect().height`;
  const before = await page.evaluate(height);
  await go(page, "window.holds[0]");
  const box = `${entry(call.id)}.querySelector(".place > :first-child")`;
  await until(page, `${box}.matches("[data-more][tabindex='0']")`);
  assert.equal(await page.evaluate(height), before);
  assert.equal(
    await page.evaluate(`${entry(call.id)}.querySelector("[id^=line-]").closest("[data-more]")`),
    null,
    "what a press does stands beside the place, not in its scroll",
  );
  await page.evaluate(`${box}.focus()`);
  const ring = await page.evaluate(`(() => {
    const probe = document.createElement("i");
    probe.style.color = "var(--color-primary, var(--blue))";
    ${entry(call.id)}.append(probe);
    const blue = getComputedStyle(probe).color;
    probe.remove();
    const { outlineColor, outlineStyle, outlineWidth } = getComputedStyle(${box});
    return [outlineColor === blue, outlineStyle, outlineWidth];
  })()`);
  assert.deepEqual(ring, [true, "solid", "2px"], "the focus has its ring");
  await key(page, "End");
  await until(page, `${box}.scrollTop + ${box}.clientHeight >= ${box}.scrollHeight - 2`);
});
