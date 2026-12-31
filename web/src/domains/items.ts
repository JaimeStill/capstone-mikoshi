// The items domain's service over the API's items reads, content, references, ingest record and
// retry, and delete, as web-app-sdk's domain-service pattern writes one: each route a method
// returning the call's Result, holding no state. It also gives what an item's row in a context's
// list says (views/file-rows.ts): its media type in a word or two where the client has them, its
// place when it is covered from below the context the list shows, and, unless it is wholly read,
// how far its content has been read, by the ingest state, which is all that the paged read tells
// of a run. An analysis's origin is in the shape the analysis origin element takes, which is the
// API's. A set of items is read each once, one whose read fails left out. Which ingest states a
// retry takes is the service's rule, kept here.
// See ../../../docs/items.md
// See ../../../docs/ingest.md

import type { Client, Page, Result } from "@standards-lab/web-app-sdk/api.js";
import type { Service } from "@standards-lab/web-app-sdk/service.js";
import type { ArtifactContent } from "@standards-lab/web-components/artifact-viewer.js";
import type { StatusTone } from "@standards-lab/web-components/entry.js";

import type { Origin } from "../components/origin-fields.ts";
import type { Context } from "./contexts.ts";

export type { Origin } from "../components/origin-fields.ts";

/** An item's type: a file from an upload, a record from posted JSON, or an analysis. */
export type ItemType = "file" | "record" | "analysis";

/** The ingest states, in the order a record moves through them, the terminal ones last. */
export const INGEST_STATES = [
  "pending",
  "running",
  "completed",
  "incomplete",
  "failed",
  "cancelled",
] as const;

/** The content's ingest state under the configured profile. */
export type IngestState = (typeof INGEST_STATES)[number];

/** Whether `value` is an ingest state. */
export const isIngestState = (value: unknown): value is IngestState =>
  (INGEST_STATES as readonly unknown[]).includes(value);

/** An item as the paged reads give it: `kind` null when no signature names one, `duration` in
 * seconds, null until ingest fills it, `created_at` an RFC 3339 string, and `contexts` the ids of
 * the explicit contexts it is placed in, the earliest placement first, empty when it is placed in
 * none. */
export interface Item {
  id: string;
  type: ItemType;
  name: string;
  media_type: string;
  sha256: string;
  size: number;
  route: string;
  kind: string | null;
  duration: number | null;
  created_at: string;
  contexts: string[];
  ingest: IngestState;
}

/** An item as its own read gives it: an analysis adds its `origin`. */
export interface FoundItem extends Item {
  origin?: Origin;
}

/** The ingest state a retry answers with: the content's SHA-256 and processing profile, and the
 * record's state and retries after the retry. */
export interface Retried {
  sha256: string;
  profile: string;
  state: IngestState;
  retries: number;
}

/** One run of a content's ingest: the first submission, whose `retry` is 0, or a retry. A member is
 * null until its stage comes, and where the service has none, as in a run from before the runs were
 * kept. `job_id` is the job, null before one is queued and where the submission was refused;
 * `queued_at` when it was submitted or retried; `started_at` the job's first start, and `attempt`
 * its latest attempt; `processed_at` the job's end; `ended_at` the ingest's end, with its `outcome`
 * and, where the service gives one, the reason in `error`; and `batches` and `chunks` what was
 * committed for the job. `started_at` and `processed_at` are by the job's clock, and the other
 * times by the service's. */
export interface IngestRun {
  retry: number;
  job_id: string | null;
  queued_at: string | null;
  started_at: string | null;
  attempt: number | null;
  processed_at: string | null;
  ended_at: string | null;
  outcome: IngestState | null;
  error: string | null;
  batches: number;
  chunks: number;
}

/** The service's record of what happened to an item's content, kept as long as the content:
 * `added_at`, when the item itself was made, the ingest's `state`, null when the content was never
 * submitted, its `retries`, and its `runs`, the first first. The runs are the content's, which
 * items share, so they may be older than the item. */
export interface IngestStory {
  sha256: string;
  profile: string;
  added_at: string;
  state: IngestState | null;
  retries: number;
  runs: IngestRun[];
}

