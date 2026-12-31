// The steps of a list's keys: the row each key leads to from another, up from the first leading
// before the list and down from the last nowhere, and the row Tab stops at, the last that had the
// focus while it is there and else the first.

import assert from "node:assert/strict";
import { test } from "node:test";

import { rowStep, rowStop } from "../../src/components/row-steps.ts";

test("the arrows lead a row up or down, and Home and End to the first and the last", () => {
  const steps = ["ArrowUp", "ArrowDown", "Home", "End"].map((key) => rowStep(key, 1, 4));
  assert.deepEqual(steps, [0, 2, 0, 3]);
});

test("up from the first row leads before the list, and down from the last stays", () => {
  assert.equal(rowStep("ArrowUp", 0, 4), -1);
  assert.equal(rowStep("ArrowDown", 3, 4), 3);
  assert.equal(rowStep("ArrowDown", 0, 1), 0);
});

test("any other key leads nowhere", () => {
  for (const key of ["Enter", " ", "Tab", "ArrowLeft", "ArrowRight", "PageDown", "a", "toString"]) {
    assert.equal(rowStep(key, 1, 4), undefined, key);
  }
});

test("Tab stops at the row that last had the focus, wherever it now stands", () => {
  assert.equal(rowStop(["a", "b", "c"], "b"), 1);
  assert.equal(rowStop(["new", "a", "b", "c"], "b"), 2);
});

test("Tab stops at the first row before any had the focus, and once that row is gone", () => {
  assert.equal(rowStop(["a", "b"], undefined), 0);
  assert.equal(rowStop(["a", "c"], "b"), 0);
  assert.equal(rowStop([], "b"), 0);
});
