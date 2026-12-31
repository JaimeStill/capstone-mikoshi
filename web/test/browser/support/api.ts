// The fixture API: a fake of the service's /api/ routes the views read and the side pane's actions
// write, answering from a small context tree in the dataset's names, each answer in the real API's
// JSON shape, so the browser tier and the screenshot review render the views filled with no
// service. A route is a method, a URLPattern pathname under the API's base, and an answer from its
// params; a param named id or session must be a UUID, as go-web-sdk's PathUUID requires, or the
// route answers its 400. The routes hold their own copy of the tree, which the create, rename,
// move, and delete change, so each server starts from CONTEXTS and one server's changes never
// reach another's. The children read answers pages of CHILDREN_PAGE contexts, ordered by name,
// continued by the cursor each page with more after it returns, which names the last context's
// name, so the root's three children take two pages. Every refusal is a problem document, as
// go-web-sdk writes one, the contexts domain's among them: a filter refused with its failing
// conditions' indexes in the detail, a sibling's name, a create or a move under a query context, a
// move into the context's own subtree, and a delete whose confirm isn't the count of the context's
// descendants, carrying the count. The covered-items read answers from ITEMS, placed by reference
// in explicit contexts and selected by each query context's filter, in creation order, each once,
// ITEMS_PAGE items a page by default, by page number or by the cursor each page with more after it
// returns. Every item read carries the item's contexts, the explicit contexts it is placed in. The
// items read answers every item, or, with `sha256`, the items over that content, the event relay's
// own among them, a page of `size`, continued by cursor. Each item has content of its own, its
// size and SHA-256 that content's: a short Opus recording for the audio (ghost-tape.ogg), an empty
// zip for the Word document, a one-page PDF, and text for the Markdown and the JSON. The item read
// answers an item with an analysis's origin, which the paged reads leave out, and the content read
// its bytes, under the headers go-web-sdk's WriteObject writes. The analyses cover the origin's
// three kinds: a saved answer, an extraction, and two bound analyses of one sub-agent, the second
// continuing the first, approved by a person and allowed by a rule. The uploads are draft-16
// resumable uploads as go-web-sdk's upload handler serves them, enough of the protocol for
// web-app-sdk's uploader: a creation, its Repr-Digest required, answers 201 with the upload's
// Location, offset 0, and an Upload-Limit of MAX_APPEND_SIZE; a HEAD reads the offset; an append
// at the offset, its Content-Digest checked, moves it, after the routes' appendDelay, and one at
// another offset is the mismatching-offset 409; a DELETE cancels; and the completing append checks
// the whole file against the creation's Repr-Digest, a mismatch the handler's 400 that fails the
// upload, and otherwise answers 201 with the new file item, in no context, and its Location, or
// 200 with the file item of the same SHA-256 and name and its Location when one exists. A
// reference places an item in an explicit context, a query context refusing it with a 409, and its
// read answers 204 when the item is placed in the context and 404 when it is not. The sessions
// read answers a context's sessions from CHATS, newest first, SESSIONS_PAGE a page by default,
// continued by the cursor each page with more after it returns; a create answers 201 with a new
// session and its Location; and a session's read answers it with its turns and its queued
// messages. A message to a session answers 200 with a text/event-stream of a scripted answer,
// ANSWER, which takes the session's queued messages ahead of its own, commits its two turns to the
// session as it streams, the second citing ANSWER_CITATIONS, or, to FAILING_MESSAGE, a little text
// and then ANSWER_ERROR. While an answer holds the session, a message is queued and answers 202
// with the queued message: the answer takes the interrupting ones, announced with message_started,
// into its second turn, and once it settles, each later message starts a run of QUEUED_ANSWER on
// the same stream. A client that disconnects ends the answer: it commits nothing more, and the
// messages it took that no committed turn holds go back to the head of the queue, as an answer
// that fails leaves them. The routes' `sending` can hold, refuse, or drop a session's create or a
// message, before or after it is stored. To ASKING_MESSAGE the answer stops for decisions, ASKING:
// a sub-agent paused at a call, the answer held there until the routes' answerHold settles, and a
// main-agent call, listed by interaction_required and by the session read's pending, the sub-agent
// in its children; CHATS.asking waits on a main-agent call and a held sub-agent's call, HELD_CALL,
// and holds another sub-agent's call decided already. Each waiting call names its `agent`, null
// for the main agent. The decisions route takes each undecided call decided exactly once, named by
// its `id`, its `call_id`, or both, and refuses as the service does, in its words, with 400, as an
// approval of a call that shares its `call_id` within its agent's turn, and with 409 while nothing
// is pending or an answer holds the session; two denied calls that share one each take the notes
// of both. SHARED waits on calls that share a `call_id`. The routes' `deciding` can hold, refuse,
// or drop a request that decides, before or after its answer is taken up, and `resuming` can end a
// resumed answer before the decisions are kept, hold it there, or have it stop for further calls.
// While calls wait a plain message is queued with 202, and a resumed answer takes it once it has
// said its closing. Otherwise it streams a resumed answer: each main-agent call's tool_result,
// turn_committed of call 0, each paused sub-agent resumed and finished, the closing text, and
// done. The asking answer's main-agent start_subagent call is decided by the rules on the
// session's context's path, as the service decides a call: a matching deny on any context of the
// path wins; otherwise the nearest context with a matching rule decides, a rule on the target over
// one on the whole tool and, among them, ask over allow; otherwise the call asks, its tool's
// default. An allowed call starts and finishes ASKING_AGENTS.signal, and a denied one's output is
// policyDenied's, neither waiting on a decision. An `always` approval adds an allow rule, at the
// session's context or a sub-agent's target, which the rules read lists. The rules read lists a
// context's own rules, in the order added, and, as inherited, its ancestors', nearest first; a
// rule's POST adds one to the context, 201 with the rule and its Location, refusing with the
// service's 400 a rule naming a tool TOOLS doesn't hold, an effect other than allow, deny, or ask,
// values without an argument, an argument other than its tool's permission key, or an argument
// with no values; a rule's DELETE removes it, 204, refusing with 404 a rule the context doesn't
// hold, such as one already removed; and the tools read answers TOOLS, the service's nine tools.
// To DELEGATING_MESSAGE the answer starts DELEGATE and streams its tagged events, a search, a
// turn, then, once the answer is released, the messages sent to it, its brief citing
// DELEGATE_CITATIONS, and its end, finished with the brief analysis saved, then, once resultHold
// settles, the main agent's turn holding the sub-agent's result as the read gives it;
// CHATS.reported holds a finished and a failed sub-agent's results and a message redirected from
// an ended one, as the read gives them; the child read answers a sub-agent with its transcript's
// turns, 404 for one that is no child of the session. A message's `to` names a child of the
// session, else 404: queued while a sub-agent runs, the sub-agent takes it, and a message to one
// that has ended goes to the main agent after message_redirected; the 202 and the read leave `to`
// out. A session's PUT gives it another name, on one line, 200 with the session, refusing a blank
// one and one of more than 200 characters with 400, and its DELETE removes it with all it holds,
// 204, refusing with 409 one an answer holds; both answer 404 for a session of another context.
// Saving a turn's answer (POST .../analyses, `{seq, name}`) answers 201 with a new analysis item,
// its Location under /api/items/, holding the turn's assistant text as text/markdown;
// charset=utf-8, named `name` or `answer-<seq>.md`, placed in the session's explicit context, and
// its origin a saved answer's, as ITEMS.summary's is: the context, the session, the turn, AGENT's
// model and system prompt, the person's messages since the last earlier turn that called no tools,
// and the turn's citations. It refuses a `seq` below 1 or a turn with no answer text with 400, and
// an unknown context, session, or turn with 404. A context's search answers SEARCH_TEXTS, each
// text holding every word of `q`, case-insensitively, as a hit, best first, at most `size`, 20 by
// default, its occurrences only those in the items the context covers, as the covered-items read
// finds them, that every item filter selects, through a source every source filter allows, a hit
// with none left out; its semantic status says the ranking ran, or that it didn't, for the
// context's lexicalIn reason or else the routes' lexicalOnly reason. It refuses with the search's
// 400 a blank or repeated `q`, a page, cursor, or sort, a size out of range, a filter with no
// operator, one naming a field the search doesn't take, an operator it doesn't know, or a value
// its field doesn't read. The events read is the event relay's (relay.ts), refusing with the
// relay's 400 a `start` other than `end`, an `item` that isn't one UUID, and a Last-Event-ID the
// log never gave out, as an unknown cursor, and with 404 an item no route holds; each file item an
// upload creates is announced on it. The first read of an item INGESTING names plays that item's
// ingesting run (relay.ts), ending as INGESTING says, and the item's reads then show its ingest's
// state as the run moves it. An ingest retry, once the routes' retryHold settles, answers 202 with
// the retry's data for an item whose ingest is failed, cancelled, or incomplete, and the relay
// plays its retry run (relay.ts), ending as the routes' retryOutcome says, or following the item's
// job again with retryFollows, the item's reads showing its state as the run moves it; it refuses
// any other state, and an item retryConflict names, with the service's 409, and an unknown item
// with 404. The read of what happened to an item's content answers the record story.ts makes of the
// state its ingest had at first and the relay's events, unless the routes' telling answers in its
// place, and refuses an unknown item with 404. An item's DELETE removes it and its references, 204,
// its deletion told on the relay, refusing with 404 an item the routes don't hold, such as one
// already deleted. The read of every context's sessions answers
// CHATS, the latest active first, ALL_SESSIONS_PAGE a page, with their total, or those its
// `context`, with all beneath it, and `q` leave, each with its name, its path, and whether a
// decision waits; the search of what was said answers the turns whose messages hold each word of
// `q`, the latest first, refusing words of one character alone; a context's delete takes its chats
// and those beneath it. The routes' counting is asked before each read of a context's children,
// each read of every context's sessions, and each delete of a context: it can hold the answer,
// change the tree first, or answer in the route's place, and `meeting` does the same before the
// read, the rename, and the delete of a session. Each later client task adds the routes and
// fixtures its views read.
// See ../../../../docs/contexts.md
// See ../../../../docs/items.md
// See ../../../../docs/ingest.md
// See ../../../../docs/chat.md
// See ../../../../docs/search.md

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";

import type { Citation, Origin } from "../../../src/components/origin-fields.ts";
import { Relay } from "./relay.ts";
import type { IngestOutcome } from "./relay.ts";
import { storyOf } from "./story.ts";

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

/** An item in the paged reads' shape but its contexts, which its Placed entry holds. */
export interface Item {
  id: string;
  type: "file" | "record" | "analysis";
  name: string;
  media_type: string;
  sha256: string;
  size: number;
  route: string;
  kind: string | null;
  duration: number | null;
  created_at: string;
  ingest: "pending" | "running" | "completed" | "incomplete" | "failed" | "cancelled";
}

/** A fixture item, the explicit contexts that reference it, its content, and, for an analysis, its
 * origin. */
export interface Placed {
  item: Item;
  contexts: string[];
  content: Buffer;
  origin?: Origin;
}

const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

const idOf = (n: number): string =>
  `019a${n.toString(16).padStart(4, "0")}-7c3e-7a10-8b2d-4e5f6a7b8c${n.toString(16).padStart(2, "0")}`;

const item = (
  n: number,
  fields: Omit<Item, "id" | "sha256" | "size" | "created_at">,
  contexts: Context[],
  content: Buffer | string,
  origin?: Origin,
): Placed => {
  const bytes = Buffer.from(content);
  return {
    item: {
      id: idOf(n),
      sha256: sha256(bytes),
      size: bytes.length,
      created_at: `2026-11-${n.toString().padStart(2, "0")}T10:00:00Z`,
      ...fields,
    },
    contexts: contexts.map(({ id }) => id),
    content: bytes,
    ...(origin && { origin }),
  };
};

