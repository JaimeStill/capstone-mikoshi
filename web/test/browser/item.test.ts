// An item's view under a context: its name as the heading in its bar, then its content in
// sl-artifact-viewer, read through the fixture API's content route as text or as a Blob, as the
// viewer's viewOf asks for its media type, each fixture item's kind shown in its view: audio in its
// element, a PDF in a frame, a Word document as the note with a download link, Markdown rendered,
// and JSON formatted. Until the item is read, the content's place says so. A content read that
// fails, and an item that can't be read, show the viewer's error state with the problem. An
// analysis shows its origin in sl-analysis-origin, each field its kind keeps, its contexts labelled
// by their paths and its items by their names, each a link: a context to its view and an item to
// its view under the context the citations were resolved in, and following one navigates there. A
// file shows no origin. A long text alone scrolls, from anywhere over it; an analysis shares the
// height with its origin; what stands over them takes half the view at most. Download has the
// browser save the content under the item's name. The read of an item's events ends with its view.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import {
  API,
  APPROVAL,
  CONTEXTS,
  DEEP_CONTEXTS,
  ITEMS,
  LONG_FILE,
  LONG_ITEM,
  LONG_ITEM_FIXTURE,
  LONG_NAMED,
  SESSIONS,
} from "./support/api.ts";
import type { Placed } from "./support/api.ts";
import { clickAt, mounted, openWith, press, route } from "./support/app.ts";
import { resize } from "./support/arranged.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

let browser: Browser;
let app: Served;

