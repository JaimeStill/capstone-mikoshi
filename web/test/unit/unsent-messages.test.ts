// The messages that weren't sent, over a chat service, a storage, locks, and a clock of the test's
// own, by every order in which a send can go wrong: refused, dropped before or after the service
// stored it, stopped before its answer, or cut off by a reload, in the first message of a chat and
// in a later one. A copy goes only once the service has its message; a message that may have
// arrived is told apart from one that didn't; and no press, twice or in two pages, with the
// browser's locks or with claims in their place, sends a message the service already has, or sends
// it twice. A message forgotten with its chat goes alone. One text in a chat clears one copy,
// whichever message it was of, and none when it was another's. A refused, a full, and an emptied
// storage, and an entry that can't be read, lose no message the page holds.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { CLAIM_STALE, storedLocks } from "../../src/sdk/page-locks.ts";
import type { PageLocks } from "../../src/sdk/page-locks.ts";
import type { PageClock, PageStorage } from "../../src/sdk/page-storage.ts";
import { COPY_KEY, LOOKS, MINDED, UnsentMessages } from "../../src/sdk/unsent-messages.ts";
import type { Asked, ChatReading, Copy, Sent } from "../../src/sdk/unsent-messages.ts";

const CONTEXT = "context-1";
const CHAT = "chat-1";
const LOOKED = LOOKS.reduce((all, wait) => all + wait, 0);

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

class Clock implements PageClock {
  #at = Date.parse("2026-12-30T12:00:00Z");
  #waits: { until: number; done: () => void }[] = [];

  now(): number {
    return this.#at;
  }

  wait(ms: number): Promise<void> {
    return new Promise((done) => this.#waits.push({ until: this.#at + ms, done }));
  }

  async pass(ms: number): Promise<void> {
    const end = this.#at + ms;
    for (;;) {
      await settle();
      const next = this.#waits.filter(({ until }) => until <= end).sort(byTime)[0];
      if (next === undefined) break;
      this.#waits.splice(this.#waits.indexOf(next), 1);
      this.#at = Math.max(this.#at, next.until);
      next.done();
    }
    this.#at = end;
  }
}

const byTime = (a: { until: number }, b: { until: number }) => a.until - b.until;

type Fate = "takes" | "queues" | "refuses" | "drops before" | "drops after" | "fails";

interface FakeChat {
  reading: ChatReading;
  received: string[];
}

class Service {
  readonly chats = new Map<string, FakeChat>();
  readonly #clock: Clock;
  isDown = false;
  creating: "makes" | "refuses" | "drops" = "makes";
  #made = 0;

  constructor(clock: Clock) {
    this.#clock = clock;
    this.make(CHAT, false);
  }

  #now(): string {
    this.#made += 1;
    return new Date(this.#clock.now() + this.#made).toISOString();
  }

