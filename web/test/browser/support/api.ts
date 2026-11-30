// The fixture API: a fake of the service's /api/ routes the views read and the side pane's actions
// write, answering from a small context tree in the dataset's names, each answer in the real API's
// JSON shape, so the browser tier and the screenshot review render the views filled with no
// service. A route is a method, a URLPattern pathname under the API's base, and an answer from its
// params; a param named id must be a UUID, as go-web-sdk's PathUUID requires, or the route answers
// its 400. The routes hold their own copy of the tree, which the create, rename, move, and delete
// change, so each server starts from CONTEXTS and one server's changes never reach another's. The
// children read answers pages of CHILDREN_PAGE contexts, ordered by name, continued by the cursor
// each page with more after it returns, which names the last context's name, so the root's three
// children take two pages. Every refusal is a problem document, as go-web-sdk writes one, the
// contexts domain's among them: a filter refused with its failing conditions' indexes in the
// detail, a sibling's name, a create or a move under a query context, a move into the context's own
// subtree, and a delete whose confirm isn't the count of the context's descendants, carrying the
// count. Each later client task adds the routes and fixtures its views read.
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

/** How many contexts a page of the children read holds. */
export const CHILDREN_PAGE = 2;

/** A response: its status, its JSON body, sent as a problem document when the status is 400 or
 * above, and none for a 204, and the headers it adds. */
