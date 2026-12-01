// A session's items show in the chat thread as they are, but for each sub-agent's result, which
// becomes the thread's result line: its name and status, its analysis linked under its target and
// labelled by the analysis's name, or "Analysis" while that is unknown, and its content or error;
// a result with no analysis has no link.

import assert from "node:assert/strict";
import { test } from "node:test";

import { ANALYSIS_LABEL, shownItems } from "../../src/domains/chat.ts";
import type { SessionItem } from "../../src/domains/chat.ts";

const href = (target: string, item: string) => `contexts/${target}/items/${item}`;

const said: SessionItem = {
  type: "message",
  role: "user",
  content: [{ type: "input_text", text: "Brief the tapes." }],
};

const finished: SessionItem = {
  type: "subagent_result",
  subagent_id: "a1",
  target: "psyops",
  name: "Tape brief",
  status: "finished",
  item_id: "item-9",
  content: "The first tape opens with a numbers station.",
};

const failed: SessionItem = {
  type: "subagent_result",
  subagent_id: "a2",
  target: "intelligence",
  name: "Signal sweep",
  status: "failed",
  error: "the model call failed",
};

test("a sub-agent's result shows as the thread's result line, its analysis linked under its target", () => {
  assert.deepEqual(shownItems([said, finished, failed], href, { "item-9": "psyops-brief.md" }), [
    said,
    {
      type: "subagent_result",
      name: "Tape brief",
      status: "finished",
      href: "contexts/psyops/items/item-9",
      label: "psyops-brief.md",
      content: "The first tape opens with a numbers station.",
    },
    {
      type: "subagent_result",
      name: "Signal sweep",
      status: "failed",
      error: "the model call failed",
    },
  ]);
});

test("an analysis whose name is unknown is labelled Analysis", () => {
  const live: SessionItem = {
    type: "subagent_result",
    subagent_id: "a1",
    target: "psyops",
    name: "Tape brief",
    status: "finished",
    item_id: "item-9",
  };
  assert.deepEqual(shownItems([live], href, {}), [
    {
      type: "subagent_result",
      name: "Tape brief",
      status: "finished",
      href: "contexts/psyops/items/item-9",
      label: ANALYSIS_LABEL,
    },
  ]);
  assert.equal(ANALYSIS_LABEL, "Analysis");
});
