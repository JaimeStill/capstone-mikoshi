// A chat answer as its event stream builds it: the thread's items as they stood when the message
// was sent, then each item the stream adds, in Open Responses' shape, the messages queued behind
// it, and whether the answer is still streaming, ended with `done`, failed, stopped, or was queued.
// `applyEvent` folds one event into an answer and returns a new one, never changing the one it is
// given, so a view holding the answer re-renders on each event. A person's message
// (`message_started`) adds a user message and leaves the queue: the queued message of its id, else
// the first queued with its text and no id, else the message sent to open the stream. Text
// (`text_delta`) grows the assistant message in progress, or starts one; a tool call and its result
// (`tool_call`, `tool_result`) add a function call and its output, the call completed once its
// output arrives; and a committed turn (`turn_committed`) completes the message in progress,
// commits every item so far, marks the end of the session's next turn, numbered after the last turn
// the answer holds, and adds the handles it cites to the answer's citations, those it started from
// first, each handle once. `done` completes every item still in progress, and `error` keeps its
// reason and message. A stopped or failed answer keeps only its committed items, and the messages
// it took that no committed turn holds go back to the head of its queue, as the service keeps them
// queued; so does the message sent to open the stream, once the stream opened, since the service
// has it from then on. An answer that stops for a person's decision (`interaction_required`)
// completes its items and holds the calls it waits on; the calls the thread waited on stand until
// the stream's first event of the main agent, since a stream opened meanwhile decided them. A
// sub-agent's start (`subagent_started`) adds the sub-agent, by its id, the call that started it,
// its target, and its name, running, or marks one the answer holds running again in its place; a
// new start, its call still without an output, begins the sub-agent's thread with the call's
// instruction. A sub-agent's pause (`subagent_paused`) marks it paused and holds the calls it waits
// on, as the event lists them, that sub-agent the one that asks, until it starts again or ends; its
// end (`subagent_finished`) marks it finished, stopped, or failed, holds the analysis it saved, and
// adds its result to the answer's items, with the content or error the event gives, ahead of the
// main agent's message in progress, and a redirected message (`message_redirected`) marks it with
// the status the event names. Every other event whose data names an `agent` is the sub-agent's,
// folded into its own thread as the main agent's are into the answer's: a person's message it takes
// leaves the queue as the main agent's do, though no stop puts it back, and each committed turn
// adds the handles it cites to the sub-agent's citations. An event of a type the answer doesn't
// know is skipped, as is one whose data isn't a JSON object.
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

/** A sub-agent's result as the session read gives it and as its end adds it: the sub-agent's id,
 * its target, its name, and its status, then, for one that finished, the analysis it saved and its
 * content, and, for one that stopped or failed, its error; a result its end adds holds what the
 * event gives. */
export interface SubagentResult {
  type: "subagent_result";
  subagent_id: string;
  target: string;
  name: string;
  status: SubAgentStatus;
  item_id?: string;
  content?: string;
  error?: string;
}

/** An item an answer's stream adds. */
export type AnswerItem =
  AnswerMessage | AnswerFunctionCall | AnswerFunctionCallOutput | SubagentResult;

/** Whether an answer is still streaming, ended with `done`, ended with `error` or a failure to
 * read its stream, stopped: aborted, or its stream ended with no event that ends it, queued: the
 * service queued the message sent to open it behind another answer, or asking: it ended with
 * `interaction_required`, waiting on a person's decisions. */
export type AnswerStatus = "streaming" | "done" | "failed" | "stopped" | "queued" | "asking";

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

/** A person's message waiting in a session's queue: its id once the service has given one, its
 * text, whether it interrupts the answer in progress, and, for one sent to a sub-agent, its id. */
export interface QueuedMessage {
  id?: string;
  text: string;
  interrupt: boolean;
  to?: string;
}

