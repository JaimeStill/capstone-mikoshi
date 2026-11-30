// A running Mikoshi as the live tier calls it from node: the address MIKOSHI_URL names, the
// contexts' tree walked by path of names, a context's covered items, and a chat answer read from
// its event stream. Every call goes to the service's /api with no credentials, and a refusal
// rejects with the problem's title and detail.

/** The address the live tier runs against, without a trailing slash: MIKOSHI_URL, or
 * http://localhost:8080 when it is set but empty; undefined when it is unset, and the tier skips. */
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

/** Calls the API at `url`: `method` on `path`, under /api/, with `body` as JSON when given;
 * resolves to the response's JSON, or undefined when it has none. */
export async function call<T>(
  url: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch(`${url}/api/${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) {
    let problem: string;
    try {
      const { title, detail } = JSON.parse(text);
      problem = [title, detail].filter(Boolean).join(": ");
    } catch {
      problem = text || response.statusText;
    }
    throw new Error(`${method} /api/${path} answered ${response.status}: ${problem}`);
  }
  return text === "" ? (undefined as T) : JSON.parse(text);
}

async function pages<T>(url: string, path: string): Promise<T[]> {
  const all: T[] = [];
  let cursor: string | undefined;
  do {
    const query = new URLSearchParams({ size: "100" });
    if (cursor) query.set("cursor", cursor);
    const page = await call<Page<T>>(url, "GET", `${path}?${query}`);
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

/** One event of an answer's stream: its type and its data. */
export interface AnswerEvent {
  event: string;
  data: Record<string, unknown>;
}

/** Sends `text` to the session `session` of the context `context` and reads the answer's event
 * stream to its end, resolving to its events; rejects when the message isn't answered with a
 * stream. */
export async function ask(
  url: string,
  context: string,
  session: string,
  text: string,
): Promise<AnswerEvent[]> {
  const path = `contexts/${context}/sessions/${session}/messages`;
  const response = await fetch(`${url}/api/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (response.status !== 200 || !response.body) {
    throw new Error(`POST /api/${path} answered ${response.status}: ${await response.text()}`);
  }
  const events: AnswerEvent[] = [];
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, "\n");
    let end: number;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
      if (data.length > 0) events.push({ event, data: JSON.parse(data.join("\n")) });
    }
  }
  return events;
}
