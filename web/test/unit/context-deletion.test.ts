// The deletion of a context over a fake service: the context is named as it is now, and named anew
// before anything is deleted when it was renamed or moved; the contexts beneath are counted at
// every depth and page, each once; nothing is deleted while a count is missing, failed, or
// incomplete; the delete confirms the number shown; a number that changed is shown anew and must
// stand before a press deletes; and a deletion cancelled before its delete is sent sends none.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Page, Problem, Result } from "@standards-lab/web-app-sdk/api.js";

import { ContextDeletion, countBeneath } from "../../src/context-deletion.ts";
import type { DeletionService, DeletionState } from "../../src/context-deletion.ts";
import type { Context } from "../../src/domains/contexts.ts";

const PAGE = 2;

const refusal = (
  status: number,
  extras: Partial<Problem> = {},
): { ok: false; problem: Problem } => ({
  ok: false,
  problem: { type: "about:blank", title: "Refused", status, ...extras },
});

const context = (id: string, name: string, kind: Context["kind"] = "explicit"): Context => ({
  id,
  parent_id: null,
  name,
  kind,
  filter: null,
  created_at: "2026-11-02T09:30:00Z",
});

class Fake implements DeletionService {
  tree: Record<string, string[]> = { top: ["a", "b", "c"], b: ["d"], d: ["e", "f", "g"] };
  queries = new Set<string>();
  places = ["top"];
  total: number | undefined = 4;
  read: string[] = [];
  confirms: number[] = [];
  failing = new Set<string>();
  beforeChats: () => void | Promise<void> = () => {};
  refuse: Problem | undefined;
  cutPages = false;

  #beneath(id: string): number {
    return (this.tree[id] ?? []).reduce((sum, child) => sum + 1 + this.#beneath(child), 0);
  }

  path = async (id: string): Promise<Result<Context[]>> => {
    if (this.failing.has("path")) return refusal(502);
    return {
      ok: true,
      data: [context("top-of-all", "root"), ...this.places.map((name) => context(name, name))].map(
        (step, at, all) => (at === all.length - 1 ? { ...step, id } : step),
      ),
    };
  };

  children = async (id: string, cursor?: string): Promise<Result<Page<Context>>> => {
    this.read.push(id);
    if (this.failing.has(id)) return refusal(502);
    const all = this.tree[id] ?? [];
    const from = Number(cursor ?? 0);
    const more = from + PAGE < all.length;
    const items = all.slice(from, from + PAGE).map((child) => ({
      ...context(child, child, this.queries.has(child) ? "query" : "explicit"),
      parent_id: id,
    }));
    const next = more && !this.cutPages ? { next: String(from + PAGE) } : {};
    return { ok: true, data: { items, size: PAGE, more, ...next } };
  };

  chats = async (): Promise<Result<Page<unknown>>> => {
    await this.beforeChats();
    if (this.failing.has("chats")) return refusal(503);
    return { ok: true, data: { items: [], size: 1, more: false, total: this.total } };
  };

  remove = async (id: string, confirm: number): Promise<Result<unknown>> => {
    this.confirms.push(confirm);
    if (this.refuse) return { ok: false, problem: this.refuse };
    const beneath = this.#beneath(id);
    return confirm === beneath
      ? { ok: true, data: undefined }
      : refusal(409, { descendants: beneath });
  };
}

function deletion(service: Fake) {
  const states: DeletionState[] = [];
  return { states, own: new ContextDeletion(service, "top", (state) => states.push(state), 0) };
}

test("counts every depth and page, each context once, and reads no query context", async () => {
  const service = new Fake();
  service.tree.a = ["d"];
  service.queries.add("c");
  assert.equal(await countBeneath(service, "top"), 7);
  assert.equal(service.read.includes("c"), false);
  assert.equal(await countBeneath(service, "g"), 0);
});

test("asks with both numbers and confirms the one shown, zero included", async () => {
  const service = new Fake();
  const { own, states } = deletion(service);
  assert.equal(await own.delete(), false, "nothing is deleted before a count");
  await own.count();
  assert.deepEqual(states.at(-1), {
    at: "asking",
    counts: { names: ["top"], contexts: 7, chats: 4 },
    ready: true,
    changed: false,
  });
  assert.equal(await own.delete(), true);
  service.tree = {};
  const leaf = deletion(service);
  await leaf.own.count();
  assert.equal(await leaf.own.delete(), true);
  assert.deepEqual(service.confirms, [7, 0]);
});

