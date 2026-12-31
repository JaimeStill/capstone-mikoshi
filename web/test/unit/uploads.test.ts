// What a failed upload may do, over an uploader, a store of references, and a server of the test's
// own: tried again it goes on under its own id, from where the server is, or from its start once
// refused or gone, sending nothing while it runs or without its file, and taking no file of another
// name or size; one whose item was made is placed and never sent; left out it deletes the upload at
// its own location alone, and nothing once its file has arrived; a stored one is listed after a
// reload with what the server has of it and why it failed, made by the server or not; and one whose
// context is gone says so and asks for no file. The page is told of each item found in its context,
// whichever request or tab placed it.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Problem, Result } from "@standards-lab/web-app-sdk/api.js";
import type { Upload, Uploader } from "@standards-lab/web-app-sdk/upload.js";

import { UploadQueue } from "../../src/sdk/upload-queue.ts";
import type { PendingUpload } from "../../src/sdk/upload-queue.ts";
import type { PlacedDetail } from "../../src/uploads.ts";
import {
  CUT_OFF,
  DISCONNECTED,
  TARGET_GONE,
  PLACING_LASTS,
  UNREADABLE,
  Uploads,
  WAITING,
  otherFile,
} from "../../src/uploads.ts";

const HERE = "here";

const problem = (status: number, type = "about:blank"): Problem => ({
  type,
  status,
  title: `Problem ${status}`,
});
const LOST = problem(0, "urn:standards-lab:problem:network");

const NAMES = ["tape.ogg", "plan.pdf"] as const;
const tape = (name: string = NAMES[0], text = "ghost tape") =>
  new File([text], name, { type: "audio/ogg" });

function world({
  stored = [] as PendingUpload[],
  items = new Map<string, string>(),
  creating = undefined as Promise<void> | undefined,
  placing = undefined as Promise<void> | undefined,
  isSilent = false,
} = {}) {
  const did: string[] = [];
  const answers: { create?: Problem; open?: Problem; send?: Problem; place?: Problem } = {};
  const told: string[] = [];
  let made = 0;
  const upload = (location: string): Upload => ({
    location,
    send: <T>() => {
      did.push(`send ${location}`);
      const { send } = answers;
      return Promise.resolve(
        (send
          ? { ok: false, problem: send }
          : { ok: true, data: { id: `item of ${location}` } }) as Result<T>,
      );
    },
    cancel: () => {
      did.push(`cancel ${location}`);
      return Promise.resolve({ ok: true, data: undefined });
    },
  });
  const answer = (refused: Problem | undefined, location: () => string): Promise<Result<Upload>> =>
    Promise.resolve(
      refused ? { ok: false, problem: refused } : { ok: true, data: upload(location()) },
    );
  const uploader: Uploader = {
    create: async () => {
      did.push("create");
      await creating;
      return answer(answers.create, () => `/u/${++made}`);
    },
    open: (location) => {
      did.push(`open ${location}`);
      return answer(answers.open, () => location);
    },
  };
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
  const queue = new UploadQueue(() => storage);
  for (const it of stored) queue.put(it);
  const placed = new Set<string>();
  const deleted = new Set<string>();
  const known = new Set<string>();
  const uploads = new Uploads(
    uploader,
    queue,
    {
      placed: (_, item) =>
        Promise.resolve(
          placed.has(item) ? { ok: true, data: undefined } : { ok: false, problem: problem(404) },
        ),
      place: async (_, item, signal) => {
        did.push(`place ${item}`);
        await Promise.race([
          placing,
          ...(signal && isSilent
            ? [new Promise((done) => signal.addEventListener("abort", done))]
            : []),
        ]);
        if (answers.place !== undefined && answers.place !== LOST) {
          return { ok: false, problem: answers.place };
        }
        placed.add(item);
        return answers.place ? { ok: false, problem: LOST } : { ok: true, data: undefined };
      },
    },
    {
      sent: (location) => Promise.resolve(location === "/u/gone" ? 0 : 4),
      remove: (location) => {
        did.push(`remove ${location}`);
        return Promise.resolve();
      },
    },
    {
      isGone: (context) => known.has(context),
      look: (context) => {
        did.push(`look ${context}`);
        if (deleted.has(context)) known.add(context);
        return Promise.resolve();
      },
    },
  );
  uploads.addEventListener("placed", (event) => {
    const { context, item } = (event as CustomEvent<PlacedDetail>).detail;
    told.push(`${item} in ${context}`);
  });
  const settled = async (): Promise<void> => {
    do await new Promise((resolve) => setTimeout(resolve, 0));
    while (uploads.rows(HERE).some(({ state }) => state === "uploading"));
  };
  return { did, told, placed, answers, items, deleted, queue, uploads, settled };
}