/** A call the answer waits on a person's decision for: its id, its own alone; the call's id, which
 * another can share; who asks, a sub-agent's id, null for the main agent, or absent when the event
 * doesn't say; the tool; and its arguments' JSON text. */
export interface PendingInteraction {
  id: string;
  call_id: string;
  agent?: string | null;
  name: string;
  arguments: string;
}

/** A sub-agent's status: working, waiting on a person's decision, or ended, having saved its
 * analysis, been stopped, or failed. */
export type SubAgentStatus = "running" | "paused" | "finished" | "stopped" | "failed";

/** A sub-agent of the session: its id, the id of the main agent's call that started it, its
 * target, its name, its status, the analysis it last saved, once it has saved one, and, while it
 * is paused, the calls it waits on a decision for. */
export interface SubAgent {
  agent: string;
  call_id: string;
  target: string;
  name: string;
  status: SubAgentStatus;
  item_id?: string;
  waiting?: readonly PendingInteraction[];
}

/** A sub-agent's thread: its items and the handles they cite. */
export interface AgentThread<T> {
  items: readonly T[];
  citations: readonly AnswerCitation[];
}

/** One of the session's committed turns: its number, from 1, and where its items end, the index
 * after its last item in the thread's items, its items starting where the turn before it ends. */
export interface TurnMark {
  seq: number;
  end: number;
}

/** The thread an answer starts from: its items, its committed turns, the handles they cite, the
 * messages queued, the calls waiting on a decision, the session's sub-agents, and the threads of
 * those it holds one for, by the sub-agent's id. */
export interface Thread<T> {
  items: readonly T[];
  turns?: readonly TurnMark[];
  citations?: readonly AnswerCitation[];
  queued?: readonly QueuedMessage[];
  pending?: readonly PendingInteraction[];
  subagents?: readonly SubAgent[];
  threads?: Readonly<Record<string, AgentThread<T>>>;
}

/** An answer: its items, those it started from then those its stream added, how many of them are
 * committed, the session's committed turns, those it started from then those its stream committed,
 * the handles cited, the messages queued, the calls waiting on a decision, the
 * session's sub-agents and their threads, by id, those it started from then those its stream
 * added to, the messages it took that no committed turn holds yet, the message sent to open its
 * stream until the stream announces it, whether the service opened the stream, and so has that
 * message, its status, and, once it has failed, why. */
export interface Answer<T = AnswerItem> {
  items: readonly (T | AnswerItem)[];
  committed: number;
  turns: readonly TurnMark[];
  citations: readonly AnswerCitation[];
  queued: readonly QueuedMessage[];
  pending: readonly PendingInteraction[];
  subagents: readonly SubAgent[];
  threads: Readonly<Record<string, AgentThread<T | AnswerItem>>>;
  taken: readonly QueuedMessage[];
  sent?: QueuedMessage;
  begun: boolean;
  status: AnswerStatus;
  error?: AnswerError;
}

/** One event of an answer's stream: its type and its data, a JSON object's text. */
export interface StreamEvent {
  type: string;
  data: string;
}

/** A streaming answer that starts from `thread`, every item it holds committed, its stream opened
 * by sending `sent`. */
export function startAnswer<T>(
  {
    items,
    turns = [],
    citations = [],
    queued = [],
    pending = [],
    subagents = [],
    threads = {},
  }: Thread<T | AnswerItem>,
  sent?: QueuedMessage,
): Answer<T> {
  return {
    items: [...items],
    committed: items.length,
    turns: [...turns],
    citations: [...citations],
    queued: [...queued],
    pending: [...pending],
    subagents: [...subagents],
    threads: { ...threads },
    taken: [],
    ...(sent && { sent }),
    begun: false,
    status: "streaming",
  };
}

/** The answer `answer` once the service has opened its stream. */
export function beginAnswer<T>(answer: Answer<T>): Answer<T> {
  return { ...answer, begun: true };
}

