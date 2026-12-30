// What a session is called: its name, or its time while it has none, and the name its first message
// gives it, that message's beginning on one line, 80 characters at most.

import assert from "node:assert/strict";
import { test } from "node:test";

import { chatName, openingName } from "../../src/domains/chat.ts";

test("a session goes by its name, or by its time while it has none", () => {
  const created_at = new Date(2026, 10, 20, 14).toISOString();
  assert.equal(chatName({ name: "Night rates", created_at }, "en-US"), "Night rates");
  assert.equal(
    chatName({ name: null, created_at }, "en-US").replace(/\s/g, " "),
    "Chat of Nov 20, 2026, 2:00 PM",
  );
});

test("a first message names its session by its beginning, on one line", () => {
  assert.equal(openingName("  What came in\n\n this week? "), "What came in this week?");
  assert.equal(openingName("é".repeat(80)), "é".repeat(80));
  assert.equal(openingName("é".repeat(81)), `${"é".repeat(79)}…`);
  assert.equal(openingName(`${"a".repeat(78)} ${"b".repeat(9)}`), `${"a".repeat(78)}…`);
});