function onePagePDF(text: string): Buffer {
  const stream = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const at = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((at) => `${at.toString().padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

const TAPE = readFileSync(new URL("ghost-tape.ogg", import.meta.url));

const EMPTY_ZIP = Buffer.concat([Buffer.from("PK\x05\x06", "latin1"), Buffer.alloc(18)]);

const chunk = (text: string, index = 0) => ({
  source_text_sha256: sha256(Buffer.from(text)),
  chunker: 1,
  index,
});

/** The fixture sessions an analysis's origin names, by a name of their own. */
export const SESSIONS = {
  psyops: "7d4e9b2a-1c3f-4a5b-9d8e-6f7a8b9c0d1e",
  intelligence: "8e5f0c3b-2d4a-4b6c-8e9f-7a8b9c0d1e2f",
  share: "9f6a1d4c-3e5b-4c7d-9f0a-8b9c0d1e2f3a",
  subagent: "a07b2e5d-4f6c-4d8e-8a1b-9c0d1e2f3a4b",
};

/** The approval the first bound analysis carries. */
export const APPROVAL = {
  decision_id: "b18c3f6e-5a7d-4e9f-9b2c-0d1e2f3a4b5c",
  decided_at: "2026-11-09T09:58:12Z",
  request_id: "c29d4a7f-6b8e-4f0a-8c3d-1e2f3a4b5c6d",
};

/** The citations of the named session's answer, which the saved answer's origin keeps: h1 a
 * passage of the first tape's transcript, h2 one of the second's. */
export const TAPE_CITATIONS = [
  {
    handle: "h1",
    occurrences: [
      {
        item_id: idOf(1),
        source: "transcript",
        chunk: chunk("ghost-tape-no-1 transcript"),
        span: { start: 0, end: 412 },
      },
    ],
  },
  {
    handle: "h2",
    occurrences: [
      {
        item_id: idOf(6),
        source: "transcript",
        chunk: chunk("ghost-tape-no-2 transcript", 2),
        span: { start: 1024, end: 1388 },
      },
    ],
  },
];

/** The session agent's served model and system prompt, which a saved answer's origin keeps. */
export const AGENT = {
  model: "claude-sonnet-4-5",
  system_prompt: "You answer from the context's items and cite each passage by its handle.",
};

/** The fixture items, by a name of their own, in creation order: files of a few media types, a
 * record, and an analysis, in every ingest state, placed in share and its branches. tour covers
 * none, and views' audio query context selects the audio. */
export const ITEMS = {
  tape1: item(
    1,
    {
      type: "file",
      name: "ghost-tape-no-1.ogg",
      media_type: "audio/ogg",
      route: "audio",
      kind: "ogg",
      duration: 312.4,
      ingest: "completed",
    },
    [CONTEXTS.psyops],
    TAPE,
  ),
  opord: item(
    2,
    {
      type: "file",
      name: "opord-26-03-v1.docx",
      media_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      route: "office",
      kind: "zip",
      duration: null,
      ingest: "running",
    },
    [CONTEXTS.share],
    EMPTY_ZIP,
  ),
  plan: item(
    3,
    {
      type: "file",
      name: "collection-plan.pdf",
      media_type: "application/pdf",
      route: "document",
      kind: "pdf",
      duration: null,
      ingest: "failed",
    },
    [CONTEXTS.intelligence],
    onePagePDF("Collection plan"),
  ),
  notes: item(
    4,
    {
      type: "file",
      name: "field-notes.md",
      media_type: "text/markdown",
      route: "text",
      kind: null,
      duration: null,
      ingest: "pending",
    },
    [CONTEXTS.intelligence],
    "# Field notes\n\nThe relay on the ridge went quiet at 0400.\n\n- Check the antenna mast.\n- Log the next contact.\n",
  ),
  contact: item(
    5,
    {
      type: "record",
      name: "contact-report.json",
      media_type: "application/json",
      route: "text",
      kind: null,
      duration: null,
      ingest: "incomplete",
    },
    [CONTEXTS.intelligence],
    '{"contact":"Kestrel","seen_at":"2026-11-05T03:40:00Z","location":{"grid":"38SMB 41234 56789"},"remarks":"Carried two radios."}',
  ),
  tape2: item(
    6,
    {
      type: "file",
      name: "ghost-tape-no-2.ogg",
      media_type: "audio/ogg",
      route: "audio",
      kind: "ogg",
      duration: 188,
      ingest: "cancelled",
    },
    [CONTEXTS.psyops],
    TAPE,
  ),
  summary: item(
    7,
    {
      type: "analysis",
      name: "ghost-tapes-summary.md",
      media_type: "text/markdown",
      route: "text",
      kind: null,
      duration: null,
      ingest: "completed",
    },
    [CONTEXTS.psyops],
    "# Ghost tapes\n\nBoth tapes play the same message in a different voice [h1] [h2].\n",
    {
      context_id: CONTEXTS.psyops.id,
      session_id: SESSIONS.psyops,
      turn_seq: 3,
      ...AGENT,
      messages: ["What do the ghost tapes say?", "Compare the two tapes."],
      citations: TAPE_CITATIONS,
    },
  ),
  entities: item(
    8,
    {
      type: "analysis",
      name: "contact-entities.json",
      media_type: "application/json",
      route: "text",
      kind: null,
      duration: null,
      ingest: "completed",
    },
    [CONTEXTS.intelligence],
    '{"people":["Kestrel"],"places":["the ridge"]}',
    {
      context_id: CONTEXTS.intelligence.id,
      session_id: SESSIONS.intelligence,
      model: "claude-haiku-4-5",
      instruction: "List the people and places the notes and reports name.",
      schema: {
        type: "object",
        properties: {
          people: { type: "array", items: { type: "string" } },
          places: { type: "array", items: { type: "string" } },
        },
        required: ["people", "places"],
      },
      citations: [
        {
          handle: "h1",
          occurrences: [
            {
              item_id: idOf(4),
              source: "output",
              chunk: chunk("field-notes output"),
              span: { start: 0, end: 96 },
            },
          ],
        },
        {
          handle: "h2",
          occurrences: [
            {
              item_id: idOf(5),
              source: "output",
              chunk: chunk("contact-report output"),
              span: { start: 0, end: 118 },
            },
          ],
        },
      ],
    },
  ),
  brief: item(
    9,
    {
      type: "analysis",
      name: "psyops-brief.md",
      media_type: "text/markdown",
      route: "text",
      kind: null,
      duration: null,
      ingest: "completed",
    },
    [CONTEXTS.psyops],
    "# Psyops brief\n\nThe first tape opens with a numbers station [h1].\n",
    {
      context_id: CONTEXTS.share.id,
      target_context_id: CONTEXTS.psyops.id,
      session_id: SESSIONS.share,
      model: "claude-sonnet-4-5",
      system_prompt: "You are a sub-agent over one context; answer the instruction from its items.",
      instruction: "Brief me on the ghost tapes in psyops.",
      citations: [
        {
          handle: "h1",
          occurrences: [
            {
              item_id: idOf(1),
              source: "transcript",
              chunk: chunk("ghost-tape-no-1 transcript"),
              span: { start: 0, end: 412 },
            },
          ],
        },
      ],
      approval: APPROVAL,
      subagent_session_id: SESSIONS.subagent,
    },
  ),
  followup: item(
    10,
    {
      type: "analysis",
      name: "psyops-brief-2.md",
      media_type: "text/markdown",
      route: "text",
      kind: null,
      duration: null,
      ingest: "completed",
    },
    [CONTEXTS.psyops],
    "# Psyops brief, continued\n\nThe second tape repeats it, slower [h1].\n",
    {
      context_id: CONTEXTS.share.id,
      target_context_id: CONTEXTS.psyops.id,
      session_id: SESSIONS.share,
      model: "claude-sonnet-4-5",
      system_prompt: "You are a sub-agent over one context; answer the instruction from its items.",
      instruction: "Now compare the second tape.",
      citations: [
        {
          handle: "h1",
          occurrences: [
            {
              item_id: idOf(6),
              source: "transcript",
              chunk: chunk("ghost-tape-no-2 transcript", 2),
              span: { start: 1024, end: 1388 },
            },
          ],
        },
      ],
      subagent_session_id: SESSIONS.subagent,
      continues: idOf(9),
    },
  ),
} satisfies Record<string, Placed>;

/** A fixture search text, the chunk text a hit carries, and the places it occurs: each an item, the
 * kind of source the text comes from, and the chunk's index. */
export interface SearchText {
  text: string;
  occurs: { item: string; source: string; index: number }[];
}

const TAPE_ONE =
  "The ghost tape opens with a numbers station: five groups of five digits, read twice in a flat " +
  "voice, then a pause of eleven seconds. Under the digits a carrier hum rises and falls on a slow " +
  "cycle, and near the end a second voice says the word ghost in English before the recording cuts " +
  "out without a closing tone.";

/** The fixture search's texts, in rank order, holding "ghost" across share's branches: the tapes'
 * transcripts in psyops, the first tape's twice over two chunks, its summary and brief there too;
 * the field notes, the contact report, and its entities in intelligence; and the operations order
 * in share itself. */
export const SEARCH_TEXTS: SearchText[] = [
  {
    text: TAPE_ONE,
    occurs: [
      { item: ITEMS.tape1.item.id, source: "transcript", index: 0 },
      { item: ITEMS.tape1.item.id, source: "transcript", index: 3 },
      { item: ITEMS.brief.item.id, source: "output", index: 0 },
    ],
  },
  {
    text: "Both ghost tapes play the same message in a different voice.",
    occurs: [
      { item: ITEMS.summary.item.id, source: "output", index: 0 },
      { item: ITEMS.tape2.item.id, source: "transcript", index: 2 },
    ],
  },
  {
    text: "The relay on the ridge went quiet at 0400; the ghost signal came back at dawn.",
    occurs: [{ item: ITEMS.notes.item.id, source: "output", index: 0 }],
  },
  {
    text: "Kestrel carried two radios, one tuned to the ghost frequency.",
    occurs: [
      { item: ITEMS.contact.item.id, source: "output", index: 0 },
      { item: ITEMS.entities.item.id, source: "output", index: 0 },
    ],
  },
  {
    text: "OPORD 26-03: collection against the ghost network begins at H-hour.",
    occurs: [{ item: ITEMS.opord.item.id, source: "metadata", index: 0 }],
  },
  {
    text: "Collection plan: the relay, the ridge, and the tapes.",
    occurs: [{ item: ITEMS.plan.item.id, source: "output", index: 0 }],
  },
];

/** Why a search's semantic ranking didn't run, as the search's status names it. */
export type SemanticReason =
  | "no_endpoint"
  | "no_active_space"
  | "endpoint_unreachable"
  | "endpoint_error"
  | "dimension_mismatch";

/** A file in no context whose ingest failed, its name past 120 characters, which the fixture's
 * `items` option adds. */
export const LONG_NAMED = item(
  28,
  {
    type: "file",
    name: `${"signals-collection-cell-overnight-intercept-transcript-".repeat(3)}annex-b.md`,
    media_type: "text/markdown",
    route: "text",
    kind: null,
    duration: null,
    ingest: "failed",
  },
  [],
  "# Annex B\n\nThe overnight intercepts, transcribed.\n",
);

/** A file placed in each of the fixture tree's five explicit contexts below the root, its ingest
 * completed, which the fixture's `items` option adds. */
export const WIDELY_PLACED = item(
  29,
  {
    type: "file",
    name: "collection-plan-annex-c.md",
    media_type: "text/markdown",
    route: "text",
    kind: null,
    duration: null,
    ingest: "completed",
  },
  [CONTEXTS.tour, CONTEXTS.share, CONTEXTS.intelligence, CONTEXTS.psyops, CONTEXTS.views],
  "# Annex C\n\nThe collection plan, shared with every team.\n",
);

/** An extraction in share/intelligence whose schema holds two lines past 200 characters, a
 * property's description and its pattern, one unbroken token, which the fixture's `items` option
 * adds. */
export const LONG_SCHEMA = item(
  30,
  {
    type: "analysis",
    name: "call-signs.json",
    media_type: "application/json",
    route: "text",
    kind: null,
    duration: null,
    ingest: "completed",
  },
  [CONTEXTS.intelligence],
  '{"call_signs":["KESTREL-7"]}',
  {
    context_id: CONTEXTS.intelligence.id,
    session_id: SESSIONS.intelligence,
    model: "claude-haiku-4-5",
    instruction: "List the call signs the intercepts name.",
    schema: {
      type: "object",
      properties: {
        call_signs: {
          type: "array",
          description:
            "Every call sign an intercept names, as the transcript spells it, with the station's own suffix kept and any operator's nickname left out, in the order the intercepts first name them across the whole collection.",
          items: {
            type: "string",
            pattern:
              "^(?:KESTREL|HARRIER|MERLIN|GOSHAWK|PEREGRINE|SPARROWHAWK|NIGHTJAR|WHIMBREL|CORMORANT|SHEARWATER)-(?:[0-9]{1,3}|ALPHA|BRAVO|CHARLIE|DELTA|ECHO|FOXTROT)(?:/(?:RELAY|BASE|MOBILE|NIGHT|DAY))?$",
          },
        },
      },
      required: ["call_signs"],
    },
    citations: [],
  },
);

/** A text of a hundred short sections in share/intelligence, longer than any view, its ingest
 * completed, which the fixture's `items` option adds. */
export const LONG_FILE = item(
  26,
  {
    type: "file",
    name: "night-watch-log.md",
    media_type: "text/markdown",
    route: "text",
    kind: null,
    duration: null,
    ingest: "completed",
  },
  [CONTEXTS.intelligence],
  Array.from(
    { length: 100 },
    (_, at) =>
      `## Watch ${at + 1}\n\nThe relay on the ridge answered each call of this watch at the first try, and the mast held through the wind that came up before the morning.\n`,
  ).join("\n"),
);

/** A picture of 3 by 2 pixels in share/intelligence, its ingest completed, which the fixture's
 * `items` option adds. */
export const PICTURE = item(
  27,
  {
    type: "file",
    name: "relay-mast.png",
    media_type: "image/png",
    route: "vision",
    kind: "png",
    duration: null,
    ingest: "completed",
  },
  [CONTEXTS.intelligence],
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVR4nGNwSGiAIAY4CwBCFAbBvL/3SAAAAABJRU5ErkJggg==",
    "base64",
  ),
);

const aLaw = (seconds: number): Buffer => {
  const rate = 8000;
  const samples = Buffer.alloc(seconds * rate, Buffer.from([0x55, 0xd5, 0x2a, 0xaa]));
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + samples.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(6, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate, 28);
  head.writeUInt16LE(1, 32);
  head.writeUInt16LE(8, 34);
  head.write("data", 36);
  head.writeUInt32LE(samples.length, 40);
  return Buffer.concat([head, samples]);
};

/** A WAV in share/psyops in a coding, A-law, that the browser plays and the viewer finds no shape
 * in, so that it has no look to choose, which the fixture's `items` option adds. */
export const SHAPELESS = item(
  31,
  {
    type: "file",
    name: "field-telephone.wav",
    media_type: "audio/wav",
    route: "audio",
    kind: "wav",
    duration: 5,
    ingest: "completed",
  },
  [CONTEXTS.psyops],
  aLaw(5),
);

/** When the relay's items, those its runs created, read as created. */
const RELAY_CREATED = "2026-12-02T09:00:00Z";

/** How many items a page of the covered-items read holds unless the read names a size. */
export const ITEMS_PAGE = 3;

const ITEMS_MAX = 100;

/** A session in the reads' shape. */
export interface Session {
  id: string;
  context_id: string;
  name: string | null;
  saved: boolean;
  created_at: string;
  active_at: string;
}

/** A turn in the session read's shape: its items Open Responses items. */
export interface Turn {
  seq: number;
  items: Record<string, unknown>[];
  created_at: string;
  citations: unknown[];
}

/** A call a session waits on, in the session read's shape: `agent` the sub-agent that asks, null
 * for the main agent, and `decision` only on a sub-agent's call decided already and waiting for a
 * slot. */
export interface Pending {
  id: string;
  call_id: string;
  agent: string | null;
  name: string;
  arguments: string;
  decision?: "approve" | "deny";
}

/** A sub-agent of a session, in the session read's `children` shape. */
export interface Child {
  id: string;
  call_id: string;
  turn: number;
  target: string;
  name: string;
  status: "running" | "paused" | "finished" | "stopped" | "failed";
  item_id: string | null;
  started_at: string;
  ended_at: string | null;
}

/** A fixture session, its turns, the calls it waits on, its sub-agents, and their transcripts'
 * turns, by the sub-agent's id. */
export interface Chat {
  session: Session;
  turns: Turn[];
  pending?: Pending[];
  children?: Child[];
  transcripts?: Record<string, Turn[]>;
}

const userMessage = (text: string) => ({
  type: "message",
  role: "user",
  content: [{ type: "input_text", text }],
});

const assistantMessage = (text: string) => ({
  type: "message",
  role: "assistant",
  status: "completed",
  content: [{ type: "output_text", text }],
});

const functionCall = (call_id: string, name: string, args: string) => ({
  type: "function_call",
  status: "completed",
  call_id,
  name,
  arguments: args,
});

const functionOutput = (call_id: string, output: string) => ({
  type: "function_call_output",
  call_id,
  output,
});

const subagentResult = (
  { id, target, name }: { id: string; target: string; name: string },
  ended:
    | { status: "finished"; item_id: string; content: string }
    | { status: "stopped" | "failed"; error: string },
) => ({ type: "subagent_result", subagent_id: id, target, name, ...ended });

const messageText = (item: Record<string, unknown>, type: string): string =>
  ((item.content ?? []) as { type: string; text: string }[])
    .flatMap((part) => (part.type === type ? [part.text] : []))
    .join("");

const answerText = (items: readonly Record<string, unknown>[]): string =>
  items
    .flatMap((item) =>
      item.type === "message" && item.role === "assistant"
        ? [messageText(item, "output_text")]
        : [],
    )
    .join("");

const HISTORY_OUTPUT = JSON.stringify({
  events: [
    {
      sequence: 42,
      type: "mikoshi.item.created",
      subject: idOf(6),
      time: "2026-11-06T10:00:00Z",
      data: { id: idOf(6), name: "ghost-tape-no-2.ogg" },
    },
  ],
});

const session = (
  id: string,
  context: Context,
  created: string,
  { name = null, saved = false }: Partial<Pick<Session, "name" | "saved">> = {},
): Session => ({
  id,
  context_id: context.id,
  name,
  saved,
  created_at: created,
  active_at: created,
});

/** The sub-agents the asking answers start, each by its id, the main agent's call that starts it,
 * its target, and its name: the survey ASKING starts and pauses, `signal`, which ASKING's
 * start_subagent call starts when a rule allows it, and the two paused ones the stored asking
 * session holds, `stored` with its call decided and `held` with its call undecided. */
export const ASKING_AGENTS = {
  survey: {
    id: "c18d4f7a-6b8e-4f0a-8c3d-1e2f3a4b5c6d",
    call_id: "call-x",
    target: CONTEXTS.share.id,
    name: "Tape survey",
  },
  signal: {
    id: "a7b8c9d0-1e2f-4a3b-8c4d-5e6f7a8b9c0d",
    call_id: "call-z",
    target: CONTEXTS.intelligence.id,
    name: "Signal survey",
  },
  stored: {
    id: "d29e5a8b-7c9f-4a1b-9d4e-2f3a4b5c6d7e",
    call_id: "call-s",
    target: CONTEXTS.intelligence.id,
    name: "Signal sweep",
  },
  held: {
    id: "f3a06b9c-8d1e-4f2a-9b3c-4d5e6f7a8b9c",
    call_id: "call-v",
    target: CONTEXTS.share.id,
    name: "Tape sweep",
  },
};

/** The call the stored asking session's `held` sub-agent waits on a decision for, by its own id. */
export const HELD_CALL = {
  call_id: "call-w",
  name: "extract",
  arguments: JSON.stringify({ item_ids: [idOf(1)], instruction: "Each tape's length." }),
};

const startSubagent = (target: string, name: string) =>
  JSON.stringify({ target, instruction: `Survey ${name}.`, name });

/** The answer the message route streams to ASKING_MESSAGE, which stops for decisions: the
 * person's message, its text, the main agent's start of the survey sub-agent, whose extract call
 * waits on a decision, and the main agent's own start_subagent call that waits on one, the turn
 * committed, then interaction_required listing `asked`, the main agent's call first. Its decisions'
 * resumed answer then ends with `closing`. */
export const ASKING = {
  text: "I'll survey the tapes and the signals.",
  start: {
    call_id: ASKING_AGENTS.survey.call_id,
    name: "start_subagent",
    arguments: startSubagent(ASKING_AGENTS.survey.target, ASKING_AGENTS.survey.name),
  },
  asked: [
    {
      id: "e3af6b9c-8d0a-4b2c-8e5f-3a4b5c6d7e8f",
      call_id: "call-z",
      agent: null,
      name: "start_subagent",
      arguments: startSubagent(CONTEXTS.intelligence.id, "Signal survey"),
    },
    {
      id: "f4b07cad-9e1b-4c3d-9f6a-4b5c6d7e8f90",
      call_id: `${ASKING_AGENTS.survey.call_id}/call-y`,
      agent: ASKING_AGENTS.survey.id,
      name: "extract",
      arguments: JSON.stringify({
        item_ids: [idOf(1)],
        instruction: "Each tape's recording date.",
        schema: { type: "object" },
        name: "tape-dates.json",
      }),
    },
  ],
  closing: "Both surveys are in.",
};

/** The message whose answer stops for decisions, ASKING. */
export const ASKING_MESSAGE = "Survey the tapes and the signals.";

/** The output an approved call's tool_result carries in a resumed answer. */
export const APPROVED_OUTPUT = JSON.stringify({ status: "finished" });

