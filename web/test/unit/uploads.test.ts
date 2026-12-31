// What a failed upload may do, over an uploader, a store of references, and a server of the test's
// own: tried again it goes on under its own id, from where the server is, or from its start once
// refused or gone, sending nothing while it runs or without its file, and taking no file of another
// name or size; one whose item was made is placed and never sent; left out it deletes the upload at
// its own location alone, and nothing once its file has arrived; and a stored one is listed after a
// reload with what the server has of it.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Problem, Result } from "@standards-lab/web-app-sdk/api.js";
import type { Upload, Uploader } from "@standards-lab/web-app-sdk/upload.js";

import { UploadQueue } from "../../src/sdk/upload-queue.ts";
import type { PendingUpload } from "../../src/sdk/upload-queue.ts";
import { CUT_OFF, DISCONNECTED, UNREADABLE, Uploads, otherFile } from "../../src/uploads.ts";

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

function world({ stored = [] as PendingUpload[] } = {}) {
  const did: string[] = [];
  const answers: { create?: Problem; open?: Problem; send?: Problem; place?: Problem } = {};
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
    create: () => {
      did.push("create");
      return answer(answers.create, () => `/u/${++made}`);
    },
    open: (location) => {
      did.push(`open ${location}`);
      return answer(answers.open, () => location);
    },
  };
  const items = new Map<string, string>();
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
  const queue = new UploadQueue(() => storage);
  for (const it of stored) queue.put(it);
  const placed = new Set<string>();
  const uploads = new Uploads(
    uploader,
    queue,
    {
      placed: (_, item) =>
        Promise.resolve(
          placed.has(item) ? { ok: true, data: undefined } : { ok: false, problem: problem(404) },
        ),
      place: (_, item) => {
        did.push(`place ${item}`);
        if (answers.place) return Promise.resolve({ ok: false, problem: answers.place });
        placed.add(item);
        return Promise.resolve({ ok: true, data: undefined });
      },
    },
    {
      sent: (location) => Promise.resolve(location === "/u/gone" ? 0 : 4),
      remove: (location) => {
        did.push(`remove ${location}`);
        return Promise.resolve();
      },
    },
  );
  const settled = async (): Promise<void> => {
    do await new Promise((resolve) => setTimeout(resolve, 0));
    while (uploads.rows(HERE).some(({ state }) => state === "uploading"));
  };
  return { did, answers, queue, uploads, settled };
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
