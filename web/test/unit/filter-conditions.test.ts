// The filter editor's conditions: each field's type allows its operators, a number field none of
// like and a time field none of like or in, and a field naming its own operators allows those
// alone; a query context's fields keep their types' operators, and a search's each allow only the
// operators that narrow it; changing a draft's field or operator keeps an operator the field allows
// and fits the value to the field, a closed list's value or values, a time's instant or nothing;
// in's checked values follow their list's order; a filter of one value per field and operator
// refuses each condition that repeats an earlier one's, in aside; a condition whose operator takes
// a value it doesn't hold is incomplete; and the filter the drafts send
// types each value by its field, splits in's list, and sends no value for null, notnull, or a
// number or time left empty. The refused conditions and the descendants a problem names are read
// from the contexts domain's problem documents.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  arity,
  duplicates,
  incomplete,
  newDraft,
  operatorsFor,
  operatorsOf,
  serialize,
  toggled,
  withField,
  withOperator,
} from "../../src/components/filter-conditions.ts";
import type { Draft } from "../../src/components/filter-conditions.ts";
import { descendants, FILTER_FIELDS, refusedConditions } from "../../src/domains/contexts.ts";
import { SEARCH_FIELDS } from "../../src/domains/search.ts";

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

test("a time field allows the comparisons, null, and notnull, and no like or in", () => {
  assert.deepEqual(operatorsFor("time"), ["eq", "ne", "gt", "ge", "lt", "le", "null", "notnull"]);
});

test("a field naming its own operators allows those alone, and one naming none its type's", () => {
  assert.deepEqual(operatorsOf({ name: "a", type: "text", operators: ["eq", "in"] }), ["eq", "in"]);
  assert.deepEqual(operatorsOf({ name: "a", type: "number" }), operatorsFor("number"));
  assert.deepEqual(operatorsOf(undefined), operatorsFor("text"));
});

test("a query context's filter keeps route and kind as text and duration as a number", () => {
  assert.deepEqual(
    FILTER_FIELDS.map((field) => [field.name, operatorsOf(field), field.values]),
    [
      ["route", operatorsFor("text"), undefined],
      ["kind", operatorsFor("text"), undefined],
      ["duration", operatorsFor("number"), undefined],
    ],
  );
});

test("a search's fields allow only the operators that narrow each", () => {
  assert.deepEqual(
    Object.fromEntries(SEARCH_FIELDS.map((field) => [field.name, operatorsOf(field)])),
    {
      type: ["eq", "ne", "in"],
      source: ["eq", "ne", "in"],
      route: ["eq", "ne", "like", "in"],
      kind: ["eq", "ne", "like", "in", "null", "notnull"],
      duration: ["eq", "ne", "gt", "ge", "lt", "le", "in", "null", "notnull"],
      created_at: ["gt", "ge", "lt", "le"],
    },
  );
});