export interface Answer {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** One route of the fixture API. */
export interface Route {
  method: string;
  /** A URLPattern pathname, under the API's base, as "contexts/:id/path". */
  path: string;
  answer(params: Record<string, string>, request: IncomingMessage): Answer | Promise<Answer>;
}

const TITLES: Record<number, string> = { 400: "Bad Request", 404: "Not Found", 409: "Conflict" };

/** A problem document's answer, as go-web-sdk writes one, with `extras` merged in at its top
 * level. */
export function problem(status: number, detail?: string, extras?: Record<string, unknown>): Answer {
  return {
    status,
    body: {
      type: "about:blank",
      title: TITLES[status],
      status,
      ...(detail && { detail }),
      ...extras,
    },
  };
}

const ROOT = CONTEXTS.root.id;

const INVALID = "invalid context";

const REFUSED = {
  parent: "the parent context does not exist",
  name: "a sibling context already has that name",
  query: "a query context is a leaf; no context is placed under one",
  root: "the root context is fixed; it is not renamed, moved, or deleted",
  cycle: "a context is not moved into its own subtree",
  unconfirmed:
    "the delete's confirmation does not match the context's descendants; repeat it with confirm set to their count",
};

/** The fields a filter may name, with the SQL type the items read declares for each. */
export const FILTER_FIELDS: Record<string, string> = {
  route: "text",
  kind: "text",
  duration: "double precision",
};

const OPS = ["eq", "ne", "gt", "ge", "lt", "le", "like", "in", "null", "notnull"];

const isScalar = (value: unknown): boolean =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean";

const jsonType = (value: unknown): string =>
  typeof value === "string" ? "string" : typeof value === "number" ? "number" : "boolean";

function shapeError({ field, op, value }: Record<string, unknown>): string | undefined {
  if (typeof field !== "string" || field === "") return "field must not be empty";
  if (op === "in") {
    if (!Array.isArray(value) || value.length === 0)
      return `op "in" takes a non-empty list of values`;
    const at = value.findIndex((entry) => !isScalar(entry));
    return at === -1 ? undefined : `op "in": value[${at}] must be a string, number, or boolean`;
  }
  if (op === "null" || op === "notnull") {
    return value === undefined ? undefined : `op ${JSON.stringify(op)} takes no value`;
  }
  if (typeof op !== "string" || !OPS.includes(op)) {
    return `op ${JSON.stringify(op)} is not one of eq, ne, gt, ge, lt, le, like, in, null, notnull`;
  }
  return isScalar(value)
    ? undefined
    : `op ${JSON.stringify(op)} takes exactly one value, a string, number, or boolean`;
}

function contractError({ field, op, value }: Record<string, unknown>): string | undefined {
  const name = field as string;
  const type = FILTER_FIELDS[name];
  if (type === undefined) return `query: unknown filter field ${JSON.stringify(name)}`;
  const want = type === "text" ? "string" : "number";
  if (op === "like" && type !== "text") {
    return `query: invalid value for ${JSON.stringify(name)}: op "like" applies to a text field, not a ${type} field`;
  }
  const values =
    op === "null" || op === "notnull" ? [] : op === "in" ? (value as unknown[]) : [value];
  const wrong = values.find((entry) => jsonType(entry) !== want);
  return wrong === undefined
    ? undefined
    : `query: invalid value for ${JSON.stringify(name)}: a ${type} field takes a ${want}, not ${JSON.stringify(wrong)}`;
}

/** The refusals of `filter`, as the contexts domain words them: its shape first, each malformed
 * condition named by its index, then, when the shape holds, each condition the field contract
 * refuses. */
export function filterErrors(filter: unknown): string[] {
  if (!Array.isArray(filter) || filter.length === 0) {
    return [`${INVALID}: filter must hold at least one condition`];
  }
  const conditions = filter.map((c) => (c !== null && typeof c === "object" ? c : {}));
  const each = (check: (c: Record<string, unknown>) => string | undefined) =>
    conditions.flatMap((c, i) => {
      const error = check(c);
      return error === undefined ? [] : [`${INVALID}: filter[${i}]: ${error}`];
    });
  const shape = each(shapeError);
  return shape.length > 0 ? shape : each(contractError);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readJSON(request: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return body !== null && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

const malformed = problem(400, "request body: malformed JSON");

/** The fixture API's routes over a copy of CONTEXTS of their own, which their writes change. */
export function fixtureRoutes(): Route[] {
  const byId = new Map<string, Context>(
    Object.values(CONTEXTS).map((c) => [c.id, structuredClone(c) as Context]),
  );

  const childrenOf = (id: string): Context[] =>
    [...byId.values()]
      .filter((context) => context.parent_id === id)
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const found = (id: string, answer: (context: Context) => Answer | Promise<Answer>) => {
    const context = byId.get(id);
    return context ? answer(context) : problem(404);
  };

  const descendantsOf = (id: string): Context[] =>
    childrenOf(id).flatMap((child) => [child, ...descendantsOf(child.id)]);

  const taken = (parent: string, name: string, self?: string) =>
    childrenOf(parent).some((sibling) => sibling.name === name && sibling.id !== self);

  return [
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
          const after = cursor === null ? "" : /^after:(.+)$/s.exec(cursor)?.[1];
          if (after === undefined) return problem(400, "cursor: not one the read issued");
          const all = context.kind === "query" ? [] : childrenOf(context.id);
          const rest = all.filter(({ name }) => cursor === null || name > after);
          const items = rest.slice(0, CHILDREN_PAGE);
          const more = rest.length > CHILDREN_PAGE;
          return {
            status: 200,
            body: {
              items,
              size: CHILDREN_PAGE,
              more,
              ...(more && { next: `after:${items.at(-1)?.name}` }),
            },
          };
        }),
    },
    {
      method: "POST",
      path: "contexts",
      answer: async (_, request) => {
        const body = await readJSON(request);
        if (!body) return malformed;
        const { parent_id: parent, name, kind, filter } = body;
        const errors: string[] = [];
        if (typeof parent !== "string" || !UUID.test(parent)) {
          errors.push(`${INVALID}: parent_id must be a UUID`);
        }
        if (typeof name !== "string" || name === "") {
          errors.push(`${INVALID}: name must not be empty`);
        }
        if (kind === "explicit") {
          if (filter !== null && filter !== undefined) {
            errors.push(`${INVALID}: an explicit context carries no filter`);
          }
        } else if (kind === "query") {
          if (filter === null || filter === undefined) {
            errors.push(`${INVALID}: a query context requires a filter`);
          } else errors.push(...filterErrors(filter));
        } else {
          errors.push(
            `${INVALID}: kind must be "explicit" or "query", not ${JSON.stringify(kind)}`,
          );
        }
        if (errors.length > 0) return problem(400, errors.join("\n"));
        const above = byId.get(parent as string);
        if (!above) return problem(404, REFUSED.parent);
        if (above.kind === "query") return problem(409, REFUSED.query);
        if (taken(above.id, name as string)) return problem(409, REFUSED.name);
        const created: Context = {
          id: crypto.randomUUID(),
          parent_id: above.id,
          name: name as string,
          kind: kind as Context["kind"],
          filter: kind === "query" ? (filter as Context["filter"]) : null,
          created_at: new Date().toISOString(),
        };
        byId.set(created.id, created);
        return {
          status: 201,
          body: created,
          headers: {
            location: `${new URL(request.url ?? "/", "http://host").pathname}/${created.id}`,
          },
        };
      },
    },
    {
      method: "PUT",
      path: "contexts/:id",
      answer: async ({ id }, request) => {
        const body = await readJSON(request);
        if (!body) return malformed;
        if (typeof body.name !== "string" || body.name === "") {
          return problem(400, `${INVALID}: name must not be empty`);
        }
        const name = body.name;
        return found(id, (context) => {
          if (context.id === ROOT) return problem(409, REFUSED.root);
          if (taken(context.parent_id as string, name, context.id))
            return problem(409, REFUSED.name);
          context.name = name;
          return { status: 200, body: context };
        });
      },
    },
    {
      method: "POST",
      path: "contexts/:id/move",
      answer: async ({ id }, request) => {
        const body = await readJSON(request);
        if (!body) return malformed;
        const { parent_id: parent, name } = body;
        const errors: string[] = [];
        if (typeof parent !== "string" || !UUID.test(parent)) {
          errors.push(`${INVALID}: parent_id must be a UUID`);
        }
        if (name !== undefined && name !== null && (typeof name !== "string" || name === "")) {
          errors.push(`${INVALID}: name must not be empty`);
        }
        if (errors.length > 0) return problem(400, errors.join("\n"));
        return found(id, (context) => {
          if (context.id === ROOT) return problem(409, REFUSED.root);
          const above = byId.get(parent as string);
          if (!above) return problem(404, REFUSED.parent);
          if (above.kind === "query") return problem(409, REFUSED.query);
          for (let at: Context | undefined = above; at; at = byId.get(at.parent_id ?? "")) {
            if (at.id === context.id) return problem(409, REFUSED.cycle);
          }
          const renamed = typeof name === "string" ? name : context.name;
          if (taken(above.id, renamed, context.id)) return problem(409, REFUSED.name);
          context.parent_id = above.id;
          context.name = renamed;
          return { status: 200, body: context };
        });
      },
    },
    {
      method: "DELETE",
      path: "contexts/:id",
      answer: ({ id }, request) => {
        const values = new URL(request.url ?? "/", "http://host").searchParams.getAll("confirm");
        const confirm = values.length === 0 ? 0 : /^\d+$/.test(values[0]) ? Number(values[0]) : NaN;
        if (values.length > 1 || Number.isNaN(confirm)) {
          return problem(
            400,
            `${INVALID}: confirm must be one non-negative integer, not ${JSON.stringify(values)}`,
          );
        }
        return found(id, (context) => {
          if (context.id === ROOT) return problem(409, REFUSED.root);
          const below = descendantsOf(context.id);
          if (confirm !== below.length) {
            return problem(409, REFUSED.unconfirmed, { descendants: below.length });
          }
          for (const gone of [context, ...below]) byId.delete(gone.id);
          return { status: 204 };
        });
      },
    },
  ];
}

/** Answers `request` when its path is under `base`, from `routes`, and returns whether it did: a
 * path under the base no route matches answers 404. */
export function answerAPI(
  request: IncomingMessage,
  response: ServerResponse,
  base: string,
  routes: readonly Route[],
): boolean {
  const url = new URL(request.url ?? "/", "http://host");
  if (!url.pathname.startsWith(base)) return false;
  const send = ({ status, body, headers }: Answer) => {
    if (status === 204) {
      response.writeHead(status, { "cache-control": "no-store", ...headers });
      response.end();
      return;
    }
    response.writeHead(status, {
      "content-type": status >= 400 ? "application/problem+json" : "application/json",
      "cache-control": "no-store",
      ...headers,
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