/** The answer `answer` with `message` queued after the messages it holds queued. */
export function queueMessage<T>(answer: Answer<T>, message: QueuedMessage): Answer<T> {
  return { ...answer, queued: [...answer.queued, message] };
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

const text = (value: unknown): string => (typeof value === "string" ? value : "");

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

const isAgent = (value: unknown): value is string | null =>
  value === null || (typeof value === "string" && value !== "");

const interactionsOf = (value: unknown): PendingInteraction[] =>
  Array.isArray(value)
    ? value.flatMap((interaction) =>
        isObject(interaction) &&
        typeof interaction.call_id === "string" &&
        typeof interaction.id === "string" &&
        interaction.id !== ""
          ? [
              {
                id: interaction.id,
                call_id: interaction.call_id,
                ...(isAgent(interaction.agent) && { agent: interaction.agent }),
                name: text(interaction.name),
                arguments: text(interaction.arguments),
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
    isAnswerItem(item) &&
    (item.type === "message" || item.type === "function_call") &&
    item.status === "in_progress"
      ? { ...item, status }
      : item,
  );

const inProgress = (item: unknown): item is AnswerMessage =>
  isAnswerItem(item) &&
  item.type === "message" &&
  item.role === "assistant" &&
  item.status === "in_progress";

const completed = <T>(items: readonly (T | AnswerItem)[]): (T | AnswerItem)[] =>
  items.map((item) => (inProgress(item) ? { ...item, status: "completed" as const } : item));

const unsent = <T>(answer: Answer<T>): Answer<T> => {
  const rest = { ...answer };
  delete rest.sent;
  return rest;
};

const take = <T>(
  answer: Answer<T>,
  id: string | undefined,
  said: string,
  held = true,
): Answer<T> => {
  const { queued, sent, taken } = answer;
  const byId = id === undefined ? -1 : queued.findIndex((message) => message.id === id);
  const at =
    byId !== -1
      ? byId
      : queued.findIndex((message) => message.id === undefined && message.text === said);
  if (at !== -1) {
    const message = { ...queued[at], ...(id !== undefined && { id }) };
    return {
      ...answer,
      queued: queued.toSpliced(at, 1),
      taken: held ? [...taken, message] : taken,
    };
  }
  const own = sent?.text === said;
  const message = { ...(id !== undefined && { id }), text: said, interrupt: own && sent.interrupt };
  const rest = own ? unsent(answer) : answer;
  return held ? { ...rest, taken: [...taken, message] } : rest;
};

const userMessage = (said: string, id?: string): AnswerMessage => ({
  type: "message",
  role: "user",
  content: [{ type: "input_text", text: said }],
  ...(id !== undefined && { id }),
});

const added = <T>(
  items: readonly (T | AnswerItem)[],
  type: string,
  fields: Record<string, unknown>,
): (T | AnswerItem)[] | undefined => {
  switch (type) {
    case "text_delta": {
      const delta = text(fields.delta);
      const last = items.at(-1);
      if (inProgress(last)) {
        const grown: AnswerMessage = {
          ...last,
          content: [{ type: "output_text", text: `${last.content[0]?.text ?? ""}${delta}` }],
        };
        return [...items.slice(0, -1), grown];
      }
      const started: AnswerMessage = {
        type: "message",
        role: "assistant",
        status: "in_progress",
        content: [{ type: "output_text", text: delta }],
      };
      return [...completed(items), started];
    }
    case "tool_call": {
      const call: AnswerFunctionCall = {
        type: "function_call",
        status: "in_progress",
        call_id: text(fields.call_id),
        name: text(fields.name),
        arguments: text(fields.arguments),
      };
      return [...completed(items), call];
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
      return [...before, output];
    }
    default:
      return undefined;
  }
};

const KNOWN = new Set([
  "message_started",
  "text_delta",
  "tool_call",
  "tool_result",
  "turn_committed",
  "done",
  "interaction_required",
  "error",
]);

const STATUSES = new Set<string>(["running", "paused", "finished", "stopped", "failed"]);

const isStatus = (value: unknown): value is SubAgentStatus =>
  typeof value === "string" && STATUSES.has(value);

const EMPTY_THREAD: AgentThread<never> = { items: [], citations: [] };

const instructionOf = <T>(items: readonly (T | AnswerItem)[], call: string): string | undefined => {
  const answered = items.some(
    (item) => isAnswerItem(item) && item.type === "function_call_output" && item.call_id === call,
  );
  if (answered) return undefined;
  const started = items.find(
    (item): item is AnswerFunctionCall =>
      isAnswerItem(item) && item.type === "function_call" && item.call_id === call,
  );
  if (!started) return undefined;
  try {
    const args: unknown = JSON.parse(started.arguments);
    return isObject(args) && typeof args.instruction === "string" ? args.instruction : undefined;
  } catch {
    return undefined;
  }
};

const unwaiting = (held: SubAgent): SubAgent => {
  const rest = { ...held };
  delete rest.waiting;
  return rest;
};

const withStatus = <T>(
  answer: Answer<T>,
  agent: string,
  status: SubAgentStatus,
  item?: string,
  waiting?: readonly PendingInteraction[],
): Answer<T> => ({
  ...answer,
  subagents: answer.subagents.map((held) =>
    held.agent === agent
      ? {
          ...(status === "paused" ? held : unwaiting(held)),
          status,
          ...(item !== undefined && { item_id: item }),
          ...(waiting !== undefined && { waiting }),
        }
      : held,
  ),
});

const agentEvent = <T>(
  answer: Answer<T>,
  agent: string,
  type: string,
  fields: Record<string, unknown>,
): Answer<T> => {
  const thread = answer.threads[agent] ?? EMPTY_THREAD;
  const withThread = (from: Answer<T>, next: AgentThread<T | AnswerItem>): Answer<T> => ({
    ...from,
    threads: { ...from.threads, [agent]: next },
  });
  switch (type) {
    case "subagent_started": {
      const at = answer.subagents.findIndex((held) => held.agent === agent);
      const started: SubAgent = {
        ...(at === -1 ? {} : unwaiting(answer.subagents[at])),
        agent,
        call_id: text(fields.call_id),
        target: text(fields.target),
        name: text(fields.name),
        status: "running",
      };
      const subagents =
        at === -1 ? [...answer.subagents, started] : answer.subagents.with(at, started);
      const instruction = at === -1 ? instructionOf(answer.items, started.call_id) : undefined;
      const begun = { ...answer, subagents };
      if (instruction === undefined) return begun;
      return withThread(begun, {
        ...thread,
        items: [...thread.items, userMessage(instruction)],
      });
    }
    case "subagent_paused": {
      const waiting = interactionsOf(fields.interactions).map((call) => ({ ...call, agent }));
      return withStatus(answer, agent, "paused", undefined, waiting);
    }
    case "subagent_finished": {
      const status = isStatus(fields.status) ? fields.status : "failed";
      const item = typeof fields.item_id === "string" ? fields.item_id : undefined;
      const ended = withStatus(answer, agent, status, item);
      const held = answer.subagents.find((sub) => sub.agent === agent);
      const result: SubagentResult = {
        type: "subagent_result",
        subagent_id: agent,
        target: held?.target ?? "",
        name: held?.name ?? "",
        status,
        ...(item !== undefined && { item_id: item }),
        ...(typeof fields.content === "string" && { content: fields.content }),
        ...(typeof fields.error === "string" && { error: fields.error }),
      };
      const last = ended.items.at(-1);
      const items = inProgress(last)
        ? [...ended.items.slice(0, -1), result, last]
        : [...ended.items, result];
      return withThread(
        { ...ended, items },
        {
          ...thread,
          items: settled(thread.items, status === "finished" ? "completed" : "incomplete"),
        },
      );
    }
    case "message_redirected":
      return isStatus(fields.status) ? withStatus(answer, agent, fields.status) : answer;
    case "message_started": {
      const id = typeof fields.id === "string" ? fields.id : undefined;
      const said = text(fields.text);
      return withThread(take(answer, id, said, false), {
        ...thread,
        items: [...completed(thread.items), userMessage(said, id)],
      });
    }
    case "turn_committed":
      return withThread(answer, {
        items: completed(thread.items),
        citations: mergeCitations(thread.citations, citationsOf(fields.citations)),
      });
    default: {
      const items = added(thread.items, type, fields);
      return items ? withThread(answer, { ...thread, items }) : answer;
    }
  }
};

/** The answer `given` with the stream's `event` folded in. A streaming answer takes every event
 * it knows; an ended one is returned as it is. */
export function applyEvent<T>(given: Answer<T>, event: StreamEvent): Answer<T> {
  if (given.status !== "streaming") return given;
  let data: unknown;
  try {
    data = JSON.parse(event.data);
  } catch {
    return given;
  }
  if (!isObject(data)) return given;
  const fields = data;
  if (typeof fields.agent === "string") return agentEvent(given, fields.agent, event.type, fields);
  if (fields.agent !== undefined || !KNOWN.has(event.type)) return given;
  const answer = given.pending.length > 0 ? { ...given, pending: [] } : given;
  const { items } = answer;
  switch (event.type) {
    case "message_started": {
      const id = typeof fields.id === "string" ? fields.id : undefined;
      const said = text(fields.text);
      return { ...take(answer, id, said), items: [...completed(items), userMessage(said, id)] };
    }
    case "turn_committed":
      return {
        ...answer,
        items: completed(items),
        committed: items.length,
        turns: [...answer.turns, { seq: (answer.turns.at(-1)?.seq ?? 0) + 1, end: items.length }],
        taken: [],
        citations: mergeCitations(answer.citations, citationsOf(fields.citations)),
      };
    case "done":
      return { ...answer, items: settled(items, "completed"), status: "done" };
    case "interaction_required":
      return {
        ...answer,
        items: settled(items, "completed"),
        pending: interactionsOf(fields.interactions),
        status: "asking",
      };
    case "error":
      return endAnswer(answer, "failed", {
        reason: text(fields.reason),
        message: text(fields.message),
      });
    default: {
      const next = added(items, event.type, fields);
      return next ? { ...answer, items: next } : given;
    }
  }
}

const cut = <T>(answer: Answer<T>): Answer<T>["threads"] =>
  Object.fromEntries(
    Object.entries(answer.threads).map(([agent, { items, citations }]) => [
      agent,
      { items: settled(items, "incomplete"), citations },
    ]),
  );

/** The streaming answer `answer` ended as `status`, with `error` when it failed. A failed or
 * stopped answer keeps its committed items alone, marks each sub-agent's item still in progress
 * incomplete, and queues the messages it took that no committed turn holds ahead of those queued,
 * and after them the message sent to open it, when the stream opened and hadn't announced it yet:
 * the service keeps all of them queued. A queued one queues the message sent to open it after those
 * queued. An ended answer is returned as it is. */
export function endAnswer<T>(
  answer: Answer<T>,
  status: "failed" | "stopped" | "queued",
  error?: AnswerError,
): Answer<T> {
  if (answer.status !== "streaming") return answer;
  const { sent, queued, taken } = answer;
  const last = sent ? [sent] : [];
  if (status === "queued") {
    return { ...unsent(answer), queued: [...queued, ...last], status };
  }
  return {
    ...unsent(answer),
    threads: cut(answer),
    items: answer.items.slice(0, answer.committed),
    queued: [...taken, ...queued, ...(answer.begun ? last : [])],
    taken: [],
    status,
    ...(error && { error }),
  };
}
