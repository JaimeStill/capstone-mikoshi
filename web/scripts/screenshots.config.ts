// mise run screenshots' capture description, which web-tooling's web-screenshots bin runs: each
// route's page, the root context's view at the base and, for a fixed example context, session, and
// item, a context's view, its search, its chat sessions, one session, and an item, then the
// signal-flow view, each at 390px with 200% text and at 1280px, served by the browser tier's shell
// server, which renders NewClient's shell over dist/ with no service.
// The facets are the foundation's, palette, space, and type, at zen, regular, and mono by default;
// --all takes the four palettes, compact space, and sans type. The bin's flags choose the
// profiles, pages, schemes, and output.
// See README.md

import { SETTLED } from "@standards-lab/web-tooling/browser.js";
import type { DescribedState, Description, Step } from "@standards-lab/web-tooling/screenshots.js";

import { serveBuild } from "../test/browser/support/build.ts";

const REGISTERED_PROFILES = `(() => {
  const store = globalThis[Symbol.for("web-foundation.registry")] ?? {};
  return { palette: store.color ?? [], space: store.space ?? [], type: store.type ?? [] };
})()`;

const textScale =
  (scale: number): Step =>
  async (page) => {
    await page.cdp("Page.setFontSizes", {
      fontSizes: { standard: 16 * scale, fixed: 13 * scale },
    });
    await page.evaluate(SETTLED);
  };

const layoutStates = (name: string, caption: string): DescribedState[] => [
  {
    name: `${name}-390px`,
    caption: `${caption}, 390px, text at 200%`,
    viewport: { width: 390, height: 720 },
    full: true,
    open: textScale(2),
  },
  {
    name: `${name}-wide`,
    caption: `${caption}, 1280px`,
    viewport: { width: 1280, height: 720 },
    full: true,
    open: textScale(1),
  },
];

const CONTEXT = "3f2c8a1e-5b7d-4c9a-8e6f-1a2b3c4d5e6f";
const SESSION = "7d4e9b2a-1c3f-4a5b-9d8e-6f7a8b9c0d1e";
const ITEM = "b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e";

const pages: [name: string, caption: string, path: string][] = [
  ["root", "the root context's view", "."],
  ["context", "a context's view", `contexts/${CONTEXT}`],
  ["search", "a context's search", `contexts/${CONTEXT}/search`],
  ["chat", "a context's chat sessions", `contexts/${CONTEXT}/chat`],
  ["session", "a chat session", `contexts/${CONTEXT}/chat/${SESSION}`],
  ["item", "an item seen from a context", `contexts/${CONTEXT}/items/${ITEM}`],
  ["signals", "the signal-flow view", "signals"],
];

const description: Description = {
  pages: pages.map(([name, caption, path]) => ({
    name,
    caption,
    path,
    states: layoutStates(name, caption),
  })),
  facets: [
    { flag: "palette", attribute: "data-palette", default: "zen" },
    { flag: "space", attribute: "data-space", default: "regular" },
    { flag: "type", attribute: "data-type", default: "mono" },
  ],
  all: [
    ...["zen", "github", "catppuccin", "everforest"].map((palette) => ({ palette })),
    { space: "compact" },
    { type: "sans" },
  ],
  profiles: (page) => page.evaluate(REGISTERED_PROFILES),
  server: async () => {
    const served = await serveBuild();
    return { origin: `${served.origin}${served.base}`, stop: served.stop };
  },
};

export default description;