before(async () => {
  browser = await launch();
  app = await serveBuild();
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

async function open(
  path: string,
  t: { after(fn: () => Promise<void>): void },
  prepare: (page: Page) => Promise<unknown> = async () => {},
  served = app,
): Promise<Page> {
  const page = await openWith(browser, "about:blank", async (page) => {
    await page.cdp("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await prepare(page);
  });
  t.after(() => page.close());
  await page.goto(`${served.origin}${served.base}${path}`);
  await mounted(page, "app-item");
  return page;
}

const VIEW = `document.querySelector("main > app-item")`;
const VIEWER = `${VIEW}.querySelector("sl-artifact-viewer")`;
const ORIGIN = `${VIEW}.querySelector("sl-analysis-origin")`;

const itemPath = (context: string, { item }: Placed) => `contexts/${context}/items/${item.id}`;

interface Viewed {
  state: string;
  name: string;
  contentType: string;
  content: "text" | "blob";
  text: string | null;
  sha256: string;
  shown: string[];
}

async function viewed(page: Page): Promise<Viewed> {
  await until(page, `${VIEWER}?.getAttribute("state") === "ready"`);
  return page.evaluate(`(async () => {
    const viewer = ${VIEWER};
    await viewer.updateComplete;
    const content = viewer.content;
    const bytes = content instanceof Blob
      ? await content.arrayBuffer()
      : new TextEncoder().encode(content);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const root = viewer.shadowRoot;
    const shown = [
      ["audio", "audio"],
      ["pdf", "iframe.pdf"],
      ["unsupported", ".note.unsupported"],
      ["download", "a.download"],
      ["markdown", ".markdown"],
      ["text", "pre.body"],
    ].filter(([, selector]) => root.querySelector(selector)).map(([name]) => name);
    return {
      state: viewer.state,
      name: viewer.name,
      contentType: viewer.contentType,
      content: content instanceof Blob ? "blob" : "text",
      text: content instanceof Blob ? null : content,
      sha256: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join(""),
      shown,
    };
  })()`);
}

const PSYOPS = CONTEXTS.psyops.id;
const INTELLIGENCE = CONTEXTS.intelligence.id;

const kinds: [
  name: string,
  context: string,
  placed: Placed,
  content: "text" | "blob",
  shown: string[],
][] = [
  ["audio", PSYOPS, ITEMS.tape1, "blob", ["audio"]],
  ["a Word document", CONTEXTS.share.id, ITEMS.opord, "blob", ["unsupported", "download"]],
  ["a PDF", INTELLIGENCE, ITEMS.plan, "blob", ["pdf"]],
  ["Markdown", INTELLIGENCE, ITEMS.notes, "text", ["markdown"]],
  ["a JSON record", INTELLIGENCE, ITEMS.contact, "text", ["text"]],
  ["a Markdown analysis", PSYOPS, ITEMS.summary, "text", ["markdown"]],
];

describe("each item's content shows in the viewer", () => {
  for (const [name, context, placed, as, shown] of kinds) {
    test(`${name}, ${placed.item.media_type}, read as ${as === "text" ? "text" : "a Blob"}`, async (t) => {
      const page = await open(itemPath(context, placed), t);
      const { item, content } = placed;
      const view = await viewed(page);
      assert.deepEqual(view, {
        state: "ready",
        name: item.name,
        contentType: item.media_type,
        content: as,
        text: as === "text" ? content.toString("utf8") : null,
        sha256: item.sha256,
        shown,
      });
      assert.equal(
        await page.evaluate(`${VIEW}.querySelector("h2.action-bar-name").textContent`),
        item.name,
      );
    });
  }
});

const errorNote = (page: Page): Promise<string> =>
  page.evaluate(
    `${VIEWER}.shadowRoot.querySelector(".note.error").textContent.replace(/\\s+/g, " ").trim()`,
  );

test("a content read that fails shows the viewer's error state with the problem", async (t) => {
  const page = await open(itemPath(PSYOPS, ITEMS.summary), t, async (page) => {
    page.on("Fetch.requestPaused", ({ requestId }: { requestId: string }) => {
      const body = JSON.stringify({
        type: "about:blank",
        title: "Service Unavailable",
        status: 503,
        detail: "the database is unreachable",
      });
      void page
        .cdp("Fetch.fulfillRequest", {
          requestId,
          responseCode: 503,
          responseHeaders: [{ name: "content-type", value: "application/problem+json" }],
          body: Buffer.from(body).toString("base64"),
        })
        .catch(() => {});
    });
    await page.cdp("Fetch.enable", { patterns: [{ urlPattern: "*/api/items/*/content" }] });
  });
  await until(page, `${VIEWER}?.getAttribute("state") === "error"`);
  assert.equal(
    await errorNote(page),
    "Couldn't load this artifact. Service Unavailable: the database is unreachable",
  );
  assert.equal(
    await page.evaluate(`${VIEW}.querySelector("h2.action-bar-name").textContent`),
    ITEMS.summary.item.name,
  );
});

const refused =
  (path: string) =>
  async (page: Page): Promise<void> => {
    page.on("Fetch.requestPaused", ({ requestId }: { requestId: string }) => {
      void page.cdp("Fetch.failRequest", { requestId, errorReason: "Failed" }).catch(() => {});
    });
    await page.cdp("Fetch.enable", { patterns: [{ urlPattern: `*/api/${path}` }] });
  };

test("an item that can't be read shows the viewer's error state", async (t) => {
  const page = await open(
    itemPath(PSYOPS, ITEMS.tape1),
    t,
    refused(`items/${ITEMS.tape1.item.id}`),
  );
  await until(page, `${VIEWER}?.getAttribute("state") === "error"`);
  assert.match(await errorNote(page), /^Couldn't load this artifact\. Network error/);
  assert.equal(await page.evaluate(`${VIEW}.querySelector(".item-origin").hidden`), true);
});

for (const [width, context, placed] of [
  [1280, INTELLIGENCE, ITEMS.contact],
  [390, DEEP_CONTEXTS.relays.id, LONG_ITEM],
] as const) {
  test(`at ${width}px, until it is read, the content's place says so, and nothing moves as it arrives`, async (t) => {
    const served = await serveBuild({ fixture: LONG_ITEM_FIXTURE });
    t.after(() => served.stop());
    const path = `items/${placed.item.id}`;
    const held = Promise.withResolvers<string>();
    const page = await open(
      itemPath(context, placed),
      t,
      async (page) => {
        await resize(page, width, 720);
        page.on("Fetch.requestPaused", ({ requestId }: { requestId: string }) =>
          held.resolve(requestId),
        );
        await page.cdp("Fetch.enable", { patterns: [{ urlPattern: `*/api/${path}` }] });
        await page.cdp("Page.addScriptToEvaluateOnNewDocument", {
          source: `window.shifts = [];
        new PerformanceObserver((list) => {
          for (const { sources } of list.getEntries()) {
            shifts.push(...sources.map(({ node }) => node)
              .filter((node) => node && document.querySelector("main").contains(node))
              .map((node) => node.className || node.nodeName));
          }
        }).observe({ type: "layout-shift", buffered: true });`,
        });
      },
      served,
    );
    const requestId = await held.promise;
    const says = `${VIEW}.querySelector(".item-shown > .item-waiting")`;
    await until(page, `${says}?.checkVisibility({ visibilityProperty: true })`);
    assert.deepEqual(
      await page.evaluate(`[${says}.textContent, ${says}.getAttribute("role"),
      ${VIEWER}.checkVisibility({ visibilityProperty: true }),
      ${VIEW}.querySelector(".action-bar").checkVisibility({ visibilityProperty: true })]`),
      ["Reading the file…", "status", false, false],
    );
    await page.cdp("Fetch.continueRequest", { requestId });
    await viewed(page);
    assert.equal(await page.evaluate(says), null);
    assert.equal(
      await page.evaluate(`${VIEWER}.checkVisibility({ visibilityProperty: true })`),
      true,
    );
    assert.deepEqual(await page.evaluate("shifts"), []);
  });
}

test("the read of an item's events ends as the item is left", async (t) => {
  const reads = new Map<string, string>();
  const ended: string[] = [];
  const page = await open(itemPath(PSYOPS, ITEMS.tape1), t, async (page) => {
    page.on(
      "Network.requestWillBeSent",
      ({ requestId, request }: { requestId: string; request: { url: string } }) => {
        const item = new URL(request.url).searchParams.get("item");
        if (request.url.includes("/events?") && item) reads.set(requestId, item);
      },
    );
    page.on("Network.loadingFailed", ({ requestId }: { requestId: string }) => {
      const item = reads.get(requestId);
      if (item) ended.push(item);
    });
    await page.cdp("Network.enable");
  });
  await viewed(page);
  await page.evaluate(`navigation.navigate(
    new URL("${itemPath(INTELLIGENCE, ITEMS.contact)}", document.baseURI).href)
    .finished.then(() => undefined)`);
  await until(page, `${VIEW}?.getAttribute("item") === "${ITEMS.contact.item.id}"`);
  await viewed(page);
  for (const end = Date.now() + 5000; ended.length === 0 && Date.now() < end;) {
    await page.evaluate("new Promise((resolve) => setTimeout(resolve, 25))");
  }
  assert.deepEqual([...reads.values()], [ITEMS.tape1.item.id, ITEMS.contact.item.id]);
  assert.deepEqual(ended, [ITEMS.tape1.item.id]);
});

test("a file shows no origin", async (t) => {
  const page = await open(itemPath(PSYOPS, ITEMS.tape1), t);
  await viewed(page);
  assert.equal(await page.evaluate(`${VIEW}.querySelector(".item-origin").hidden`), true);
  assert.equal(await page.evaluate(`${ORIGIN}`), null);
});

interface Field {
  text: string;
  links: { text: string; href: string }[];
}

async function origin(page: Page): Promise<Record<string, Field>> {
  await until(
    page,
    `${ORIGIN}?.shadowRoot?.querySelector('[data-field="kind"]') &&
      [...${ORIGIN}.shadowRoot.querySelectorAll("a")].every((link) =>
        !/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(link.textContent))`,
  );
  return page.evaluate(`Object.fromEntries([...${ORIGIN}.shadowRoot.querySelectorAll(".field")].map(
    (field) => [field.dataset.field, {
      text: field.querySelector("dd").textContent.replace(/\\s+/g, " ").trim(),
      links: [...field.querySelectorAll("dd a")].map((link) => ({
        text: link.textContent.trim(),
        href: link.getAttribute("href"),
      })),
    }],
  ))`);
}

const contextLink = (text: string, id: string) => ({ text, href: `contexts/${id}` });
const itemLink = (context: string, { item }: Placed) => ({
  text: item.name,
  href: `contexts/${context}/items/${item.id}`,
});

test("a saved answer shows its kind, context, session and turn, model, messages, system prompt, and citations", async (t) => {
  const page = await open(itemPath(PSYOPS, ITEMS.summary), t);
  const fields = await origin(page);
  const data = ITEMS.summary.origin!;
  assert.deepEqual(Object.keys(fields), [
    "kind",
    "context",
    "session",
    "turn",
    "model",
    "messages",
    "system-prompt",
    "citations",
  ]);
  assert.equal(fields.kind.text, "Saved answer");
  assert.deepEqual(fields.context.links, [contextLink("share/psyops", PSYOPS)]);
  assert.equal(fields.session.text, SESSIONS.psyops);
  assert.equal(fields.turn.text, "3");
  assert.equal(fields.model.text, data.model);
  for (const message of data.messages!) assert.ok(fields.messages.text.includes(message));
  assert.ok(fields["system-prompt"].text.includes(data.system_prompt!));
  assert.deepEqual(fields.citations.links, [
    itemLink(PSYOPS, ITEMS.tape1),
    itemLink(PSYOPS, ITEMS.tape2),
  ]);
  assert.ok(fields.citations.text.includes("h1"));
  assert.ok(fields.citations.text.includes("h2"));
  assert.ok(fields.citations.text.includes("transcript"));
  const [first] = data.citations[0].occurrences;
  assert.ok(
    fields.citations.text.includes(`sha256:${first.chunk.source_text_sha256.slice(0, 12)}…`),
  );
  assert.ok(fields.citations.text.includes(`chunker 1, index 0, bytes 0–412`));
  assert.ok(await page.evaluate(`${ORIGIN}.matches(":state(saved-answer)")`));
});

test("an extraction shows its instruction and schema, and no turn or messages", async (t) => {
  const page = await open(itemPath(INTELLIGENCE, ITEMS.entities), t);
  const fields = await origin(page);
  const data = ITEMS.entities.origin!;
  assert.deepEqual(Object.keys(fields), [
    "kind",
    "context",
    "session",
    "model",
    "instruction",
    "schema",
    "citations",
  ]);
  assert.equal(fields.kind.text, "Extraction");
  assert.deepEqual(fields.context.links, [contextLink("share/intelligence", INTELLIGENCE)]);
  assert.equal(fields.instruction.text, data.instruction);
  const schema: string = await page.evaluate(
    `${ORIGIN}.shadowRoot.querySelector('[data-field="schema"] pre').textContent`,
  );
  assert.deepEqual(JSON.parse(schema), data.schema);
  assert.deepEqual(fields.citations.links, [
    itemLink(INTELLIGENCE, ITEMS.notes),
    itemLink(INTELLIGENCE, ITEMS.contact),
  ]);
});

test("a bound analysis shows its target context, sub-agent session, instruction, and approval", async (t) => {
  const page = await open(itemPath(PSYOPS, ITEMS.brief), t);
  const fields = await origin(page);
  assert.deepEqual(Object.keys(fields), [
    "kind",
    "context",
    "target-context",
    "session",
    "subagent-session",
    "model",
    "instruction",
    "system-prompt",
    "approval",
    "citations",
  ]);
  assert.equal(fields.kind.text, "Bound analysis");
  assert.deepEqual(fields.context.links, [contextLink("share", CONTEXTS.share.id)]);
  assert.deepEqual(fields["target-context"].links, [contextLink("share/psyops", PSYOPS)]);
  assert.equal(fields.session.text, SESSIONS.share);
  assert.equal(fields["subagent-session"].text, SESSIONS.subagent);
  assert.ok(fields.approval.text.startsWith("Approved"));
  assert.ok(fields.approval.text.includes(`decision ${APPROVAL.decision_id}`));
  assert.ok(fields.approval.text.endsWith(`request ${APPROVAL.request_id}`));
  assert.equal(
    await page.evaluate(
      `${ORIGIN}.shadowRoot.querySelector('[data-field="approval"] time').getAttribute("datetime")`,
    ),
    APPROVAL.decided_at,
  );
  assert.deepEqual(fields.citations.links, [itemLink(PSYOPS, ITEMS.tape1)]);
});

test("a resumed bound analysis shows the analysis it continues, and that a rule allowed it", async (t) => {
  const page = await open(itemPath(PSYOPS, ITEMS.followup), t);
  const fields = await origin(page);
  assert.equal(fields.approval.text, "None: a stored rule allowed the call.");
  assert.deepEqual(fields.continues.links, [itemLink(PSYOPS, ITEMS.brief)]);
  assert.deepEqual(fields.citations.links, [itemLink(PSYOPS, ITEMS.tape2)]);
});

async function follow(page: Page, field: string): Promise<void> {
  const link = `${ORIGIN}.shadowRoot.querySelector('[data-field="${field}"] dd a')`;
  await page.evaluate(`${link}.scrollIntoView({ block: "center" })`);
  await clickAt(page, link);
}

test("an origin's item links open the item's view under the context, and its context links the context's view", async (t) => {
  const page = await open(itemPath(PSYOPS, ITEMS.followup), t);
  await origin(page);
  await follow(page, "continues");
  await until(page, `${VIEW}?.getAttribute("item") === ${JSON.stringify(ITEMS.brief.item.id)}`);
  assert.deepEqual(await route(page), {
    path: `${app.base}${itemPath(PSYOPS, ITEMS.brief)}`,
    tag: "app-item",
  });
  await origin(page);
  await follow(page, "citations");
  await until(page, `${VIEW}?.getAttribute("item") === ${JSON.stringify(ITEMS.tape1.item.id)}`);
  assert.equal((await route(page)).path, `${app.base}${itemPath(PSYOPS, ITEMS.tape1)}`);
  assert.deepEqual((await viewed(page)).shown, ["audio"]);
  await page.evaluate("history.back()");
  await until(page, `${VIEW}?.getAttribute("item") === ${JSON.stringify(ITEMS.brief.item.id)}`);
  await origin(page);
  await follow(page, "context");
  await mounted(page, "app-context");
  assert.deepEqual(await route(page), {
    path: `${app.base}contexts/${CONTEXTS.share.id}`,
    tag: "app-context",
  });
  assert.equal(
    await page.evaluate(`document.querySelector("main > app-context").getAttribute("context")`),
    CONTEXTS.share.id,
  );
});

test("the wheel moves a long text from anywhere over it, and nothing else scrolls", async (t) => {
  const served = await serveBuild({ fixture: { items: [LONG_FILE] } });
  t.after(() => served.stop());
  const page = await open(itemPath(INTELLIGENCE, LONG_FILE), t, async () => {}, served);
  await viewed(page);
  const BODY = `${VIEWER}.shadowRoot.querySelector(".body")`;
  const at: { x: number; y: number }[] = await page.evaluate(`(() => {
    const { left, right, top, bottom } = ${VIEWER}.getBoundingClientRect();
    const foot = Math.min(bottom, innerHeight);
    return [[left + 5, top + 5], [(left + right) / 2, (top + foot) / 2], [right - 5, foot - 25]]
      .map(([x, y]) => ({ x, y }));
  })()`);
  let last = 0;
  for (const { x, y } of at) {
    await page.cdp("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x,
      y,
      deltaX: 0,
      deltaY: 200,
    });
    await until(page, `${BODY}.scrollTop > ${last}`);
    last = await page.evaluate(`${BODY}.scrollTop`);
  }
  assert.deepEqual(
    await page.evaluate(`[...${VIEW}.querySelectorAll("*")]
      .filter((part) => part.scrollTop > 0 && part.localName !== "sl-artifact-viewer").length`),
    0,
  );
  assert.ok(
    await page.evaluate(`${VIEWER}.getBoundingClientRect().bottom <=
      document.querySelector("main").getBoundingClientRect().bottom`),
    "its foot is in sight",
  );
});

for (const width of [390, 1280]) {
  test(`at ${width}px an analysis shares the height with its origin, each scrolling by itself`, async (t) => {
    const page = await open(itemPath(PSYOPS, ITEMS.brief), t, (page) => resize(page, width, 720));
    await viewed(page);
    await origin(page);
    const heights: number[] = await page.evaluate(`[".item-content", ".item-origin"].map((part) =>
      ${VIEW}.querySelector(part).getBoundingClientRect().height)`);
    assert.ok(Math.abs(heights[0] - heights[1]) < 1, `equal: ${heights.join(", ")}`);
    const section = `${VIEW}.querySelector(".item-origin")`;
    await page.evaluate(`${section}.scrollTop = 10000`);
    assert.ok(await page.evaluate(`${section}.scrollTop > 0`));
  });
}

test("what stands over the content takes half the view at most, and scrolls past that", async (t) => {
  const served = await serveBuild({ fixture: { items: [LONG_NAMED] } });
  t.after(() => served.stop());
  const page = await open(
    itemPath(INTELLIGENCE, LONG_NAMED),
    t,
    (page) => resize(page, 390, 520),
    served,
  );
  await viewed(page);
  const over: { height: number; half: number; scrolls: boolean; reaches: boolean } =
    await page.evaluate(`(() => {
      const over = ${VIEW}.querySelector(".item-over");
      over.scrollTop = 10000;
      const { height, bottom } = over.getBoundingClientRect();
      return {
        height,
        half: ${VIEW}.getBoundingClientRect().height / 2,
        scrolls: over.scrollTop > 0,
        reaches: over.querySelector(".item-reading-actions").getBoundingClientRect().bottom <= bottom,
      };
    })()`);
  assert.ok(over.height <= over.half + 0.5, `${over.height} of ${over.half}`);
  assert.ok(over.scrolls);
  assert.ok(over.reaches, "its end can be reached");
});

test("Download has the browser save the content under the item's name, and the view stays", async (t) => {
  const page = await open(itemPath(INTELLIGENCE, ITEMS.contact), t, async (page) => {
    await page.cdp("Page.enable");
    await page.cdp("Page.setDownloadBehavior", { behavior: "deny" });
  });
  await viewed(page);
  const began = new Promise<{ url: string; suggestedFilename: string }>((resolve) =>
    page.on("Page.downloadWillBegin", resolve),
  );
  await clickAt(page, `${VIEW}.querySelector('[data-action="download"]')`);
  const { url, suggestedFilename } = await began;
  assert.equal(new URL(url).pathname, `${API}items/${ITEMS.contact.item.id}/content`);
  assert.equal(suggestedFilename, ITEMS.contact.item.name);
  assert.equal((await route(page)).path, `${app.base}${itemPath(INTELLIGENCE, ITEMS.contact)}`);
  assert.equal(await page.evaluate(`${VIEWER}.state`), "ready");
});

test("an item that can't be read has nothing to press, and says why", async (t) => {
  const page = await open(
    itemPath(PSYOPS, ITEMS.tape1),
    t,
    refused(`items/${ITEMS.tape1.item.id}`),
  );
  await until(page, `${VIEWER}?.getAttribute("state") === "error"`);
  const actions: (string | null)[][] = await page.evaluate(
    `[...${VIEW}.querySelectorAll(".action-bar-actions > [data-action]")]
      .map((button) => [button.ariaDisabled, button.getAttribute("aria-description")])`,
  );
  assert.deepEqual(actions, Array(3).fill(["true", "The item couldn't be read."]));
  assert.equal(await page.evaluate(`${VIEW}.querySelector(".item-waiting")`), null);
  await press(page, "i");
  assert.equal(
    await page.evaluate(`[...${VIEW}.querySelectorAll(".item-details")]
      .some((details) => details.checkVisibility())`),
    false,
  );
});
