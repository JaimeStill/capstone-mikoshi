// The build, served behind the shell NewClient renders, under the base its <base href> names: the
// root context's view at the base, with the config the shell writes inline, as #app-config, and no
// config.json fetched, its path read from the fixture API at the config's apiBase; the not-found
// view at any other path, its link back to the base taken by the router; and a deep link and a
// reload, which the service answers with the shell, reach the right view. The page module draws
// the foundation's application page, and its header and view sit inside the layout sheet's
// gutters, off the viewport's edges, <main> reaching one gutter above the foot of a screen taller
// than the view. Every asset loads, under the base, which the document's base
// URI, the build's relative base, and the router's agree on, and every API read goes to the
// apiBase.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { launch, until } from "@standards-lab/web-tooling/browser.js";
import type { Browser, Page } from "@standards-lab/web-tooling/browser.js";

import { click, mounted, openWith, reload, route } from "./support/app.ts";
import { serveBuild } from "./support/build.ts";
import type { Served } from "./support/build.ts";

const apiBase = "/v1/";
const ROOT = "00000000-0000-0000-0000-000000000000";

let browser: Browser;
let app: Served;

before(async () => {
  browser = await launch();
  app = await serveBuild({ config: { apiBase }, api: apiBase });
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

interface Logged {
  page: Page;
  responses: { url: string; status: number }[];
  failures: string[];
}

async function open(path: string, t: { after(fn: () => Promise<void>): void }): Promise<Logged> {
  const responses: Logged["responses"] = [];
  const failures: string[] = [];
  const page = await openWith(browser, "about:blank", async (page) => {
    page.on(
      "Network.responseReceived",
      ({ response }: { response: { url: string; status: number } }) =>
        responses.push({ url: response.url, status: response.status }),
    );
    page.on("Network.loadingFailed", ({ errorText }: { errorText: string }) =>
      failures.push(errorText),
    );
    await page.cdp("Network.enable");
  });
  t.after(() => page.close());
  await page.goto(`${app.origin}${path}`);
  return { page, responses, failures };
}

function assertAllUnderBase({ responses, failures }: Logged): void {
  assert.deepEqual(failures, []);
  assert.deepEqual(
    responses.filter(({ status }) => status >= 400),
    [],
  );
  const base = `${app.origin}${app.base}`;
  const api = `${app.origin}${apiBase}`;
  assert.deepEqual(
    responses.filter(({ url }) => !url.startsWith(base) && !url.startsWith(api)),
    [],
  );
  assert.deepEqual(
    responses.filter(({ url }) => url.endsWith("config.json")),
    [],
    "no config.json fetched",
  );
  assert.ok(
    responses.some(({ url }) => url.startsWith(`${base}assets/`)),
    "the assets loaded under the base",
  );
}

test("the base shows the root context's view", async (t) => {
  const logged = await open(app.base, t);
  const { page } = logged;
  await mounted(page, "app-context");
  await until(
    page,
    `document.querySelector("sl-drawer sl-context-path")?.matches(":state(named)")`,
  );
  assert.ok(
    logged.responses.some(({ url }) => url === `${app.origin}${apiBase}contexts/${ROOT}/path`),
    "the root's path read at the apiBase",
  );
  assert.deepEqual(await route(page), { path: app.base, tag: "app-context" });
  assert.equal(await page.evaluate("document.baseURI"), `${app.origin}${app.base}`);
  assertAllUnderBase(logged);
});

test("the application page's header and view sit inside the layout's gutters", async (t) => {
  const { page } = await open(app.base, t);
  await page.cdp("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 1600,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await mounted(page, "app-context");
  const gutters: Record<string, { left: number; right: number }> = await page.evaluate(`
    Object.fromEntries(["header h1", "header .header-actions", "app-context h2"].map((selector) => {
      const box = document.querySelector(selector).getBoundingClientRect();
      return [selector, { left: box.left, right: document.documentElement.clientWidth - box.right }];
    }))`);
  for (const [selector, { left, right }] of Object.entries(gutters)) {
    assert.ok(left > 0, `${selector} is flush against the left edge`);
    assert.ok(right > 0, `${selector} is flush against the right edge`);
  }
  const main: { gutter: number; foot: number } = await page.evaluate(`(() => {
    const box = document.querySelector("main").getBoundingClientRect();
    return {
      gutter: parseFloat(getComputedStyle(document.body).paddingInlineStart),
      foot: window.innerHeight - box.bottom,
    };
  })()`);
  assert.equal(main.foot, main.gutter, "<main> fills the screen to one gutter above its foot");
});

test("a deep link to a path no route matches shows the not-found view, and a reload keeps it", async (t) => {
  const logged = await open(`${app.base}no/such/page`, t);
  const { page } = logged;
  await mounted(page, "app-not-found");
  assert.deepEqual(await route(page), { path: `${app.base}no/such/page`, tag: "app-not-found" });

  await reload(page);
  await mounted(page, "app-not-found");
  assert.deepEqual(await route(page), { path: `${app.base}no/such/page`, tag: "app-not-found" });
  assertAllUnderBase(logged);
});

test("the not-found view's link goes to the base through the router, and a reload there keeps it", async (t) => {
  const logged = await open(`${app.base}missing`, t);
  const { page } = logged;
  await mounted(page, "app-not-found");
  await page.evaluate("window.marker = true");
  await click(page, "app-not-found a");
  await mounted(page, "app-context");
  assert.deepEqual(await route(page), { path: app.base, tag: "app-context" });
  assert.equal(
    await page.evaluate("window.marker === true"),
    true,
    "the router took the click without loading the page again",
  );

  await reload(page);
  await mounted(page, "app-context");
  assert.deepEqual(await route(page), { path: app.base, tag: "app-context" });
  assertAllUnderBase(logged);
});
