// The paths of names the page knows: the root's from the start, and any other's once each context
// up to the root is known, from a read, a page of children, or a change made here. A rename or a
// move tells of the contexts beneath as well; a read asked for before a change, and a row read some
// time ago, tell only of contexts not known yet; a context gone is known no more, and what is known
// otherwise than before is told.

import assert from "node:assert/strict";
import { test } from "node:test";

import { ContextPaths } from "../../src/context-paths.ts";
import { ROOT } from "../../src/selection.ts";

const PATH = [
  { id: ROOT, name: "root" },
  { id: "share", name: "share" },
  { id: "psyops", name: "psyops" },
];

const known = (): ContextPaths => {
  const paths = new ContextPaths();
  paths.read(PATH, paths.changes);
  return paths;
};

test("a path is known once every context up to the root is", () => {
  const paths = new ContextPaths();
  assert.deepEqual(paths.names(ROOT), []);
  assert.equal(paths.names("psyops"), undefined);
  paths.below("share", [{ id: "psyops", name: "psyops" }], paths.changes);
  assert.equal(paths.names("psyops"), undefined);
  paths.below(ROOT, [{ id: "share", name: "share" }], paths.changes);
  assert.deepEqual(paths.names("psyops"), ["share", "psyops"]);
});

test("a rename and a move give the contexts beneath their new paths", () => {
  const paths = known();
  paths.changed({ id: "share", name: "renamed", parent_id: ROOT });
  assert.deepEqual(paths.names("psyops"), ["renamed", "psyops"]);
  paths.changed({ id: "tour", name: "tour", parent_id: ROOT });
  paths.changed({ id: "share", name: "renamed", parent_id: "tour" });
  assert.deepEqual(paths.names("psyops"), ["tour", "renamed", "psyops"]);
});

test("a read asked for before a change, and a row, tell only of contexts not known", () => {
  const paths = known();
  const { changes } = paths;
  paths.changed({ id: "share", name: "renamed", parent_id: ROOT });
  const late = [...PATH.slice(0, 2), { id: "views", name: "views" }];
  paths.read(late, changes);
  paths.below(ROOT, PATH.slice(1, 2), changes);
  paths.saw(PATH);
  assert.deepEqual(paths.names("views"), ["renamed", "views"]);
  paths.read(PATH, paths.changes);
  assert.deepEqual(paths.names("psyops"), ["share", "psyops"]);
});

test("a context gone is known no more, nor is the path of one beneath it, still said to be within", () => {
  const paths = known();
  paths.gone("share");
  assert.equal(paths.names("psyops"), undefined);
  assert.equal(paths.isWithin("psyops", "share"), true);
  assert.equal(paths.isWithin("share", "psyops"), false);
});

test("a context gone is told once, as are those beneath it, and a late read doesn't bring it back", () => {
  const paths = known();
  const told: string[] = [];
  paths.addEventListener("gone", (event) => told.push((event as CustomEvent<string>).detail));
  const { changes } = paths;
  paths.gone("share");
  paths.gone("share");
  paths.gone("never-met");
  assert.deepEqual(told, ["share", "never-met"]);
  assert.deepEqual([paths.isGone("psyops"), paths.isGone(ROOT)], [true, false]);
  assert.deepEqual([paths.wasMet("psyops"), paths.wasMet("never-met")], [true, false]);
  paths.read(PATH, changes);
  assert.equal(paths.isGone("share"), true);
});

test("a change is told only when something is known otherwise", () => {
  const paths = known();
  let changes = 0;
  paths.addEventListener("change", () => (changes += 1));
  paths.read(PATH, paths.changes);
  assert.equal(changes, 0);
  paths.changed({ id: "psyops", name: "renamed", parent_id: "share" });
  assert.equal(changes, 1);
  assert.deepEqual(
    paths.steps("psyops")?.map(({ id, name }) => [id, name]),
    [
      [ROOT, "root"],
      ["share", "share"],
      ["psyops", "renamed"],
    ],
  );
});

test("contexts said to hold each other end the walk", () => {
  const paths = new ContextPaths();
  paths.below("a", [{ id: "b", name: "b" }], paths.changes);
  paths.below("b", [{ id: "a", name: "a" }], paths.changes);
  assert.equal(paths.names("a"), undefined);
});