test("an upload that lost its connection says so, and tried again twice goes on once, under its id", async () => {
  const { did, answers, queue, uploads, settled } = world();
  answers.send = LOST;
  uploads.add(HERE, [tape()]);
  await settled();
  const [failed] = uploads.failures(HERE);
  assert.deepEqual(failed, {
    id: failed.id,
    name: "tape.ogg",
    size: 10,
    type: "audio/ogg",
    sent: 4,
    why: DISCONNECTED,
    asks: false,
  });
  assert.deepEqual(uploads.failures("elsewhere"), []);
  assert.equal(queue.get(failed.id)?.type, "audio/ogg");
  answers.send = undefined;
  uploads.retry(failed.id);
  uploads.retry(failed.id);
  await settled();
  assert.deepEqual(did, ["create", "send /u/1", "open /u/1", "send /u/1", "place item of /u/1"]);
  assert.deepEqual(
    uploads.rows(HERE).map(({ id, state }) => [id, state]),
    [[failed.id, "done"]],
  );
  assert.deepEqual([uploads.failures(HERE), queue.list()], [[], []]);
  uploads.retry(failed.id);
  uploads.leave(failed.id);
  assert.equal(did.length, 5, "one that is done is neither sent nor deleted");
});

test("an upload that was refused, or that the server no longer has, begins again", async () => {
  const { did, answers, uploads, settled } = world();
  answers.send = problem(400);
  uploads.add(HERE, [tape()]);
  await settled();
  answers.send = LOST;
  uploads.retry(uploads.failures(HERE)[0].id);
  await settled();
  answers.send = undefined;
  answers.open = problem(404);
  uploads.retry(uploads.failures(HERE)[0].id);
  await settled();
  assert.deepEqual(did, [
    "create",
    "send /u/1",
    "create",
    "send /u/2",
    "open /u/2",
    "create",
    "send /u/3",
    "place item of /u/3",
  ]);
  assert.equal(uploads.rows(HERE).length, 1);
});

test("the same file given again tries the failed upload again, and another file is one of its own", async () => {
  const { did, answers, uploads, settled } = world();
  answers.send = LOST;
  uploads.add(HERE, [tape()]);
  await settled();
  answers.send = undefined;
  uploads.add(HERE, [tape(), tape(NAMES[1])]);
  await settled();
  assert.equal(did.filter((it) => it === "create").length, 2);
  assert.ok(did.includes("open /u/1"));
  assert.deepEqual(
    uploads.rows(HERE).map(({ name, state }) => [name, state]),
    NAMES.map((name) => [name, "done"]),
  );
});

test("an upload whose item was made is placed again, never sent, and left out deletes nothing", async () => {
  const { did, answers, queue, uploads, settled } = world();
  answers.place = problem(503);
  uploads.add(HERE, [tape(), tape(NAMES[1])]);
  await settled();
  const [first, second] = uploads.failures(HERE);
  assert.deepEqual([first.sent, first.asks], [first.size, false]);
  did.length = 0;
  uploads.leave(first.id);
  answers.place = undefined;
  uploads.retry(second.id);
  await settled();
  assert.deepEqual(did, ["place item of /u/2"]);
  assert.deepEqual([uploads.failures(HERE), queue.list()], [[], []]);
});

const STORED: PendingUpload[] = NAMES.map((name, at) => ({
  id: name,
  location: `/u/${name}`,
  name,
  size: 10,
  context: HERE,
  ...(at === 0 && { type: "audio/ogg" }),
}));

