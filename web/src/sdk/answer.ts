// A chat answer as its event stream builds it: the thread's items as they stood when the message
// was sent, then each item the stream adds, in Open Responses' shape, and whether the answer is
// still streaming, ended with `done`, failed, or stopped. `applyEvent` folds one event into an
// answer and returns a new one, never changing the one it is given, so a view holding the answer
// re-renders on each event. A person's message (`message_started`) adds a user message; text
// (`text_delta`) grows the assistant message in progress, or starts one; a tool call and its result
// (`tool_call`, `tool_result`) add a function call and its output, the call completed once its
// output arrives; and a committed turn (`turn_committed`) completes the message in progress and adds
// the handles it cites to the answer's citations, those it started from first, each handle once.
// `done` completes every item still in progress, and `error` marks them incomplete and keeps its reason
// and message. An event whose data names an `agent` is a sub-agent's, which an answer doesn't hold
// yet, and an event of a type the answer doesn't know is skipped, as is one whose data isn't a JSON
// object.
// See ../../../docs/chat.md

/** An item's status: still being produced, finished, or stopped before finishing. */
export type AnswerItemStatus = "in_progress" | "completed" | "incomplete";

/** A message: a person's text, an `input_text` part, or the model's, an `output_text` part. */
export interface AnswerMessage {
  type: "message";
  id?: string;
  role: "user" | "assistant";
  status?: AnswerItemStatus;
  content: readonly { type: "input_text" | "output_text"; text: string }[];
}

/** A tool call, its arguments the JSON text the model wrote. */
export interface AnswerFunctionCall {
  type: "function_call";
  status?: AnswerItemStatus;
  call_id: string;
  name: string;
  arguments: string;
}

/** A tool call's output, the tool's JSON text or its error. */
export interface AnswerFunctionCallOutput {
  type: "function_call_output";
  call_id: string;
  output: string;
}

/** An item an answer's stream adds. */
export type AnswerItem = AnswerMessage | AnswerFunctionCall | AnswerFunctionCallOutput;

/** Whether an answer is still streaming, ended with `done`, ended with `error` or a failure to
 * read its stream, or stopped: aborted, or its stream ended with no event that ends it. */
export type AnswerStatus = "streaming" | "done" | "failed" | "stopped";

/** Why an answer failed: the `error` event's reason and message, or the client's own. */
export interface AnswerError {
  reason: string;
  message: string;
}

/** One place a cited text occurs: the item, the kind of the source its chunk comes from, the
 * chunk's key, and its span, byte offsets into the source text. */
export interface AnswerOccurrence {
  item_id: string;
  source: string;
  chunk: { source_text_sha256: string; chunker: number; index: number };
  span: { start: number; end: number };
}

/** One handle an answer cites and the occurrences it stands for. */
export interface AnswerCitation {
  handle: string;
  occurrences: readonly AnswerOccurrence[];
}

/** An answer: its items, those it started from then those its stream added, the handles cited, its
 * status, and, once it has failed, why. */
export interface Answer<T = AnswerItem> {
  items: readonly (T | AnswerItem)[];
  citations: readonly AnswerCitation[];
  status: AnswerStatus;
  error?: AnswerError;
}

/** One event of an answer's stream: its type and its data, a JSON object's text. */
export interface StreamEvent {
  type: string;
  data: string;
}

/** A streaming answer that starts from the thread's items `before` and the handles they cite,
 * `cited`. */
export function startAnswer<T>(
  before: readonly T[],
  cited: readonly AnswerCitation[] = [],
): Answer<T> {
  return { items: [...before], citations: [...cited], status: "streaming" };
}

