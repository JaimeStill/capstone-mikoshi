// The current route's query, which a mounted view reads and changes in place: main hands it the
// router's query setter before the router starts, so a change replaces the history entry, or adds
// one when asked to, and leaves the view mounted, and a reload finds what the view set.

/** How a query change meets the history: `replace: false` adds an entry, else it replaces one. */
export interface QueryOptions {
  replace?: boolean;
}

/** Sets the query's parameters in `changes`, undefined deleting one, and keeps the rest. */
export type QuerySetter = (
  changes: Readonly<Record<string, string | undefined>>,
  options?: QueryOptions,
) => Promise<void>;

let setter: QuerySetter | undefined;

/** Sets how the query changes; main calls it with the router's before the router starts. */
export function useQuery(set: QuerySetter): void {
  setter = set;
}

/** The current location's query parameter `name`, or undefined when it has none. */
export function queryParam(name: string): string | undefined {
  return new URLSearchParams(location.search).get(name) ?? undefined;
}

/** Sets the query's parameters in `changes` through the setter main gave, undefined deleting one,
 * replacing the history entry unless `options` says `replace: false`; does nothing before main
 * gave one. */
export function setQuery(
  changes: Readonly<Record<string, string | undefined>>,
  options: QueryOptions = {},
): void {
  void setter?.(changes, options);
}
