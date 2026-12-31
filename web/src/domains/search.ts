// The search domain's service over the API's /search route, as web-app-sdk's domain-service
// pattern writes one, and what the search view makes of its answer. A filter is a `field[op]=value`
// parameter: the fields it may name, the operators each narrows by, and the values each offers; the
// search view's URL holds its filters in the same form, which the view reads, counts, and sums up
// on one line, a time in local time, which the Filters dialog edits as the filter editor's
// conditions and writes back, and whose refused ones a search's problem names, as `field[op]` or
// as `filter[<i>]`. Each hit becomes one match per distinct item it occurs in, with the item's name
// and media type, its snippet a window of the hit's text around the query's first occurrence. A
// search the semantic ranking didn't join says why in a plain phrase.
// See ../../../docs/search.md

import type { Client, Problem } from "@standards-lab/web-app-sdk/api.js";
import type { Service } from "@standards-lab/web-app-sdk/service.js";
import type { SearchMatch } from "@standards-lab/web-components/search-results.js";

import type { Condition, Draft, FilterField, Operator } from "../components/filter-conditions.ts";
import { browserZone, utcToLocal } from "../components/local-time.ts";
import type { Zone } from "../components/local-time.ts";
import { refusedConditions } from "./contexts.ts";
import type { Item } from "./items.ts";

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

/** Why a search's semantic ranking didn't run. */
export type Reason =
  | "no_endpoint"
  | "no_active_space"
  | "endpoint_unreachable"
  | "endpoint_error"
  | "dimension_mismatch";

/** One place a hit's text occurs: the item, the kind of source the text comes from, the chunk, and
 * the byte span in the source's text. */
export interface Occurrence {
  item_id: string;
  source: string;
  chunk: { source_text_sha256: string; chunker: number; index: number };
  span: { start: number; end: number };
}

/** A hit: one distinct chunk text, its fused score, its 1-based rank in each ranking, null in one
 * that doesn't hold it, and every in-scope place it occurs. */
export interface Hit {
  text_sha256: string;
  text: string;
  score: number;
  ranks: { lexical: number | null; semantic: number | null };
  occurrences: Occurrence[];
}

/** Whether the semantic ranking ran, and why not when it didn't. */
export interface Semantic {
  ran: boolean;
  reason?: Reason;
}

/** A search's answer: its hits, best first, and the semantic ranking's status. */
export interface SearchAnswer {
  hits: Hit[];
  semantic: Semantic;
}

/** One filter of a search: its field, its operator, and its value as the URL holds it, a
 * comma-separated list for `in`. */
export interface SearchFilter {
  field: string;
  op: string;
  value: string;
}

const FILTER_PARAM = /^([^[\]]+)\[([^[\]]+)\]$/;

/** The filters of `params`, a search URL's query, in its order: each `field[op]=value` parameter;
 * `q` and any parameter of another form are no filter. */
export function filtersOf(params: URLSearchParams): SearchFilter[] {
  return [...params].flatMap(([name, value]) => {
    const parts = FILTER_PARAM.exec(name);
    return parts ? [{ field: parts[1], op: parts[2], value }] : [];
  });
}

/** The filter editor's conditions of `filters`, each its field, operator, and value as the URL
 * holds it. */
export function draftsOf(filters: readonly SearchFilter[]): Draft[] {
  return filters.map(({ field, op, value }) => ({ field, op: op as Operator, value }));
}

/** The filters `conditions`, the filter editor's, write into the URL: each value as text, an `in`
 * list's entries joined by commas, none for `null` and `notnull`, and the `in` lists of one field
 * joined into one, where the first stands. */
export function filtersFrom(conditions: readonly Condition[]): SearchFilter[] {
  const filters: SearchFilter[] = [];
  for (const { field, op, value } of conditions) {
    const text = Array.isArray(value) ? value.join(",") : value === undefined ? "" : String(value);
    const listed = op === "in" && filters.find((f) => f.field === field && f.op === "in");
    if (listed) listed.value = [listed.value, text].filter((v) => v !== "").join(",");
    else filters.push({ field, op, value: text });
  }
  return filters;
}

/** The query changes that take a search URL's filters from `from` to `to`: each of `to`'s
 * parameters set to its value, and each of `from`'s that `to` lacks deleted. */
export function filterChanges(
  from: readonly SearchFilter[],
  to: readonly SearchFilter[],
): Record<string, string | undefined> {
  const param = ({ field, op }: SearchFilter) => `${field}[${op}]`;
  return {
    ...Object.fromEntries(from.map((filter) => [param(filter), undefined])),
    ...Object.fromEntries(to.map((filter) => [param(filter), filter.value])),
  };
}

const NAMED_FILTER = /([^\s[\]="]+)\[([^\s[\]="]+)\]=/g;

/** The indexes of `filters`, the filters a search sent in order, that its 400 `problem` names: the
 * `index`th for each `filter[<index>]`, and each with the field and operator of each
 * `field[op]=value`, in order and each once; empty for any other problem. */
export function refusedFilters(problem: Problem, filters: readonly SearchFilter[]): number[] {
  if (problem.status !== 400 || !problem.detail) return [];
  const named = [...problem.detail.matchAll(NAMED_FILTER)];
  const found = [
    ...refusedConditions(problem).filter((index) => index < filters.length),
    ...filters.flatMap(({ field, op }, index) =>
      named.some(([, f, o]) => f === field && o === op) ? [index] : [],
    ),
  ];
  return [...new Set(found)].sort((a, b) => a - b);
}

/** The search service over `client`: `search`, the context with id `context` searched for `query`
 * under `filters`, each sent as its `field[op]=value` parameter, at the service's default size. */