  make(id: string, unnamed = true): ChatReading {
    const reading = { activity: this.#now(), unnamed, turns: [], queued: [] };
    this.chats.set(id, { reading, received: [] });
    return reading;
  }

  chat(id: string): FakeChat {
    const chat = this.chats.get(id);
    assert.ok(chat, `chat ${id}`);
    return chat;
  }

  store(id: string, text: string): string {
    const chat = this.chat(id);
    const at = this.#now();
    const message = { id: `message-${this.#made}`, text, at };
    chat.received.push(text);
    const { turns, queued } = chat.reading;
    chat.reading = { activity: at, unnamed: false, turns, queued: [...queued, message] };
    return message.id;
  }

  answer(id: string): void {
    const chat = this.chat(id);
    const { turns, queued } = chat.reading;
    const turn = { seq: turns.length + 1, said: queued.map(({ text }) => ({ text })) };
    chat.reading = { activity: this.#now(), unnamed: false, turns: [...turns, turn], queued: [] };
  }

  async create(): Promise<Asked<{ chat: string; reading: ChatReading }>> {
    if (this.creating === "refuses") {
      return { ok: false, trouble: { status: 503, text: "The service is restarting" } };
    }
    if (this.creating === "drops") return { ok: false, trouble: { status: 0, text: "Network" } };
    const chat = `chat-${this.chats.size + 1}`;
    return { ok: true, data: { chat, reading: this.make(chat) } };
  }

  async read(_context: string, id: string): Promise<Asked<ChatReading>> {
    if (this.isDown) return { ok: false, trouble: { status: 0, text: "Network error" } };
    const chat = this.chats.get(id);
    if (!chat) return { ok: false, trouble: { status: 404, text: "Not Found" } };
    return { ok: true, data: chat.reading };
  }

  send(id: string, text: string, fate: Fate): Sent {
    if (fate === "takes" || fate === "queues" || fate === "drops after") this.store(id, text);
    switch (fate) {
      case "takes":
        return { ok: true };
      case "queues":
        return { ok: false, problem: { title: "Response not decodable", status: 202 } };
      case "refuses":
        return { ok: false, problem: { title: "Bad Request", detail: "too long", status: 400 } };
      case "fails":
        return { ok: false, problem: { title: "Service Unavailable", status: 503 } };
      default:
        return { ok: false, problem: { title: "Network error", status: 0 } };
    }
  }
}

class Origin {
  readonly entries = new Map<string, string>();
  readonly pages = new Set<Page>();
  readonly #locks = new Map<string, { page: Page; waiting: { page: Page; take(): void }[] }>();

  storageFor(page: Page): PageStorage {
    const { entries } = this;
    const tell = (key: string, before: string | null, after: string | null) =>
      setImmediate(() => {
        for (const other of this.pages) {
          if (other !== page) other.messages.heard(key, before, after);
        }
      });
    return {
      get length() {
        return entries.size;
      },
      key: (index) => [...entries.keys()][index] ?? null,
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => {
        const before = entries.get(key) ?? null;
        entries.set(key, value);
        tell(key, before, value);
      },
      removeItem: (key) => {
        const before = entries.get(key) ?? null;
        if (entries.delete(key)) tell(key, before, null);
      },
    };
  }

  locksFor(page: Page): PageLocks {
    const take = (name: string, wait: boolean): Promise<(() => void) | undefined> =>
      new Promise((resolve) => {
        const held = this.#locks.get(name);
        const give = () => {
          const waiting = this.#locks.get(name)?.waiting ?? [];
          this.#locks.set(name, { page, waiting });
          resolve(() => this.#free(name));
        };
        if (!held) give();
        else if (wait) held.waiting.push({ page, take: give });
        else resolve(undefined);
      });
    return { take };
  }

  #free(name: string): void {
    const next = this.#locks.get(name)?.waiting.shift();
    if (next) next.take();
    else this.#locks.delete(name);
  }

  close(page: Page): void {
    this.pages.delete(page);
    for (const [name, held] of this.#locks) {
      held.waiting = held.waiting.filter((waiting) => waiting.page !== page);
      if (held.page === page) this.#free(name);
    }
  }

  copies(): Copy[] {
    return [...this.entries]
      .filter(([key]) => key.startsWith(COPY_KEY))
      .map(([, entry]) => JSON.parse(entry) as Copy);
  }
}

interface Page {
  messages: UnsentMessages;
  send(text: string, fate: Fate | Promise<Fate>, chat?: string): Promise<string>;
  begin(text: string, fate: Fate): Promise<string>;
  again(id: string, fate: Fate): Promise<boolean>;
  read(chat?: string): Promise<void>;
}

let ids = 0;

function open(
  { origin, service, clock }: World,
  given: { storage?: () => PageStorage | undefined; hasLocks?: boolean } = {},
): Page {
  const go = async (id: string, text: string, fate: Fate | Promise<Fate>, chat: string) => {
    const sent = messages.carry(id, async () => service.send(chat, text, await fate));
    await sent(new AbortController().signal);
  };
  const page: Page = {
    get messages() {
      return messages;
    },
    async send(text, fate, chat = CHAT) {
      const id = messages.write({ text, context: CONTEXT, chat });
      await go(id, text, fate, chat);
      return id;
    },
    async begin(text, fate) {
      const id = messages.write({ text, context: CONTEXT });
      const chat = await messages.create(id);
      if (chat !== undefined) await go(id, text, fate, chat);
      return id;
    },
    async again(id, fate) {
      if (!(await messages.press(id))) return false;
      const copy = messages.list().find((message) => message.id === id);
      assert.ok(copy);
      const chat = copy.chat ?? (await messages.create(id));
      if (chat !== undefined) await go(id, copy.text, fate, chat);
      return true;
    },
    async read(chat = CHAT) {
      messages.saw(chat, service.chat(chat).reading);
    },
  };
  const storage = origin.storageFor(page);
  const kept = given.storage ?? (() => storage);
  const token = () => `id-${(ids += 1)}`;
  const locks = given.hasLocks === false ? storedLocks(kept, clock, token) : origin.locksFor(page);
  const messages = new UnsentMessages({ storage: kept, locks, clock, service, id: token });
  origin.pages.add(page);
  messages.start();
  return page;
}

interface World {
  origin: Origin;
  service: Service;
  clock: Clock;
}

const world = (): World => {
  const clock = new Clock();
  return { origin: new Origin(), service: new Service(clock), clock };
};

const only = (page: Page) => {
  const all = page.messages.list();
  assert.equal(all.length, 1, "one message stands");
  return all[0];
};

async function ready(): Promise<World & { page: Page }> {
  const all = world();
  const page = open(all);
  await page.read();
  return { ...all, page };
}

describe("a copy", () => {
  test("is stored before its message goes, and goes once the service took or queued it", async () => {
    for (const fate of ["takes", "queues"] as const) {
      const { origin, service, page } = await ready();
      const id = page.messages.write({ text: "Hello", context: CONTEXT, chat: CHAT });
      const [copy] = origin.copies();
      assert.equal(copy.text, "Hello");
      assert.equal(copy.before?.activity, service.chat(CHAT).reading.activity);
      let stored = 0;
      const carried = page.messages.carry(id, async () => {
        stored = origin.copies().length;
        return service.send(CHAT, "Hello", fate);
      });
      await carried(new AbortController().signal);
      assert.equal(stored, 1);
      assert.deepEqual(origin.copies(), []);
      assert.deepEqual(page.messages.list(), []);
    }
  });

  test("holds where its message goes and the chat as it was last read", async () => {
    const { origin, service, page } = await ready();
    service.store(CHAT, "Before");
    service.answer(CHAT);
    const waits = service.store(CHAT, "Waiting");
    await page.read();
    const { activity } = service.chat(CHAT).reading;
    page.messages.write({ text: "Hello", context: CONTEXT, chat: CHAT, to: "agent-1" });
    const [{ text, context, chat, to, before }] = origin.copies();
    assert.deepEqual(
      { text, context, chat, to },
      { text: "Hello", context: CONTEXT, chat: CHAT, to: "agent-1" },
    );
    assert.deepEqual(before, { activity, turn: 1, queued: [waits], same: [], known: 0 });
  });

  test("of a first message exists before its chat, and holds its chat before it goes", async () => {
    const { origin, service, page } = await ready();
    const id = page.messages.write({ text: "First", context: CONTEXT });
    assert.equal(origin.copies()[0].chat, undefined);
    const chat = await page.messages.create(id);
    assert.equal(origin.copies()[0].chat, chat);
    assert.equal(service.chat(chat ?? "").received.length, 0);
  });
});

describe("a message", () => {
  test("a 4xx refused wasn't sent, whatever the chat did since", async () => {
    const { clock, service, page } = await ready();
    const id = await page.send("Hello", "refuses");
    service.store(CHAT, "Hello");
    await page.read();
    assert.deepEqual(
      [only(page).state, only(page).doubt, only(page).problem],
      ["unsent", false, "Bad Request: too long"],
    );
    assert.equal(await page.again(id, "takes"), true, "no doubt stands in the way");
    await clock.pass(LOOKED);
    assert.deepEqual(service.chat(CHAT).received, ["Hello", "Hello"]);
    assert.deepEqual(page.messages.list(), []);
  });

  test("dropped before it was stored wasn't sent, once the chat was looked at for some seconds", async () => {
    for (const fate of ["drops before", "fails"] as const) {
      const { clock, page } = await ready();
      await page.send("Hello", fate);
      await clock.pass(LOOKED - 1);
      assert.equal(only(page).state, "looking");
      await clock.pass(1);
      assert.deepEqual([only(page).state, only(page).doubt], ["unsent", false]);
    }
  });

  test("dropped after it was stored is found in the queue, and in a turn", async () => {
    for (const isAnswered of [false, true]) {
      const { clock, service, page } = await ready();
      await page.send("Hello", "drops after");
      if (isAnswered) service.answer(CHAT);
      await clock.pass(LOOKED);
      assert.deepEqual(page.messages.list(), []);
      assert.deepEqual(service.chat(CHAT).received, ["Hello"]);
    }
  });

  test("stored late is found while the chat is looked at", async () => {
    const { clock, service, page } = await ready();
    await page.send("Hello", "drops before");
    await clock.pass(LOOKS[1] + 1);
    service.store(CHAT, "Hello");
    await clock.pass(LOOKED);
    assert.deepEqual(page.messages.list(), []);
  });

  test("may have arrived when the chat was active since and doesn't show it", async () => {
    const { clock, service, page } = await ready();
    await page.send("Hello", "drops before");
    service.store(CHAT, "Another's");
    await clock.pass(LOOKED);
    assert.deepEqual([only(page).state, only(page).doubt], ["unsent", true]);
  });

  test("may have arrived when its chat can't be read, or hadn't been", async () => {
    const { clock, service, page } = await ready();
    service.isDown = true;
    await page.send("Hello", "drops before");
    await clock.pass(LOOKED);
    assert.equal(only(page).doubt, true);

    const unread = world();
    const other = open(unread);
    await other.send("Hello", "drops before");
    await unread.clock.pass(LOOKED);
    assert.equal(only(other).doubt, true);
  });

  test("to a chat with no name yet wasn't sent, though the chat hadn't been read", async () => {
    const all = world();
    all.service.make("chat-new");
    const page = open(all);
    await page.send("Hello", "drops before", "chat-new");
    await all.clock.pass(LOOKED);
    assert.equal(only(page).doubt, false);
  });

  test("whose chat is gone can't be sent again, and stays", async () => {
    const { clock, service, page } = await ready();
    const id = await page.send("Hello", "drops before");
    await clock.pass(LOOKED);
    service.chats.delete(CHAT);
    assert.equal(await page.again(id, "takes"), false);
    assert.equal(only(page).gone, true);
    assert.equal(await page.again(id, "takes"), false);
    assert.equal(only(page).text, "Hello");
  });
});

describe("a first message", () => {
  test("whose chat wasn't made wasn't sent, and makes one when it is sent again", async () => {
    for (const creating of ["refuses", "drops"] as const) {
      const { service, page } = await ready();
      service.creating = creating;
      const id = await page.begin("First", "takes");
      assert.deepEqual([only(page).state, only(page).doubt], ["unsent", false]);
      assert.deepEqual(page.messages.at({ context: CONTEXT }).length, 1);
      service.creating = "makes";
      assert.equal(await page.again(id, "takes"), true);
      assert.deepEqual(page.messages.list(), []);
      assert.deepEqual(service.chat("chat-2").received, ["First"]);
    }
  });

  test("dropped keeps its empty chat for the next try", async () => {
    const { clock, service, page } = await ready();
    const id = await page.begin("First", "drops before");
    await clock.pass(LOOKED);
    assert.deepEqual([only(page).chat, only(page).doubt], ["chat-2", false]);
    assert.equal(await page.again(id, "takes"), true);
    assert.equal(service.chats.size, 2, "no second chat");
    assert.deepEqual(service.chat("chat-2").received, ["First"]);
  });

  test("dropped after it was stored is found", async () => {
    const { clock, page } = await ready();
    await page.begin("First", "drops after");
    await clock.pass(LOOKED);
    assert.deepEqual(page.messages.list(), []);
  });
});

describe("a press of Send again", () => {
  test("sends nothing when the message is there", async () => {
    const { clock, service, page } = await ready();
    const id = await page.send("Hello", "drops before");
    await clock.pass(LOOKED);
    service.store(CHAT, "Hello");
    assert.equal(await page.again(id, "takes"), false);
    assert.deepEqual(service.chat(CHAT).received, ["Hello"]);
    assert.deepEqual(page.messages.list(), []);
  });

  test("asks once more when the doubt is new, then sends", async () => {
    const { clock, service, page } = await ready();
    const id = await page.send("Hello", "drops before");
    await clock.pass(LOOKED);
    service.store(CHAT, "Another's");
    assert.equal(await page.again(id, "takes"), false);
    assert.deepEqual([only(page).state, only(page).doubt], ["unsent", true]);
    assert.equal(await page.again(id, "takes"), true);
    assert.deepEqual(service.chat(CHAT).received, ["Another's", "Hello"]);
  });

  test("sends nothing while the chat can't be read", async () => {
    const { clock, service, page } = await ready();
    const id = await page.send("Hello", "drops before");
    await clock.pass(LOOKED);
    service.isDown = true;
    assert.equal(await page.again(id, "takes"), false);
    assert.deepEqual([only(page).state, only(page).unread], ["unsent", true]);
    assert.deepEqual(service.chat(CHAT).received, []);
  });

  test("keeps its doubt through a second try that failed", async () => {
    const { clock, service, page } = await ready();
    const id = await page.send("Hello", "drops before");
    service.store(CHAT, "Another's");
    await clock.pass(LOOKED);
    await page.again(id, "refuses");
    assert.equal(only(page).doubt, true, "the first try may still have arrived");
    service.store(CHAT, "Hello");
    assert.equal(await page.again(id, "takes"), false);
    assert.deepEqual(page.messages.list(), []);
  });

  test("twice sends once", async () => {
    const { clock, service, page } = await ready();
    const id = await page.send("Hello", "drops before");
    await clock.pass(LOOKED);
    const presses = await Promise.all([page.again(id, "takes"), page.again(id, "takes")]);
    assert.deepEqual(presses, [true, false]);
    assert.deepEqual(service.chat(CHAT).received, ["Hello"]);
  });

  for (const hasLocks of [true, false]) {
    test(`in two pages sends once, ${hasLocks ? "by the browser's locks" : "by claims"}`, async () => {
      const all = world();
      const first = open(all, { hasLocks });
      await first.read();
      const sent = first.send("Hello", "drops before");
      await all.clock.pass(LOOKED + 1000);
      const id = await sent;
      const second = open(all, { hasLocks });
      assert.equal(only(second).state, "unsent");
      const presses = Promise.all([first.again(id, "takes"), second.again(id, "takes")]);
      await all.clock.pass(1000);
      assert.equal((await presses).filter(Boolean).length, 1);
      await settle();
      assert.deepEqual(all.service.chat(CHAT).received, ["Hello"]);
      assert.deepEqual(
        [first, second].map(({ messages }) => messages.list()),
        [[], []],
      );
    });
  }
});

describe("one text clears one copy", () => {
  test("of two that say the same", async () => {
    const { clock, service, page } = await ready();
    await page.send("Go on", "drops after");
    await page.send("Go on", "drops before");
    await clock.pass(LOOKED);
    assert.equal(only(page).doubt, true);
    assert.deepEqual(service.chat(CHAT).received, ["Go on"]);
  });

  test("and not the other, pressed as the text is found, its answer lost again", async () => {
    const { clock, service, page } = await ready();
    await page.send("Go on", "drops before");
    const other = await page.send("Go on", "drops before");
    service.store(CHAT, "Another's");
    await clock.pass(LOOKED);
    assert.equal(
      page.messages.list().every(({ doubt }) => doubt),
      true,
    );
    service.store(CHAT, "Go on");
    assert.equal(await page.again(other, "drops before"), true);
    await clock.pass(LOOKED);
    assert.equal(only(page).id, other, "it was the first that arrived");
  });

  test("and none when a 2xx took the message it was of", async () => {
    const { clock, page, service } = await ready();
    await page.send("Go on", "takes");
    await page.send("Go on", "drops before");
    await clock.pass(LOOKED);
    assert.equal(only(page).text, "Go on", "taken before it went");

    const later = await ready();
    await later.page.send("Go on", "drops before");
    await later.clock.pass(LOOKED);
    await later.page.send("Go on", "takes");
    await later.page.read();
    assert.equal(only(later.page).text, "Go on", "taken after it failed");
    service.answer(CHAT);
    await page.read();
    assert.equal(only(page).text, "Go on", "nor does its turn");
  });

  test("and none when it already waited in the queue", async () => {
    const { clock, service, page } = await ready();
    service.store(CHAT, "Go on");
    await page.read();
    await page.send("Go on", "drops before");
    service.answer(CHAT);
    await clock.pass(LOOKED);
    assert.equal(only(page).text, "Go on");
  });

  test("and none when another page sent the message it was of", async () => {
    const { origin, clock, service, page } = await ready();
    const other = open({ origin, clock, service });
    await other.read();
    await other.send("Go on", "takes");
    await settle();
    await page.send("Go on", "drops before");
    await clock.pass(LOOKED);
    assert.equal(only(page).text, "Go on");
  });

  test("nor does a read older than the last one count twice", async () => {
    const { clock, service, page } = await ready();
    const old = service.chat(CHAT).reading;
    await page.send("Go on", "takes");
    await page.read();
    page.messages.saw(CHAT, old);
    await page.send("Go on", "drops before");
    await clock.pass(LOOKED);
    assert.equal(only(page).text, "Go on");
  });
});

describe("a page that opens", () => {
  async function reloaded(when: "making" | "sending" | "looking" | "unsent", fate: Fate) {
    const all = await ready();
    const { origin, clock, service, page } = all;
    if (when === "making") page.messages.write({ text: "Hello", context: CONTEXT });
    else if (when === "sending") {
      void page.send("Hello", new Promise<Fate>(() => {}));
      await settle();
      if (fate === "drops after") service.store(CHAT, "Hello");
    } else {
      await page.send("Hello", fate);
      if (when === "unsent") await clock.pass(LOOKED);
    }
    origin.close(page);
    const next = open(all);
    return { ...all, next };
  }

  test("finds a message that was going, and what became of it", async () => {
    const { clock, next } = await reloaded("sending", "drops before");
    assert.deepEqual(next.messages.at({ context: CONTEXT, chat: CHAT }), [], "not told yet");
    await clock.pass(MINDED + LOOKED);
    assert.deepEqual([only(next).state, only(next).doubt], ["unsent", false]);

    const stored = await reloaded("sending", "drops after");
    await stored.clock.pass(MINDED + LOOKED);
    assert.deepEqual(stored.next.messages.list(), []);
    assert.deepEqual(stored.origin.copies(), []);
  });

  test("finds one whose chat wasn't made, one it was looking for, and one that waited", async () => {
    for (const when of ["making", "looking", "unsent"] as const) {
      const { clock, next } = await reloaded(when, "drops before");
      await clock.pass(MINDED + LOOKED);
      assert.deepEqual(
        [only(next).state, only(next).doubt, only(next).gone],
        ["unsent", false, false],
        when,
      );
    }
  });

  test("leaves alone one that another page is sending, and sees it go", async () => {
    const all = await ready();
    let take: (fate: Fate) => void = () => {};
    const sending = all.page.send("Hello", new Promise<Fate>((resolve) => (take = resolve)));
    await settle();
    const next = open(all);
    await all.clock.pass(MINDED + LOOKED);
    assert.equal(only(next).state, "sending");
    assert.deepEqual(next.messages.at({ context: CONTEXT, chat: CHAT }), []);
    assert.equal(await next.again(only(next).id, "takes"), false);
    take("takes");
    await sending;
    await all.clock.pass(LOOKED);
    assert.deepEqual(next.messages.list(), []);
    assert.deepEqual(all.service.chat(CHAT).received, ["Hello"]);
  });

  test("without locks, waits until the claim of a page that closed is stale", async () => {
    const all = world();
    const page = open(all, { hasLocks: false });
    await page.read();
    void page.send("Hello", new Promise<Fate>(() => {}));
    await all.clock.pass(200);
    const claim = [...all.origin.entries].find(([key]) => !key.startsWith(COPY_KEY));
    all.origin.close(page);
    const fresh: World = { ...all, clock: new Clock() };
    await fresh.clock.pass(200);
    assert.ok(claim, "the copy is claimed");
    const next = open(fresh, { hasLocks: false });
    await fresh.clock.pass(CLAIM_STALE - 1000);
    assert.equal(only(next).state, "sending");
    await fresh.clock.pass(1000 + 4000 + LOOKED);
    assert.equal(only(next).state, "unsent");
  });

  test("leaves an entry it can't read where it is, and takes up the others", async () => {
    const all = world();
    const unreadable = ["{", "null", "7", '{"text":""}', '{"text":7,"context":"c"}'];
    unreadable.forEach((entry, at) => all.origin.entries.set(`${COPY_KEY}bad-${at}`, entry));
    all.origin.entries.set(`${COPY_KEY}part`, '{"text":"Hello","context":"c","chat":"chat-1"}');
    const page = open(all);
    assert.equal(only(page).text, "Hello");
    await all.clock.pass(MINDED + LOOKED);
    assert.deepEqual([only(page).state, only(page).doubt], ["unsent", true]);
    unreadable.forEach((entry, at) =>
      assert.equal(all.origin.entries.get(`${COPY_KEY}bad-${at}`), entry),
    );
  });
});

describe("the storage", () => {
  test("refused, missing, or full, the page keeps the message and says so", async () => {
    const refusing: Record<string, () => PageStorage | undefined> = {
      refused: () => {
        throw new Error("SecurityError");
      },
      missing: () => undefined,
      full: () => ({
        length: 0,
        key: () => null,
        getItem: () => null,
        setItem: () => {
          throw new Error("QuotaExceededError");
        },
        removeItem: () => {},
      }),
    };
    for (const [how, storage] of Object.entries(refusing)) {
      const all = world();
      const page = open(all, { storage });
      await page.read();
      const id = await page.send("Hello", "drops before");
      await all.clock.pass(LOOKED);
      assert.deepEqual([only(page).state, only(page).lasting], ["unsent", false], how);
      assert.equal(await page.again(id, "takes"), true, how);
      assert.deepEqual(page.messages.list(), [], how);
      assert.deepEqual(all.service.chat(CHAT).received, ["Hello"], how);
    }
  });

  test("full once the copy is there, never keeps what is no longer true", async () => {
    const all = world();
    let isFull = false;
    const entries = new Map<string, string>();
    const page = open(all, {
      storage: () => ({
        length: entries.size,
        key: (at) => [...entries.keys()][at] ?? null,
        getItem: (key) => entries.get(key) ?? null,
        setItem: (key, value) => {
          if (isFull) throw new Error("QuotaExceededError");
          entries.set(key, value);
        },
        removeItem: (key) => void entries.delete(key),
      }),
    });
    const id = page.messages.write({ text: "First", context: CONTEXT });
    assert.equal(only(page).lasting, true);
    isFull = true;
    await page.messages.create(id);
    assert.equal(entries.size, 0, "no copy says that the message has no chat");
    assert.deepEqual([only(page).chat, only(page).lasting], ["chat-2", false]);
  });

  test("emptied, the page keeps the message", async () => {
    const { origin, clock, page } = await ready();
    const id = await page.send("Hello", "drops before");
    await clock.pass(LOOKED);
    origin.entries.clear();
    page.messages.heard(null, null, null);
    assert.equal(only(page).lasting, false);
    assert.equal(await page.again(id, "takes"), true);
  });
});

test("forgotten with its chat, a message goes for good, and no other does", async () => {
  const { page, origin, clock } = await ready();
  const id = await page.send("Hello", "refuses");
  const kept = await page.send("Another", "refuses");
  await clock.pass(LOOKED);
  page.messages.forget([id, "unknown"]);
  assert.deepEqual(
    page.messages.list().map((message) => message.id),
    [kept],
  );
  assert.deepEqual(
    origin.copies().map((copy) => copy.text),
    ["Another"],
  );
});

describe("a discarded message", () => {
  async function discarded() {
    const all = await ready();
    const id = await all.page.send("Hello", "drops before");
    await all.clock.pass(LOOKED);
    await all.page.messages.discard(id);
    assert.equal(only(all.page).discarded, true);
    return { ...all, id };
  }

  test("is put back", async () => {
    const { page, id } = await discarded();
    page.messages.restore(id);
    assert.equal(only(page).discarded, false);
    assert.equal(await page.again(id, "takes"), true);
  });

  test("goes for good once the person sends, leaves, or reloads", async () => {
    const sent = await discarded();
    await sent.page.send("Another", "takes");
    assert.deepEqual(sent.page.messages.list(), []);

    const left = await discarded();
    left.page.messages.leave({ context: CONTEXT });
    assert.equal(left.page.messages.list().length, 1, "another place");
    left.page.messages.leave({ context: CONTEXT, chat: CHAT });
    assert.deepEqual(left.origin.copies(), []);

    const again = await discarded();
    again.origin.close(again.page);
    const next = open(again);
    assert.deepEqual(next.messages.at({ context: CONTEXT, chat: CHAT }), []);
    await again.clock.pass(MINDED);
    assert.deepEqual(again.origin.copies(), []);
  });

  test("isn't discarded while another page sends it", async () => {
    const all = await ready();
    const id = await all.page.send("Hello", "drops before");
    await all.clock.pass(LOOKED);
    const other = open(all);
    assert.equal(await all.page.messages.press(id), true);
    await other.messages.discard(id);
    await settle();
    assert.equal(all.origin.copies()[0].discarded, false);
  });
});
