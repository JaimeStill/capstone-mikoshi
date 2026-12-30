// The areas: which one each of the app's addresses is in, and where the way to each leads: to where
// the person last was in it, its query too, or, from inside it or never having been there, to its
// start. A place that was deleted, or is under a context that was, is never led to, before or after
// the person comes back to it, and neither is a selected context that is gone.

import assert from "node:assert/strict";
import { test } from "node:test";

import { Areas, areaOf } from "../../src/areas.ts";
import { ROOT } from "../../src/selection.ts";

const BENEATH: Record<string, string> = { below: "above" };

const make = () =>
  new Areas({
    start: (area, selected) => `${area} from ${selected}`,
    isWithin: (id, above) => id === above || BENEATH[id] === above,
  });

test("a context, its search, and an item are Contexts; the list, a new chat, and a chat are Chats; the rest is neither", () => {
  const places: [string, string | undefined][] = [
    ["", "contexts"],
    ["?x=1", "contexts"],
    ["contexts/c", "contexts"],
    ["contexts/c/search?q=a/b", "contexts"],
    ["contexts/c/items/i", "contexts"],
    ["chats", "chats"],
    ["chats?q=tapes", "chats"],
    ["contexts/c/chat", "chats"],
    ["contexts/c/chat/s?agent=a", "chats"],
    ["signals", undefined],
    ["nowhere", undefined],
    ["contexts", undefined],
    ["contexts/", undefined],
    ["contexts/c/", undefined],
    ["contexts/c/chat/", undefined],
    ["contexts/c/items", undefined],
    ["contexts/c/items/", undefined],
    ["contexts/c/search/x", undefined],
    ["contexts/c/chat/s/x", undefined],
    ["contexts/c/other", undefined],
    ["chats/x", undefined],
  ];
  for (const [place, area] of places) assert.equal(areaOf(place), area, place);
});

test("each area starts at its start, and from inside it the way leads there", () => {
  const areas = make();
  assert.equal(areas.here, undefined);
  assert.equal(areas.way("contexts"), `contexts from ${ROOT}`);
  areas.at("contexts/c/items/i", "c");
  assert.equal(areas.here, "contexts");
  assert.equal(areas.way("contexts"), "contexts from c");
  assert.equal(areas.way("chats"), "chats from c");
});

test("from elsewhere the way leads to where the person last was, its query too", () => {
  const areas = make();
  areas.at("contexts/c/search?q=ghost", "c");
  areas.at("chats?q=tapes", "c");
  assert.equal(areas.way("contexts"), "contexts/c/search?q=ghost");
  areas.at("signals", "c");
  assert.equal(areas.here, undefined);
  assert.equal(areas.way("contexts"), "contexts/c/search?q=ghost");
  assert.equal(areas.way("chats"), "chats?q=tapes");
});

test("the base is led to as the base", () => {
  const areas = make();
  areas.at("", ROOT);
  areas.at("chats", ROOT);
  assert.equal(areas.way("contexts"), ".");
});

test("what was deleted is never led to, nor what is beneath a deleted context", () => {
  for (const [place, gone] of [
    ["contexts/c/chat/s?agent=a", "s"],
    ["contexts/c/chat/s", "c"],
    ["contexts/below/chat/s", "above"],
    ["contexts/below/chat", "above"],
    ["chats?q=tapes&context=c", "c"],
    ["chats?context=below", "above"],
  ]) {
    const areas = make();
    areas.at(place, "c");
    areas.at("signals", "kept");
    assert.equal(areas.way("chats"), place);
    areas.gone(gone);
    assert.equal(areas.way("chats"), "chats from kept", `${place} without ${gone}`);
    areas.at(place, "kept");
    areas.at("signals", "kept");
    assert.equal(areas.way("chats"), "chats from kept", `${place}, come back to`);
  }
  const areas = make();
  areas.at("contexts/c/items/i", "c");
  areas.gone("i");
  areas.at("chats", "c");
  assert.equal(areas.way("contexts"), "contexts from c");
  areas.at("contexts/below", "below");
  areas.gone("above");
  assert.equal(areas.way("contexts"), `contexts from ${ROOT}`);
});

test("a change is told as the person goes somewhere and as something is deleted", () => {
  const areas = make();
  const told: (string | undefined)[] = [];
  areas.addEventListener("change", () => told.push(areas.here));
  areas.at("chats", "c");
  areas.gone("s");
  areas.at("signals", "c");
  assert.deepEqual(told, ["chats", "chats", undefined]);
});