/** The output a denied call's tool_result carries in a resumed answer, with the denial's note. */
export const deniedOutput = (note?: string): string =>
  JSON.stringify({ error: "the person denied the call", ...(note !== undefined && { note }) });

/** The output of a call of `tool` the rules deny, as the service sends it. */
export const policyDenied = (tool: string): string =>
  JSON.stringify({ error: `the policy denies this call of tool ${tool}` });

/** The sub-agents the stored reported session holds, each by its id, the main agent's call that
 * started it, its target, and its name: `brief` finished, having saved the brief analysis, and
 * `sweep` failed. */
export const REPORTED_AGENTS = {
  brief: {
    id: "a1c2e3f4-5b6d-4e7f-8a9b-0c1d2e3f4a5b",
    call_id: "call-r1",
    target: CONTEXTS.psyops.id,
    name: "Tape brief",
  },
  sweep: {
    id: "b2d3f4a5-6c7e-4f8a-9b0c-1d2e3f4a5b6c",
    call_id: "call-r2",
    target: CONTEXTS.intelligence.id,
    name: "Signal sweep",
  },
};

/** What the stored reported session's results and messages say: the brief's content, the sweep's
 * error, and the person's message redirected to the ended sweep, Markdown over two lines. */
export const REPORTED = {
  content: "The first tape opens with a **numbers station**.",
  error: "the model call failed: upstream 502",
  redirected: "Run the sweep again, **slowly**.\nOne channel at a time.",
};

/** The fixture sessions, by a name of their own: three in share/psyops, newest first the two
 * empty ones and then the named session the saved answer's origin names, whose turns hold the
 * person's messages, a search and a history call with their outputs, and the answer, citing
 * TAPE_CITATIONS; the session in share the bound analyses' origins name, with no turns; and the
 * session in share/intelligence that waits on decisions: its main agent's history call, waiting on
 * a person, and its paused sub-agent's call, decided already and waiting for a slot; and the
 * reported session in share/intelligence, whose second turn took REPORTED_AGENTS' results, the
 * brief's finished with its analysis and content and the sweep's failed with its error, and whose
 * third took the person's message to the ended sweep, redirected to the main agent. */
export const CHATS = {
  psyops: {
    session: {
      ...session(SESSIONS.psyops, CONTEXTS.psyops, "2026-11-10T09:00:00Z", {
        name: "What do the ghost tapes say?",
        saved: true,
      }),
      active_at: "2026-11-10T09:05:00Z",
    },
    turns: [
      {
        seq: 1,
        items: [
          userMessage("What do the ghost tapes say?"),
          userMessage("Compare the two tapes."),
          functionCall("call-1", "search", JSON.stringify({ query: "ghost tape message" })),
          functionOutput("call-1", JSON.stringify({ hits: [{ handle: "h1" }, { handle: "h2" }] })),
        ],
        created_at: "2026-11-10T09:01:00Z",
        citations: [],
      },
      {
        seq: 2,
        items: [
          functionCall("call-2", "history", JSON.stringify({ types: ["mikoshi.item.created"] })),
          functionOutput("call-2", HISTORY_OUTPUT),
        ],
        created_at: "2026-11-10T09:02:00Z",
        citations: [],
      },
      {
        seq: 3,
        items: [
          assistantMessage("Both tapes play the same message in a different voice [h1] [h2]."),
        ],
        created_at: "2026-11-10T09:05:00Z",
        citations: TAPE_CITATIONS,
      },
    ],
  },
  quiet: {
    session: session(
      "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e",
      CONTEXTS.psyops,
      "2026-11-20T14:00:00Z",
    ),
    turns: [],
  },
  latest: {
    session: session(
      "c3d4e5f6-a7b8-4c9d-8e0f-2a3b4c5d6e7f",
      CONTEXTS.psyops,
      "2026-11-25T08:30:00Z",
    ),
    turns: [],
  },
  share: {
    session: session(SESSIONS.share, CONTEXTS.share, "2026-11-09T09:00:00Z"),
    turns: [],
  },
  asking: {
    session: session(
      "e5c18dbe-0f2c-4d4e-8a7b-5c6d7e8f9a01",
      CONTEXTS.intelligence,
      "2026-11-21T10:00:00Z",
      { name: "Which signals moved this week?" },
    ),
    turns: [
      {
        seq: 1,
        items: [
          userMessage("Sweep the signals, then read their history."),
          functionCall(
            ASKING_AGENTS.stored.call_id,
            "start_subagent",
            startSubagent(ASKING_AGENTS.stored.target, ASKING_AGENTS.stored.name),
          ),
          functionCall(
            ASKING_AGENTS.held.call_id,
            "start_subagent",
            startSubagent(ASKING_AGENTS.held.target, ASKING_AGENTS.held.name),
          ),
          functionCall("call-h", "history", JSON.stringify({ types: ["mikoshi.item.created"] })),
        ],
        created_at: "2026-11-21T10:01:00Z",
        citations: [],
      },
    ],
    pending: [
      {
        id: "a6d29ebf-1a3d-4e5f-9b8c-6d7e8f9a0b12",
        call_id: "call-h",
        agent: null,
        name: "history",
        arguments: JSON.stringify({ types: ["mikoshi.item.created"] }),
      },
      {
        id: "b7e3afc0-2b4e-4f6a-8c9d-7e8f9a0b1c23",
        call_id: `${ASKING_AGENTS.stored.call_id}/call-t`,
        agent: ASKING_AGENTS.stored.id,
        name: "search",
        arguments: JSON.stringify({ query: "channel shift" }),
        decision: "approve",
      },
      {
        id: "c8f4b0d1-3c5f-4a7b-9d0e-8f9a0b1c2d34",
        call_id: `${ASKING_AGENTS.held.call_id}/${HELD_CALL.call_id}`,
        agent: ASKING_AGENTS.held.id,
        name: HELD_CALL.name,
        arguments: HELD_CALL.arguments,
      },
    ],
    children: [
      {
        id: ASKING_AGENTS.stored.id,
        call_id: ASKING_AGENTS.stored.call_id,
        turn: 1,
        target: ASKING_AGENTS.stored.target,
        name: ASKING_AGENTS.stored.name,
        status: "paused",
        item_id: null,
        started_at: "2026-11-21T10:01:00Z",
        ended_at: null,
      },
      {
        id: ASKING_AGENTS.held.id,
        call_id: ASKING_AGENTS.held.call_id,
        turn: 1,
        target: ASKING_AGENTS.held.target,
        name: ASKING_AGENTS.held.name,
        status: "paused",
        item_id: null,
        started_at: "2026-11-21T10:01:00Z",
        ended_at: null,
      },
    ],
    transcripts: {
      [ASKING_AGENTS.held.id]: [
        {
          seq: 1,
          items: [
            userMessage(`Survey ${ASKING_AGENTS.held.name}.`),
            functionCall(HELD_CALL.call_id, HELD_CALL.name, HELD_CALL.arguments),
          ],
          created_at: "2026-11-21T10:01:30Z",
          citations: [],
        },
      ],
    },
  },
  reported: {
    session: session(
      "c4e5a6b7-8d9f-4a0b-8c1d-2e3f4a5b6c7d",
      CONTEXTS.intelligence,
      "2026-11-22T10:00:00Z",
      { name: "Brief the tapes and sweep the signals." },
    ),
    turns: [
      {
        seq: 1,
        items: [
          userMessage("Brief the tapes and sweep the signals."),
          ...Object.values(REPORTED_AGENTS).flatMap(({ call_id, target, name }) => [
            functionCall(call_id, "start_subagent", startSubagent(target, name)),
            functionOutput(call_id, JSON.stringify({ status: "running" })),
          ]),
        ],
        created_at: "2026-11-22T10:01:00Z",
        citations: [],
      },
      {
        seq: 2,
        items: [
          subagentResult(REPORTED_AGENTS.brief, {
            status: "finished",
            item_id: ITEMS.brief.item.id,
            content: REPORTED.content,
          }),
          subagentResult(REPORTED_AGENTS.sweep, { status: "failed", error: REPORTED.error }),
          assistantMessage("The brief is in; the sweep failed."),
        ],
        created_at: "2026-11-22T10:05:00Z",
        citations: [],
      },
      {
        seq: 3,
        items: [
          { ...userMessage(REPORTED.redirected), to: REPORTED_AGENTS.sweep.id },
          assistantMessage("The sweep has ended, so I'll run it again myself."),
        ],
        created_at: "2026-11-22T10:06:00Z",
        citations: [],
      },
    ],
    children: [
      {
        ...REPORTED_AGENTS.brief,
        turn: 1,
        status: "finished",
        item_id: ITEMS.brief.item.id,
        started_at: "2026-11-22T10:01:00Z",
        ended_at: "2026-11-22T10:04:00Z",
      },
      {
        ...REPORTED_AGENTS.sweep,
        turn: 1,
        status: "failed",
        item_id: null,
        started_at: "2026-11-22T10:01:00Z",
        ended_at: "2026-11-22T10:03:00Z",
      },
    ],
  },
} satisfies Record<string, Chat>;

/** How many sessions a page of the sessions read holds unless the read names a size. */
export const SESSIONS_PAGE = 2;

/** How many sessions a page of the read of every context's sessions holds unless the read names a
 * size. */
export const ALL_SESSIONS_PAGE = 4;

const SAID_PAGE = 20;

const SAID_PASSAGE = 200;

/** Chats enough to overflow the list of all chats, for a server's `chats` option: a hundred in
 * share/psyops, the latest active first by their numbers, the first named by 200 characters with no
 * space, and the second in a context five deep. */
export const manyChats = (deep: Context): Pick<FixtureOptions, "chats"> => ({
  chats: Array.from({ length: 100 }, (_, index) => ({
    session: session(
      `d0000000-0000-4000-8000-${index.toString().padStart(12, "0")}`,
      index === 1 ? deep : CONTEXTS.psyops,
      new Date(Date.UTC(2026, 11, 20) - index * 60_000).toISOString(),
      { name: index === 0 ? "ghost-tape".repeat(20) : `Many ${index}` },
    ),
    turns: [],
  })),
});

/** A chat of thirty turns in share/psyops, each a question and an answer, for a server's `chats`
 * option: every fourth turn from the second says "brake", the fifth alone "crane", and the last but
 * one "winch"; its last answer waits on a decision, whose call stands under its items. */
export const LONG_TALK: Chat = {
  session: {
    ...session("e0000000-0000-4000-8000-000000000001", CONTEXTS.psyops, "2026-12-01T08:00:00Z", {
      name: "What the harbor's inspection found",
    }),
    active_at: "2026-12-01T09:00:00Z",
  },
  turns: Array.from({ length: 30 }, (_, index) => {
    const seq = index + 1;
    const subject =
      seq === 5 ? "second crane" : seq === 29 ? "winch" : seq % 4 === 2 ? "brake" : "quay";
    return {
      seq,
      items: [
        userMessage(`Question ${seq}: what did they find?`),
        assistantMessage(
          `Answer ${seq}: the **${subject}** was inspected in September. ${"It held under its full load, and nothing was replaced. ".repeat(8)}`,
        ),
      ],
      created_at: new Date(Date.UTC(2026, 11, 1, 8, seq)).toISOString(),
      citations: [],
    };
  }),
  pending: [
    {
      id: "e0000000-0000-4000-8000-000000000002",
      call_id: "call-long",
      agent: null,
      name: "history",
      arguments: JSON.stringify({ types: ["mikoshi.item.created"] }),
    },
  ],
};

const NAMED_ALIKE = `${ASKING_AGENTS.held.call_id}/${HELD_CALL.call_id}`;

const extraction = (instruction: string) =>
  JSON.stringify({ item_ids: [idOf(1)], instruction, name: "tape.json" });

const sharedCall = (n: number, call_id: string, agent: string | null, instruction: string) => ({
  id: `e1000000-0000-4000-8000-00000000000${n}`,
  call_id,
  agent,
  name: "extract",
  arguments: extraction(instruction),
});

/** Two chats in share/intelligence for a server's `chats` option, each waiting on calls that share
 * a `call_id`: `agents`, the main agent's call, which its model named as the call of the paused
 * sub-agent ASKING_AGENTS.held is listed, and that call; and `turn`, two calls of the main agent's
 * one turn. */
export const SHARED = {
  agents: {
    session: session(
      "e1000000-0000-4000-8000-000000000010",
      CONTEXTS.intelligence,
      "2026-12-02T08:00:00Z",
      { name: "Two agents, one name" },
    ),
    turns: [
      {
        seq: 1,
        items: [
          userMessage("Sweep the tapes, and read them yourself."),
          functionCall(
            ASKING_AGENTS.held.call_id,
            "start_subagent",
            startSubagent(ASKING_AGENTS.held.target, ASKING_AGENTS.held.name),
          ),
          functionCall(NAMED_ALIKE, "extract", extraction("The main agent's reading.")),
        ],
        created_at: "2026-12-02T08:01:00Z",
        citations: [],
      },
    ],
    pending: [
      sharedCall(1, NAMED_ALIKE, null, "The main agent's reading."),
      sharedCall(2, NAMED_ALIKE, ASKING_AGENTS.held.id, "The sub-agent's reading."),
    ],
    children: [
      {
        id: ASKING_AGENTS.held.id,
        call_id: ASKING_AGENTS.held.call_id,
        turn: 1,
        target: ASKING_AGENTS.held.target,
        name: ASKING_AGENTS.held.name,
        status: "paused",
        item_id: null,
        started_at: "2026-12-02T08:01:00Z",
        ended_at: null,
      },
    ],
    transcripts: {
      [ASKING_AGENTS.held.id]: [
        {
          seq: 1,
          items: [
            userMessage(`Survey ${ASKING_AGENTS.held.name}.`),
            functionCall(HELD_CALL.call_id, "extract", extraction("The sub-agent's reading.")),
          ],
          created_at: "2026-12-02T08:01:30Z",
          citations: [],
        },
      ],
    },
  },
  turn: {
    session: session(
      "e1000000-0000-4000-8000-000000000020",
      CONTEXTS.intelligence,
      "2026-12-02T09:00:00Z",
      { name: "One turn, one name" },
    ),
    turns: [
      {
        seq: 1,
        items: [
          userMessage("Read the first tape twice."),
          functionCall("call-1", "extract", extraction("The first reading.")),
          functionCall("call-1", "extract", extraction("The second reading.")),
        ],
        created_at: "2026-12-02T09:01:00Z",
        citations: [],
      },
    ],
    pending: [
      sharedCall(3, "call-1", null, "The first reading."),
      sharedCall(4, "call-1", null, "The second reading."),
    ],
  },
} satisfies Record<string, Chat>;

const partsOf = (item: unknown): string => {
  const { content } = item as { content?: readonly { text?: string }[] };
  return (content ?? []).map(({ text }) => text ?? "").join("");
};

const saidTurns = (
  query: URLSearchParams,
  chats: readonly Chat[],
  pathOf: (id: string) => Context[] | undefined,
): Answer => {
  const invalid = (why: string) => problem(400, `invalid session request: ${why}`);
  const within = query.get("context") || undefined;
  const q = query.get("q") ?? "";
  if (within !== undefined && !UUID.test(within)) return invalid("context must be a UUID");
  if (within !== undefined && !pathOf(within)) return problem(404, "context not found");
  if ([...q].length > 200) return invalid("q must be at most 200 characters");
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.some((word) => [...word].length > 1)) {
    return invalid("q must hold a word of at least 2 characters");
  }
  const held = (text: string) => words.filter((word) => text.toLowerCase().includes(word)).length;
  const all = chats
    .flatMap(({ session, turns }) => turns.map((turn) => ({ session, turn })))
    .flatMap(({ session: { id, context_id, name }, turn }) => {
      const path = (pathOf(context_id) ?? []).map(({ id, name }) => ({ id, name }));
      if (within !== undefined && !path.some(({ id }) => id === within)) return [];
      const messages = (turn.items as { type: string; role: "user" | "assistant" }[])
        .filter(({ type }) => type === "message")
        .map((item) => ({ role: item.role, text: partsOf(item) }));
      if (held(messages.map(({ text }) => text).join("\n")) < words.length) return [];
      const [{ role, text }] = messages.toSorted((a, b) => held(b.text) - held(a.text));
      const line = text.replace(/\s+/g, " ").trim();
      const passage = line.length > SAID_PASSAGE ? `${line.slice(0, SAID_PASSAGE)}…` : line;
      const { seq, created_at: said_at } = turn;
      return [{ said_at, session_id: id, seq, context_id, name, path, role, passage }];
    })
    .sort((a, b) => b.said_at.localeCompare(a.said_at));
  const size = Number(query.get("size") || SAID_PAGE);
  const from = Number(/^said:(\d+)$/.exec(query.get("cursor") ?? "")?.[1] ?? 0);
  const more = from + size < all.length;
  return {
    status: 200,
    body: {
      items: all.slice(from, from + size),
      size,
      more,
      ...(more && { next: `said:${from + size}` }),
    },
  };
};

