// The buttons that take no press until they have stood for half a second, on a page of their own: a
// card in a shadow root, slotted into a thread that scrolls in another, pressed by the pointer, by
// touch and by keys. What covers, clips, moves or changes a button starts it anew; the person's own
// scrolling doesn't; a press counts only where it began and ended; and nothing runs with no button.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";
import { serve } from "@standards-lab/web-tooling/server.js";
import type { Server } from "@standards-lab/web-tooling/server.js";

import { clickAt, press } from "./support/app.ts";

const COMPONENTS = "src/components";

const PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Still buttons</title>
<style>
  body { margin: 0; font: 16px sans-serif; }
  x-thread { display: block; }
  .cover { position: fixed; margin: 0; padding: 0; border: 0; background: tan; }
</style>
<x-thread>
  <div id="above" style="height: 150px">Above</div>
  <x-card></x-card>
  <div id="below" style="height: 1200px">Below</div>
</x-thread>
<input id="elsewhere">
<script type="module">
  import { StillButtons } from "/still-buttons.ts";

  let frames = 0;
  const request = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (hear) => {
    frames += 1;
    return request(hear);
  };

  const listening = new Set();
  const listen = window.addEventListener.bind(window);
  window.addEventListener = (type, hear, options) => {
    listen(type, hear, options);
    listening.add(type);
    options?.signal?.addEventListener("abort", () => listening.delete(type));
  };

  customElements.define("x-thread", class extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" }).innerHTML =
        '<div class="frame" style="height: 420px; overflow: auto"><slot></slot></div>';
    }
  });

  customElements.define("x-card", class extends HTMLElement {
    controllers = [];
    heard = [];
    told = [];
    constructor() {
      super();
      this.attachShadow({ mode: "open" }).innerHTML = \`<form>
        <div><button type="button" id="open" style="width: 140px; height: 32px">Add a reason</button></div>
        <textarea id="reason" hidden style="display: block; height: 60px"></textarea>
        <label id="words"><input type="checkbox" id="always"> Always allow</label>
        <div>
          <button type="submit" id="approve" style="width: 140px; height: 32px; border-radius: 99px">Approve</button>
          <button type="button" id="deny" style="width: 140px; height: 32px; margin-left: 40px">Deny</button>
        </div>
        <input id="field">
      </form>\`;
      this.still = new StillButtons(this, (button, isReady) => {
        button.setAttribute("aria-disabled", String(!isReady));
        this.told.push(button.id + " " + isReady);
      });
      for (const id of ["approve", "deny", "always"]) {
        this.get(id).addEventListener("click", () => this.heard.push(id));
        this.still.hold(this.get(id), id);
      }
      this.shadowRoot.querySelector("form").addEventListener("submit", (event) => event.preventDefault());
    }
    get(id) { return this.shadowRoot.getElementById(id); }
    addController(controller) { this.controllers.push(controller); }
    connectedCallback() { for (const it of this.controllers) it.hostConnected(); }
    disconnectedCallback() { for (const it of this.controllers) it.hostDisconnected(); }
  });

  const card = document.querySelector("x-card");
  Object.assign(window, {
    card,
    frame: document.querySelector("x-thread").shadowRoot.querySelector(".frame"),
    frames: () => frames,
    listens: () => listening.size,
    drawn: async (count = 2) => {
      for (let left = count; left > 0; left -= 1) await new Promise((done) => request(done));
    },
    cover: (tag, x, y, width, height) => {
      const it = document.createElement(tag);
      it.className = "cover";
      Object.assign(it.style, { left: x + "px", top: y + "px", width: width + "px", height: height + "px" });
      document.body.append(it);
      return it;
    },
  });
  window.isLoaded = true;
</script>
</html>`;

let browser: Browser;
let server: Server;

before(async () => {
  browser = await launch();
  server = await serve({
    root: COMPONENTS,
    handler: async (request, response) => {
      const name = (request.url ?? "/").slice(1);
      if (name !== "" && !["still-buttons.ts", "standing.ts"].includes(name)) return false;
      const body =
        name === ""
          ? PAGE
          : stripTypeScriptTypes(await readFile(`${COMPONENTS}/${name}`, "utf8"), {
              mode: "strip",
            });
      response.writeHead(200, { "content-type": name === "" ? "text/html" : "text/javascript" });
      response.end(body);
      return true;
    },
  });
});
after(async () => {
  await browser?.close();
  await server?.stop();
});

const BUTTON = (id: string) => `card.get(${JSON.stringify(id)})`;
const READY = (id: string) => `card.still.isReady(${BUTTON(id)})`;

async function open(t: { after(fn: () => Promise<void>): void }): Promise<Page> {
  const page = await browser.open(`${server.origin}/`);
  t.after(() => page.close());
  await until(page, "window.isLoaded");
  return page;
}

const ready = (page: Page, id = "approve"): Promise<unknown> =>
  until(page, `${READY(id)} && ${BUTTON(id)}.getAttribute("aria-disabled") === "false"`);

const heard = (page: Page): Promise<string[]> => page.evaluate("card.heard");

const told = (page: Page): Promise<string[]> => page.evaluate("card.told");

const at = (page: Page, id: string): Promise<{ x: number; y: number }> =>
  page.evaluate(`(() => {
    const { x, y, width, height } = ${BUTTON(id)}.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  })()`);

const mouse = (page: Page, type: string, point: { x: number; y: number }): Promise<unknown> =>
  page.cdp("Input.dispatchMouseEvent", {
    type,
    ...point,
    button: type === "mouseMoved" ? "none" : "left",
    buttons: type === "mouseReleased" ? 0 : 1,
    clickCount: 1,
  });

const ENTER = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
const SPACE = { key: " ", code: "Space", windowsVirtualKeyCode: 32 };
const TEXT: Record<string, string> = { Enter: "\r", " ": " " };

async function key(
  page: Page,
  type: "keyDown" | "keyUp",
  which: typeof ENTER,
  more: Record<string, unknown> = {},
): Promise<void> {
  const text = type === "keyDown" ? { text: TEXT[which.key] } : {};
  await page.cdp("Input.dispatchKeyEvent", { type, ...which, ...text, ...more });
}

async function changed(page: Page, id: string, change: string): Promise<boolean> {
  return page.evaluate(`(async () => {
    ${change};
    await drawn();
    return !${READY(id)};
  })()`);
}

for (const motion of ["no-preference", "reduce"]) {
  test(`a button is shown disabled and takes no click until it has stood for half a second, motion ${motion}`, async (t) => {
    const page = await open(t);
    await page.cdp("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: motion }],
    });
    const stood: number = await page.evaluate(`(async () => {
    const button = ${BUTTON("approve")};
    card.still.hold(button, "anew");
    const start = performance.now();
    if (button.getAttribute("aria-disabled") !== "true") return -1;
    button.click();
    while (!card.still.isReady(button) && performance.now() - start < 9000) await drawn(1);
    return performance.now() - start;
  })()`);
    assert.ok(stood >= 500 && stood < 9000, `it stood for ${stood} ms`);
    assert.deepEqual(await heard(page), []);
    await clickAt(page, BUTTON("approve"));
    assert.deepEqual(await heard(page), ["approve"]);
  });
}

test("a stalled page is no head start", async (t) => {
  const page = await open(t);
  const isReady = await page.evaluate(`(async () => {
    card.still.hold(${BUTTON("approve")}, "anew");
    await drawn();
    for (const start = performance.now(); performance.now() - start < 1500; );
    await drawn(1);
    return ${READY("approve")};
  })()`);
  assert.equal(isReady, false);
  await ready(page);
});

test("a click never reaches a button that keeps changing, by pointer or by key", async (t) => {
  const page = await open(t);
  await ready(page);
  await page.evaluate(`(() => {
    let turn = 0;
    window.restless = setInterval(() => card.still.hold(${BUTTON("approve")}, String((turn += 1))), 20);
    ${BUTTON("approve")}.focus();
  })()`);
  await until(page, `!${READY("approve")}`);
  await clickAt(page, BUTTON("approve"));
  await press(page, "Enter");
  await key(page, "keyDown", SPACE);
  await key(page, "keyUp", SPACE);
  assert.deepEqual(await heard(page), []);
  await page.evaluate("clearInterval(restless)");
  await ready(page);
  await clickAt(page, BUTTON("approve"));
  assert.deepEqual(await heard(page), ["approve"]);
});

test("a dialog, a hint over an edge, or a frame's end over it holds a button", async (t) => {
  const page = await open(t);
  const covers = {
    dialog: `window.it = document.body.appendChild(document.createElement("dialog")); it.showModal()`,
    corner: `const { right, bottom } = ${BUTTON("approve")}.getBoundingClientRect();
      window.it = cover("div", right - 24, bottom - 6, 60, 40)`,
    hint: `const { x, y } = ${BUTTON("approve")}.getBoundingClientRect();
      window.it = cover("div", x + 50, y - 20, 24, 24); it.popover = "manual"; it.showPopover()`,
  };
  for (const [name, change] of Object.entries(covers)) {
    await ready(page);
    assert.equal(await changed(page, "approve", change), true, name);
    await page.evaluate("drawn(60)");
    assert.equal(await page.evaluate(READY("approve")), false, name);
    await page.evaluate("it.remove()");
  }
  await ready(page);
  const clip = `const { bottom } = ${BUTTON("approve")}.getBoundingClientRect();
    frame.style.height = bottom - frame.getBoundingClientRect().y - 3 + "px"`;
  assert.equal(await changed(page, "approve", clip), true);
  await page.evaluate("drawn(60)");
  assert.equal(await page.evaluate(READY("approve")), false);
});

test("a disabled button isn't ready, and stands anew once enabled", async (t) => {
  const page = await open(t);
  await ready(page);
  assert.equal(await changed(page, "approve", `${BUTTON("approve")}.disabled = true`), true);
  await page.evaluate("drawn(60)");
  assert.equal(await changed(page, "approve", `${BUTTON("approve")}.disabled = false`), true);
  await ready(page);
});

test("a move by the page starts a button anew: room above, a scroll, a width, a zoom", async (t) => {
  const page = await open(t);
  const moves = {
    room: `document.querySelector("#above").style.height = "170px"`,
    scroll: "frame.scrollTop = 30",
    size: `${BUTTON("approve")}.style.width = "150px"`,
    zoom: `document.body.style.zoom = "1.25"`,
  };
  for (const [name, change] of Object.entries(moves)) {
    await ready(page);
    assert.equal(await changed(page, "approve", change), true, name);
  }
  await ready(page);
  await page.evaluate("card.told.length = 0");
  await page.cdp("Emulation.setDeviceMetricsOverride", {
    width: 900,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await until(page, `card.told.includes("approve false")`);
  await ready(page);
});

test("a page zoomed by two fingers takes a press only where the button is in sight", async (t) => {
  const page = await open(t);
  await page.cdp("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 720,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await ready(page, "deny");
  await page.cdp("Emulation.setPageScaleFactor", { pageScaleFactor: 3 });
  await until(page, `visualViewport.scale > 2 && !${READY("deny")}`);
  await page.evaluate("drawn(60)");
  assert.equal(await page.evaluate(READY("deny")), false);
});

for (const zoom of [1, 1.25]) {
  test(`the person's own wheel holds nothing at zoom ${zoom}, but the page's scroll with it does`, async (t) => {
    const page = await open(t);
    await page.evaluate(`document.body.style.zoom = "${zoom}"`);
    await ready(page);
    await page.evaluate("drawn(20)");
    await ready(page);
    await page.evaluate("card.told.length = 0");
    const point = await at(page, "approve");
    const wheel = { type: "mouseWheel", ...point, deltaX: 0, deltaY: 60 };
    await page.cdp("Input.dispatchMouseEvent", wheel);
    await until(page, "frame.scrollTop > 40");
    await page.evaluate("drawn(20)");
    assert.deepEqual(await told(page), []);
    await page.evaluate(`frame.addEventListener("wheel", () => {
      document.querySelector("#below").style.height = "1300px";
      frame.scrollTop += 25;
    }, { once: true })`);
    await page.cdp("Input.dispatchMouseEvent", { ...wheel, deltaY: 1 });
    await until(page, `card.told.includes("approve false")`);
  });
}

test("a scroll by touch or by dragging the scroll bar is the person's own", async (t) => {
  const page = await open(t);
  await ready(page, "deny");
  await page.evaluate("card.told.length = 0");
  const bar: { x: number; y: number } = await page.evaluate(`(() => {
    const { right, top } = frame.getBoundingClientRect();
    return { x: right - 5, y: top + 40 };
  })()`);
  await page.evaluate(`frame.addEventListener("pointermove", (event) => {
    if (event.buttons === 1) frame.scrollTop += 6;
  })`);
  await mouse(page, "mousePressed", bar);
  for (let y = 4; y <= 20; y += 4) await mouse(page, "mouseMoved", { x: bar.x, y: bar.y + y });
  await until(page, "frame.scrollTop > 20");
  await mouse(page, "mouseReleased", { x: bar.x, y: bar.y + 20 });
  await page.evaluate("drawn(10)");
  assert.deepEqual(await told(page), []);

  await page.cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  const dragged: number = await page.evaluate("frame.scrollTop");
  const touch = (type: string, y?: number) =>
    page.cdp("Input.dispatchTouchEvent", {
      type,
      touchPoints: y === undefined ? [] : [{ x: 600, y }],
    });
  await touch("touchStart", 200);
  for (let y = 190; y >= 150; y -= 10) await touch("touchMove", y);
  await touch("touchEnd");
  await until(page, `frame.scrollTop > ${dragged + 15}`);
  await page.evaluate("drawn(10)");
  assert.deepEqual(await told(page), []);
});

test("scrolled into view by the person, a button stands there first", async (t) => {
  const page = await open(t);
  await page.evaluate(`frame.scrollTop = 900`);
  await until(page, `!${READY("approve")}`);
  await page.evaluate("drawn(60)");
  await page.evaluate("card.told.length = 0");
  await page.cdp("Input.dispatchMouseEvent", {
    type: "mouseWheel",
    x: 100,
    y: 100,
    deltaX: 0,
    deltaY: -2000,
  });
  await until(page, "frame.scrollTop === 0");
  await ready(page);
  assert.ok((await told(page)).includes("approve true"));
});

const REASON = `${BUTTON("open")}.addEventListener("click", () => {
  card.still.movedByPerson();
  ${BUTTON("reason")}.hidden = false;
  ${BUTTON("reason")}.style.display = "block";
})`;

test("opening the reason holds nothing, but for what it brings beneath the pointer", async (t) => {
  const page = await open(t);
  await page.evaluate(`${BUTTON("reason")}.style.display = "none"; ${REASON}`);
  await page.evaluate("drawn(40)");
  await ready(page, "deny");
  await page.evaluate("card.told.length = 0");
  const before = await at(page, "deny");
  await clickAt(page, BUTTON("open"));
  await page.evaluate("drawn(10)");
  assert.ok((await at(page, "deny")).y > before.y + 40, "the reason makes room");
  assert.deepEqual(await told(page), []);

  await page.evaluate(`${BUTTON("open")}.addEventListener("click", () => {
    const { y } = ${BUTTON("approve")}.getBoundingClientRect();
    const rise = y - ${BUTTON("open")}.getBoundingClientRect().y;
    ${BUTTON("open")}.style.visibility = "hidden";
    card.style.cssText = "display: block; translate: 0 " + -rise + "px";
  })`);
  await clickAt(page, BUTTON("open"));
  await until(page, `card.told.includes("approve false")`);
  assert.ok(!(await told(page)).includes("deny false"));
  await ready(page);
});

test("a press has to begin and end on one button, ready both times", async (t) => {
  const page = await open(t);
  await ready(page);
  const [approve, deny] = [await at(page, "approve"), await at(page, "deny")];
  for (const [from, to] of [
    [approve, deny],
    [deny, approve],
    [{ x: 600, y: 100 }, approve],
  ]) {
    await mouse(page, "mousePressed", from);
    await mouse(page, "mouseMoved", to);
    await mouse(page, "mouseReleased", to);
  }
  assert.deepEqual(await heard(page), []);

  await ready(page);
  await mouse(page, "mousePressed", approve);
  await page.evaluate(`card.still.hold(${BUTTON("approve")}, "approve and send all")`);
  await ready(page);
  await mouse(page, "mouseReleased", approve);
  assert.deepEqual(await heard(page), [], "it came to mean something else beneath the press");
  await clickAt(page, BUTTON("approve"));
  assert.deepEqual(await heard(page), ["approve"]);
});

test("Enter and Space press once let go, and held do nothing", async (t) => {
  const page = await open(t);
  await ready(page);
  await page.evaluate(`${BUTTON("approve")}.focus()`);
  for (const which of [ENTER, SPACE]) {
    await key(page, "keyDown", which);
    for (let count = 0; count < 3; count += 1) {
      await key(page, "keyDown", which, { autoRepeat: true });
    }
    await key(page, "keyUp", which);
    assert.deepEqual(await heard(page), [], `held ${which.code}`);
  }
  await key(page, "keyDown", ENTER, { modifiers: 2 });
  await key(page, "keyUp", ENTER, { modifiers: 2 });
  await key(page, "keyDown", ENTER, { modifiers: 8 });
  await key(page, "keyUp", ENTER);
  assert.deepEqual(await heard(page), [], "with a modifier");
  await key(page, "keyDown", ENTER);
  assert.deepEqual(await heard(page), [], "Enter that is still down");
  await key(page, "keyUp", ENTER);
  assert.deepEqual(await heard(page), ["approve"]);
  await key(page, "keyDown", SPACE);
  await key(page, "keyUp", SPACE);
  assert.deepEqual(await heard(page), ["approve", "approve"]);
});

test("a key that went down elsewhere does nothing on the button that takes the focus", async (t) => {
  const page = await open(t);
  await ready(page);
  for (const which of [ENTER, SPACE]) {
    await page.evaluate(`document.querySelector("#elsewhere").focus()`);
    await key(page, "keyDown", which);
    await page.evaluate(`${BUTTON("approve")}.focus()`);
    await key(page, "keyDown", which, { autoRepeat: true });
    await until(page, `!${READY("approve")}`);
    await ready(page);
    await key(page, "keyUp", which);
    assert.deepEqual(await heard(page), [], which.code);
  }
  await page.evaluate(`${BUTTON("field")}.focus()`);
  await ready(page);
  await press(page, "Enter");
  assert.deepEqual(await heard(page), [], "Enter in a field of the form");
});

test("a tick box is held too, by its words as by itself, and keeps its state", async (t) => {
  const page = await open(t);
  await ready(page, "always");
  await page.evaluate(
    `card.still.hold(${BUTTON("always")}, "a rule elsewhere"); ${BUTTON("words")}.click()`,
  );
  assert.equal(await page.evaluate(`${BUTTON("always")}.checked`), false);
  await ready(page, "always");
  await clickAt(page, BUTTON("words"));
  assert.equal(await page.evaluate(`${BUTTON("always")}.checked`), true);
  assert.deepEqual(await heard(page), ["always"]);
});

test("a touch presses, and a click that a script or a screen reader makes counts when ready", async (t) => {
  const page = await open(t);
  await ready(page);
  await page.cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  const touchPoints = [await at(page, "approve")];
  await page.cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
  await page.cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await until(page, "card.heard.length === 1");
  await ready(page, "deny");
  await until(page, `(${BUTTON("deny")}.click(), card.heard.includes("deny"))`);
  assert.deepEqual(await heard(page), ["approve", "deny"]);
});

test("a page out of sight starts every button anew", async (t) => {
  const page = await open(t);
  await ready(page);
  const isHeld = await page.evaluate(`(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    return !${READY("approve")};
  })()`);
  assert.equal(isHeld, true);
  await page.evaluate("drawn(60)");
  assert.equal(await page.evaluate(READY("approve")), false);
  await page.evaluate(`delete document.visibilityState;
    document.dispatchEvent(new Event("visibilitychange"))`);
  await ready(page);
});

test("nothing runs with no button or no host, and one taken out never takes a press unheld", async (t) => {
  const page = await open(t);
  await ready(page);
  const ran = () =>
    page.evaluate(`(async () => {
      await drawn();
      const before = frames();
      await drawn(10);
      return frames() - before;
    })()`);
  assert.ok((await ran()) > 0);
  assert.ok((await page.evaluate("listens()")) > 0);

  await page.evaluate(`window.thread = card.parentElement; card.remove()`);
  assert.equal(await ran(), 0, "with the host gone");
  assert.equal(await page.evaluate("listens()"), 0);
  await page.evaluate(`${BUTTON("approve")}.click()`);
  await page.evaluate(`thread.prepend(card); ${BUTTON("approve")}.click()`);
  assert.deepEqual(await heard(page), []);
  await ready(page);

  await page.evaluate(
    `window.gone = ${BUTTON("approve")}; window.home = gone.parentElement; gone.remove()`,
  );
  await page.evaluate("drawn()");
  assert.equal(await page.evaluate("card.still.isReady(gone)"), false);
  await page.evaluate("home.prepend(gone)");
  await page.evaluate("drawn(60)");
  await page.evaluate("gone.click()");
  assert.deepEqual(await heard(page), []);

  await page.evaluate(`for (const id of ["deny", "always"]) card.still.release(card.get(id))`);
  assert.equal(await ran(), 0, "with no button held");
  assert.equal(await page.evaluate("listens()"), 0);
  await page.evaluate(`${BUTTON("deny")}.click()`);
  assert.deepEqual(await heard(page), ["deny"]);
});
