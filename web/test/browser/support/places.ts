// The places where a screen has nothing to show, can't be read, or is as long as it gets, for a
// server's fixture (api.ts): contexts six deep under tour, among them one named by 200 characters
// with a hundred files and thirty rules, one with no files, a query context whose long filter
// nothing fits, one whose lists can't be read, and one that is known to be deleted from the moment a
// test says so; a chat that can't be read; and an upload of that long context that waits for its
// file after a reload. A list, a search, and a chat answer a moment late, so that they come once
// the page around them stands.

import { setTimeout as sleep } from "node:timers/promises";

import { QUEUE_KEY } from "../../../src/sdk/upload-queue.ts";
import {
  API,
  DEEP_CONTEXTS,
  DEEP_FIXTURE,
  DEEP_RULES,
  ITEMS,
  LONG_CHAT,
  LONG_ITEM,
  problem,
} from "./api.ts";
import type { Chat, Context, FixtureOptions, Placed } from "./api.ts";

const LATE = 100;

const under = (at: number, name: string, more: Partial<Context> = {}): Context => ({
  ...DEEP_CONTEXTS.summary,
  id: `7c1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c0${String(at)}`,
  name,
  ...more,
});

/** The contexts, six deep: `long`, `empty`, `unfit`, `unread`, and `gone`. */
export const PLACES = {
  long: under(1, "overnight-watch-of-the-northern-relay-stations-".repeat(5).slice(0, 200)),
  empty: under(2, "nothing-filed-here-yet"),
  unfit: under(3, "long-recordings-of-the-carriers", {
    kind: "query",
    filter: [
      { field: "route", op: "eq", value: "video" },
      { field: "kind", op: "like", value: "northern-relay-stations-".repeat(8) },
    ],
  }),
  unread: under(4, "a-place-that-cannot-be-read"),
  gone: under(5, "a-place-that-goes"),
} satisfies Record<string, Context>;

/** Why each list of PLACES.unread, and UNREAD_CHAT, can't be read. */
export const UNREAD_REASON = `The store didn't answer in time: ${"relay.stations.north/".repeat(12)} was asked for three times.`;

const LONG_FILES = [
  LONG_ITEM.item.name,
  `${"intercept".repeat(22)}.md`,
  "Which of the carriers may still deliver to the northern quay.md",
];

const KINDS = Object.values(ITEMS);

const files: Placed[] = Array.from({ length: 100 }, (_, at) => {
  const from = KINDS[at % KINDS.length];
  return {
    ...from,
    item: {
      ...from.item,
      id: `019b${at.toString(16).padStart(4, "0")}-7c3e-7a10-8b2d-4e5f6a7b8c00`,
      name: LONG_FILES[at] ?? `${String(at + 1)}-${from.item.name}`,
    },
    contexts: [PLACES.long.id],
  };
});

/** A chat of PLACES.long named by 200 characters whose read fails. */
export const UNREAD_CHAT: Chat = {
  ...LONG_CHAT,
  session: {
    ...LONG_CHAT.session,
    id: "e0000000-0000-4000-8000-000000000009",
    context_id: PLACES.long.id,
  },
};

const LISTS = [
  "contexts/:id/items",
  "contexts/:id/search",
  "contexts/:id/rules",
  "contexts/:id/sessions",
];

const fails = () => ({ refused: problem(503, UNREAD_REASON) });

const deleted = { is: false };

/** Has PLACES.gone be deleted for the server's routes, or there again. */
export const goes = (is: boolean): void => {
  deleted.is = is;
};

/** The fixture's options that add PLACES, their files, their rules, and UNREAD_CHAT. */
export const PLACES_FIXTURE = {
  contexts: [...Object.values(DEEP_CONTEXTS), ...Object.values(PLACES)],
  rules: { ...DEEP_FIXTURE.rules, [PLACES.long.id]: DEEP_RULES[DEEP_CONTEXTS.shift.id] },
  items: files,
  chats: [LONG_CHAT, UNREAD_CHAT],
  listing: async (query) => {
    await sleep(LATE);
    return query.get("context") === PLACES.unread.id ? problem(503, UNREAD_REASON) : undefined;
  },
  filing: (method, path, { id, session }) => {
    if (id === PLACES.gone.id && deleted.is) return { refused: problem(404) };
    if (session === UNREAD_CHAT.session.id) return fails();
    if (method !== "GET" || !LISTS.includes(path)) return undefined;
    return id === PLACES.unread.id ? fails() : { hold: sleep(LATE) };
  },
} satisfies FixtureOptions;

/** A script that a page runs before its own, so that the tab holds an upload into PLACES.long, its
 * file named by 200 characters, that a reload cut off. */
export const WAITING_UPLOAD = `sessionStorage.setItem(
  ${JSON.stringify(QUEUE_KEY)},
  ${JSON.stringify(
    JSON.stringify([
      {
        id: "a0000000-0000-4000-8000-000000000001",
        location: `${API}uploads/none`,
        name: LONG_ITEM.item.name,
        size: 4_200_000,
        context: PLACES.long.id,
        type: "text/markdown",
      },
    ]),
  )},
);`;
