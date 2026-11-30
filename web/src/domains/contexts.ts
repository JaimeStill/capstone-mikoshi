// The contexts domain's service over the API's /contexts routes, as web-app-sdk's domain-service
// pattern writes one: each route a method returning the call's Result, holding no state.
// See ../../../docs/contexts.md

import type { Client, Page } from "@standards-lab/web-app-sdk/api.js";
import type { Service } from "@standards-lab/web-app-sdk/service.js";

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

/** The contexts service over `client`: `path`, a context's ancestors from the root down to the
 * context itself; `children`, one page of a context's direct children, ordered by name, the first
 * page without `cursor` and each later one from the `next` cursor of the page before it. */
export const contexts = (client: Client) =>
  ({
    path: (id: string, signal?: AbortSignal) =>
      client.get<Context[]>(`contexts/${encodeURIComponent(id)}/path`, { signal }),
    children: (id: string, cursor?: string, signal?: AbortSignal) =>
      client.get<Page<Context>>(`contexts/${encodeURIComponent(id)}/children`, {
        query: { cursor },
        signal,
      }),
  }) satisfies Service;

/** The path of names a path read gives: each context's name after the root's, root first, so the
 * root's is empty. */
export function pathNames(path: readonly Context[]): string[] {
  return path.slice(1).map(({ name }) => name);
}
