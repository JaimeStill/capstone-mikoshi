// The filter editor's conditions: each field's type allows its operators, a number field none of
// like; changing a draft's field keeps an operator the new type allows and replaces one it doesn't;
// and the filter the drafts send types each value by its field, splits in's list, and sends no
// value for null, notnull, or a number left empty. The refused conditions and the descendants a
// problem names are read from the contexts domain's problem documents.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  arity,
  newDraft,
  operatorsFor,
  serialize,
  withField,
} from "../../src/components/filter-conditions.ts";
import type { Draft } from "../../src/components/filter-conditions.ts";
import { descendants, FILTER_FIELDS, refusedConditions } from "../../src/domains/contexts.ts";

test("a text field allows every operator, and a number field every one but like", () => {
  assert.deepEqual(operatorsFor("text"), [
    "eq",
    "ne",
    "gt",
    "ge",
    "lt",
    "le",
    "like",
    "in",
    "null",
    "notnull",
  ]);
  assert.deepEqual(operatorsFor("number"), [
    "eq",
    "ne",
    "gt",
    "ge",
    "lt",
    "le",
    "in",
    "null",
    "notnull",
  ]);
});

test("the filter fields are route and kind as text and duration as a number", () => {
  assert.deepEqual(
    FILTER_FIELDS.map(({ name, type }) => [name, type]),
    [
      ["route", "text"],
      ["kind", "text"],
      ["duration", "number"],
    ],
  );
});

test("in takes a list, null and notnull none, and the rest one value", () => {
  assert.equal(arity("in"), "list");
  assert.equal(arity("null"), "none");
  assert.equal(arity("notnull"), "none");
  for (const op of ["eq", "ne", "gt", "ge", "lt", "le", "like"] as const) {
    assert.equal(arity(op), "one", op);
  }
});

test("a new draft names the first field and eq", () => {
  assert.deepEqual(newDraft(FILTER_FIELDS), { field: "route", op: "eq", value: "" });
});

test("a draft moved to a number field drops like for eq and keeps any other operator", () => {
  const like: Draft = { field: "route", op: "like", value: "a%" };
  assert.deepEqual(withField(like, "duration", FILTER_FIELDS), {
    field: "duration",
    op: "eq",
    value: "a%",
  });
  const gt: Draft = { field: "route", op: "gt", value: "5" };
  assert.equal(withField(gt, "duration", FILTER_FIELDS).op, "gt");
  assert.equal(withField(like, "kind", FILTER_FIELDS).op, "like");
});

test("the filter sent types each value by its field", () => {
  const drafts: Draft[] = [
    { field: "route", op: "eq", value: "audio" },
    { field: "duration", op: "gt", value: "90.5" },
    { field: "duration", op: "le", value: "" },
    { field: "kind", op: "in", value: " file, ,record " },
    { field: "duration", op: "in", value: "1, 2.5, x" },
    { field: "route", op: "null", value: "ignored" },
    { field: "duration", op: "notnull", value: "" },
    { field: "route", op: "eq", value: "" },
  ];
  assert.deepEqual(serialize(drafts, FILTER_FIELDS), [
    { field: "route", op: "eq", value: "audio" },
    { field: "duration", op: "gt", value: 90.5 },
    { field: "duration", op: "le" },
    { field: "kind", op: "in", value: ["file", "record"] },
    { field: "duration", op: "in", value: [1, 2.5, "x"] },
    { field: "route", op: "null" },
    { field: "duration", op: "notnull" },
    { field: "route", op: "eq", value: "" },
  ]);
});

const problem = (status: number, detail?: string, extras: Record<string, unknown> = {}) => ({
  type: "about:blank",
  title: "x",
  status,
  ...(detail && { detail }),
  ...extras,
});

test("a filter's refusal names each failing condition's index, in order and once", () => {
  const detail = [
    'invalid context: filter[2]: query: invalid value for "duration": a double precision field takes a number, not "x"',
    "invalid context: filter[0]: field must not be empty",
    "invalid context: filter[2]: again",
  ].join("\n");
  assert.deepEqual(refusedConditions(problem(400, detail)), [0, 2]);
  assert.deepEqual(refusedConditions(problem(400, "invalid context: name must not be empty")), []);
  assert.deepEqual(refusedConditions(problem(409, "filter[1]")), []);
});

test("a delete's 409 names its descendants, and no other problem does", () => {
  assert.equal(descendants(problem(409, "unconfirmed", { descendants: 3 })), 3);
  assert.equal(descendants(problem(409, "a sibling context already has that name")), undefined);
  assert.equal(descendants(problem(400, "x", { descendants: 3 })), undefined);
});
