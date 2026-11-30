// mise run screenshots' capture description, which web-tooling's web-screenshots bin runs: each
// route's page, the root context's view at the base, at 390px with 200% text and at 1280px, served
// by the browser tier's shell server, which renders NewClient's shell over dist/ with no service.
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

const description: Description = {
  pages: [
    {
      name: "root",
      caption: "the root context's view",
      path: ".",
      states: layoutStates("root", "the root context's view"),
    },
  ],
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
