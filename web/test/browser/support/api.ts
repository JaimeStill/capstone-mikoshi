// The fixture API: a fake of the service's /api/ routes the views read, answering from a small
// context tree in the dataset's names, each answer in the real API's JSON shape, so the browser
// tier and the screenshot review render the views filled with no service. A route is a method, a
// URLPattern pathname under the API's base, and an answer from its params; a param named id must
// be a UUID, as go-web-sdk's PathUUID requires, or the route answers its 400. The children read
// answers pages of CHILDREN_PAGE contexts, ordered by name, continued by the cursor each page with
// more after it returns, so the root's three children take two pages. Every refusal is a
// problem document, as go-web-sdk writes one. Each later client task adds the routes and
// fixtures its views read.
// See ../../../../docs/contexts.md

import type { IncomingMessage, ServerResponse } from "node:http";

/** The base the fixture API answers under unless a case names its own: the config's apiBase. */
export const API = "/api/";

/** A context in the read's shape. */
export interface Context {
  id: string;
  parent_id: string | null;
  name: string;
  kind: "explicit" | "query";
  filter: { field: string; op: string; value?: unknown }[] | null;
  created_at: string;
}

const CREATED = "2026-11-02T09:30:00Z";

const explicit = (id: string, parent: string | null, name: string): Context => ({
  id,
  parent_id: parent,
  name,
  kind: "explicit",
  filter: null,
  created_at: CREATED,
});

/** The fixture tree's contexts, by a name of their own: the root, the dataset's tour, share, and
 * views at the top, share's intelligence and psyops branches, and views' audio query context. */
export const CONTEXTS = {
  root: explicit("00000000-0000-0000-0000-000000000000", null, "root"),
  tour: explicit(
    "1a6f0c2e-4d3b-4f8a-9c1e-2b7d5e8f0a11",
    "00000000-0000-0000-0000-000000000000",
    "tour",
  ),
  share: explicit(
    "2b7e1d3f-5e4c-4a9b-8d2f-3c8e6f9a1b22",
    "00000000-0000-0000-0000-000000000000",
    "share",
  ),
  intelligence: explicit(
    "3c8f2e4a-6f5d-4b0c-9e3a-4d9f7a0b2c33",
    "2b7e1d3f-5e4c-4a9b-8d2f-3c8e6f9a1b22",
    "intelligence",
  ),
  psyops: explicit(
    "4d9a3f5b-7a6e-4c1d-8f4b-5e0a8b1c3d44",
    "2b7e1d3f-5e4c-4a9b-8d2f-3c8e6f9a1b22",
    "psyops",
  ),
  views: explicit(
    "5e0b4a6c-8b7f-4d2e-9a5c-6f1b9c2d4e55",
    "00000000-0000-0000-0000-000000000000",
    "views",
  ),
  audio: {
    id: "6f1c5b7d-9c8a-4e3f-8b6d-7a2c0d3e5f66",
    parent_id: "5e0b4a6c-8b7f-4d2e-9a5c-6f1b9c2d4e55",
    name: "audio",
    kind: "query",
    filter: [{ field: "route", op: "eq", value: "audio" }],
    created_at: CREATED,
  },
} satisfies Record<string, Context>;

const byId = new Map<string, Context>(Object.values(CONTEXTS).map((c) => [c.id, c]));

/** How many contexts a page of the children read holds. */
export const CHILDREN_PAGE = 2;

const childrenOf = (id: string): Context[] =>
  [...byId.values()]
    .filter((context) => context.parent_id === id)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

/** A response: its status and JSON body, sent as a problem document when the status is 400 or
 * above. */
export interface Answer {
  status: number;
  body: unknown;
}

/** One route of the fixture API. */
export interface Route {
  method: string;
  /** A URLPattern pathname, under the API's base, as "contexts/:id/path". */
  path: string;
  answer(params: Record<string, string>, request: IncomingMessage): Answer | Promise<Answer>;
}

const TITLES: Record<number, string> = { 400: "Bad Request", 404: "Not Found" };

/** A problem document's answer, as go-web-sdk writes one. */
export function problem(status: number, detail?: string): Answer {
  return {
    status,
    body: { type: "about:blank", title: TITLES[status], status, ...(detail && { detail }) },
  };
}

const found = (id: string, answer: (context: Context) => Answer): Answer => {
  const context = byId.get(id);
  return context ? answer(context) : problem(404);
};

/** The fixture API's routes. */
export const ROUTES: Route[] = [
  {
    method: "GET",
    path: "contexts/:id/path",
    answer: ({ id }) =>
      found(id, (context) => {
        const path = [context];
        for (let at = context; at.parent_id !== null;) {
          at = byId.get(at.parent_id) as Context;
          path.unshift(at);
        }
        return { status: 200, body: path };
      }),
  },
  {
    method: "GET",
    path: "contexts/:id/children",
    answer: ({ id }, request) =>
      found(id, (context) => {
        const query = new URL(request.url ?? "/", "http://host").searchParams;
        const cursor = query.get("cursor");
        const from = cursor === null ? 0 : Number(/^after-(\d+)$/.exec(cursor)?.[1] ?? NaN);
        if (Number.isNaN(from)) return problem(400, "cursor: not one the read issued");
        const all = context.kind === "query" ? [] : childrenOf(context.id);
        const items = all.slice(from, from + CHILDREN_PAGE);
        const more = from + CHILDREN_PAGE < all.length;
        return {
          status: 200,
          body: {
            items,
            size: CHILDREN_PAGE,
            more,
            ...(more && { next: `after-${from + CHILDREN_PAGE}` }),
          },
        };
      }),
  },
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Answers `request` when its path is under `base`, from `routes`, and returns whether it did: a
 * path under the base no route matches answers 404. */
export function answerAPI(
  request: IncomingMessage,
  response: ServerResponse,
  base = API,
  routes = ROUTES,
): boolean {
  const url = new URL(request.url ?? "/", "http://host");
  if (!url.pathname.startsWith(base)) return false;
  const send = ({ status, body }: Answer) => {
    response.writeHead(status, {
      "content-type": status >= 400 ? "application/problem+json" : "application/json",
      "cache-control": "no-store",
    });
    response.end(JSON.stringify(body));
  };
  for (const route of routes) {
    if (route.method !== request.method) continue;
    const match = new URLPattern({ pathname: `${base}${route.path}` }).exec(url);
    if (!match) continue;
    const params = Object.fromEntries(
      Object.entries(match.pathname.groups).map(([name, value]) => [name, value ?? ""]),
    );
    if (params.id !== undefined && !UUID.test(params.id)) {
      send(problem(400, `path id=${JSON.stringify(params.id)}: must be a UUID`));
      return true;
    }
    void Promise.resolve(route.answer(params, request)).then(send);
    return true;
  }
  send(problem(404));
  return true;
}
