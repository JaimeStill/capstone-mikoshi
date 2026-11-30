// The filter editor's conditions, apart from its rendering: the fields a filter may name, the
// operators each field's type allows, a condition as a person edits it, and the filter it sends, in
// the shape of sqlate's query.Filter. It touches no DOM, so its logic runs anywhere.

/** A field's type: text, whose values are strings, or number, whose values are numbers. */
export type FieldType = "text" | "number";

/** A field a condition may name, and its type. */
export interface FilterField {
  name: string;
  type: FieldType;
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

/** The operators a field of `type` allows: every operator on text, and every one but `like` on a
 * number. */
export function operatorsFor(type: FieldType): readonly Operator[] {
  return type === "text" ? OPERATORS : OPERATORS.filter((op) => op !== "like");
}

/** How many values `op` takes: one, a list, or none. */
export function arity(op: Operator): "one" | "list" | "none" {
  if (op === "in") return "list";
  if (op === "null" || op === "notnull") return "none";
  return "one";
}

/** A condition as a person edits it: its field's name, its operator, and its value as typed, a
 * comma-separated list for `in`. */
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

/** A new draft over the first of `fields`, its first operator, and no value. */
export function newDraft(fields: readonly FilterField[]): Draft {
  return { field: fields[0]?.name ?? "", op: "eq", value: "" };
}

/** `draft` with its field set to `field`, keeping its operator when the field's type allows it and
 * taking the type's first otherwise. */
export function withField(draft: Draft, field: string, fields: readonly FilterField[]): Draft {
  const allowed = operatorsFor(typeOf(field, fields));
  return { ...draft, field, op: allowed.includes(draft.op) ? draft.op : allowed[0] };
}

function typeOf(field: string, fields: readonly FilterField[]): FieldType {
  return fields.find(({ name }) => name === field)?.type ?? "text";
}

function parse(text: string, type: FieldType): string | number {
  if (type === "text") return text;
  const number = Number(text);
  return text.trim() !== "" && Number.isFinite(number) ? number : text;
}

/** The filter `drafts` send, each condition's value as its field's type reads it: a number field's
 * value a number where it reads as one and the text as typed where it doesn't, so the server names
 * the refusal; `in`'s list split on commas, each entry trimmed and the empty ones dropped; no value
 * for `null` and `notnull`, nor for a number field's one value left empty. */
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
          value: value
            .split(",")
            .map((entry) => entry.trim())
            .filter((entry) => entry !== "")
            .map((entry) => parse(entry, type)),
        };
      default:
        if (type === "number" && value.trim() === "") return { field, op };
        return { field, op, value: parse(value, type) };
    }
  });
}