/** The citations `cited` followed by each of `more` whose handle `cited` doesn't hold, in order. */
export function mergeCitations(
  cited: readonly AnswerCitation[],
  more: readonly AnswerCitation[],
): AnswerCitation[] {
  const held = new Set(cited.map(({ handle }) => handle));
  const added = more.filter(({ handle }) => {
    if (held.has(handle)) return false;
    held.add(handle);
    return true;
  });
  return [...cited, ...added];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const citationsOf = (value: unknown): AnswerCitation[] =>
  Array.isArray(value)
    ? value.flatMap((citation) =>
        isObject(citation) &&
        typeof citation.handle === "string" &&
        Array.isArray(citation.occurrences)
          ? [
              {
                handle: citation.handle,
                occurrences: citation.occurrences.filter(
                  (occurrence): occurrence is AnswerOccurrence =>
                    isObject(occurrence) && typeof occurrence.item_id === "string",
                ),
              },
            ]
          : [],
      )
    : [];

const isAnswerItem = (item: unknown): item is AnswerItem =>
  item !== null && typeof item === "object" && "type" in item;

const settled = <T>(
  items: readonly (T | AnswerItem)[],
  status: AnswerItemStatus,
): (T | AnswerItem)[] =>
  items.map((item) =>
    isAnswerItem(item) && item.type !== "function_call_output" && item.status === "in_progress"
      ? { ...item, status }
      : item,
  );

const inProgress = (item: unknown): item is AnswerMessage =>
  isAnswerItem(item) &&
  item.type === "message" &&
  item.role === "assistant" &&
  item.status === "in_progress";

const text = (value: unknown): string => (typeof value === "string" ? value : "");

const completed = <T>(items: readonly (T | AnswerItem)[]): (T | AnswerItem)[] =>
  items.map((item) => (inProgress(item) ? { ...item, status: "completed" as const } : item));

/** The answer `answer` with the stream's `event` folded in. A streaming answer takes every event
 * it knows; an ended one is returned as it is. */
export function applyEvent<T>(answer: Answer<T>, event: StreamEvent): Answer<T> {
  if (answer.status !== "streaming") return answer;
  let data: unknown;
  try {
    data = JSON.parse(event.data);
  } catch {
    return answer;
  }
  if (!isObject(data)) return answer;
  const fields = data;
  if (fields.agent !== undefined) return answer;
  const { items } = answer;
  switch (event.type) {
    case "message_started": {
      const message: AnswerMessage = {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: text(fields.text) }],
        ...(typeof fields.id === "string" && { id: fields.id }),
      };
      return { ...answer, items: [...completed(items), message] };
    }
    case "text_delta": {
      const delta = text(fields.delta);
      const last = items.at(-1);
      if (inProgress(last)) {
        const grown: AnswerMessage = {
          ...last,
          content: [{ type: "output_text", text: `${last.content[0]?.text ?? ""}${delta}` }],
        };
        return { ...answer, items: [...items.slice(0, -1), grown] };
      }
      const started: AnswerMessage = {
        type: "message",
        role: "assistant",
        status: "in_progress",
        content: [{ type: "output_text", text: delta }],
      };
      return { ...answer, items: [...completed(items), started] };
    }
    case "tool_call": {
      const call: AnswerFunctionCall = {
        type: "function_call",
        status: "in_progress",
        call_id: text(fields.call_id),
        name: text(fields.name),
        arguments: text(fields.arguments),
      };
      return { ...answer, items: [...completed(items), call] };
    }
    case "tool_result": {
      const id = text(fields.call_id);
      const output: AnswerFunctionCallOutput = {
        type: "function_call_output",
        call_id: id,
        output: text(fields.output),
      };
      const before = items.map((item) =>
        isAnswerItem(item) && item.type === "function_call" && item.call_id === id
          ? { ...item, status: "completed" as const }
          : item,
      );
      return { ...answer, items: [...before, output] };
    }
    case "turn_committed":
      return {
        ...answer,
        items: completed(items),
        citations: mergeCitations(answer.citations, citationsOf(fields.citations)),
      };
    case "done":
      return { ...answer, items: settled(items, "completed"), status: "done" };
    case "error":
      return endAnswer(answer, "failed", {
        reason: text(fields.reason),
        message: text(fields.message),
      });
    default:
      return answer;
  }
}

/** The streaming answer `answer` ended as `status`, failed or stopped, each item still in progress
 * marked incomplete, with `error` when it failed. An ended answer is returned as it is. */
export function endAnswer<T>(
  answer: Answer<T>,
  status: "failed" | "stopped",
  error?: AnswerError,
): Answer<T> {
  if (answer.status !== "streaming") return answer;
  return {
    items: settled(answer.items, "incomplete"),
    citations: answer.citations,
    status,
    ...(error && { error }),
  };
}
