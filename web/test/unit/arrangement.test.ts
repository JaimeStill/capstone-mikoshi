// The table of the layouts: `standard` first, and in each cell the header alone on top, the view
// always there, the side pane where it can dock, and the list of all chats in a part that stands.
// Nothing in src/ names a layout, or the root's attribute that holds it, but the table, the
// setting, and the one sheet; which modules may import them is the lint's (layers.test.ts).

import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { ARRANGEMENTS, LAYOUTS } from "../../src/arrangement.ts";
import type { Arrangement } from "../../src/arrangement.ts";

test("each cell has the header on top, each part once, and the list of all chats where it can stand", () => {
  assert.equal(LAYOUTS[0], "standard");
  for (const layout of LAYOUTS) {
    for (const width of ["wide", "narrow"] as const) {
      const { rows, chats }: Arrangement = ARRANGEMENTS[layout][width];
      const parts = rows.flat();
      const at = `${layout}, ${width}`;
      assert.deepEqual(rows[0], ["header"], at);
      assert.equal(new Set(parts).size, parts.length, at);
      assert.ok(parts.includes("view") && parts.includes(chats), at);
      assert.equal(parts.includes("pane"), width === "wide", at);
    }
  }
});

test("only the table, the setting, and one sheet name a layout", () => {
  const src = join(import.meta.dirname, "../../src");
  const names = new RegExp(
    `(["'\`])(?:${LAYOUTS.join("|")})\\1|data-?layout|dataset\\.layout`,
    "i",
  );
  const naming = globSync("**/*.{ts,css}", { cwd: src }).filter((file) =>
    names.test(readFileSync(join(src, file), "utf8")),
  );
  assert.deepEqual(naming.sort(), ["arrangement.css", "layout.ts"]);
});
