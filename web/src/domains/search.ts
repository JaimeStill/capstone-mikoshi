// The search domain's filter fields, as the API's /search route takes each filter,
// `field[op]=value`: the fields it may name, the operators each narrows by, and the values each
// offers.
// See ../../../docs/search.md

import type { FilterField } from "../components/filter-conditions.ts";

/** docproc's routes at v0.12.0, the values a search's `route` suggests. */
export const ROUTES: readonly string[] = [
  "document",
  "office",
  "vision",
  "vision-converted",
  "nested",
  "onenote",
  "archive",
  "audio",
  "video",
  "text",
  "unrouted",
];

/** The fields a search's filter may name, each with only the operators that narrow it: `type`
 * and `source` closed to their values, `route` text suggesting docproc's routes, `kind` text that
 * may be null, `duration` a number that may be null, and `created_at` a time compared by order
 * alone. */
export const SEARCH_FIELDS: readonly FilterField[] = [
  {
    name: "type",
    type: "text",
    operators: ["eq", "ne", "in"],
    values: { options: ["file", "record", "analysis"], closed: true },
  },
  {
    name: "source",
    type: "text",
    operators: ["eq", "ne", "in"],
    values: { options: ["output", "metadata", "vision", "transcript"], closed: true },
  },
  {
    name: "route",
    type: "text",
    operators: ["eq", "ne", "like", "in"],
    values: { options: ROUTES, closed: false },
  },
  { name: "kind", type: "text", operators: ["eq", "ne", "like", "in", "null", "notnull"] },
  {
    name: "duration",
    type: "number",
    operators: ["eq", "ne", "gt", "ge", "lt", "le", "in", "null", "notnull"],
  },
  { name: "created_at", type: "time", operators: ["gt", "ge", "lt", "le"] },
];
