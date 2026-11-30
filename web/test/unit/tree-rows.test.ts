// The tree browser's rows and keys: the rows a tree of nodes shows, with their levels, positions,
// and set sizes, a "more" row closing an expanded node's children when more follow, and what each
// key asks for on a row.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { keyAction, visibleRows } from "../../src/components/tree-rows.ts";
import type { TreeNode } from "../../src/components/tree-rows.ts";

const leaf = (id: string, kind = "explicit"): TreeNode => ({
  id,
  name: id,
  kind,
  expandable: kind === "explicit",
});

const tree: TreeNode[] = [
  {
    id: "root",
    name: "root",
    kind: "explicit",
    expandable: true,
    expanded: true,
    more: true,
    children: [
      {
        id: "share",
        name: "share",
        kind: "explicit",
        expandable: true,
        expanded: true,
        children: [leaf("intelligence"), leaf("psyops")],
      },
      {
        id: "tour",
        name: "tour",
        kind: "explicit",
        expandable: true,
        expanded: false,
        children: [leaf("hidden")],
      },
      leaf("audio", "query"),
    ],
  },
];

describe("visibleRows", () => {
  test("lists the rows shown in document order, each expanded node's children under it", () => {
    assert.deepEqual(
      visibleRows(tree).map(({ key, parent, level, position, size }) => ({
        key,
        parent,
        level,
        position,
        size,
      })),
      [
        { key: "root", parent: undefined, level: 1, position: 1, size: 1 },
        { key: "share", parent: "root", level: 2, position: 1, size: 4 },
        { key: "intelligence", parent: "share", level: 3, position: 1, size: 2 },
        { key: "psyops", parent: "share", level: 3, position: 2, size: 2 },
        { key: "tour", parent: "root", level: 2, position: 2, size: 4 },
        { key: "audio", parent: "root", level: 2, position: 3, size: 4 },
        { key: "more:root", parent: "root", level: 2, position: 4, size: 4 },
      ],
    );
  });

  test("shows no children of an expanded node until it has them", () => {
    const loading: TreeNode = { ...leaf("root"), expanded: true, loading: true };
    assert.deepEqual(
      visibleRows([loading]).map(({ key }) => key),
      ["root"],
    );
  });

  test("marks the more row with its parent's id", () => {
    const more = visibleRows(tree).at(-1);
    assert.equal(more?.more, true);
    assert.equal(more?.id, "root");
  });
});

describe("keyAction", () => {
  const rows = visibleRows(tree);
  const cases: [name: string, active: string, key: string, action: unknown][] = [
    ["Down moves to the next row", "share", "ArrowDown", { focus: "intelligence" }],
    ["Down stops at the last row", "more:root", "ArrowDown", undefined],
    ["Up moves to the previous row", "tour", "ArrowUp", { focus: "psyops" }],
    ["Up stops at the first row", "root", "ArrowUp", undefined],
    ["Home moves to the first row", "psyops", "Home", { focus: "root" }],
    ["End moves to the last row", "share", "End", { focus: "more:root" }],
    ["Right expands a closed node", "tour", "ArrowRight", { expand: "tour" }],
    ["Right moves into an open node", "share", "ArrowRight", { focus: "intelligence" }],
    ["Right does nothing on a leaf", "audio", "ArrowRight", undefined],
    ["Right does nothing on a more row", "more:root", "ArrowRight", undefined],
    ["Left collapses an open node", "share", "ArrowLeft", { collapse: "share" }],
    ["Left moves from a closed node to its parent", "tour", "ArrowLeft", { focus: "root" }],
    ["Left moves from a leaf to its parent", "psyops", "ArrowLeft", { focus: "share" }],
    ["Left moves from a more row to its parent", "more:root", "ArrowLeft", { focus: "root" }],
    ["Enter selects a node", "psyops", "Enter", { select: "psyops" }],
    ["Space selects a node", "audio", " ", { select: "audio" }],
    ["Enter reads more on a more row", "more:root", "Enter", { more: "root" }],
    ["another key asks for nothing", "share", "a", undefined],
    ["a row not shown asks for nothing", "hidden", "ArrowDown", undefined],
  ];
  for (const [name, active, key, action] of cases) {
    test(name, () => assert.deepEqual(keyAction(rows, active, key), action));
  }
});
