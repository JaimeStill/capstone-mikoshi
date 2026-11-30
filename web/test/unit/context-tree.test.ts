// The app's context tree over a fake children route paging two contexts at a time: expanding reads
// a context's first page once, reading more reads the next from the cursor, a query context and an
// explicit context with no children don't expand, a failed read closes the context again, and
// revealing a path expands each ancestor, reading pages until the next context down shows.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Page, Result } from "@standards-lab/web-app-sdk/api.js";

import { ContextTreeModel } from "../../src/context-tree.ts";
import type { TreeNode } from "../../src/components/tree-rows.ts";
import type { Context } from "../../src/domains/contexts.ts";
import { ROOT } from "../../src/selection.ts";

const context = (id: string, parent: string, kind: Context["kind"] = "explicit"): Context => ({
  id,
  parent_id: parent,
  name: id,
  kind,
  filter: kind === "query" ? [] : null,
  created_at: "2026-11-02T09:30:00Z",
});

const CHILDREN: Record<string, Context[]> = {
  [ROOT]: [context("share", ROOT), context("tour", ROOT), context("views", ROOT)],
  share: [context("intelligence", "share"), context("psyops", "share")],
  tour: [],
  views: [context("audio", "views", "query")],
};

function reader(fail: Set<string> = new Set()) {
  const calls: [string, string | undefined][] = [];
  return {
    calls,
    children: async (id: string, cursor?: string): Promise<Result<Page<Context>>> => {
      calls.push([id, cursor]);
      if (fail.has(id)) {
        return { ok: false, problem: { type: "about:blank", title: "Bad Gateway", status: 502 } };
      }
      const from = cursor === undefined ? 0 : Number(cursor);
      const all = CHILDREN[id] ?? [];
      const more = from + 2 < all.length;
      return {
        ok: true,
        data: {
          items: all.slice(from, from + 2),
          size: 2,
          more,
          ...(more && { next: String(from + 2) }),
        },
      };
    },
  };
}

const names = (nodes: readonly TreeNode[] | undefined): string[] =>
  (nodes ?? []).flatMap((node) => [
    `${node.name}${node.expanded ? "+" : ""}${node.expandable ? "" : "."}`,
    ...(node.expanded ? names(node.children).map((name) => `  ${name}`) : []),
    ...(node.expanded && node.more ? ["  more"] : []),
  ]);

function model(fail?: Set<string>) {
  const read = reader(fail);
  let shown: TreeNode[] = [];
  const tree = new ContextTreeModel(read, (nodes) => {
    shown = nodes;
  });
  return { tree, read, shown: () => names(shown) };
}

test("starts with the root closed, its children unread", () => {
  const { tree, read } = model();
  assert.deepEqual(names(tree.nodes()), ["root"]);
  assert.deepEqual(read.calls, []);
});

test("expanding reads the first page once, loading until it is read", async () => {
  const { tree, read, shown } = model();
  const expanding = tree.expand(ROOT);
  assert.equal(tree.nodes()[0].loading, true);
  await expanding;
  assert.deepEqual(shown(), ["root+", "  share", "  tour", "  more"]);
  assert.equal(tree.nodes()[0].loading, false);
  tree.collapse(ROOT);
  assert.deepEqual(shown(), ["root"]);
  await tree.expand(ROOT);
  assert.deepEqual(shown(), ["root+", "  share", "  tour", "  more"]);
  assert.deepEqual(read.calls, [[ROOT, undefined]]);
});

test("reading more reads the next page from the cursor, until none follow", async () => {
  const { tree, read, shown } = model();
  await tree.expand(ROOT);
  await tree.more(ROOT);
  assert.deepEqual(shown(), ["root+", "  share", "  tour", "  views"]);
  await tree.more(ROOT);
  assert.deepEqual(read.calls, [
    [ROOT, undefined],
    [ROOT, "2"],
  ]);
});

test("an explicit context with no children and a query context don't expand", async () => {
  const { tree, read, shown } = model();
  await tree.expand(ROOT);
  await tree.expand("tour");
  await tree.more(ROOT);
  await tree.expand("views");
  await tree.expand("audio");
  assert.deepEqual(shown(), ["root+", "  share", "  tour.", "  views+", "    audio."]);
  assert.equal(
    read.calls.some(([id]) => id === "audio"),
    false,
    "a query context's children are never read",
  );
});

test("a failed first read closes the context again", async () => {
  const { tree, shown } = model(new Set(["share"]));
  await tree.expand(ROOT);
  await tree.expand("share");
  assert.deepEqual(shown(), ["root+", "  share", "  tour", "  more"]);
});

test("revealing a path expands each ancestor, reading further pages to reach the next one down", async () => {
  const { tree, read, shown } = model();
  await tree.reveal([{ id: ROOT }, { id: "views" }, { id: "audio" }]);
  assert.deepEqual(shown(), ["root+", "  share", "  tour", "  views+", "    audio."]);
  assert.deepEqual(read.calls, [
    [ROOT, undefined],
    [ROOT, "2"],
    ["views", undefined],
  ]);
});

test("revealing a path stops where a context is missing from its parent's children", async () => {
  const { tree, read } = model();
  await tree.reveal([{ id: ROOT }, { id: "gone" }, { id: "deeper" }]);
  assert.deepEqual(read.calls, [
    [ROOT, undefined],
    [ROOT, "2"],
  ]);
});

test("reads in flight together are read once", async () => {
  const { tree, read } = model();
  await Promise.all([tree.expand(ROOT), tree.reveal([{ id: ROOT }, { id: "share" }])]);
  assert.deepEqual(read.calls, [[ROOT, undefined]]);
});
