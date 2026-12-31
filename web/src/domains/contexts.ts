// The contexts domain's service over the API's /contexts routes, as web-app-sdk's domain-service
// pattern writes one: each route a method returning the call's Result, holding no state.
// See ../../../docs/contexts.md

import type { Client, Page, Problem } from "@standards-lab/web-app-sdk/api.js";
import type { Service } from "@standards-lab/web-app-sdk/service.js";

import type { FilterField } from "../components/filter-conditions.ts";

/** A context's kind, fixed at its creation. */
export type Kind = "explicit" | "query";

/** One condition of a query context's filter. */
export interface Condition {
  field: string;
  op: string;
  value?: unknown;
}

/** A context as the API reads it: `parent_id` null at the root alone, `filter` null on an explicit
 * context. */
export interface Context {
  id: string;
  parent_id: string | null;
  name: string;
  kind: Kind;
  filter: Condition[] | null;
  created_at: string;
}

/** The create command's input: the parent's id, the name, the kind, and a query context's filter,
 * null on an explicit context. */
export interface NewContext {
  parent_id: string;
  name: string;
  kind: Kind;
  filter: Condition[] | null;
}

/** The fields a query context's filter may name, as the items read's field contract types them:
 * `route` and `kind` text, `duration` a number. */
export const FILTER_FIELDS: readonly FilterField[] = [
  { name: "route", type: "text" },
  { name: "kind", type: "text" },
  { name: "duration", type: "number" },
];

const at = (id: string) => `contexts/${encodeURIComponent(id)}`;

/** The contexts service over `client`: `path`, a context's ancestors from the root down to the
 * context itself; `children`, one page of a context's direct children, ordered by name, the first
 * page without `cursor` and each later one from the `next` cursor of the page before it; `create`,
 * the context created; `rename` and `move`, the context as renamed or moved; and `remove`, the
 * delete of a context and its subtree, `confirm` the count of its descendants a refusal named. */
export const contexts = (client: Client) =>
  ({
    path: (id: string, signal?: AbortSignal) => client.get<Context[]>(`${at(id)}/path`, { signal }),
    children: (id: string, cursor?: string, signal?: AbortSignal) =>
      client.get<Page<Context>>(`${at(id)}/children`, { query: { cursor }, signal }),
    create: (context: NewContext, signal?: AbortSignal) =>
      client.post<Context>("contexts", context, { signal }),
    rename: (id: string, name: string, signal?: AbortSignal) =>
      client.put<Context>(at(id), { name }, { signal }),
    move: (id: string, parent: string, signal?: AbortSignal) =>
      client.post<Context>(`${at(id)}/move`, { parent_id: parent }, { signal }),
    remove: (id: string, confirm?: number, signal?: AbortSignal) =>
      client.delete<undefined>(at(id), { query: { confirm }, signal }),
  }) satisfies Service;

/** The count of descendants a delete's 409 names, its `descendants` member; undefined for any other
 * problem. */
export function descendants(problem: Problem): number | undefined {
  const count = problem.descendants;
  return problem.status === 409 && typeof count === "number" ? count : undefined;
}

/** The indexes of the filter's conditions a 400 names, each `filter[<index>]` in its detail, in
 * order and each once; empty for any other problem. */
export function refusedConditions(problem: Problem): number[] {
  if (problem.status !== 400 || !problem.detail) return [];
  const found = [...problem.detail.matchAll(/filter\[(\d+)\]/g)].map((match) => Number(match[1]));
  return [...new Set(found)].sort((a, b) => a - b);
}

/** The path of names a path read gives: each context's name after the root's, root first, so the
 * root's is empty. */
export function pathNames(path: readonly Pick<Context, "name">[]): string[] {
  return path.slice(1).map(({ name }) => name);
}