test("after a reload an upload waits for its file, with what the server has, and goes on with no other", async () => {
  const { did, uploads, settled } = world({ stored: STORED });
  await uploads.attach(HERE);
  const [first, second] = uploads.failures(HERE);
  assert.deepEqual(
    [first, second].map(({ type, sent, why, asks }) => ({ type, sent, why, asks })),
    ["audio/ogg", ""].map((type) => ({ type, sent: 4, why: CUT_OFF, asks: true })),
  );
  uploads.retry(first.id);
  uploads.retry(first.id, tape("other.ogg"));
  uploads.retry(first.id, tape(NAMES[0], "ghost"));
  assert.deepEqual(did, []);
  assert.equal(uploads.failures(HERE)[0].why, otherFile("tape.ogg"));
  uploads.retry(first.id, tape());
  await settled();
  assert.deepEqual(did, ["open /u/tape.ogg", "send /u/tape.ogg", "place item of /u/tape.ogg"]);
  assert.deepEqual(
    uploads.failures(HERE).map(({ id }) => id),
    [second.id],
  );
});

test("left out, an upload is deleted at its own location alone, and doesn't come back", async () => {
  const { did, queue, uploads } = world({ stored: STORED });
  await uploads.attach(HERE);
  uploads.leave("no upload");
  uploads.leave(NAMES[0]);
  uploads.leave(NAMES[0]);
  await uploads.attach(HERE);
  assert.deepEqual(did, ["remove /u/tape.ogg"]);
  assert.deepEqual(
    [queue.list(), uploads.failures(HERE)].map((all) => all.map(({ id }) => id)),
    [[NAMES[1]], [NAMES[1]]],
  );
});

test("one left out while its context is attached anew stays out", async () => {
  const { queue, uploads } = world({ stored: STORED.slice(0, 1) });
  const attached = uploads.attach(HERE);
  queue.remove(NAMES[0]);
  await attached;
  assert.deepEqual(uploads.failures(HERE), []);
});

test("an upload that runs is neither tried again nor left out", async () => {
  const { did, uploads, settled } = world();
  uploads.add(HERE, [tape()]);
  const [{ id }] = uploads.rows(HERE);
  uploads.retry(id);
  uploads.leave(id);
  await settled();
  assert.deepEqual(did, ["create", "send /u/1", "place item of /u/1"]);
  assert.deepEqual(
    uploads.rows(HERE).map((row) => [row.id, row.state]),
    [[id, "done"]],
  );
});

test("an upload whose file can't be read says so, and asks for it", async () => {
  const { answers, uploads, settled } = world();
  answers.send = LOST;
  const moved = tape();
  moved.slice = () => {
    throw new DOMException("gone", "NotReadableError");
  };
  uploads.add(HERE, [moved]);
  await settled();
  const [{ why, asks }] = uploads.failures(HERE);
  assert.deepEqual([why, asks], [UNREADABLE, true]);
});