const allSessions = (
  query: URLSearchParams,
  chats: readonly Chat[],
  pathOf: (id: string) => Context[] | undefined,
): Answer => {
  const invalid = (why: string) => problem(400, `invalid session request: ${why}`);
  for (const name of query.keys()) {
    if (!["q", "context", "size", "page", "cursor"].includes(name)) {
      return invalid("the filters are context and q alone");
    }
  }
  const within = query.get("context") || undefined;
  const q = query.get("q") ?? "";
  if (within !== undefined && !UUID.test(within)) return invalid("context must be a UUID");
  if (within !== undefined && !pathOf(within)) return problem(404, "context not found");
  if ([...q].length > 200) return invalid("q must be at most 200 characters");
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const all = chats
    .map(({ session, pending = [] }) => ({
      ...session,
      expires_at: null,
      path: (pathOf(session.context_id) ?? []).map(({ id, name }) => ({ id, name })),
      needs_decision: pending.some(({ decision }) => decision === undefined),
    }))
    .filter(({ path }) => within === undefined || path.some(({ id }) => id === within))
    .filter(({ name, path }) => {
      const text = [name ?? "", ...path.slice(1).map((context) => context.name)].join(" ");
      return words.every((word) => text.toLowerCase().includes(word));
    })
    .sort((a, b) => b.active_at.localeCompare(a.active_at) || a.id.localeCompare(b.id));
  const size = Number(query.get("size") || ALL_SESSIONS_PAGE);
  const cursor = query.get("cursor") || undefined;
  const from = cursor ? all.findIndex(({ id }) => cursor === `after:${id}`) + 1 : 0;
  if (cursor && from === 0) return problem(400, "cursor: not one the read issued");
  const items = all.slice(from, from + size);
  const more = from + size < all.length;
  return {
    status: 200,
    body: {
      items,
      size,
      more,
      ...(!cursor && { page: 1, total: all.length }),
      ...(more && { next: `after:${items.at(-1)?.id}` }),
    },
  };
};

/** The scripted answer the message route streams to any message but FAILING_MESSAGE: the person's
 * message, the opening text, a sub-agent's text the main thread doesn't show, then, once the
 * routes' answerHold settles, a history call and its output, the first turn committed citing
 * nothing, the closing text, which cites h3 and h4, the second turn committed citing
 * ANSWER_CITATIONS, and done. */
export const ANSWER = {
  opening: ["Reading the context's ", "history."],
  subagent: "A sub-agent's text, which the main thread doesn't show.",
  call: {
    call_id: "call-answer-1",
    name: "history",
    arguments: JSON.stringify({ types: ["mikoshi.item.created"] }),
  },
  output: HISTORY_OUTPUT,
  closing: ["Ghost Tape No. 2 ", "was added on **6 November** [h3]. ", "Its voice matches [h4]."],
};

/** The citations the scripted answer's second turn commits, each of items in share/psyops: h3 two
 * occurrences, the second tape's metadata and its transcript, and h4 the first tape's
 * transcript. */
export const ANSWER_CITATIONS = [
  {
    handle: "h3",
    occurrences: [
      {
        item_id: idOf(6),
        source: "metadata",
        chunk: chunk("ghost-tape-no-2 metadata"),
        span: { start: 0, end: 96 },
      },
      {
        item_id: idOf(6),
        source: "transcript",
        chunk: chunk("ghost-tape-no-2 transcript"),
        span: { start: 0, end: 220 },
      },
    ],
  },
  {
    handle: "h4",
    occurrences: [
      {
        item_id: idOf(1),
        source: "transcript",
        chunk: chunk("ghost-tape-no-1 transcript", 1),
        span: { start: 412, end: 730 },
      },
    ],
  },
];

/** The text of the run a queued message starts once the scripted answer settles. */
export const QUEUED_ANSWER = "Taking up the queued message.";

/** A queued message in the session read's shape, and the sub-agent it was sent to, which the
 * read and the 202 leave out. */
export interface Queued {
  id: string;
  text: string;
  interrupt: boolean;
  queued_at: string;
  to?: string;
}

/** The sub-agent DELEGATING_MESSAGE's answer starts from the session in share: the sub-agent
 * session the bound analyses' origins name, its start call, psyops its target, the analysis's name
 * its name, and the instruction. */
export const DELEGATE = {
  id: SESSIONS.subagent,
  call_id: "call-b",
  target: CONTEXTS.psyops.id,
  name: "psyops-brief.md",
  instruction: "Brief me on the ghost tapes in psyops.",
};

/** The message whose answer starts DELEGATE and waits on it, DELEGATING. */
export const DELEGATING_MESSAGE = "Have a sub-agent brief the ghost tapes.";

/** The citations the sub-agent's second turn commits: h1, the first tape's transcript, as the
 * brief's origin cites it. */
export const DELEGATE_CITATIONS = [
  {
    handle: "h1",
    occurrences: [
      {
        item_id: idOf(1),
        source: "transcript",
        chunk: chunk("ghost-tape-no-1 transcript"),
        span: { start: 0, end: 412 },
      },
    ],
  },
];

/** The answer the message route streams to DELEGATING_MESSAGE: the person's message, `opening`,
 * the main agent's start_subagent call, DELEGATE started and the call's output, then the
 * sub-agent's tagged events, its search call and output, its first turn committed, and the main
 * agent's turn committed. Once the routes' answerHold settles, the sub-agent takes the messages
 * queued to it, writes `brief`, commits its second turn citing DELEGATE_CITATIONS, and finishes,
 * having saved the brief analysis; once the routes' resultHold settles, the main agent then writes
 * `closing`, commits the turn that took the sub-agent's result and `closing`, and is done. */
export const DELEGATING = {
  opening: "I'll have a sub-agent brief the tapes.",
  search: {
    call_id: "call-1",
    name: "search",
    arguments: JSON.stringify({ query: "ghost tape" }),
  },
  searched: JSON.stringify({ hits: [{ handle: "h1" }] }),
  brief: "The first tape opens with a numbers station [h1].",
  item_id: idOf(9),
  closing: "The brief is saved.",
};

/** The message whose answer the message route fails: the person's message, a little text, then
 * ANSWER_ERROR. */
export const FAILING_MESSAGE = "Fail this answer.";

/** The error event the failing answer ends with. */
export const ANSWER_ERROR = {
  reason: "model_error",
  message: "the model call failed: upstream 502",
};

/** The text the failing answer streams before its error. */
export const FAILING_TEXT = "Starting to read";