test("deletes nothing without both counts, and counts again", async () => {
  const cases: [string, (service: Fake) => void, string[]][] = [
    ["a child's read fails", (service) => service.failing.add("d"), ["contexts"]],
    ["the path's read fails", (service) => service.failing.add("path"), ["names"]],
    ["the chats' read fails", (service) => service.failing.add("chats"), ["chats"]],
    ["the chats come with no total", (service) => (service.total = undefined), ["chats"]],
    ["a page can't be followed", (service) => (service.cutPages = true), ["contexts"]],
    [
      "both fail",
      (service) => {
        service.failing.add("top");
        service.failing.add("chats");
      },
      ["contexts", "chats"],
    ],
  ];
  for (const [name, spoil, what] of cases) {
    const service = new Fake();
    spoil(service);
    const { own, states } = deletion(service);
    await own.count();
    const state = states.at(-1);
    assert.ok(state?.at === "uncounted", name);
    assert.deepEqual(
      state.failures.map((failure) => failure.what),
      what,
      name,
    );
    assert.equal(await own.delete(), false, name);
    assert.deepEqual(service.confirms, [], name);
    service.failing.clear();
    service.total = 4;
    service.cutPages = false;
    await own.count();
    assert.equal(states.at(-1)?.at, "asking", name);
  }
});

test("a changed number of contexts is refused, and the new one stands before a press deletes", async () => {
  const service = new Fake();
  const { own, states } = deletion(service);
  await own.count();
  service.tree.g = ["late"];
  const pressed = own.delete();
  let early: Promise<boolean> | undefined;
  while (early === undefined) {
    await Promise.resolve();
    const state = states.at(-1);
    if (state?.at === "asking" && state.changed) early = own.delete();
  }
  assert.equal(await early, false);
  assert.equal(await pressed, false);
  assert.deepEqual(service.confirms, [7]);
  assert.deepEqual(states.at(-1), {
    at: "asking",
    counts: { names: ["top"], contexts: 8, chats: 4 },
    ready: true,
    changed: true,
  });
  assert.equal(await own.delete(), true);
  assert.deepEqual(service.confirms, [7, 8]);
});

test("a changed number of chats, or one that can't be read, sends no delete", async () => {
  const service = new Fake();
  const { own, states } = deletion(service);
  await own.count();
  service.total = 5;
  assert.equal(await own.delete(), false);
  assert.deepEqual(states.at(-1), {
    at: "asking",
    counts: { names: ["top"], contexts: 7, chats: 5 },
    ready: true,
    changed: true,
  });
  service.failing.add("chats");
  assert.equal(await own.delete(), false);
  assert.equal(states.at(-1)?.at, "uncounted");
  assert.deepEqual(service.confirms, []);
});

test("a context renamed or moved after it was named sends no delete, and is named anew", async () => {
  const service = new Fake();
  const { own, states } = deletion(service);
  await own.count();
  for (const places of [["renamed"], ["elsewhere", "renamed"]]) {
    service.places = places;
    assert.equal(await own.delete(), false);
    assert.deepEqual(states.at(-1), {
      at: "asking",
      counts: { names: places, contexts: 7, chats: 4 },
      ready: true,
      changed: true,
    });
    assert.deepEqual(service.confirms, []);
  }
  assert.equal(await own.delete(), true);
});

test("another refusal shows, and the same numbers can be pressed again", async () => {
  const service = new Fake();
  const { own, states } = deletion(service);
  await own.count();
  service.refuse = refusal(503).problem;
  assert.equal(await own.delete(), false);
  assert.deepEqual(states.at(-1), {
    at: "asking",
    counts: { names: ["top"], contexts: 7, chats: 4 },
    ready: true,
    changed: false,
    problem: service.refuse,
  });
  service.refuse = undefined;
  assert.equal(await own.delete(), true);
});

test("cancelled before its delete is sent, it sends none and shows nothing more", async () => {
  const service = new Fake();
  const { own, states } = deletion(service);
  await own.count();
  service.beforeChats = () => own.cancel();
  assert.equal(await own.delete(), false);
  assert.deepEqual(service.confirms, []);
  assert.equal(states.at(-1)?.at, "deleting");
  await own.count();
  assert.equal(states.at(-1)?.at, "deleting");
});