test("a search's type and source are closed to their values, and its route suggests docproc's", () => {
  const values = Object.fromEntries(SEARCH_FIELDS.map((field) => [field.name, field.values]));
  assert.deepEqual(values.type, { options: ["file", "record", "analysis"], closed: true });
  assert.deepEqual(values.source, {
    options: ["output", "metadata", "vision", "transcript"],
    closed: true,
  });
  assert.equal(values.route?.closed, false);
  assert.equal(values.route?.options.length, 11);
  assert.equal(values.kind, undefined);
  assert.equal(SEARCH_FIELDS.find((field) => field.name === "created_at")?.type, "time");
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

test("a new draft over a closed field takes its first value, and over a time field its first operator", () => {
  assert.deepEqual(newDraft(SEARCH_FIELDS), { field: "type", op: "eq", value: "file" });
  const created = SEARCH_FIELDS.filter((field) => field.name === "created_at");
  assert.deepEqual(newDraft(created), { field: "created_at", op: "gt", value: "" });
});

test("a draft moved to a closed field takes its first value unless the value is one of them", () => {
  const route: Draft = { field: "route", op: "eq", value: "audio" };
  assert.deepEqual(withField(route, "type", SEARCH_FIELDS), {
    field: "type",
    op: "eq",
    value: "file",
  });
  const record: Draft = { field: "kind", op: "ne", value: "record" };
  assert.deepEqual(withField(record, "type", SEARCH_FIELDS).value, "record");
  const like: Draft = { field: "route", op: "like", value: "a%" };
  assert.equal(withField(like, "source", SEARCH_FIELDS).op, "eq");
});

test("an in list on a closed field keeps only its values, and eq from it takes the first", () => {
  const list: Draft = { field: "type", op: "eq", value: "record" };
  const moved = withOperator(list, "in", SEARCH_FIELDS);
  assert.deepEqual(moved, { field: "type", op: "in", value: "record" });
  assert.deepEqual(withOperator({ ...moved, value: "x, analysis,file" }, "in", SEARCH_FIELDS), {
    field: "type",
    op: "in",
    value: "analysis,file",
  });
  assert.equal(
    withOperator({ ...moved, value: "analysis,file" }, "eq", SEARCH_FIELDS).value,
    "file",
  );
});

test("a draft moved to a time field keeps an instant and empties any other value", () => {
  const gt: Draft = { field: "duration", op: "gt", value: "90" };
  assert.deepEqual(withField(gt, "created_at", SEARCH_FIELDS), {
    field: "created_at",
    op: "gt",
    value: "",
  });
  const instant: Draft = { field: "kind", op: "lt", value: "2026-01-01T05:00:00Z" };
  assert.equal(withField(instant, "created_at", SEARCH_FIELDS).value, "2026-01-01T05:00:00Z");
  const eq: Draft = { field: "kind", op: "eq", value: "x" };
  assert.equal(withField(eq, "created_at", SEARCH_FIELDS).op, "gt");
});

test("a checked value joins in's list in its options' order, and an unchecked one leaves it", () => {
  const options = ["file", "record", "analysis"];
  assert.equal(toggled("", "analysis", true, options), "analysis");
  assert.equal(toggled("analysis", "file", true, options), "file,analysis");
  assert.equal(toggled("file,analysis", "file", false, options), "analysis");
  assert.equal(toggled("file", "file", true, options), "file");
});

test("a condition repeating an earlier one's field and operator is refused, in aside", () => {
  const drafts: Draft[] = [
    { field: "route", op: "eq", value: "audio" },
    { field: "route", op: "ne", value: "video" },
    { field: "route", op: "eq", value: "video" },
    { field: "type", op: "in", value: "file" },
    { field: "type", op: "in", value: "record" },
    { field: "duration", op: "gt", value: "1" },
    { field: "route", op: "eq", value: "text" },
  ];
  assert.deepEqual(duplicates(drafts), [2, 6]);
  assert.deepEqual(duplicates(drafts.slice(0, 2)), []);
});

test("a condition lacking the value its operator takes is incomplete, null and notnull aside", () => {
  const drafts: Draft[] = [
    { field: "route", op: "eq", value: "audio" },
    { field: "route", op: "ne", value: "  " },
    { field: "kind", op: "in", value: " , ," },
    { field: "kind", op: "in", value: "a," },
    { field: "kind", op: "null", value: "" },
    { field: "created_at", op: "ge", value: "" },
  ];
  assert.deepEqual(incomplete(drafts), [1, 2, 5]);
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

test("a time field sends its instant, and nothing for its one value left empty", () => {
  const drafts: Draft[] = [
    { field: "created_at", op: "ge", value: "2026-01-01T05:00:00Z" },
    { field: "created_at", op: "lt", value: "" },
    { field: "type", op: "in", value: "file,record" },
  ];
  assert.deepEqual(serialize(drafts, SEARCH_FIELDS), [
    { field: "created_at", op: "ge", value: "2026-01-01T05:00:00Z" },
    { field: "created_at", op: "lt" },
    { field: "type", op: "in", value: ["file", "record"] },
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