function like(value: string, pattern: string): boolean {
  const source = [...pattern]
    .map((c) => (c === "%" ? ".*" : c === "_" ? "." : c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
    .join("");
  return new RegExp(`^${source}$`, "s").test(value);
}

/** Whether `item` meets every condition of `filter`, as the items read evaluates a query
 * context's filter over its fields `route`, `kind`, and `duration`. */
export function selects(filter: NonNullable<Context["filter"]>, item: Item): boolean {
  return filter.every(({ field, op, value }) => {
    const have = item[field as "route" | "kind" | "duration"];
    if (op === "null") return have === null;
    if (op === "notnull") return have !== null;
    if (have === null) return false;
    const want = value as string | number;
    switch (op) {
      case "eq":
        return have === want;
      case "ne":
        return have !== want;
      case "gt":
        return have > want;
      case "ge":
        return have >= want;
      case "lt":
        return have < want;
      case "le":
        return have <= want;
      case "like":
        return like(String(have), String(want));
      case "in":
        return (value as unknown[]).includes(have);
    }
    return false;
  });
}

/** One event of a text/event-stream answer: its id and its type, each sent when given, and its
 * data, sent as JSON. */
export interface Streamed {
  id?: string;
  event?: string;
  data: unknown;
}

/** A response: its status, its JSON body, sent as a problem document when the status is 400 or
 * above, and none for a 204 or a 304, its `bytes`, sent as they are under the headers it adds, or
 * its `events`, sent as a text/event-stream as each arrives, and the headers it adds. */
export interface Answer {
  status: number;
  body?: unknown;
  bytes?: Buffer;
  events?: AsyncIterable<Streamed>;
  headers?: Record<string, string>;
}

/** A decision the decisions route took: the `id` of the call it named, approve or deny, the
 * denial's note, and whether the approval always allows. */
export interface Decided {
  id: string;
  decision: "approve" | "deny";
  note?: string;
  always?: boolean;
}

/** A tool rule in the rules read's shape: `argument` and `values` only on a rule keyed by one. */
export interface Rule {
  id: string;
  context_id: string;
  tool: string;
  argument?: string;
  values?: string[];
  effect: "allow" | "deny" | "ask";
  created_at: string;
}

/** A tool in the tools read's shape: `key`, its permission key, only on a tool that declares
 * one. */
export interface Tool {
  name: string;
  default: "allow" | "deny" | "ask";
  key?: string;
}

/** The agent's tools, as the service's tools read lists them, in the order the agent is given
 * them. */
export const TOOLS: readonly Tool[] = [
  { name: "search", default: "allow" },
  { name: "list", default: "allow" },
  { name: "read", default: "allow" },
  { name: "history", default: "allow" },
  { name: "extract", default: "allow" },
  { name: "save_analysis", default: "allow" },
  { name: "start_subagent", default: "ask", key: "target" },
  { name: "relay_to_subagent", default: "allow" },
  { name: "stop_subagent", default: "allow" },
];

const ruleId = (n: number): string =>
  `7e1a${n.toString(16).padStart(4, "0")}-3b2c-4d5e-8f6a-7b8c9d0e1f${n.toString(16).padStart(2, "0")}`;

const storedRule = (
  n: number,
  context: string,
  tool: string,
  effect: Rule["effect"],
  values?: string[],
): Rule => ({
  id: ruleId(n),
  context_id: context,
  tool,
  ...(values && { argument: "target", values }),
  effect,
  created_at: `2026-11-20T10:${(n % 60).toString().padStart(2, "0")}:00Z`,
});

/** A deep branch under tour, for the Tool rules dialog's overflow: `shift`, four ancestors above
 * it, and `findings`, under it, whose path runs past 120 characters. */
export const DEEP_CONTEXTS = {
  harbor: explicit(
    "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c01",
    CONTEXTS.tour.id,
    "exercise-quiet-harbor",
  ),
  cell: explicit(
    "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c02",
    "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c01",
    "signals-collection-cell",
  ),
  shift: explicit(
    "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c03",
    "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c02",
    "vlf-channel-shift",
  ),
  relays: explicit(
    "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c04",
    "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c03",
    "northern-relay-stations-review",
  ),
  summary: explicit(
    "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c05",
    "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c04",
    "after-action-findings-summary",
  ),
  findings: explicit(
    "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c06",
    "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c05",
    "recommendations-for-the-cell",
  ),
} satisfies Record<string, Context>;

/** A start_subagent target no context has, whose path can't be read. */
export const UNKNOWN_TARGET = "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3cff";

const OWN_TOOLS = ["search", "list", "read", "history", "extract", "save_analysis"] as const;
const EFFECTS = ["allow", "deny", "ask"] as const;

/** LONG_TALK named by 200 characters in DEEP_CONTEXTS.relays, five deep, for a server's `chats`
 * option: a chat as long as each of its parts goes. */
export const LONG_CHAT: Chat = {
  ...structuredClone(LONG_TALK),
  session: {
    ...LONG_TALK.session,
    id: "e0000000-0000-4000-8000-000000000002",
    context_id: DEEP_CONTEXTS.relays.id,
    name: "Which of the carriers may still deliver to the northern quay? ".repeat(4).slice(0, 200),
  },
};

const STATIONS = Array.from({ length: 24 }, (_, at) =>
  explicit(
    `9b1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c${String(at + 10)}`,
    CONTEXTS.views.id,
    `relay-station-${String(at + 1)}`,
  ),
);

/** A file as long as each of its parts goes: named by 200 characters, placed five deep in
 * DEEP_CONTEXTS.relays and in 24 contexts more, its ingest failed for a reason of 2,000
 * characters. A server's fixture has it by LONG_ITEM_FIXTURE. */
export const LONG_ITEM = item(
  25,
  {
    type: "file",
    name: `${"northern-relay-stations-overnight-watch-".repeat(5).slice(0, 197)}.md`,
    media_type: "text/markdown",
    route: "text",
    kind: null,
    duration: null,
    ingest: "failed",
  },
  [DEEP_CONTEXTS.relays, ...STATIONS],
  LONG_FILE.content,
);

/** Why the ingest of LONG_ITEM failed. */
export const LONG_ITEM_REASON =
  "docproc: the document's cross-reference table points past the end of the file. "
    .repeat(26)
    .slice(0, 2000);

/** The fixture's options that add DEEP_CONTEXTS and LONG_ITEM with all its contexts. */
export const LONG_ITEM_FIXTURE = {
  contexts: [...Object.values(DEEP_CONTEXTS), ...STATIONS],
  items: [LONG_ITEM],
  telling: (id) => {
    if (id !== LONG_ITEM.item.id) return undefined;
    const story = storyOf(LONG_ITEM.item, LONG_ITEM.item.ingest, "", []);
    const runs = story.runs.map((run) => ({ ...run, error: LONG_ITEM_REASON }));
    return { status: 200, body: { ...story, runs } };
  },
} satisfies FixtureOptions;

/** A message as long as a composer shows, with a word wider than any field. */
export const LONG_TEXT = `${"A long thought about the ghost tapes. ".repeat(20)}\n${"x".repeat(300)}`;

/** Thirty rules on DEEP_CONTEXTS.shift, in the order added, among them start_subagent rules on
 * DEEP_CONTEXTS.findings, on UNKNOWN_TARGET, and on share/psyops, and rules on each of its four
 * ancestors, the root, tour, harbor, and cell. */
export const DEEP_RULES: Readonly<Record<string, readonly Rule[]>> = {
  [DEEP_CONTEXTS.shift.id]: Array.from({ length: 30 }, (_, n) => {
    const at = DEEP_CONTEXTS.shift.id;
    if (n === 1) return storedRule(n, at, "start_subagent", "allow", [DEEP_CONTEXTS.findings.id]);
    if (n === 4) return storedRule(n, at, "start_subagent", "deny", [UNKNOWN_TARGET]);
    if (n === 7) {
      return storedRule(n, at, "start_subagent", "allow", [
        CONTEXTS.psyops.id,
        DEEP_CONTEXTS.relays.id,
      ]);
    }
    return storedRule(n, at, OWN_TOOLS[n % OWN_TOOLS.length], EFFECTS[n % EFFECTS.length]);
  }),
  [DEEP_CONTEXTS.cell.id]: [
    storedRule(40, DEEP_CONTEXTS.cell.id, "extract", "ask"),
    storedRule(41, DEEP_CONTEXTS.cell.id, "start_subagent", "allow", [DEEP_CONTEXTS.findings.id]),
  ],
  [DEEP_CONTEXTS.harbor.id]: [storedRule(42, DEEP_CONTEXTS.harbor.id, "save_analysis", "deny")],
  [CONTEXTS.tour.id]: [
    storedRule(43, CONTEXTS.tour.id, "history", "ask"),
    storedRule(44, CONTEXTS.tour.id, "relay_to_subagent", "allow"),
  ],
  [CONTEXTS.root.id]: [
    storedRule(45, CONTEXTS.root.id, "stop_subagent", "allow"),
    storedRule(46, CONTEXTS.root.id, "start_subagent", "ask", [UNKNOWN_TARGET]),
  ],
};

/** The fixture's options that add DEEP_CONTEXTS to the tree with DEEP_RULES. */
export const DEEP_FIXTURE = {
  contexts: Object.values(DEEP_CONTEXTS),
  rules: DEEP_RULES,
} satisfies FixtureOptions;

const ownCallId = ({ agent, call_id }: Pending, { children = [] }: Chat): string => {
  const start = children.find(({ id }) => id === agent)?.call_id;
  return start === undefined ? call_id : call_id.slice(start.length + 1);
};

const callsInTurn = (call: Pending, chat: Chat): number => {
  const own = ownCallId(call, chat);
  const turns = call.agent === null ? chat.turns : (chat.transcripts?.[call.agent] ?? []);
  const counts = turns.map(
    ({ items }) =>
      items.filter(({ type, call_id }) => type === "function_call" && call_id === own).length,
  );
  return counts.findLast((count) => count > 0) ?? 0;
};

/** The decisions `value` makes on the calls `asked` of `chat`, or the 400's detail in the service's
 * words, when they aren't one for each call, named by its `id`, its `call_id`, or both, when one
 * approves a call that shares its `call_id` within its agent's turn, or when one is no decision. */
export function decisionsRefusal(
  value: unknown,
  asked: readonly Pending[],
  chat: Chat,
): Decided[] | string {
  const refuse = (why: string) => `invalid chat request: ${why}`;
  const quote = (text: unknown) => JSON.stringify(text);
  if (!Array.isArray(value)) return refuse("decisions must be a list");
  const given = (value as Record<string, unknown>[]).map((entry) => ({
    id: String(entry?.id ?? ""),
    call_id: String(entry?.call_id ?? ""),
    decision: entry?.decision,
    note: entry?.note,
    always: entry?.always === true,
  }));
  for (const { id, call_id, decision, always } of given) {
    const named = quote(call_id || id);
    if (id === "" && call_id === "") return refuse("a decision names no call by id or call_id");
    if (decision !== "approve" && decision !== "deny") {
      return refuse(`call ${named}: the decision must be approve or deny`);
    }
    if (always && decision === "deny") {
      return refuse(`call ${named}: always applies to an approval only`);
    }
  }
  const sharing = (name: string) => asked.filter(({ call_id }) => call_id === name);
  const label = ({ id, call_id }: Pending) => (sharing(call_id).length > 1 ? id : call_id);
  const decided = new Map<string, Decided>();
  for (const { id, call_id, decision, note, always } of given) {
    const named = id === "" ? sharing(call_id) : asked.filter((call) => call.id === id);
    if (named.length === 0) return refuse(`call ${quote(id || call_id)} is not pending`);
    if (named.length > 1) {
      return refuse(
        `${named.length} pending calls share the call_id ${quote(call_id)}; decide each by its id`,
      );
    }
    const [call] = named;
    if (call_id !== "" && call.call_id !== call_id) {
      return refuse(`id ${quote(id)} and call_id ${quote(call_id)} name different calls`);
    }
    if (decided.has(call.id)) return refuse(`call ${quote(label(call))} is decided twice`);
    decided.set(call.id, {
      id: call.id,
      decision: decision as Decided["decision"],
      ...(typeof note === "string" && { note }),
      ...(always && { always }),
    });
  }
  for (const call of asked) {
    if (decided.get(call.id)?.decision !== "approve" || callsInTurn(call, chat) < 2) continue;
    return refuse(
      `call ${quote(call.id)} can't be approved, because another call in its agent's turn has the same call_id, ${quote(call.call_id)}; deny it by its id`,
    );
  }
  for (const call of asked) {
    const key = TOOLS.find(({ name }) => name === call.name)?.key;
    if (key === undefined || !decided.get(call.id)?.always) continue;
    if (typeof (JSON.parse(call.arguments) as Record<string, unknown>)[key] === "string") continue;
    return refuse(
      `call ${quote(call.call_id)} names no ${key}, its tool's permission key, for always to allow`,
    );
  }
  const undecided = asked.filter(({ id }) => !decided.has(id));
  if (undecided.length > 0) {
    return refuse(`calls ${undecided.map(label).join(", ")} are undecided`);
  }
  return [...decided.values()];
}

/** One route of the fixture API. */
export interface Route {
  method: string;
  /** A URLPattern pathname, under the API's base, as "contexts/:id/path". */
  path: string;
  answer(params: Record<string, string>, request: IncomingMessage): Answer | Promise<Answer>;
}

const TITLES: Record<number, string> = {
  400: "Bad Request",
  404: "Not Found",
  409: "Conflict",
  413: "Request Entity Too Large",
  415: "Unsupported Media Type",
  503: "Service Unavailable",
};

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

const ENDED = new Set(["finished", "stopped", "failed"]);

const unaddressed = ({ id, text, interrupt, queued_at }: Queued) => ({
  id,
  text,
  interrupt,
  queued_at,
});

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

const SEARCH_ITEM_FIELDS = ["type", "kind", "route", "duration", "created_at"];
const SOURCE_FIELD = "source";

interface SearchFilter {
  field: string;
  op: string;
  values: string[];
}

function searchValue(field: string, value: string): string | number {
  if (field === "duration") return Number(value);
  if (field === "created_at") return Date.parse(value);
  return value;
}

function searchSelects({ field, op, values }: SearchFilter, item: Item): boolean {
  const raw = item[field as "type" | "kind" | "route" | "duration" | "created_at"];
  if (op === "null") return raw === null;
  if (op === "notnull") return raw !== null;
  if (raw === null) return false;
  const have = field === "created_at" ? Date.parse(String(raw)) : raw;
  const wants = values.map((value) => searchValue(field, value));
  const want = wants[0];
  switch (op) {
    case "eq":
      return have === want;
    case "ne":
      return have !== want;
    case "gt":
      return have > want;
    case "ge":
      return have >= want;
    case "lt":
      return have < want;
    case "le":
      return have <= want;
    case "like":
      return like(String(have), String(want));
    case "in":
      return wants.includes(have);
  }
  return false;
}

function searchFilterError({ field, op, values }: SearchFilter, index: number): string | undefined {
  const at = `invalid search request: filter[${index}]`;
  if (field === SOURCE_FIELD) {
    return ["eq", "ne", "in"].includes(op)
      ? undefined
      : `${at}: the source filter takes eq, ne, or in, not ${JSON.stringify(op)}`;
  }
  if (!SEARCH_ITEM_FIELDS.includes(field)) {
    return `${at}: field ${JSON.stringify(field)} is not one of ${SEARCH_ITEM_FIELDS.join(", ")}, or ${SOURCE_FIELD}`;
  }
  if (!OPS.includes(op)) return `${at}: unknown operator ${JSON.stringify(op)}`;
  if (field === "duration" && values.some((value) => Number.isNaN(Number(value)))) {
    return `${at}: ${JSON.stringify(field)} reads a number`;
  }
  if (field === "created_at" && values.some((value) => Number.isNaN(Date.parse(value)))) {
    return `${at}: ${JSON.stringify(field)} reads a time`;
  }
  return undefined;
}

const SEARCH_DEFAULT_SIZE = 20;
const SEARCH_MAX_SIZE = 100;

const UNKNOWN_CURSOR = "urn:standards-lab:problem:unknown-cursor";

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

async function readBytes(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** The most bytes one creation or append carries, the uploads configuration's default. */
export const MAX_APPEND_SIZE = 4 * 1024 * 1024;

/** The detail of the 400 a completion answers when the whole file doesn't match the creation's
 * Repr-Digest, as go-web-sdk's upload handler words it. */
export const DIGEST_MISMATCH =
  "the whole file does not match the creation's Repr-Digest; the upload is failed";

/** The detail of the 404 a reference's read answers when the item is not placed in the context, the
 * items domain's. */
export const NOT_PLACED = "the item is not placed in the context";

/** The detail of the 409 a reference to a query context answers, the items domain's. */
export const QUERY_PLACE =
  "a query context's contents are what its filter selects; no item is placed in one";

const LIMIT = `max-append-size=${MAX_APPEND_SIZE}, max-age=86400`;

const MISMATCHING_OFFSET =
  "https://iana.org/assignments/http-problem-types#mismatching-upload-offset";

const INCONSISTENT_LENGTH =
  "https://iana.org/assignments/http-problem-types#inconsistent-upload-length";

const digestOf = (field: string | string[] | undefined): string | undefined => {
  const match = /(?:^|,)\s*sha-256=:([A-Za-z0-9+/]+=*):/.exec([field ?? []].flat().join(", "));
  return match ? Buffer.from(match[1], "base64").toString("hex") : undefined;
};

const ROUTES_BY_TYPE: Record<string, string> = { text: "text", audio: "audio", video: "video" };

interface Upload {
  length: number;
  type: string;
  name: string;
  digest: string;
  chunks: Buffer[];
  offset: number;
}

/** How a resumed answer goes, asked as each one starts: "fails", with ANSWER_ERROR, before the
 * decisions are kept, so that every call still waits; "hangs", there, until its client goes; the
 * calls it stops for next, once they are
 * kept, made in a turn of the main agent's; or undefined, to its end. */
export type Resuming = () => "fails" | "hangs" | readonly Pending[] | undefined;

/** How the fixture routes behave beyond their data: `appendDelay`, the milliseconds an append
 * waits after its content arrives before it commits, 0 by default; `answerHold`, which the
 * scripted answer waits on after its opening text, none by default; `resultHold`, which the
 * DELEGATING answer waits on after its sub-agent finishes, none by default; and `lexicalOnly`, the
 * reason every search answers that its semantic ranking didn't run, none by default, when each
 * search's semantic ranking ran; and `lexicalIn`, by context id, the reason a search of that
 * context answers in place of `lexicalOnly`'s; `contexts`, contexts added to the tree, none by
 * default; `rules`, by context id, the rules each context starts with, none by default; and
 * `busyRelay`, whether the event relay's scripted run goes on with BUSY's jobs (relay.ts), false
 * by default; `longIngest`, whether the ingesting items' runs take INGEST.long's replicas,
 * attempts, and reason (relay.ts), false by default; `ingestHold`, which each ingesting item's run
 * waits on once its last attempt has started, none by default; `retryHold`, which each ingest
 * retry waits on before it answers, none by default; `retryOutcome`, how each retry run ends,
 * completed by default; `retryFollows`, whether each retry run follows the item's job again, with
 * no queueing or start, as a retry of a running job does, false by default; `retryConflict`, the
 * ids of items whose retry the route refuses with the service's 409 whatever their state, as
 * though their ingest had moved on, none by default; `telling`, which answers the read of what
 * happened to an item's content in the fixture's place, by the item's id, unless it gives nothing,
 * so a case can hold or refuse one, or tell a record with gaps; `hearing`, asked by each events
 * read, which ends as the signal it gives aborts and is refused once it has, none by default;
 * `items`, items added to ITEMS,
 * none by default; `chats`, chats added to CHATS, none by default; `listing`, which answers a read
 * of every context's sessions in the fixture's place, by its query, unless it gives nothing, so a
 * case can hold or refuse one; `saying`, the same for a search of what was said; `counting`, asked
 * before the routes a context's delete counts and deletes by, none by default; `meeting`, asked
 * before the read, the rename, and the delete of a session, none by default; `sending`, what goes
 * wrong with each request that sends a message, nothing by default; `resuming`, how each resumed
 * answer goes other than to its end, none by default; and `deciding`, what goes wrong with each
 * request that decides, nothing by default, one dropped `after` being taken up, and its answer
 * going to its end with no client; and `filing`, asked before each request on any route, what goes
 * wrong with it, nothing by default, one dropped `after` having done its work. */
export interface FixtureOptions {
  sending?: Sending;
  resuming?: Resuming;
  deciding?: () => SendTrouble | undefined;
  chats?: readonly Chat[];
  listing?: (query: URLSearchParams) => Promise<Answer | undefined> | Answer | undefined;
  saying?: (query: URLSearchParams) => Promise<Answer | undefined> | Answer | undefined;
  appendDelay?: number;
  answerHold?: Promise<unknown>;
  resultHold?: Promise<unknown>;
  lexicalOnly?: SemanticReason;
  lexicalIn?: Readonly<Record<string, SemanticReason>>;
  contexts?: readonly Context[];
  rules?: Readonly<Record<string, readonly Rule[]>>;
  busyRelay?: boolean;
  longIngest?: boolean;
  ingestHold?: Promise<unknown>;
  retryHold?: Promise<unknown>;
  retryOutcome?: IngestOutcome;
  retryFollows?: boolean;
  retryConflict?: readonly string[];
  telling?: (item: string) => Promise<Answer | undefined> | Answer | undefined;
  hearing?: () => AbortSignal;
  items?: readonly Placed[];
  counting?: Counting;
  meeting?: Meeting;
  filing?: Filing;
}

/** Asked for each request, by its method, its route's path, that path's params, and the request
 * itself: what goes wrong with it, undefined when nothing does. */
export type Filing = (
  method: string,
  path: string,
  params: Record<string, string>,
  request: IncomingMessage,
) => SendTrouble | undefined;

/** What goes wrong with a request that sends a message: the route waits for `hold` first; then it
 * answers `refused` in place of its own; or it drops the connection with no answer, `before` it
 * makes the session or stores the message, or `after`, the message then queued with no answer
 * holding the session. */
export interface SendTrouble {
  hold?: Promise<unknown>;
  refused?: Answer;
  dropped?: "before" | "after";
}

/** Asked for each session's create, and each message with its text: what goes wrong with it,
 * undefined when nothing does. */
export type Sending = (request: "create" | "message", text: string) => SendTrouble | undefined;

const troubled = async (
  trouble: SendTrouble | undefined,
  request: IncomingMessage,
  store: () => void,
): Promise<Answer | undefined> => {
  await trouble?.hold;
  if (trouble?.refused) return trouble.refused;
  if (trouble?.dropped === undefined) return undefined;
  if (trouble.dropped === "after") store();
  request.socket.destroy();
  return { status: 204 };
};

/** What comes before a route that a context's delete goes through: a read of context `id`'s
 * children, of the chats in it and beneath it, or its delete. The route waits for it, and an answer
 * it gives stands in the route's place. */
export type Counting = (
  route: "children" | "chats" | "delete",
  id: string,
) => Answer | undefined | Promise<Answer | undefined>;

/** What comes before the read, the rename, or the delete of session `id`: the route waits for it,
 * and an answer it gives stands in the route's place. */
export type Meeting = (
  route: "read" | "rename" | "delete",
  id: string,
) => Answer | undefined | Promise<Answer | undefined>;

/** The detail of the 409 the delete of a session an answer holds answers, the chat domain's. */
export const SESSION_BUSY = "another answer holds the session";

const NAME_MAX = 200;

const oneLine = (text: string): string => text.trim().replace(/\s+/g, " ");

const OPENING_MAX = 80;

const openingOf = (text: string): string => {
  const line = [...oneLine(text)];
  if (line.length <= OPENING_MAX) return line.join("");
  return `${line
    .slice(0, OPENING_MAX - 1)
    .join("")
    .trimEnd()}…`;
};

async function* cutBy(
  signal: AbortSignal,
  events: AsyncIterable<Streamed>,
): AsyncGenerator<Streamed> {
  const cut = new Promise<undefined>((resolve) =>
    signal.addEventListener("abort", () => resolve(undefined)),
  );
  const from = events[Symbol.asyncIterator]();
  for (;;) {
    const next = await Promise.race([from.next(), cut]);
    if (!next || next.done) return;
    yield next.value;
  }
}

const RETRYABLE = new Set(["failed", "cancelled", "incomplete"]);

/** The items whose ingest a read of their events plays, by id, and how each run ends: the running
 * Word document's completes, and the pending Markdown notes' fails. */
export const INGESTING: Readonly<Record<string, IngestOutcome>> = {
  [ITEMS.opord.item.id]: "completed",
  [ITEMS.notes.item.id]: "failed",
};

/** The fixture API's routes over a copy of CONTEXTS and ITEMS of their own, which their writes
 * change, and uploads of their own. */
export function fixtureRoutes({
  appendDelay = 0,
  answerHold,
  resultHold,
  lexicalOnly,
  lexicalIn = {},
  contexts = [],
  rules: seeded = {},
  busyRelay = false,
  longIngest = false,
  ingestHold,
  retryHold,
  retryOutcome = "completed",
  retryFollows = false,
  retryConflict = [],
  telling,
  hearing,
  items: added = [],
  sending,
  resuming,
  deciding,
  chats: talked = [],
  listing,
  saying,
  counting,
  meeting,
  filing,
}: FixtureOptions = {}): Route[] {
  const byId = new Map<string, Context>(
    [...Object.values(CONTEXTS), ...contexts].map((c) => [c.id, structuredClone(c) as Context]),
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

  const pathOf = (id: string): Context[] | undefined => {
    const context = byId.get(id);
    return context && [context, ...ancestorsOf(context)].reverse();
  };

  const counted = async (
    route: Parameters<Counting>[0],
    id: string,
    answer: () => Answer | Promise<Answer>,
  ): Promise<Answer> => (await counting?.(route, id)) ?? answer();

  const taken = (parent: string, name: string, self?: string) =>
    childrenOf(parent).some((sibling) => sibling.name === name && sibling.id !== self);

  const placed: Placed[] = [...Object.values(ITEMS), ...added].map((entry) =>
    structuredClone(entry),
  );

  const retries = new Map<string, number>();
  const first = new Map(placed.map(({ item }) => [item.id, item.ingest]));

  const uploads = new Map<string, Upload>();

  const relay = new Relay(
    (id) => placed.find(({ item }) => item.id === id)?.item.sha256,
    busyRelay,
    longIngest,
    ingestHold,
  );

  const chats: Chat[] = [...Object.values(CHATS), ...talked].map((chat) => structuredClone(chat));

  const chatOf = (context: Context, id: string): Chat | undefined =>
    chats.find(({ session }) => session.id === id && session.context_id === context.id);

  const commit = (chat: Chat, items: Record<string, unknown>[], citations: unknown[] = []) => {
    const at = new Date().toISOString();
    chat.turns.push({ seq: chat.turns.length + 1, items, created_at: at, citations });
    chat.session.active_at = at;
  };

  const queues = new Map<string, Queued[]>();
  const holding = new Set<string>();
  const rules = new Map<string, Rule[]>(
    Object.entries(seeded).map(([id, list]) => [id, structuredClone([...list])]),
  );

  const ancestorsOf = (context: Context): Context[] => {
    const parent = context.parent_id === null ? undefined : byId.get(context.parent_id);
    return parent ? [parent, ...ancestorsOf(parent)] : [];
  };

  const effectOf = (context: Context, tool: string, args: Record<string, unknown>) => {
    const matching = [context, ...ancestorsOf(context)].map(({ id }) =>
      (rules.get(id) ?? []).filter(
        (rule) =>
          rule.tool === tool &&
          (rule.argument === undefined ||
            (rule.values ?? []).includes(String(args[rule.argument]))),
      ),
    );
    if (matching.flat().some(({ effect }) => effect === "deny")) return "deny";
    const nearest = matching.find((found) => found.length > 0);
    if (!nearest) return TOOLS.find(({ name }) => name === tool)?.default ?? "allow";
    const keyed = nearest.filter(({ argument }) => argument !== undefined);
    const deciding = keyed.length > 0 ? keyed : nearest;
    return deciding.some(({ effect }) => effect === "ask") ? "ask" : "allow";
  };

  const ruleRefusal = (body: Record<string, unknown>): string | undefined => {
    const { tool, argument, values, effect } = body;
    const refuse = (reason: string) =>
      `invalid chat request: rule (tool ${JSON.stringify(tool ?? "")}, argument ${JSON.stringify(
        argument ?? "",
      )}, effect ${JSON.stringify(effect ?? "")}): ${reason}`;
    const declared = TOOLS.find(({ name }) => name === tool);
    if (!declared) {
      const names = TOOLS.map(({ name }) => name).sort();
      return refuse(`unknown tool; the tools are ${names.join(", ")}`);
    }
    if (effect !== "allow" && effect !== "deny" && effect !== "ask") {
      return refuse("the effect must be allow, deny, or ask");
    }
    const given = Array.isArray(values) ? values : [];
    if (argument === undefined || argument === "") {
      return given.length > 0 ? refuse("values are given without an argument") : undefined;
    }
    if (argument !== declared.key) return refuse("the tool declares no such argument");
    if (given.length === 0) return refuse("an argument needs at least one value");
    return undefined;
  };

  const undecidedOf = (chat: Chat): Pending[] =>
    (chat.pending ?? []).filter(({ decision }) => decision === undefined);

  const queueOf = (chat: Chat): Queued[] => {
    const id = chat.session.id;
    const queue = queues.get(id) ?? [];
    queues.set(id, queue);
    return queue;
  };

  const queuedMessage = (text: string, interrupt: boolean): Queued => ({
    id: crypto.randomUUID(),
    text,
    interrupt,
    queued_at: new Date().toISOString(),
  });

  const disconnected = (request: IncomingMessage): { gone: Promise<true>; stop(): void } => {
    let mark = () => {};
    const gone = new Promise<true>((resolve) => {
      mark = () => resolve(true);
    });
    request.socket.once("close", mark);
    return { gone, stop: () => request.socket.off("close", mark) };
  };

  const forMain = (chat: Chat, queue: readonly Queued[]): Queued[] =>
    queue.filter(
      ({ to }) => !chat.children?.some(({ id, status }) => id === to && status === "running"),
    );

  const mainQueued = (chat: Chat, queue: Queued[]): Queued[] => {
    const taking = forMain(chat, queue);
    for (const message of taking) queue.splice(queue.indexOf(message), 1);
    return taking;
  };

  async function* delegating(
    chat: Chat,
    takenMessages: () => Record<string, unknown>[],
    gone: Promise<true>,
  ): AsyncGenerator<Streamed, boolean> {
    const agent = DELEGATE.id;
    const start = {
      call_id: DELEGATE.call_id,
      name: "start_subagent",
      arguments: JSON.stringify({
        target: DELEGATE.target,
        instruction: DELEGATE.instruction,
        name: DELEGATE.name,
      }),
    };
    const startOutput = JSON.stringify({
      subagent_id: agent,
      target: DELEGATE.target,
      name: DELEGATE.name,
      status: "running",
    });
    yield { event: "text_delta", data: { delta: DELEGATING.opening } };
    yield { event: "tool_call", data: start };
    const child: Child = {
      id: agent,
      call_id: DELEGATE.call_id,
      turn: chat.turns.length + 1,
      target: DELEGATE.target,
      name: DELEGATE.name,
      status: "running",
      item_id: null,
      started_at: new Date().toISOString(),
      ended_at: null,
    };
    chat.children = [...(chat.children ?? []), child];
    const transcript: Turn[] = [];
    chat.transcripts = { ...chat.transcripts, [agent]: transcript };
    const childCommit = (items: Record<string, unknown>[], citations: unknown[] = []) =>
      transcript.push({
        seq: transcript.length + 1,
        items,
        created_at: new Date().toISOString(),
        citations,
      });
    yield {
      event: "subagent_started",
      data: { agent, call_id: DELEGATE.call_id, target: DELEGATE.target, name: DELEGATE.name },
    };
    yield {
      event: "tool_result",
      data: { call_id: start.call_id, name: start.name, output: startOutput },
    };
    const { search } = DELEGATING;
    yield { event: "tool_call", data: { ...search, agent } };
    yield {
      event: "tool_result",
      data: { call_id: search.call_id, name: search.name, output: DELEGATING.searched, agent },
    };
    childCommit([
      userMessage(DELEGATE.instruction),
      functionCall(search.call_id, search.name, search.arguments),
      functionOutput(search.call_id, DELEGATING.searched),
    ]);
    yield { event: "turn_committed", data: { call: 1, citations: [], agent } };
    commit(chat, [
      ...takenMessages(),
      assistantMessage(DELEGATING.opening),
      functionCall(start.call_id, start.name, start.arguments),
      functionOutput(start.call_id, startOutput),
    ]);
    yield { event: "turn_committed", data: { call: 1, citations: [] } };
    if (await Promise.race([Promise.resolve(answerHold).then(() => false), gone])) return false;
    const queue = queueOf(chat);
    const toAgent = queue.filter(({ to }) => to === agent);
    for (const message of toAgent) {
      queue.splice(queue.indexOf(message), 1);
      yield { event: "message_started", data: { id: message.id, text: message.text, agent } };
    }
    yield { event: "text_delta", data: { delta: DELEGATING.brief, agent } };
    childCommit(
      [...toAgent.map(({ text }) => userMessage(text)), assistantMessage(DELEGATING.brief)],
      DELEGATE_CITATIONS,
    );
    yield { event: "turn_committed", data: { call: 2, citations: DELEGATE_CITATIONS, agent } };
    child.status = "finished";
    child.item_id = DELEGATING.item_id;
    child.ended_at = new Date().toISOString();
    yield {
      event: "subagent_finished",
      data: { agent, status: "finished", item_id: DELEGATING.item_id },
    };
    if (await Promise.race([Promise.resolve(resultHold).then(() => false), gone])) return false;
    yield { event: "text_delta", data: { delta: DELEGATING.closing } };
    commit(chat, [
      subagentResult(DELEGATE, {
        status: "finished",
        item_id: DELEGATING.item_id,
        content: DELEGATING.brief,
      }),
      assistantMessage(DELEGATING.closing),
    ]);
    yield { event: "turn_committed", data: { call: 2, citations: [] } };
    yield { event: "done", data: {} };
    return true;
  }

  async function* answer(
    chat: Chat,
    own: Queued,
    gone: Promise<true>,
    stop: () => void,
  ): AsyncGenerator<Streamed> {
    const queue = queueOf(chat);
    const taken: Queued[] = [];
    const started = (message: Queued): Streamed => {
      taken.push(message);
      return { event: "message_started", data: { id: message.id, text: message.text } };
    };
    const redirected = (message: Queued): Streamed[] => {
      const child = chat.children?.find(({ id }) => id === message.to);
      return child && ENDED.has(child.status)
        ? [{ event: "message_redirected", data: { agent: child.id, status: child.status } }]
        : [];
    };
    const takenMessages = () => taken.splice(0).map(({ text }) => userMessage(text));
    let settled = false;
    try {
      for (const message of [...mainQueued(chat, queue), own]) {
        yield* redirected(message);
        yield started(message);
      }
      if (own.text === FAILING_MESSAGE) {
        yield { event: "text_delta", data: { delta: FAILING_TEXT } };
        yield { event: "error", data: ANSWER_ERROR };
        return;
      }
      if (own.text === ASKING_MESSAGE) {
        const { survey } = ASKING_AGENTS;
        const [main, sub] = ASKING.asked;
        yield { event: "text_delta", data: { delta: ASKING.text } };
        yield { event: "tool_call", data: ASKING.start };
        const at = new Date().toISOString();
        yield {
          event: "subagent_started",
          data: {
            agent: survey.id,
            call_id: survey.call_id,
            target: survey.target,
            name: survey.name,
          },
        };
        chat.children = [
          ...(chat.children ?? []),
          {
            id: survey.id,
            call_id: survey.call_id,
            turn: chat.turns.length + 1,
            target: survey.target,
            name: survey.name,
            status: "running",
            item_id: null,
            started_at: at,
            ended_at: null,
          },
        ];
        yield {
          event: "tool_call",
          data: { agent: survey.id, call_id: "call-y", name: sub.name, arguments: sub.arguments },
        };
        yield {
          event: "subagent_paused",
          data: { agent: survey.id, interactions: [sub] },
        };
        chat.children = chat.children.map((child) =>
          child.id === survey.id ? { ...child, status: "paused" as const } : child,
        );
        if (await Promise.race([Promise.resolve(answerHold).then(() => false), gone])) return;
        yield {
          event: "tool_call",
          data: { call_id: main.call_id, name: main.name, arguments: main.arguments },
        };
        const items: Record<string, unknown>[] = [
          ...takenMessages(),
          assistantMessage(ASKING.text),
          functionCall(ASKING.start.call_id, ASKING.start.name, ASKING.start.arguments),
          functionCall(main.call_id, main.name, main.arguments),
        ];
        const home = byId.get(chat.session.context_id);
        const effect = home
          ? effectOf(home, main.name, JSON.parse(main.arguments) as Record<string, unknown>)
          : "ask";
        let asked = ASKING.asked;
        if (effect !== "ask") {
          const { signal } = ASKING_AGENTS;
          let output = policyDenied(main.name);
          if (effect === "allow") {
            yield {
              event: "subagent_started",
              data: {
                agent: signal.id,
                call_id: signal.call_id,
                target: signal.target,
                name: signal.name,
              },
            };
            chat.children = [
              ...(chat.children ?? []),
              {
                id: signal.id,
                call_id: signal.call_id,
                turn: chat.turns.length + 1,
                target: signal.target,
                name: signal.name,
                status: "running",
                item_id: null,
                started_at: new Date().toISOString(),
                ended_at: null,
              },
            ];
            output = JSON.stringify({
              subagent_id: signal.id,
              target: signal.target,
              name: signal.name,
              status: "running",
            });
          }
          yield {
            event: "tool_result",
            data: { call_id: main.call_id, name: main.name, output },
          };
          if (effect === "allow") {
            for (const child of chat.children ?? []) {
              if (child.id !== signal.id) continue;
              child.status = "finished";
              child.ended_at = new Date().toISOString();
            }
            yield {
              event: "subagent_finished",
              data: { agent: signal.id, status: "finished", item_id: null },
            };
          }
          items.push(functionOutput(main.call_id, output));
          asked = [sub];
        }
        commit(chat, items);
        yield { event: "turn_committed", data: { call: 1, citations: [] } };
        chat.pending = asked.map((call) => ({ ...call }));
        settled = true;
        yield { event: "interaction_required", data: { interactions: asked } };
        return;
      }
      if (own.text === DELEGATING_MESSAGE) {
        settled = yield* delegating(chat, takenMessages, gone);
        return;
      }
      for (const delta of ANSWER.opening) yield { event: "text_delta", data: { delta } };
      yield { event: "text_delta", data: { delta: ANSWER.subagent, agent: SESSIONS.subagent } };
      if (await Promise.race([Promise.resolve(answerHold).then(() => false), gone])) return;
      yield { event: "tool_call", data: ANSWER.call };
      yield {
        event: "tool_result",
        data: { call_id: ANSWER.call.call_id, name: ANSWER.call.name, output: ANSWER.output },
      };
      commit(chat, [
        ...takenMessages(),
        assistantMessage(ANSWER.opening.join("")),
        functionCall(ANSWER.call.call_id, ANSWER.call.name, ANSWER.call.arguments),
        functionOutput(ANSWER.call.call_id, ANSWER.output),
      ]);
      yield { event: "turn_committed", data: { call: 1, citations: [] } };
      const interrupting = forMain(chat, queue).filter(({ interrupt }) => interrupt);
      for (const message of interrupting) {
        queue.splice(queue.indexOf(message), 1);
        yield started(message);
      }
      for (const delta of ANSWER.closing) yield { event: "text_delta", data: { delta } };
      commit(
        chat,
        [...takenMessages(), assistantMessage(ANSWER.closing.join(""))],
        ANSWER_CITATIONS,
      );
      yield { event: "turn_committed", data: { call: 2, citations: ANSWER_CITATIONS } };
      while (forMain(chat, queue).length > 0) {
        for (const message of mainQueued(chat, queue)) {
          yield* redirected(message);
          yield started(message);
        }
        yield { event: "text_delta", data: { delta: QUEUED_ANSWER } };
        commit(chat, [...takenMessages(), assistantMessage(QUEUED_ANSWER)]);
        yield { event: "turn_committed", data: { call: 1, citations: [] } };
      }
      settled = true;
      yield { event: "done", data: {} };
    } finally {
      if (!settled) queue.unshift(...taken);
      holding.delete(chat.session.id);
      stop();
    }
  }

  async function* resume(
    chat: Chat,
    decisions: Decided[],
    gone?: Promise<true>,
  ): AsyncGenerator<Streamed> {
    try {
      const going = resuming?.();
      if (going === "hangs") {
        await gone;
        return;
      }
      if (going === "fails") {
        yield { event: "error", data: ANSWER_ERROR };
        return;
      }
      const decidedOn = new Map(decisions.map((decided) => [decided.id, decided]));
      const pending = chat.pending ?? [];
      const outputOf = (call: Pending, { decision }: Decided) => {
        if (decision === "approve") return APPROVED_OUTPUT;
        const notes = pending
          .filter(({ agent, call_id }) => agent === call.agent && call_id === call.call_id)
          .flatMap(({ id }) => decidedOn.get(id)?.note || []);
        return deniedOutput(notes.length === 0 ? undefined : [...new Set(notes)].join("\n"));
      };
      const mains = pending.filter(({ agent }) => agent === null);
      const outputs = mains.flatMap((call) => {
        const decided = decidedOn.get(call.id);
        const { call_id, name } = call;
        return decided ? [{ call_id, name, output: outputOf(call, decided) }] : [];
      });
      for (const data of outputs) yield { event: "tool_result", data };
      commit(
        chat,
        outputs.map(({ call_id, output }) => functionOutput(call_id, output)),
      );
      chat.pending = [];
      yield { event: "turn_committed", data: { call: 0, citations: [] } };
      if (going !== undefined) {
        commit(
          chat,
          going.map((call) => functionCall(call.call_id, call.name, call.arguments)),
        );
        yield { event: "turn_committed", data: { call: 1, citations: [] } };
        chat.pending = going.map((call) => ({ ...call }));
        yield { event: "interaction_required", data: { interactions: chat.pending } };
        return;
      }
      const paused = (chat.children ?? []).filter(({ status }) => status === "paused");
      const results: { call_id: string; name: string; output: string }[] = [];
      for (const child of paused) {
        yield {
          event: "subagent_started",
          data: { agent: child.id, call_id: child.call_id, target: child.target, name: child.name },
        };
        for (const call of pending.filter(({ agent }) => agent === child.id)) {
          const decided = decidedOn.get(call.id);
          const output = decided ? outputOf(call, decided) : APPROVED_OUTPUT;
          yield {
            event: "tool_result",
            data: {
              agent: child.id,
              call_id: ownCallId(call, chat),
              name: call.name,
              output,
            },
          };
        }
        child.status = "finished";
        child.ended_at = new Date().toISOString();
        yield {
          event: "subagent_finished",
          data: { agent: child.id, status: "finished", item_id: null },
        };
        results.push({
          call_id: child.call_id,
          name: "start_subagent",
          output: JSON.stringify({ subagent_id: child.id, status: "finished" }),
        });
      }
      for (const data of results) yield { event: "tool_result", data };
      yield { event: "text_delta", data: { delta: ASKING.closing } };
      commit(chat, [
        ...results.map(({ call_id, output }) => functionOutput(call_id, output)),
        assistantMessage(ASKING.closing),
      ]);
      yield { event: "turn_committed", data: { call: 1, citations: [] } };
      for (const { id, text } of mainQueued(chat, queueOf(chat))) {
        yield { event: "message_started", data: { id, text } };
        yield { event: "text_delta", data: { delta: QUEUED_ANSWER } };
        commit(chat, [userMessage(text), assistantMessage(QUEUED_ANSWER)]);
        yield { event: "turn_committed", data: { call: 1, citations: [] } };
      }
      yield { event: "done", data: {} };
    } finally {
      holding.delete(chat.session.id);
    }
  }

  const ruleOf = (context: string, call: Pending): Rule => {
    const target = (JSON.parse(call.arguments) as { target?: unknown }).target;
    const keyed = call.name === "start_subagent" && typeof target === "string";
    return {
      id: crypto.randomUUID(),
      context_id: context,
      tool: call.name,
      ...(keyed && { argument: "target", values: [target] }),
      effect: "allow",
      created_at: new Date().toISOString(),
    };
  };

  const read = ({ item, contexts }: Placed) => ({ ...item, contexts: [...contexts] });

  const saveAnswer = (chat: Chat, seq: number, name: string): Placed | number | string => {
    const at = chat.turns.findIndex((turn) => turn.seq === seq);
    if (at === -1) return 404;
    const turn = chat.turns[at];
    const text = answerText(turn.items);
    if (text === "") return `invalid answer save: turn ${seq} has no answer text`;
    const plain = chat.turns.findLastIndex(
      (earlier, index) => index < at && !earlier.items.some(({ type }) => type === "function_call"),
    );
    const messages = chat.turns
      .slice(plain + 1, at + 1)
      .flatMap(({ items }) => items)
      .flatMap((entry) =>
        entry.type === "message" && entry.role === "user" ? [messageText(entry, "input_text")] : [],
      );
    const content = Buffer.from(text);
    const context = byId.get(chat.session.context_id);
    const entry: Placed = {
      item: {
        id: crypto.randomUUID(),
        type: "analysis",
        name: name === "" ? `answer-${seq}.md` : name,
        media_type: "text/markdown; charset=utf-8",
        sha256: sha256(content),
        size: content.length,
        route: "text",
        kind: null,
        duration: null,
        created_at: new Date().toISOString(),
        ingest: "pending",
      },
      contexts: context?.kind === "explicit" ? [context.id] : [],
      content,
      origin: {
        context_id: chat.session.context_id,
        session_id: chat.session.id,
        turn_seq: seq,
        ...AGENT,
        messages,
        citations: turn.citations as Citation[],
      },
    };
    placed.push(entry);
    return entry;
  };

  const covered = (context: Context) => {
    const subtree = [context, ...descendantsOf(context.id)];
    const explicit = new Set(subtree.filter((c) => c.kind === "explicit").map(({ id }) => id));
    const filters = subtree.flatMap(({ filter }) => (filter ? [filter] : []));
    return placed
      .filter(
        ({ item, contexts }) =>
          contexts.some((id) => explicit.has(id)) || filters.some((f) => selects(f, item)),
      )
      .map(read);
  };

  const routes: Route[] = [
    {
      method: "GET",
      path: "events",
      answer: (_params, request) => {
        const query = new URL(request.url ?? "/", "http://host").searchParams;
        const starts = query.getAll("start");
        const items = query.getAll("item");
        if (starts.length > 1 || (starts.length === 1 && starts[0] !== "end")) {
          return problem(400, `start: must be "end", not ${JSON.stringify(starts)}`);
        }
        if (items.length > 1 || (items.length === 1 && !UUID.test(items[0]))) {
          return problem(400, `item: must be one UUID, not ${JSON.stringify(items)}`);
        }
        const [item] = items;
        if (item !== undefined && relay.contentOf(item) === undefined) return problem(404);
        const ingesting = placed.find((entry) => entry.item.id === item)?.item;
        const outcome = item === undefined ? undefined : INGESTING[item];
        if (ingesting && outcome) {
          const { ingest, ...created } = ingesting;
          relay.ingest(created, ingest === "running", outcome, (state) => {
            ingesting.ingest = state as Item["ingest"];
          });
        }
        const cursor = request.headers["last-event-id"];
        let from = 0;
        if (typeof cursor === "string" && cursor !== "") {
          if (!/^\d+$/.test(cursor) || Number(cursor) > relay.size) {
            return problem(400, `cursor ${JSON.stringify(cursor)}: unknown`, {
              type: UNKNOWN_CURSOR,
            });
          }
          from = Number(cursor);
        } else if (starts[0] === "end") {
          from = relay.size;
          relay.run();
        }
        const events = relay.read(from, request, item, query.getAll("type"));
        const heard = hearing?.();
        if (heard?.aborted) return problem(503, "the relay is down");
        return { status: 200, events: heard ? cutBy(heard, events) : events };
      },
    },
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
        counted("children", id, () =>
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
        ),
    },
    {
      method: "GET",
      path: "contexts/:id/items",
      answer: ({ id }, request) => {
        const query = new URL(request.url ?? "/", "http://host").searchParams;
        for (const name of ["sort", "filter"]) {
          if (query.has(name)) {
            return problem(
              400,
              "invalid item request: a context's items are read in creation order and take no sort or filter",
            );
          }
        }
        const number = (name: string, max: number): number | string | undefined => {
          const value = query.get(name);
          if (value === null || value === "") return undefined;
          const n = /^\d+$/.test(value) ? Number(value) : NaN;
          return n >= 1 && n <= max
            ? n
            : `query ${name}=${JSON.stringify(value)}: must be an integer from 1 to ${max}`;
        };
        const page = number("page", Number.MAX_SAFE_INTEGER);
        const size = number("size", ITEMS_MAX);
        if (typeof page === "string") return problem(400, page);
        if (typeof size === "string") return problem(400, size);
        const cursor = query.get("cursor") || null;
        if (cursor !== null && page !== undefined) {
          return problem(
            400,
            `query cursor=${JSON.stringify(cursor)}: cannot be combined with page`,
          );
        }
        return found(id, (context) => {
          const all = covered(context);
          const per = size ?? ITEMS_PAGE;
          let from = ((page ?? 1) - 1) * per;
          if (cursor !== null) {
            const after = /^after:(.+)$/s.exec(cursor)?.[1];
            const at = all.findIndex((entry) => entry.id === after);
            if (at === -1) return problem(400, "cursor: not one the read issued");
            from = at + 1;
          }
          const items = all.slice(from, from + per);
          const more = from + per < all.length;
          return {
            status: 200,
            body: {
              items,
              ...(cursor === null && { page: page ?? 1 }),
              size: per,
              ...((items.length > 0 || (cursor === null && (page ?? 1) === 1)) && {
                total: all.length,
              }),
              more,
              ...(more && { next: `after:${items.at(-1)?.id}` }),
            },
          };
        });
      },
    },
    {
      method: "GET",
      path: "contexts/:id/search",
      answer: ({ id }, request) => {
        const query = new URL(request.url ?? "/", "http://host").searchParams;
        const refused = (param: string, value: string, reason: string) =>
          problem(400, `query ${param}=${JSON.stringify(value)}: ${reason}`);
        for (const name of ["page", "cursor", "sort"]) {
          if (query.has(name)) {
            return refused(
              name,
              query.get(name) ?? "",
              "a search returns one ranked list and takes no page, cursor, or sort",
            );
          }
        }
        const sizeValue = query.get("size");
        const size = sizeValue === null ? SEARCH_DEFAULT_SIZE : Number(sizeValue);
        if (!Number.isInteger(size) || size < 1 || size > SEARCH_MAX_SIZE) {
          return refused(
            "size",
            sizeValue ?? "",
            `must be an integer from 1 to ${SEARCH_MAX_SIZE}`,
          );
        }
        const texts = query.getAll("q");
        if (texts.length > 1) {
          return refused("q", texts.join(","), "takes one value and no operator");
        }
        const q = texts[0] ?? "";
        const filters: SearchFilter[] = [];
        for (const [name, value] of query) {
          if (name === "q" || name === "size") continue;
          const parts = /^([^[\]]+)\[([^[\]]*)\]$/.exec(name);
          if (!parts || parts[2] === "") {
            return refused(
              parts?.[1] ?? name,
              value,
              "a filter names its operator, as field[op]=value",
            );
          }
          const [, field, op] = parts;
          const listed = op === "in" ? value.split(",") : [value];
          const known = filters.find((f) => f.field === field && f.op === op);
          if (known) known.values.push(...listed);
          else filters.push({ field, op, values: listed });
        }
        for (const filter of filters) {
          if (!["in", "null", "notnull"].includes(filter.op) && filter.values.length !== 1) {
            return refused(
              `${filter.field}[${filter.op}]`,
              filter.values.join(","),
              `operator ${JSON.stringify(filter.op)} takes one value`,
            );
          }
        }
        if (q.trim() === "") return refused("q", q, "a search requires a non-empty query");
        const error = filters.map(searchFilterError).find((e) => e !== undefined);
        if (error) return problem(400, error);
        const lexical = Object.hasOwn(lexicalIn, id) ? lexicalIn[id] : lexicalOnly;
        return found(id, (context) => {
          const inScope = new Map(covered(context).map((entry) => [entry.id, entry]));
          const itemFilters = filters.filter(({ field }) => field !== SOURCE_FIELD);
          const sources = filters
            .filter(({ field }) => field === SOURCE_FIELD)
            .map(
              ({ op, values }) =>
                (kind: string) =>
                  op === "ne" ? kind !== values[0] : values.includes(kind),
            );
          const words = q
            .toLowerCase()
            .split(/\s+/)
            .filter((word) => word !== "");
          const hits = SEARCH_TEXTS.filter(({ text }) =>
            words.every((word) => text.toLowerCase().includes(word)),
          )
            .map(({ text, occurs }) => ({
              text,
              occurrences: occurs.filter(({ item, source }) => {
                const entry = inScope.get(item);
                return (
                  entry !== undefined &&
                  itemFilters.every((filter) => searchSelects(filter, entry)) &&
                  sources.every((allows) => allows(source))
                );
              }),
            }))
            .filter(({ occurrences }) => occurrences.length > 0)
            .slice(0, size)
            .map(({ text, occurrences }, rank) => ({
              text_sha256: sha256(Buffer.from(text)),
              text,
              score: (lexical ? 1 : 2) / (61 + rank),
              ranks: { lexical: rank + 1, semantic: lexical ? null : rank + 1 },
              occurrences: occurrences.map(({ item, source, index }) => ({
                item_id: item,
                source,
                chunk: chunk(`${item} ${source}`, index),
                span: { start: index * 512, end: index * 512 + Buffer.byteLength(text) },
              })),
            }));
          return {
            status: 200,
            body: {
              hits,
              semantic: lexical ? { ran: false, reason: lexical } : { ran: true },
            },
          };
        });
      },
    },
    {
      method: "GET",
      path: "items",
      answer: (_params, request) => {
        const query = new URL(request.url ?? "/", "http://host").searchParams;
        const sha256 = query.get("sha256");
        if (sha256 !== null && !/^[0-9a-f]{64}$/.test(sha256)) {
          return problem(400, "invalid item request: sha256 must be 64 lowercase hex digits");
        }
        const size = Number(query.get("size") ?? ITEMS_PAGE);
        if (!Number.isInteger(size) || size < 1 || size > ITEMS_MAX) {
          return problem(400, `query size=${JSON.stringify(query.get("size"))}: out of range`);
        }
        const own = placed.filter(({ item }) => sha256 === null || item.sha256 === sha256);
        const relayed = sha256 === null ? [] : relay.itemsOver(sha256);
        const all = [
          ...own.map(read),
          ...relayed
            .filter(({ id }) => !own.some(({ item }) => item.id === id))
            .map((item) => ({
              ...item,
              created_at: RELAY_CREATED,
              contexts: [],
              ingest: "completed",
            })),
        ];
        const cursor = query.get("cursor");
        const from = cursor === null ? 0 : all.findIndex(({ id }) => `after:${id}` === cursor) + 1;
        if (cursor !== null && from === 0) return problem(400, "cursor: not one the read issued");
        const items = all.slice(from, from + size);
        const more = from + size < all.length;
        return {
          status: 200,
          body: {
            items,
            ...(cursor === null && { page: 1, total: all.length }),
            size,
            more,
            ...(more && { next: `after:${items.at(-1)?.id}` }),
          },
        };
      },
    },
    {
      method: "GET",
      path: "items/:id",
      answer: ({ id }) => {
        const entry = placed.find((entry) => entry.item.id === id);
        if (!entry) return problem(404);
        return {
          status: 200,
          body: { ...read(entry), ...(entry.origin && { origin: entry.origin }) },
        };
      },
    },
    {
      method: "DELETE",
      path: "items/:id",
      answer: ({ id }) => {
        const at = placed.findIndex((entry) => entry.item.id === id);
        if (at === -1) return problem(404, "the item does not exist");
        placed.splice(at, 1);
        relay.deleted(id);
        return { status: 204 };
      },
    },
    {
      method: "GET",
      path: "items/:id/ingest",
      answer: async ({ id }) => {
        const told = await telling?.(id);
        if (told) return told;
        const item = placed.find((entry) => entry.item.id === id)?.item;
        if (!item) return problem(404, "the item does not exist");
        const began = first.get(id) ?? "pending";
        return { status: 200, body: storyOf(item, began, relay.opened, relay.over(item.sha256)) };
      },
    },
    {
      method: "POST",
      path: "items/:id/ingest/retry",
      answer: async ({ id }) => {
        const entry = placed.find((entry) => entry.item.id === id);
        if (!entry) return problem(404, "the item does not exist");
        await retryHold;
        const { item } = entry;
        if (!RETRYABLE.has(item.ingest) || retryConflict.includes(id)) {
          return problem(409, "only a failed, cancelled, or incomplete ingest is retried");
        }
        const n = (retries.get(id) ?? 0) + 1;
        retries.set(id, n);
        item.ingest = "pending";
        const { type, name, media_type, sha256, size, route, kind, duration } = item;
        const created = { id, type, name, media_type, sha256, size, route, kind, duration };
        const data = relay.retry(
          created,
          n,
          retryOutcome,
          (state) => {
            item.ingest = state as Item["ingest"];
          },
          retryFollows,
        );
        return { status: 202, body: data };
      },
    },
    {
      method: "GET",
      path: "items/:id/content",
      answer: ({ id }, request) => {
        const entry = placed.find((entry) => entry.item.id === id);
        if (!entry) return problem(404);
        const { item, content } = entry;
        const etag = `"${item.sha256}"`;
        const headers = {
          etag,
          "cache-control": "private, no-cache",
          "x-content-type-options": "nosniff",
        };
        if (request.headers["if-none-match"] === etag) return { status: 304, headers };
        return {
          status: 200,
          bytes: content,
          headers: {
            ...headers,
            "content-type": item.media_type,
            "content-length": String(content.length),
            "content-disposition": `attachment; filename="${item.name.replace(/["\\]/g, "\\$&")}"`,
          },
        };
      },
    },
    {
      method: "GET",
      path: "contexts/:id/items/:item",
      answer: ({ id, item }) =>
        found(id, (context) =>
          placed.some((entry) => entry.item.id === item && entry.contexts.includes(context.id))
            ? { status: 204 }
            : problem(404, NOT_PLACED),
        ),
    },
    {
      method: "PUT",
      path: "contexts/:id/items/:item",
      answer: ({ id, item }) =>
        found(id, (context) => {
          const entry = placed.find((entry) => entry.item.id === item);
          if (!entry) return problem(404);
          if (context.kind === "query") return problem(409, QUERY_PLACE);
          if (!entry.contexts.includes(context.id)) entry.contexts.push(context.id);
          return { status: 204 };
        }),
    },
    {
      method: "GET",
      path: "sessions",
      answer: async (_, request) => {
        const query = new URL(request.url ?? "/", "http://host").searchParams;
        return counted(
          "chats",
          query.get("context") ?? "",
          async () => (await listing?.(query)) ?? allSessions(query, chats, pathOf),
        );
      },
    },
    {
      method: "GET",
      path: "sessions/said",
      answer: async (_, request) => {
        const query = new URL(request.url ?? "/", "http://host").searchParams;
        return (await saying?.(query)) ?? saidTurns(query, chats, pathOf);
      },
    },
    {
      method: "GET",
      path: "contexts/:id/sessions",
      answer: ({ id }, request) =>
        found(id, (context) => {
          const query = new URL(request.url ?? "/", "http://host").searchParams;
          for (const name of ["sort", "filter"]) {
            if (query.has(name)) {
              return problem(400, "invalid session request: sessions take no sort or filter");
            }
          }
          const value = query.get("size");
          const size = value === null || value === "" ? SESSIONS_PAGE : Number(value);
          if (!Number.isSafeInteger(size) || size < 1 || size > ITEMS_MAX) {
            return problem(
              400,
              `query size=${JSON.stringify(value)}: must be an integer from 1 to ${ITEMS_MAX}`,
            );
          }
          const all = chats
            .filter(({ session }) => session.context_id === context.id)
            .map(({ session }) => session)
            .sort((a, b) =>
              a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0,
            );
          const cursor = query.get("cursor") || null;
          let from = 0;
          if (cursor !== null) {
            const after = /^after:(.+)$/s.exec(cursor)?.[1];
            const at = all.findIndex((session) => session.id === after);
            if (at === -1) return problem(400, "cursor: not one the read issued");
            from = at + 1;
          }
          const items = all.slice(from, from + size);
          const more = from + size < all.length;
          return {
            status: 200,
            body: {
              items,
              size,
              more,
              ...(cursor === null && { page: 1, total: all.length }),
              ...(more && { next: `after:${items.at(-1)?.id}` }),
            },
          };
        }),
    },
    {
      method: "POST",
      path: "contexts/:id/sessions",
      answer: ({ id }, request) =>
        found(id, async (context) => {
          const at = new Date().toISOString();
          const created = session(crypto.randomUUID(), context, at);
          const make = () => void chats.push({ session: created, turns: [] });
          const trouble = await troubled(sending?.("create", ""), request, make);
          if (trouble) return trouble;
          make();
          const path = new URL(request.url ?? "/", "http://host").pathname;
          return { status: 201, body: created, headers: { location: `${path}/${created.id}` } };
        }),
    },
    {
      method: "GET",
      path: "contexts/:id/sessions/:session",
      answer: async ({ id, session: sessionId }) =>
        (await meeting?.("read", sessionId)) ??
        found(id, (context) => {
          const chat = chatOf(context, sessionId);
          if (!chat) return problem(404);
          return {
            status: 200,
            body: {
              ...chat.session,
              turns: chat.turns,
              queued: queueOf(chat).map(unaddressed),
              pending: chat.pending ?? [],
              children: chat.children ?? [],
            },
          };
        }),
    },
    {
      method: "GET",
      path: "contexts/:id/sessions/:session/children/:child",
      answer: ({ id, session: sessionId, child: childId }) =>
        found(id, (context) => {
          const chat = chatOf(context, sessionId);
          const child = chat?.children?.find(({ id: held }) => held === childId);
          if (!chat || !child) return problem(404);
          return { status: 200, body: { ...child, turns: chat.transcripts?.[child.id] ?? [] } };
        }),
    },
    {
      method: "PUT",
      path: "contexts/:id/sessions/:session",
      answer: async ({ id, session: sessionId }, request) => {
        const body = await readJSON(request);
        if (!body) return malformed;
        const stood = await meeting?.("rename", sessionId);
        if (stood) return stood;
        const name = oneLine(String(body.name ?? ""));
        const { length } = [...name];
        if (length === 0) return problem(400, "invalid chat request: name must not be blank");
        if (length > NAME_MAX) {
          return problem(400, `invalid chat request: name must be at most ${NAME_MAX} characters`);
        }
        return found(id, (context) => {
          const chat = chatOf(context, sessionId);
          if (!chat) return problem(404);
          chat.session.name = name;
          return { status: 200, body: chat.session };
        });
      },
    },
    {
      method: "DELETE",
      path: "contexts/:id/sessions/:session",
      answer: async ({ id, session: sessionId }) => {
        const stood = await meeting?.("delete", sessionId);
        if (stood) return stood;
        return found(id, (context) => {
          const chat = chatOf(context, sessionId);
          if (!chat) return problem(404);
          if (holding.has(sessionId)) return problem(409, SESSION_BUSY);
          chats.splice(chats.indexOf(chat), 1);
          return { status: 204 };
        });
      },
    },
    {
      method: "POST",
      path: "contexts/:id/sessions/:session/analyses",
      answer: async ({ id, session: sessionId }, request) => {
        const body = await readJSON(request);
        if (!body) return malformed;
        const { seq, name = "" } = body;
        if (!Number.isSafeInteger(seq) || (seq as number) < 1) {
          return problem(400, "invalid answer save: seq must be at least 1");
        }
        if (typeof name !== "string") {
          return problem(400, "invalid answer save: name must be a string");
        }
        return found(id, (context) => {
          const chat = chatOf(context, sessionId);
          if (!chat) return problem(404);
          const saved = saveAnswer(chat, seq as number, name);
          if (typeof saved === "number") return problem(saved);
          if (typeof saved === "string") return problem(400, saved);
          return {
            status: 201,
            body: read(saved),
            headers: { location: `${API}items/${saved.item.id}` },
          };
        });
      },
    },
    {
      method: "POST",
      path: "contexts/:id/sessions/:session/messages",
      answer: async ({ id, session: sessionId }, request) => {
        const body = await readJSON(request);
        if (!body) return malformed;
        if (typeof body.text !== "string" || body.text.trim() === "") {
          return problem(400, "invalid message: text must not be empty");
        }
        if (body.to !== undefined && typeof body.to !== "string") {
          return problem(400, "invalid message: to must be a sub-agent's id");
        }
        const said = body.text;
        const message = queuedMessage(said, body.interrupt === true);
        return found(id, async (context) => {
          const chat = chatOf(context, sessionId);
          if (!chat) return problem(404);
          if (body.to !== undefined) {
            if (!chat.children?.some(({ id: child }) => child === body.to)) return problem(404);
            message.to = body.to as string;
          }
          const receive = () => {
            message.queued_at = new Date().toISOString();
            chat.session.active_at = message.queued_at;
            if (message.to === undefined) chat.session.name ??= openingOf(said);
          };
          const trouble = await troubled(sending?.("message", said), request, () => {
            receive();
            queueOf(chat).push(message);
          });
          if (trouble) return trouble;
          receive();
          const isWaiting = !message.interrupt && undecidedOf(chat).length > 0;
          if (holding.has(chat.session.id) || isWaiting) {
            queueOf(chat).push(message);
            return { status: 202, body: unaddressed(message) };
          }
          holding.add(chat.session.id);
          const { gone, stop } = disconnected(request);
          return { status: 200, events: answer(chat, message, gone, stop) };
        });
      },
    },
    {
      method: "POST",
      path: "contexts/:id/sessions/:session/decisions",
      answer: async ({ id, session: sessionId }, request) => {
        const body = await readJSON(request);
        if (!body) return malformed;
        const trouble = deciding?.();
        await trouble?.hold;
        if (trouble?.refused) return trouble.refused;
        if (trouble?.dropped === "before") {
          request.socket.destroy();
          return { status: 204 };
        }
        return found(id, (context) => {
          const chat = chatOf(context, sessionId);
          if (!chat) return problem(404);
          const asked = undecidedOf(chat);
          if (asked.length === 0) {
            return problem(409, "the session holds no call awaiting a decision");
          }
          const refused = decisionsRefusal(body.decisions, asked, chat);
          if (typeof refused === "string") return problem(400, refused);
          if (holding.has(chat.session.id)) return problem(409, SESSION_BUSY);
          for (const decided of refused) {
            if (!decided.always) continue;
            const call = asked.find(({ id }) => id === decided.id);
            if (!call) continue;
            const child = chat.children?.find(({ id }) => id === call.agent);
            const at = child?.target ?? context.id;
            rules.set(at, [...(rules.get(at) ?? []), ruleOf(at, call)]);
          }
          holding.add(chat.session.id);
          if (trouble?.dropped === "after") {
            const unread = resume(chat, refused);
            void (async () => {
              while (!(await unread.next()).done);
            })();
            request.socket.destroy();
            return { status: 204 };
          }
          return { status: 200, events: resume(chat, refused, disconnected(request).gone) };
        });
      },
    },
    {
      method: "GET",
      path: "contexts/:id/rules",
      answer: ({ id }) =>
        found(id, (context) => ({
          status: 200,
          body: {
            rules: rules.get(context.id) ?? [],
            inherited: ancestorsOf(context).flatMap(
              ({ id: ancestor }) => rules.get(ancestor) ?? [],
            ),
          },
        })),
    },
    {
      method: "POST",
      path: "contexts/:id/rules",
      answer: async ({ id }, request) => {
        const body = await readJSON(request);
        if (!body) return malformed;
        return found(id, (context) => {
          const refused = ruleRefusal(body);
          if (refused !== undefined) return problem(400, refused);
          const keyed = typeof body.argument === "string" && body.argument !== "";
          const added: Rule = {
            id: crypto.randomUUID(),
            context_id: context.id,
            tool: body.tool as string,
            ...(keyed && {
              argument: body.argument as string,
              values: (body.values as unknown[]).map(String),
            }),
            effect: body.effect as Rule["effect"],
            created_at: new Date().toISOString(),
          };
          rules.set(context.id, [...(rules.get(context.id) ?? []), added]);
          const path = new URL(request.url ?? "/", "http://host").pathname;
          return { status: 201, body: added, headers: { location: `${path}/${added.id}` } };
        });
      },
    },
    {
      method: "DELETE",
      path: "contexts/:id/rules/:rule",
      answer: ({ id, rule }) =>
        found(id, (context) => {
          const own = rules.get(context.id) ?? [];
          const at = own.findIndex(({ id: held }) => held === rule);
          if (at === -1) return problem(404, "the rule does not exist");
          own.splice(at, 1);
          return { status: 204 };
        }),
    },
    {
      method: "GET",
      path: "tools",
      answer: () => ({ status: 200, body: { tools: TOOLS } }),
    },
    {
      method: "POST",
      path: "uploads",
      answer: async (_, request) => {
        const body = await readBytes(request);
        const incomplete = { "upload-complete": "?0" };
        const digest = digestOf(request.headers["repr-digest"]);
        if (!digest) {
          return {
            ...problem(400, "the creation requires a Repr-Digest with a sha-256 member"),
            headers: incomplete,
          };
        }
        const type = request.headers["content-type"] || "application/octet-stream";
        const length = Number(request.headers["upload-length"]);
        if (!Number.isSafeInteger(length) || length < 0 || body.length > 0) {
          return {
            ...problem(400, "the fixture takes a creation with an Upload-Length and no content"),
            headers: incomplete,
          };
        }
        const name =
          /filename="((?:[^"\\]|\\.)*)"/.exec(request.headers["content-disposition"] ?? "")?.[1] ??
          "";
        const id = crypto.randomUUID();
        uploads.set(id, { length, type, name, digest, chunks: [], offset: 0 });
        const path = new URL(request.url ?? "/", "http://host").pathname;
        return {
          status: 201,
          headers: {
            ...incomplete,
            location: `${path}/${id}`,
            "upload-offset": "0",
            "upload-limit": LIMIT,
          },
        };
      },
    },
    {
      method: "HEAD",
      path: "uploads/:id",
      answer: ({ id }) => {
        const upload = uploads.get(id);
        if (!upload) return problem(404);
        return {
          status: 204,
          headers: {
            "upload-offset": String(upload.offset),
            "upload-length": String(upload.length),
            "upload-limit": LIMIT,
          },
        };
      },
    },
    {
      method: "PATCH",
      path: "uploads/:id",
      answer: async ({ id }, request) => {
        const body = await readBytes(request);
        const incomplete = { "upload-complete": "?0" };
        const refuse = (answer: Answer): Answer => ({
          ...answer,
          headers: { ...incomplete, ...answer.headers },
        });
        if (request.headers["content-type"] !== "application/partial-upload") {
          return refuse(problem(415, "an append's Content-Type is application/partial-upload"));
        }
        const at = Number(request.headers["upload-offset"]);
        const complete = request.headers["upload-complete"];
        if (complete !== "?1" && complete !== "?0") {
          return refuse(problem(400, "an append requires a valid Upload-Complete"));
        }
        if (body.length > MAX_APPEND_SIZE) {
          return refuse({
            ...problem(413, `the content exceeds max-append-size, ${MAX_APPEND_SIZE}`),
            headers: { "upload-limit": LIMIT },
          });
        }
        const upload = uploads.get(id);
        if (!upload) return refuse(problem(404));
        if (at !== upload.offset) {
          return refuse({
            ...problem(409, `the upload's offset is ${upload.offset}, not ${at}`, {
              type: MISMATCHING_OFFSET,
              title: "offset from request does not match offset of resource",
              "expected-offset": upload.offset,
              "provided-offset": at,
            }),
            headers: { "upload-offset": String(upload.offset) },
          });
        }
        const end = at + body.length;
        if (end > upload.length || (complete === "?1" && end !== upload.length)) {
          return refuse(
            problem(
              400,
              `the content runs to ${end}, not to the upload's length, ${upload.length}`,
              {
                type: INCONSISTENT_LENGTH,
                title: "inconsistent length values for upload",
              },
            ),
          );
        }
        if (body.length > 0 && digestOf(request.headers["content-digest"]) !== sha256(body)) {
          return refuse(
            problem(400, "the content does not match its Content-Digest; nothing was appended"),
          );
        }
        if (appendDelay > 0) await new Promise((resolve) => setTimeout(resolve, appendDelay));
        if (uploads.get(id) !== upload || upload.offset !== at) {
          return refuse(problem(409, `the upload's offset is ${upload.offset}, not ${at}`));
        }
        upload.chunks.push(body);
        upload.offset = end;
        if (complete === "?0") {
          return { status: 204, headers: { ...incomplete, "upload-offset": String(end) } };
        }
        uploads.delete(id);
        const whole = Buffer.concat(upload.chunks);
        if (sha256(whole) !== upload.digest) {
          return { ...problem(400, DIGEST_MISMATCH), headers: { "upload-complete": "?1" } };
        }
        const path = new URL(request.url ?? "/", "http://host").pathname;
        const location = (id: string) => path.replace(/uploads\/[^/]+$/, `items/${id}`);
        const match = placed.find(
          ({ item }) =>
            item.type === "file" && item.sha256 === upload.digest && item.name === upload.name,
        );
        if (match) {
          return {
            status: 200,
            body: read(match),
            headers: { "upload-complete": "?1", location: location(match.item.id) },
          };
        }
        const media = upload.type.split(";")[0].trim();
        const created: Item = {
          id: crypto.randomUUID(),
          type: "file",
          name: upload.name,
          media_type: media,
          sha256: upload.digest,
          size: whole.length,
          route: ROUTES_BY_TYPE[media.split("/")[0]] ?? "binary",
          kind: null,
          duration: null,
          created_at: new Date().toISOString(),
          ingest: "pending",
        };
        const entry: Placed = { item: created, contexts: [], content: whole };
        placed.push(entry);
        relay.uploaded({
          id: created.id,
          type: created.type,
          name: created.name,
          media_type: created.media_type,
          sha256: created.sha256,
          size: created.size,
          route: created.route,
          kind: created.kind,
          duration: created.duration,
        });
        return {
          status: 201,
          body: read(entry),
          headers: { "upload-complete": "?1", location: location(created.id) },
        };
      },
    },
    {
      method: "DELETE",
      path: "uploads/:id",
      answer: ({ id }) => (uploads.delete(id) ? { status: 204 } : problem(404)),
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
        return counted("delete", id, () =>
          found(id, (context) => {
            if (context.id === ROOT) return problem(409, REFUSED.root);
            const below = descendantsOf(context.id);
            if (confirm !== below.length) {
              return problem(409, REFUSED.unconfirmed, { descendants: below.length });
            }
            for (const gone of [context, ...below]) {
              byId.delete(gone.id);
              for (const chat of chats.filter(({ session }) => session.context_id === gone.id)) {
                chats.splice(chats.indexOf(chat), 1);
              }
            }
            return { status: 204 };
          }),
        );
      },
    },
  ];
  if (!filing) return routes;
  return routes.map((route) => ({
    ...route,
    answer: async (params, request) => {
      const trouble = filing(route.method, route.path, params, request);
      if (trouble?.dropped === "after") await route.answer(params, request);
      return (
        (await troubled(trouble, request, () => undefined)) ?? (await route.answer(params, request))
      );
    },
  }));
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
  const send = async ({ status, body, bytes, events, headers }: Answer) => {
    if (events) {
      response.writeHead(status, {
        "content-type": "text/event-stream",
        "cache-control": "no-store",
        ...headers,
      });
      response.flushHeaders();
      for await (const { id, event, data } of events) {
        if (response.destroyed) break;
        const fields = [
          ...(id === undefined ? [] : [`id: ${id}`]),
          ...(event === undefined ? [] : [`event: ${event}`]),
          `data: ${JSON.stringify(data)}`,
        ];
        response.write(`${fields.join("\n")}\n\n`);
      }
      response.end();
      return;
    }
    if (bytes) {
      response.writeHead(status, headers);
      response.end(bytes);
      return;
    }
    if (status === 204 || status === 304) {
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
    const malformedId = ["id", "session"].find(
      (name) => params[name] !== undefined && !UUID.test(params[name]),
    );
    if (malformedId) {
      void send(
        problem(400, `path ${malformedId}=${JSON.stringify(params[malformedId])}: must be a UUID`),
      );
      return true;
    }
    void Promise.resolve(route.answer(params, request)).then(send);
    return true;
  }
  void send(problem(404));
  return true;
}
