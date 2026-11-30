// An analysis's origin, apart from its rendering: the shape the items read gives it, which of the
// three kinds it is, and the words each kind, chunk key, and span show as. It touches no DOM, so
// its logic runs anywhere.
// See ../../../docs/items.md

/** A chunk's key: its source text's SHA-256, its chunker, and its index in that text. */
export interface ChunkKey {
  source_text_sha256: string;
  chunker: number;
  index: number;
}

/** A chunk's span, byte offsets [start, end) into its source text. */
export interface Span {
  start: number;
  end: number;
}

/** One place a cited text occurs: the item, the kind of the source its chunk comes from, the
 * chunk's key, and its span. */
export interface Occurrence {
  item_id: string;
  source: string;
  chunk: ChunkKey;
  span: Span;
}

/** One handle an analysis cites and the occurrences it stands for. */
export interface Citation {
  handle: string;
  occurrences: readonly Occurrence[];
}

/** The person's approval that let a bound analysis run: the response that decided it, when, an
 * RFC 3339 string, and the request that carried it, absent when the request had none. */
export interface Approval {
  decision_id: string;
  decided_at: string;
  request_id?: string;
}

/** An analysis's origin as the item read gives it, each field absent where its kind keeps none:
 * a saved answer keeps `turn_seq`, `messages`, and `system_prompt`; an extraction `instruction`
 * and `schema`, any JSON value; and a bound analysis `target_context_id`, `instruction`,
 * `system_prompt`, `subagent_session_id`, its `approval` when a person approved it, and the
 * analysis it `continues` when it resumed one. */
export interface Origin {
  context_id: string;
  session_id: string;
  target_context_id?: string;
  turn_seq?: number;
  model: string;
  system_prompt?: string;
  messages?: string[];
  instruction?: string;
  schema?: unknown;
  citations: Citation[];
  approval?: Approval;
  subagent_session_id?: string;
  continues?: string;
}

/** An origin's kind: a chat turn's saved answer, an extraction, or a bound analysis, a
 * sub-agent's answer over another context. */
export type OriginKind = "saved-answer" | "extraction" | "bound-analysis";

/** What each kind shows as. */
export const KIND_LABELS: Readonly<Record<OriginKind, string>> = {
  "saved-answer": "Saved answer",
  extraction: "Extraction",
  "bound-analysis": "Bound analysis",
};

/** The kind of `origin`, by the fields only its kind keeps: a target context makes a bound
 * analysis, a turn a saved answer, and neither an extraction. */
export function originKind(origin: Origin): OriginKind {
  if (origin.target_context_id) return "bound-analysis";
  if (origin.turn_seq !== undefined && origin.turn_seq !== null) return "saved-answer";
  return "extraction";
}

/** What a chunk key shows as: its source text's SHA-256 cut to 12 digits, its chunker, and its
 * index, as `sha256:0a1b2c3d4e5f… chunker 1, index 0`. */
export function chunkText({ source_text_sha256: sha, chunker, index }: ChunkKey): string {
  const short = sha.length > 12 ? `${sha.slice(0, 12)}…` : sha;
  return `sha256:${short} chunker ${chunker}, index ${index}`;
}

/** What a span shows as: its byte offsets, as `bytes 0–512`. */
export function spanText({ start, end }: Span): string {
  return `bytes ${start}–${end}`;
}

/** The ids an origin names that a host may label: its contexts, then the analysis it continues
 * and the items it cites, each once, in the order they show. */
export function originIds(origin: Origin): { contexts: string[]; items: string[] } {
  const contexts = [origin.context_id, origin.target_context_id].filter((id): id is string => !!id);
  const items = [
    ...(origin.continues ? [origin.continues] : []),
    ...origin.citations.flatMap(({ occurrences }) => occurrences.map(({ item_id }) => item_id)),
  ];
  return { contexts: [...new Set(contexts)], items: [...new Set(items)] };
}