for (const { how, answers, location } of [
  { how: "that the server failed to make", answers: { create: problem(503) } },
  { how: "that the server never heard of", answers: { create: LOST } },
  { how: "that the server refused to make", answers: { create: problem(422) } },
  { how: "refused part of the way", answers: { send: problem(422) }, location: "/u/1" },
  { how: "that failed part of the way", answers: { send: problem(503) }, location: "/u/1" },
]) {
  test(`after a reload an upload ${how} stands with why, begins with its file alone, and is made once`, async () => {
    const before = world();
    Object.assign(before.answers, answers);
    before.uploads.add(HERE, [tape()]);
    await before.settled();
    const [{ id, why, sent }] = before.uploads.failures(HERE);
    assert.notEqual(why, CUT_OFF);

    const { did, queue, uploads, settled } = world({ items: before.items });
    await uploads.attach(HERE);
    const type = "audio/ogg";
    assert.deepEqual(uploads.failures(HERE), [
      { id, name: "tape.ogg", size: 10, type, sent, why, asks: true },
    ]);
    assert.equal(uploads.rows(HERE)[0].message, `${why} ${WAITING}`);
    assert.deepEqual(uploads.failures("elsewhere"), []);
    uploads.retry(id);
    assert.deepEqual(did, [], "nothing goes without the file");
    uploads.add(HERE, [tape()]);
    uploads.retry(id, tape());
    await settled();
    const isResumed = location !== undefined && !("send" in answers && answers.send.status === 422);
    assert.deepEqual(did, [
      isResumed ? `open ${location}` : "create",
      "send /u/1",
      "place item of /u/1",
    ]);
    assert.deepEqual([uploads.failures(HERE), queue.list()], [[], []]);
  });

  test(`left out after a reload, an upload ${how} doesn't come back`, async () => {
    const before = world();
    Object.assign(before.answers, answers);
    before.uploads.add(HERE, [tape()]);
    await before.settled();

    const { did, items, uploads } = world({ items: before.items });
    await uploads.attach(HERE);
    uploads.leave(uploads.failures(HERE)[0].id);
    assert.deepEqual(did, location === undefined ? [] : [`remove ${location}`]);
    const after = world({ items });
    await after.uploads.attach(HERE);
    assert.deepEqual(after.uploads.failures(HERE), []);
  });
}

test("an upload is stored as its file is given, by what names it alone, and not once cancelled", async () => {
  const creating = Promise.withResolvers<void>();
  const { did, queue, uploads, items, settled } = world({ creating: creating.promise });
  uploads.add(HERE, [tape(), tape(NAMES[1])]);
  const [first, second] = uploads.rows(HERE);
  assert.deepEqual(queue.list(), [
    { id: first.id, name: "tape.ogg", size: 10, context: HERE, type: "audio/ogg" },
    { id: second.id, name: "plan.pdf", size: 10, context: HERE, type: "audio/ogg" },
  ]);
  uploads.cancel(second.id);
  const reloaded = world({ items: new Map(items) });
  await reloaded.uploads.attach(HERE);
  assert.deepEqual(
    reloaded.uploads.failures(HERE).map(({ name, why, sent, asks }) => [name, why, sent, asks]),
    [["tape.ogg", CUT_OFF, 0, true]],
  );
  creating.resolve();
  await settled();
  assert.deepEqual(queue.list(), []);
  assert.ok(did.includes("cancel /u/2") || did.includes("cancel /u/1"), "nothing is left there");
  assert.equal(did.filter((it) => it.startsWith("place")).length, 1);
});

test("an upload whose context was deleted says so, asks for no file, and only looks for it again", async () => {
  const { did, answers, deleted, items, uploads, settled } = world();
  deleted.add(HERE);
  answers.place = problem(404);
  uploads.add(HERE, [tape()]);
  await settled();
  const [failed] = uploads.failures(HERE);
  assert.deepEqual([failed.why, failed.asks], [TARGET_GONE, false]);
  assert.equal(uploads.rows(HERE)[0].message, TARGET_GONE);
  uploads.leave(failed.id);

  answers.send = LOST;
  uploads.add(HERE, [tape(NAMES[1])]);
  await settled();
  const reloaded = world({ items });
  await reloaded.uploads.attach(HERE);
  assert.equal(reloaded.uploads.failures(HERE)[0].asks, true, "not known to be gone yet");
  did.length = 0;
  const [{ id, why, asks }] = uploads.failures(HERE);
  assert.deepEqual([why, asks], [TARGET_GONE, false]);
  uploads.retry(id);
  await settled();
  assert.deepEqual(did, [`look ${HERE}`], "no file is sent to a context that is gone");
  assert.equal(uploads.failures(HERE)[0].why, TARGET_GONE);
});

test("an upload whose place is refused with a 404 while its context stands says the service's reason", async () => {
  const { answers, uploads, settled } = world();
  answers.place = problem(404);
  uploads.add(HERE, [tape()]);
  await settled();
  assert.equal(uploads.failures(HERE)[0].why, "Problem 404");
});

const IN_PLACE = `item of /u/1 in ${HERE}`;

