// Markdown as a preview's plain text: its marks dropped, block and inline, a table's cells as words
// with no pipe, a code block's text kept, and a citation's handle and raw HTML kept as written.

import assert from "node:assert/strict";
import { test } from "node:test";

import { plainText } from "../../src/components/plain-text.ts";

test("inline marks drop, their text kept", () => {
  assert.equal(
    plainText(
      "Ghost Tape No. 2 was added on **6 November** [h3], _quietly_, with `ffmpeg` and ~~no~~ *one* [note](https://example.com/n) ![a tape](tape.png) <https://example.com>.",
    ),
    "Ghost Tape No. 2 was added on 6 November [h3], quietly, with ffmpeg and no one note a tape https://example.com.",
  );
});

test("a word's inner underscore and an escape stay as text", () => {
  assert.equal(
    plainText("ghost_tape_no_2 costs 2 * 3 \\* 4 \\[h1\\]"),
    "ghost_tape_no_2 costs 2 * 3 * 4 [h1]",
  );
});

test("block marks drop: headings, quotes, lists, task items, rules, and setext underlines", () => {
  const source = [
    "# The tapes #",
    "Summary",
    "=======",
    "> Both tapes play",
    "> > the same message.",
    "",
    "- first",
    "* second",
    "1. third",
    "2) fourth",
    "- [x] done",
    "",
    "---",
    "End.",
  ].join("\n");
  assert.equal(
    plainText(source),
    "The tapes Summary Both tapes play the same message. first second third fourth done End.",
  );
});

test("a table's rows show as their cells' words, its delimiter row and pipes dropped", () => {
  const source = [
    "| Tape | Voice |",
    "|:-----|------:|",
    "| No. 1 | **low** |",
    "| No. 2 | high \\| thin |",
    "",
    "Item | Kind",
    "--- | ---",
    "brief | analysis",
  ].join("\n");
  const text = plainText(source);
  assert.equal(text, "Tape Voice No. 1 low No. 2 high | thin Item Kind brief analysis");
});

test("a fenced block keeps its lines, the fences dropped, and marks inside it stay", () => {
  assert.equal(
    plainText(["Run:", "```sh", "ls **/*.ogg | wc -l", "```", "Done."].join("\n")),
    "Run: ls **/*.ogg | wc -l Done.",
  );
});

test("raw HTML stays as its own text, and plain text passes through", () => {
  assert.equal(plainText("<b>bold</b> stays"), "<b>bold</b> stays");
  assert.equal(
    plainText("Both tapes play the same message in a different voice [h1] [h2]."),
    "Both tapes play the same message in a different voice [h1] [h2].",
  );
  assert.equal(plainText(""), "");
});