export const searches = (client: Client) =>
  ({
    search: (
      context: string,
      query: string,
      filters: readonly SearchFilter[],
      signal?: AbortSignal,
    ) => {
      const params: Record<string, string[]> = {};
      for (const { field, op, value } of filters) (params[`${field}[${op}]`] ??= []).push(value);
      return client.get<SearchAnswer>(`contexts/${encodeURIComponent(context)}/search`, {
        query: { q: query, ...params },
        signal,
      });
    },
  }) satisfies Service;

const TIME_FIELDS = new Set(
  SEARCH_FIELDS.filter(({ type }) => type === "time").map(({ name }) => name),
);

/** The one-line summary of `filters`: each its field, operator, and value, the conditions joined by
 * a middle dot, a time field's value in local time in `zone`, the browser's by default, and an `in`
 * list's entries joined by a comma and a space, as `route eq audio · created_at ge 2026-01-01
 * 00:00`; empty with no filters. */
export function filterSummary(filters: readonly SearchFilter[], zone: Zone = browserZone): string {
  return filters
    .map(({ field, op, value }) => {
      if (op === "null" || op === "notnull") return `${field} ${op}`;
      const local = TIME_FIELDS.has(field) ? utcToLocal(value, zone).replace("T", " ") : "";
      const shown = local || (op === "in" ? value.split(",").join(", ") : value);
      return `${field} ${op} ${shown}`;
    })
    .join(" · ");
}

/** About how many characters a match's snippet shows of its hit's text. */
export const SNIPPET_WIDTH = 200;

const WORD_SLACK = 30;

const sameLetter = (a: string, b: string) => a === b || a.toLowerCase() === b.toLowerCase();

function indexOf(letters: readonly string[], needle: readonly string[]): number {
  if (needle.length === 0) return -1;
  for (let at = 0; at + needle.length <= letters.length; at++) {
    if (needle.every((letter, offset) => sameLetter(letters[at + offset], letter))) return at;
  }
  return -1;
}

/** The snippet of `text` for `query`: its whitespace collapsed, a window of about `width`
 * characters around the query's first occurrence, found case-insensitively, or from the text's
 * start where it doesn't occur, cut at a word's edge where one lies near the cut, an ellipsis (…)
 * at each end it cuts short; the whole text where it fits. */
export function snippet(text: string, query: string, width = SNIPPET_WIDTH): string {
  const letters = Array.from(text.replace(/\s+/g, " ").trim());
  if (letters.length <= width) return letters.join("");
  const needle = Array.from(query.trim().replace(/\s+/g, " "));
  const found = indexOf(letters, needle);
  const at = Math.max(found, 0);
  const length = found === -1 ? 0 : needle.length;
  let start = Math.min(Math.max(at - Math.floor((width - length) / 2), 0), letters.length - width);
  if (length > width) start = at;
  let end = Math.min(start + width, letters.length);
  if (start > 0) {
    const limit = Math.min(at, start + WORD_SLACK);
    for (let i = start; i < limit; i++) {
      if (letters[i] === " ") {
        start = i + 1;
        break;
      }
    }
  }
  if (end < letters.length) {
    const limit = Math.max(at + length, end - WORD_SLACK);
    for (let i = end; i > limit; i--) {
      if (letters[i] === " ") {
        end = i;
        break;
      }
    }
  }
  const shown = letters.slice(start, end).join("").trim();
  return `${start > 0 ? "…" : ""}${shown}${end < letters.length ? "…" : ""}`;
}

/** The distinct items `hits` occur in, in the hits' order and each hit's occurrences'. */
export function hitItems(hits: readonly Hit[]): string[] {
  return [...new Set(hits.flatMap(({ occurrences }) => occurrences.map(({ item_id }) => item_id)))];
}

/** The matches of `hits` for `query`, in the hits' order: one per distinct item each hit occurs
 * in, its id the hit's text's SHA-256 and the item's id joined by a slash, found in the content,
 * its name and media type the item's in `found`, or its name the item's id and its media type
 * absent where `found` has none, its snippet the hit's text's for the query. */
export function matchesOf(
  hits: readonly Hit[],
  query: string,
  found: ReadonlyMap<string, Pick<Item, "name" | "media_type">>,
): SearchMatch[] {
  return hits.flatMap(({ text_sha256, text, occurrences }) => {
    const shown = snippet(text, query);
    return [...new Set(occurrences.map(({ item_id }) => item_id))].map((item) => ({
      id: `${text_sha256}/${item}`,
      name: found.get(item)?.name ?? item,
      field: "content" as const,
      snippet: shown,
      content_type: found.get(item)?.media_type,
    }));
  });
}

/** The item a match's id names: what follows its hit's SHA-256 and the slash. */
export function matchItem(id: string): string {
  return id.slice(id.indexOf("/") + 1);
}

/** What a lexical-only answer says, one short plain phrase per reason the semantic ranking didn't
 * run, each fitting one line at 390px. */
export const LEXICAL_ONLY: Record<Reason, string> = {
  no_endpoint: "Searched by words alone: no embedding endpoint",
  no_active_space: "Searched by words alone: no active embedding space",
  endpoint_unreachable: "Searched by words alone: endpoint unreachable",
  endpoint_error: "Searched by words alone: endpoint error",
  dimension_mismatch: "Searched by words alone: embedding size mismatch",
};

/** What `semantic` says: nothing when the ranking ran, else its reason's phrase, or a plain one
 * for a reason the client doesn't know. */
export function lexicalOnly(semantic: Semantic): string {
  if (semantic.ran) return "";
  const reason = semantic.reason;
  return reason && Object.hasOwn(LEXICAL_ONLY, reason)
    ? LEXICAL_ONLY[reason]
    : "Searched by words alone";
}
