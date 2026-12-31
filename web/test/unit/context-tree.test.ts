// The app's context tree over a fake children route paging two contexts at a time: expanding reads
// a context's first page once, reading more reads the next from the cursor, a query context and an
// explicit context with no children don't expand, a failed read closes the context again, and
// revealing a path expands each ancestor, reading pages until the next context down shows. A
// context created, renamed, or moved takes its place by name among its parent's children read, or
// waits for a later read, and a context deleted leaves with its subtree, a read under way or not. A
// context a tree doesn't offer is left out with what is beneath it, a page of such contexts alone
// reading the next.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Page, Result } from "@standards-lab/web-app-sdk/api.js";

import { ContextTreeModel } from "../../src/context-tree.ts";
import type { Offers } from "../../src/context-tree.ts";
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

function model(fail?: Set<string>, offers?: Offers) {
  const read = reader(fail);
  let shown: TreeNode[] = [];
  const tree = new ContextTreeModel(
    read,
    (nodes) => {
      shown = nodes;
    },
    offers,
  );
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

test("a context created takes its place by name among the children read", async () => {
  const { tree, shown } = model();
  await tree.expand(ROOT);
  await tree.expand("share");
  tree.put(context("monitoring", "share"));
  assert.deepEqual(shown(), [
    "root+",
    "  share+",
    "    intelligence",
    "    monitoring",
    "    psyops",
    "  tour",
    "  more",
  ]);
});

test("a context sorting past the children read, while more follow, waits for its page", async () => {
  const { tree, shown } = model();
  await tree.expand(ROOT);
  tree.put(context("zulu", ROOT));
  assert.deepEqual(shown(), ["root+", "  share", "  tour", "  more"]);
});

test("a context under a parent whose children are unread waits for their read", async () => {
  const { tree, shown } = model();
  await tree.expand(ROOT);
  tree.put(context("new", "tour"));
  assert.deepEqual(shown(), ["root+", "  share", "  tour", "  more"]);
});

test("a context renamed moves to its new place among its siblings", async () => {
  const { tree, shown } = model();
  await tree.expand(ROOT);
  await tree.expand("share");
  tree.put({ ...context("intelligence", "share"), name: "zeta" });
  assert.deepEqual(shown().slice(0, 4), ["root+", "  share+", "    psyops", "    zeta"]);
});

test("a context moved leaves its old parent for its new one, its subtree with it", async () => {
  const { tree, shown } = model();
  await tree.reveal([{ id: ROOT }, { id: "views" }, { id: "audio" }]);
  await tree.expand("share");
  tree.put(context("share", "views"));
  assert.deepEqual(shown(), [
    "root+",
    "  tour",
    "  views+",
    "    audio.",
    "    share+",
    "      intelligence",
    "      psyops",
  ]);
});

test("a context deleted leaves the tree with its subtree, and an emptied parent no longer expands", async () => {
  const { tree, shown } = model();
  await tree.reveal([{ id: ROOT }, { id: "views" }, { id: "audio" }]);
  await tree.expand("share");
  tree.remove("audio");
  assert.deepEqual(shown(), [
    "root+",
    "  share+",
    "    intelligence",
    "    psyops",
    "  tour",
    "  views.",
  ]);
  tree.remove("share");
  tree.remove(ROOT);
  assert.deepEqual(shown(), ["root+", "  tour", "  views."]);
});

test("a context deleted while its parent's children are read doesn't come back with them", async () => {
  const { tree, shown } = model();
  await tree.expand(ROOT);
  const read = tree.expand("share");
  tree.remove("intelligence");
  await read;
  assert.deepEqual(shown(), ["root+", "  share+", "    psyops", "  tour", "  more"]);
});

test("revealing a path stops, reading no further page, once the next one down is deleted", async () => {
  const { tree, read, shown } = model();
  const revealed = tree.reveal([{ id: ROOT }, { id: "tour" }]);
  tree.remove("tour");
  await revealed;
  assert.deepEqual(read.calls, [[ROOT, undefined]]);
  assert.deepEqual(shown(), ["root+", "  share", "  more"]);
});

const isExplicit: Offers = ({ kind }) => kind === "explicit";

test("a context the tree doesn't offer is left out, with what is beneath it", async () => {
  const { tree, shown } = model(undefined, ({ id }) => id !== "share");
  await tree.reveal([{ id: ROOT }, { id: "share" }, { id: "psyops" }]);
  assert.deepEqual(shown(), ["root+", "  tour", "  more"]);
});

test("a context with none but such contexts beneath it no longer expands once they are read", async () => {
  const { tree, shown } = model(undefined, isExplicit);
  await tree.expand(ROOT);
  await tree.more(ROOT);
  await tree.expand("views");
  assert.deepEqual(shown(), ["root+", "  share", "  tour", "  views."]);
});

test("a page of such contexts alone reads the next, in the one read, until one is offered or none is left", async () => {
  const { tree, read, shown } = model(undefined, ({ id }) => id === ROOT || id === "views");
  await tree.expand(ROOT);
  assert.deepEqual(read.calls, [
    [ROOT, undefined],
    [ROOT, "2"],
  ]);
  assert.deepEqual(shown(), ["root+", "  views"]);
});
