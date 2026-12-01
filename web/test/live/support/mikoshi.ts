// A running Mikoshi as the live tier calls it from node: the address MIKOSHI_URL names, the
// contexts' tree walked by path of names, and a context's covered items. Every call goes to the
// service's /api with no credentials, and a refusal rejects with the problem's title and detail.

/**
 * The address the live tier runs against, without a trailing slash: MIKOSHI_URL, or
 * http://localhost:8080 when it is set but empty; undefined when it is unset, and the tier skips.
 */
export function target(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const url = env.MIKOSHI_URL;
  if (url === undefined) return undefined;
  return url.replace(/\/+$/, "") || "http://localhost:8080";
}

/** The root context's id. */
export const ROOT = "00000000-0000-0000-0000-000000000000";

/** A context as the API reads it. */
export interface Context {
  id: string;
  name: string;
  kind: "explicit" | "query";
}

/** An item as the API reads it, with the fields the live tier checks. */
export interface Item {
  id: string;
  type: string;
  name: string;
  sha256: string;
  size: number;
  created_at: string;
}

interface Page<T> {
  items: T[];
  more: boolean;
  next?: string;
}

async function get<T>(url: string, path: string): Promise<T> {
  const response = await fetch(`${url}/api/${path}`);
  const text = await response.text();
  if (!response.ok) {
    let problem: string;
    try {
      const { title, detail } = JSON.parse(text);
      problem = [title, detail].filter(Boolean).join(": ");
    } catch {
      problem = text || response.statusText;
    }
    throw new Error(`GET /api/${path} answered ${response.status}: ${problem}`);
  }
  return JSON.parse(text);
}

async function pages<T>(url: string, path: string): Promise<T[]> {
  const all: T[] = [];
  let cursor: string | undefined;
  do {
    const query = new URLSearchParams({ size: "100" });
    if (cursor) query.set("cursor", cursor);
    const page = await get<Page<T>>(url, `${path}?${query}`);
    all.push(...page.items);
    cursor = page.more ? page.next : undefined;
  } while (cursor);
  return all;
}

/** Every child of the context `id`, read a page of 100 at a time. */
export const children = (url: string, id: string): Promise<Context[]> =>
  pages<Context>(url, `contexts/${id}/children`);

/** Every item the context `id` covers, read a page of 100 at a time. */
export const covered = (url: string, id: string): Promise<Item[]> =>
  pages<Item>(url, `contexts/${id}/items`);

/** The id of the context at `path`, its names from the root's child down, or undefined when no
 * context is there. */
export async function resolve(url: string, path: string): Promise<string | undefined> {
  let id = ROOT;
  for (const name of path.split("/")) {
    const next = (await children(url, id)).find((child) => child.name === name);
    if (!next) return undefined;
    id = next.id;
  }
  return id;
}

/** The id of the context at `path`; rejects when no context is there. */
export async function contextAt(url: string, path: string): Promise<string> {
  const id = await resolve(url, path);
  if (id === undefined) throw new Error(`no context at ${path} in the Mikoshi at ${url}`);
  return id;
}