const RETRYABLE = new Set<string>(["failed", "cancelled", "incomplete"]);

/** Whether an ingest in `state` may be retried: failed, cancelled, or incomplete. */
export const retryable = (state: string): boolean => RETRYABLE.has(state);

/** Which page a paged read asks for: its number, from 1, and its size, the service's default size
 * when absent. */
export interface PageQuery {
  page?: number;
  size?: number;
}

/** The items service over `client`: `find`, the item with id `id`, an analysis with its origin;
 * `content`, its content's bytes, as text when `as` is `text` and as a Blob when it is `blob`, as
 * the artifact viewer's `viewOf` asks for the item's media type; `ofContent`, one page of the
 * items over the content whose SHA-256 is `sha256`, in creation order; `covered`, one page of the
 * items the context with id `id` covers, in creation order; `placed`, the read of the reference of
 * item `item` in the context with id `id`, which answers no content when the item is placed there
 * and a 404 when it is not; `story`, the record of what happened to item `id`'s content; `place`,
 * the reference that places item `item` in the explicit context with id `id`, which a query
 * context refuses with a 409; and `retry`, the retry of the ingest of item `id`'s content, which
 * answers 202 with the ingest state it leaves and refuses with a 409 an ingest that is pending,
 * running, or completed; and `remove`, the delete of item `id` and its references, which answers
 * no content. */
export const items = (client: Client) =>
  ({
    find: (id: string, signal?: AbortSignal) =>
      client.get<FoundItem>(`items/${encodeURIComponent(id)}`, { signal }),
    content: (
      id: string,
      as: ArtifactContent,
      signal?: AbortSignal,
    ): Promise<Result<string | Blob>> => {
      const path = `items/${encodeURIComponent(id)}/content`;
      return as === "text"
        ? client.get(path, { as: "text", signal })
        : client.get<Blob>(path, { signal });
    },
    ofContent: (sha256: string, { page, size }: PageQuery = {}, signal?: AbortSignal) =>
      client.get<Page<Item>>("items", { query: { sha256, page, size }, signal }),
    covered: (id: string, { page, size }: PageQuery = {}, signal?: AbortSignal) =>
      client.get<Page<Item>>(`contexts/${encodeURIComponent(id)}/items`, {
        query: { page, size },
        signal,
      }),
    placed: (id: string, item: string, signal?: AbortSignal) =>
      client.get<undefined>(
        `contexts/${encodeURIComponent(id)}/items/${encodeURIComponent(item)}`,
        { signal },
      ),
    place: (id: string, item: string, signal?: AbortSignal) =>
      client.put<undefined>(
        `contexts/${encodeURIComponent(id)}/items/${encodeURIComponent(item)}`,
        undefined,
        { signal },
      ),
    story: (id: string, signal?: AbortSignal) =>
      client.get<IngestStory>(`items/${encodeURIComponent(id)}/ingest`, { signal }),
    retry: (id: string, signal?: AbortSignal) =>
      client.post<Retried>(`items/${encodeURIComponent(id)}/ingest/retry`, undefined, { signal }),
    remove: (id: string, signal?: AbortSignal) =>
      client.delete<undefined>(`items/${encodeURIComponent(id)}`, { signal }),
  }) satisfies Service;

/** What a context's list says while it is read. */
export const READING = "Reading the files…";

/** What an explicit context that covers nothing says. */
export const NOTHING_HERE = "Nothing is in this context yet.";

/** What a query context whose filter selects nothing says. */
export const NOTHING_FITS = "No file fits this context's filter.";

/** What marks an item that isn't wholly read: its words, and its hue, none for a muted one. */
export interface ReadMark {
  text: string;
  tone?: StatusTone;
}

/** What the client says of each ingest state, wherever it says one. */
export const STATUS: Readonly<Record<IngestState, string>> = {
  pending: "Waiting to be read",
  running: "Being read",
  completed: "Ready",
  incomplete: "Read in part",
  failed: "Couldn't be read",
  cancelled: "Stopped",
};

