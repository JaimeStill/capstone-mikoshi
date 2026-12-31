// The items domain's service over the API's items reads, content, references, ingest record and
// retry, and delete, as web-app-sdk's domain-service pattern writes one: each route a method
// returning the call's Result, holding no state. It also maps an item to the document list's item:
// the app reads the API's shape and hands the component its own, renaming nothing in the API. Its
// media type shows in a word or two where the client has them. An item covered from below the
// context a list shows is marked with its placement's path, which the list's item carries as a
// detail, on the entry's quiet line. An analysis's origin is in the shape the analysis origin
// element takes, which is the API's. A set of items is read each once, one whose read fails left
// out. Which ingest states a retry takes is the service's rule, kept here.
// See ../../../docs/items.md
// See ../../../docs/ingest.md

import type { Client, Page, Result } from "@standards-lab/web-app-sdk/api.js";
import type { Service } from "@standards-lab/web-app-sdk/service.js";
import type { ArtifactContent } from "@standards-lab/web-components/artifact-viewer.js";
import type { DocumentItem } from "@standards-lab/web-components/document-list.js";
import type { StatusTone } from "@standards-lab/web-components/entry.js";

import type { Origin } from "../components/origin-fields.ts";
import type { Context } from "./contexts.ts";
import { pathNames } from "./contexts.ts";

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

const TONES: Record<IngestState, StatusTone | null> = {
  pending: null,
  running: "active",
  completed: "complete",
  incomplete: "incomplete",
  failed: "failed",
  cancelled: null,
};

/** The tone an ingest state shows in: `running` active, `completed` complete, `incomplete`
 * incomplete, and `failed` failed; `pending`, `cancelled`, and any state the client doesn't know
 * stay muted, null. */
export function ingestTone(state: string): StatusTone | null {
  return Object.hasOwn(TONES, state) ? TONES[state as IngestState] : null;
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

/** The document list's item for `item`: its media type as the content type, which chooses its icon,
 * and in words as the type's label, and its ingest state as the status, toned by the state. A
 * `mark`, when given, is a detail, which the entry's quiet line shows after the type. */
export function documentItem(item: Item, mark?: string): DocumentItem {
  return {
    id: item.id,
    name: item.name,
    content_type: item.media_type,
    type_label: typeLabel(item.media_type),
    details: mark ? [mark] : [],
    size: item.size,
    created_at: item.created_at,
    status: item.ingest,
    status_tone: ingestTone(item.ingest),
  };
}

/** The mark of `item` in the list of the context with id `context`: when the item is placed in the
 * context itself, none; otherwise "in" and the path of names, from the root's child down, of the
 * first of its placements, in the read's order, under the context, as "in share/psyops". An item
 * that no placement under the context covers, one a query context's filter selects, has no mark.
 * `pathOf` reads a placement's path, the context's ancestors from the root down to the placement,
 * undefined when it can't be read, and a placement whose path can't be read marks nothing. */
export async function coveredMark(
  item: Item,
  context: string,
  pathOf: (id: string) => Promise<Context[] | undefined>,
): Promise<string | undefined> {
  if (item.contexts.includes(context)) return undefined;
  const paths = await Promise.all(item.contexts.map(pathOf));
  const below = paths.find((path) => path?.some(({ id }) => id === context));
  return below && `in ${pathNames(below).join("/")}`;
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
