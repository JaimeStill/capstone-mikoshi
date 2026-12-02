// The filter editor's conditions, apart from its rendering: the fields a filter may name, the
// operators each field allows, a condition as a person edits it, the conditions a filter refuses
// before it is sent, and the filter it sends, in the shape of sqlate's query.Filter. It touches no
// DOM, so its logic runs anywhere.

import { utcToLocal } from "./local-time.ts";

/** A field's type: text, whose values are strings; number, whose values are numbers; or time,
 * whose values are UTC RFC 3339 instants. */
export type FieldType = "text" | "number" | "time";

/** The values a field offers: `options`, in order, and whether they are all it takes (`closed`)
 * or only suggestions beside free text. */
export interface ValueList {
  options: readonly string[];
  closed: boolean;
}

/** A field a condition may name: its name, its type, the operators it allows, its type's
 * (`operatorsFor`) where it names none, and the values it offers, if any. */
export interface FilterField {
  name: string;
  type: FieldType;
  operators?: readonly Operator[];
  values?: ValueList;
}

/** An operator: a comparison taking one value, `in` taking a list, or `null` and `notnull` taking
 * none. */
export type Operator = "eq" | "ne" | "gt" | "ge" | "lt" | "le" | "like" | "in" | "null" | "notnull";

/** Every operator, in the order the editor offers them. */
export const OPERATORS: readonly Operator[] = [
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
];

/** The operators a field of `type` allows: every operator on text, every one but `like` on a
 * number, and every one but `like` and `in` on a time. */
export function operatorsFor(type: FieldType): readonly Operator[] {
  if (type === "text") return OPERATORS;
  if (type === "number") return OPERATORS.filter((op) => op !== "like");
  return OPERATORS.filter((op) => op !== "like" && op !== "in");
}

/** The operators `field` allows: its own, or its type's where it names none; a text field's where
 * `field` is undefined. */
export function operatorsOf(field: FilterField | undefined): readonly Operator[] {
  return field?.operators ?? operatorsFor(field?.type ?? "text");
}

/** How many values `op` takes: one, a list, or none. */
export function arity(op: Operator): "one" | "list" | "none" {
  if (op === "in") return "list";
  if (op === "null" || op === "notnull") return "none";
  return "one";
}

/** A condition as a person edits it: its field's name, its operator, and its value as typed, a
 * comma-separated list for `in`, and a time field's as the UTC instant its local time names. */
export interface Draft {
  field: string;
  op: Operator;
  value: string;
}

/** One condition of the filter sent: its field, its operator, and its value, absent where the
 * operator takes none. */
export interface Condition {
  field: string;
  op: Operator;
  value?: string | number | (string | number)[];
}

/** What the editor says of a condition that repeats an earlier one's field and operator. */
export const DUPLICATE_REASON = "filters: one value per field and operator";

/** What the editor says of a condition whose operator takes a value it doesn't hold. */
export const INCOMPLETE_REASON = "needs a value";

/** The entries of `value`, an `in` list: split on commas, each trimmed, the empty ones dropped. */
export function entries(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

const fieldOf = (name: string, fields: readonly FilterField[]) =>
  fields.find((field) => field.name === name);

function fitted(draft: Draft, field: FilterField | undefined): Draft {
  const values = arity(draft.op);
  const closed = field?.values?.closed ? field.values.options : undefined;
  if (closed && values === "one" && !closed.includes(draft.value)) {
    return { ...draft, value: closed[0] ?? "" };
  }
  if (closed && values === "list") {
    return {
      ...draft,
      value: entries(draft.value)
        .filter((e) => closed.includes(e))
        .join(","),
    };
  }
  if (field?.type === "time" && values === "one" && utcToLocal(draft.value) === "") {
    return { ...draft, value: "" };
  }
  return draft;
}

/** A new draft over the first of `fields`, its first operator, and no value, or the first of its
 * values where they are closed. */
export function newDraft(fields: readonly FilterField[]): Draft {
  const field = fields[0];
  return fitted({ field: field?.name ?? "", op: operatorsOf(field)[0], value: "" }, field);
}

/** `draft` with its field set to `field`, keeping its operator when the field allows it and taking
 * the field's first otherwise, and its value fitted to the field: a closed list's first value where
 * the value is none of them, an `in` list kept to those values, and a time field's emptied where it
 * is no instant. */
export function withField(draft: Draft, field: string, fields: readonly FilterField[]): Draft {
  const at = fieldOf(field, fields);
  const allowed = operatorsOf(at);
  return fitted({ ...draft, field, op: allowed.includes(draft.op) ? draft.op : allowed[0] }, at);
}

/** `draft` with its operator set to `op`, its value fitted to its field as `withField` fits it. */
export function withOperator(draft: Draft, op: Operator, fields: readonly FilterField[]): Draft {
  return fitted({ ...draft, op }, fieldOf(draft.field, fields));
}

/** `value`, an `in` list of `options`, with `option` checked or not as `on` says, in the order of
 * `options`. */
export function toggled(
  value: string,
  option: string,
  on: boolean,
  options: readonly string[],
): string {
  const chosen = new Set(entries(value));
  if (on) chosen.add(option);
  else chosen.delete(option);
  return options.filter((o) => chosen.has(o)).join(",");
}

/** The indexes of the drafts that repeat an earlier draft's field and operator, `in` aside, each of
 * which a filter of one value per field and operator refuses. */
export function duplicates(drafts: readonly Draft[]): number[] {
  const seen = new Set<string>();
  return drafts.flatMap(({ field, op }, index) => {
    if (op === "in") return [];
    const key = JSON.stringify([field, op]);
    if (seen.has(key)) return [index];
    seen.add(key);
    return [];
  });
}

/** The indexes of the drafts whose operator takes a value they don't hold: one value left blank,
 * or an `in` list with no entry. */
export function incomplete(drafts: readonly Draft[]): number[] {
  return drafts.flatMap(({ op, value }, index) => {
    const values = arity(op);
    if (values === "none") return [];
    const empty = values === "list" ? entries(value).length === 0 : value.trim() === "";
    return empty ? [index] : [];
  });
}

function typeOf(field: string, fields: readonly FilterField[]): FieldType {
  return fieldOf(field, fields)?.type ?? "text";
}

function parse(text: string, type: FieldType): string | number {
  if (type !== "number") return text;
  const number = Number(text);
  return text.trim() !== "" && Number.isFinite(number) ? number : text;
}

/** The filter `drafts` send, each condition's value as its field's type reads it: a number field's
 * value a number where it reads as one and the text as typed where it doesn't, so the server names
 * the refusal; `in`'s list split on commas, each entry trimmed and the empty ones dropped; no value
 * for `null` and `notnull`, nor for a number or time field's one value left empty. */
export function serialize(drafts: readonly Draft[], fields: readonly FilterField[]): Condition[] {
  return drafts.map(({ field, op, value }) => {
    const type = typeOf(field, fields);
    switch (arity(op)) {
      case "none":
        return { field, op };
      case "list":
        return {
          field,
          op,
          value: entries(value).map((entry) => parse(entry, type)),
        };
      default:
        if (type !== "text" && value.trim() === "") return { field, op };
        return { field, op, value: parse(value, type) };
    }
  });
}