/** The words for the ingest state `state`: one that the client doesn't know as it is. */
export const statusText = (state: string): string =>
  Object.hasOwn(STATUS, state) ? STATUS[state as IngestState] : state;

const TONES = new Map<string, StatusTone>([
  ["running", "active"],
  ["incomplete", "incomplete"],
  ["failed", "failed"],
]);

/** What marks an item whose ingest state is `state`: nothing once it is `completed`, and a state
 * that the client doesn't know as it is, muted. */
export function readMark(state: string): ReadMark | undefined {
  if (state === "completed") return undefined;
  const text = statusText(state);
  const tone = TONES.get(state);
  return tone ? { text, tone } : { text };
}

const DOCUMENT_TYPES = new Map([
  ["application/pdf", "PDF"],
  ["application/msword", "Word"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Word"],
  ["application/vnd.ms-excel", "Excel"],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Excel"],
  ["application/vnd.ms-powerpoint", "PowerPoint"],
  ["application/vnd.openxmlformats-officedocument.presentationml.presentation", "PowerPoint"],
  ["application/json", "JSON"],
  ["text/csv", "CSV"],
  ["text/html", "HTML"],
  ["text/markdown", "Markdown"],
  ["text/plain", "Text"],
]);

const MEDIA_FAMILIES = new Map([
  ["audio", "Audio"],
  ["image", "Image"],
  ["video", "Video"],
]);

/** The words a list shows for `mediaType`, its parameters and case aside: a document type's name,
 * as "Word" or "PDF", or "Audio", "Image", or "Video"; undefined for any other type, which shows as
 * it is. */
export function typeLabel(mediaType: string): string | undefined {
  const type = mediaType.split(";", 1)[0].trim().toLowerCase();
  return DOCUMENT_TYPES.get(type) ?? MEDIA_FAMILIES.get(type.split("/", 1)[0]);
}

/** What the row of an item says: `type`, its media type in words, or as it is; `place`, the names
 * from beneath the context shown down to where it is placed, undefined for one placed in the
 * context itself or in none beneath it; and `mark`, how far it has been read, undefined once it
 * is. */
export interface FileRow {
  id: string;
  name: string;
  mediaType: string;
  type: string;
  size: number;
  created: string;
  place?: readonly string[];
  mark?: ReadMark;
}

/** The row of `item`, whose place beneath the context shown is `place`. */
export function fileRow(item: Item, place?: readonly string[]): FileRow {
  return {
    id: item.id,
    name: item.name,
    mediaType: item.media_type,
    type: typeLabel(item.media_type) ?? item.media_type,
    size: item.size,
    created: item.created_at,
    place,
    mark: readMark(item.ingest),
  };
}

/** The place of `item` in the list of the context with id `context`: when the item is placed in the
 * context itself, none; otherwise the names from beneath that context down to the first of the
 * item's placements, in the read's order, under it. An item that no placement under the context
 * covers, one a query context's filter selects, has none. `pathOf` reads a placement's path, the
 * context's ancestors from the root down to the placement, undefined when it can't be read, and a
 * placement whose path can't be read is passed over. */
export async function placeBelow(
  item: Item,
  context: string,
  pathOf: (id: string) => Promise<Context[] | undefined>,
): Promise<string[] | undefined> {
  if (item.contexts.includes(context)) return undefined;
  for (const path of await Promise.all(item.contexts.map(pathOf))) {
    const at = path?.findIndex(({ id }) => id === context) ?? -1;
    if (path && at !== -1) return path.slice(at + 1).map(({ name }) => name);
  }
  return undefined;
}

/** The items `ids`, by id, each distinct id read once through `service`'s `find`, the reads
 * together; an item whose read fails is absent. */
export async function itemsById(
  service: Pick<ReturnType<typeof items>, "find">,
  ids: Iterable<string>,
  signal?: AbortSignal,
): Promise<Map<string, Item>> {
  const distinct = [...new Set(ids)];
  const read = await Promise.all(distinct.map((id) => service.find(id, signal)));
  return new Map(read.flatMap((result, at) => (result.ok ? [[distinct[at], result.data]] : [])));
}