for (const act of ["retry", "leave"] as const) {
  test(`an item placed by a request whose answer was lost is told of once by ${act}`, async () => {
    const { did, told, answers, uploads, settled } = world();
    answers.place = LOST;
    uploads.add(HERE, [tape()]);
    await settled();
    assert.deepEqual(told, []);
    uploads[act](uploads.failures(HERE)[0].id);
    await settled();
    assert.deepEqual(told, [IN_PLACE]);
    assert.equal(did.filter((it) => it.startsWith("place")).length, 1);
    assert.deepEqual(uploads.failures(HERE), []);
  });
}

test("an item that isn't in its context isn't told of as its upload is left out", async () => {
  const { told, answers, uploads, settled } = world();
  answers.place = problem(503);
  uploads.add(HERE, [tape()]);
  await settled();
  uploads.leave(uploads.failures(HERE)[0].id);
  await settled();
  assert.deepEqual(told, []);
});

test("a stored item that another tab has placed is told of", async () => {
  const { told, placed, uploads, settled } = world({
    stored: [{ ...STORED[0], item: "item of /u/1" }],
  });
  placed.add("item of /u/1");
  await uploads.attach(HERE);
  await settled();
  assert.deepEqual(told, [IN_PLACE]);
});

for (const { answer, place, state } of [
  { answer: "arrives", place: undefined, state: "done" },
  { answer: "is lost", place: LOST, state: "done" },
]) {
  test(`an item placed as its upload is cancelled is told of, though the answer ${answer}`, async () => {
    const placing = Promise.withResolvers<void>();
    const { did, told, answers, queue, uploads, settled } = world({ placing: placing.promise });
    answers.place = place;
    uploads.add(HERE, [tape()]);
    const [{ id }] = uploads.rows(HERE);
    while (!did.some((it) => it.startsWith("place"))) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    uploads.cancel(id);
    placing.resolve();
    await settled();
    assert.deepEqual(told, [IN_PLACE]);
    assert.equal(uploads.rows(HERE)[0].state, state);
    assert.deepEqual(queue.list(), []);
  });
}

for (const { isCancelled, place, state } of [
  { isCancelled: true, place: LOST, state: "done" },
  { isCancelled: false, place: LOST, state: "done" },
  { isCancelled: true, place: problem(503), state: "cancelled" },
  { isCancelled: false, place: problem(503), state: "failed" },
]) {
  const how = isCancelled ? "cancelled" : "running";
  test(`a ${how} upload whose placing isn't answered in time is ${state} by what its context holds`, async (t) => {
    const over = new AbortController();
    const waits: number[] = [];
    t.mock.method(AbortSignal, "timeout", (ms: number) => {
      waits.push(ms);
      return over.signal;
    });
    const placing = new Promise<void>(() => undefined);
    const { did, told, answers, uploads, settled } = world({ placing, isSilent: true });
    answers.place = place;
    uploads.add(HERE, [tape()]);
    const [{ id }] = uploads.rows(HERE);
    while (!did.some((it) => it.startsWith("place"))) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (isCancelled) uploads.cancel(id);
    over.abort();
    await settled();
    assert.equal(uploads.rows(HERE)[0].state, state);
    assert.deepEqual(told, state === "done" ? [IN_PLACE] : []);
    assert.ok(waits.every((ms) => ms === PLACING_LASTS));
  });
}

test("a failed upload whose item a read finds in its own context is done, and no other", async () => {
  const { answers, queue, uploads, settled } = world();
  answers.place = problem(503);
  uploads.add(HERE, [tape(), tape(NAMES[1])]);
  await settled();
  const [first, second] = uploads.failures(HERE);
  uploads.found("elsewhere", ["item of /u/1"]);
  uploads.found(HERE, ["item of /u/9"]);
  assert.equal(uploads.failures(HERE).length, 2);
  uploads.found(HERE, ["item of /u/1"]);
  assert.deepEqual(
    [uploads.failures(HERE), queue.list()].map((all) => all.map(({ id }) => id)),
    [[second.id], [second.id]],
  );
  const { state, message } = uploads.rows(HERE).find(({ id }) => id === first.id)!;
  assert.deepEqual([state, message], ["done", undefined]);
});
