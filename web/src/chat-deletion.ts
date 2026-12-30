// The deletion of one chat, as its Delete dialog shows it (chat-actions.ts): it reads the chat and
// asks with what goes with it, and a press on Delete reads the chat again before anything is sent.
// When the chat has another name, or anything was said, asked, or left unsent in it since, nothing
// is deleted: it asks again with the chat as it is now, which must stand for `hold` before a press
// deletes, so the second press of a double click never answers what a person hasn't seen. While an
// answer runs in this page, and while the chat can't be read, there is nothing to press; an answer
// that runs elsewhere is the service's to refuse. A deletion cancelled before its delete is sent
// never sends it.
// See ../../docs/chat.md

import type { Asked } from "./sdk/unsent-messages.ts";

const NOT_FOUND = 404;

/** What a deletion asks with: the chat's name, when it was last active, how many calls wait in it,
 * and the ids of its messages that weren't sent. */
export interface ChatContents {
  name: string;
  activity: string;
  calls: number;
  unsent: readonly string[];
}

/** What a deletion calls: `read`, the chat as it is now; `answering`, whether an answer runs in it
 * in this page; and `remove`, the delete. */
export interface ChatDeletionService {
  read(): Promise<Asked<ChatContents>>;
  answering(): boolean;
  remove(): Promise<Asked<unknown>>;
}

/** Where a deletion stands: reading the chat; not read, with the service's problem and whether the
 * chat is gone; waiting for the answer that runs; asking with what goes, `ready` once a press
 * deletes, `changed` when it replaces what was asked with before, and `problem` the refusal of the
 * last delete; or deleting. */
export type ChatDeletionState =
  | { at: "reading" }
  | { at: "unread"; problem: string; gone: boolean }
  | { at: "answering" }
  | { at: "asking"; contents: ChatContents; ready: boolean; changed: boolean; problem?: string }
  | { at: "deleting" };

const isSame = (a: ChatContents, b: ChatContents): boolean =>
  a.name === b.name &&
  a.activity === b.activity &&
  a.calls === b.calls &&
  a.unsent.length === b.unsent.length &&
  a.unsent.every((id) => b.unsent.includes(id));

/** The deletion of a chat over `service`, which calls `show` with each state it takes. */
export class ChatDeletion {
  #service: ChatDeletionService;
  #show: (state: ChatDeletionState) => void;
  #hold: number;
  #state: ChatDeletionState = { at: "reading" };
  #cancelled = false;

  constructor(service: ChatDeletionService, show: (state: ChatDeletionState) => void, hold = 500) {
    this.#service = service;
    this.#show = show;
    this.#hold = hold;
  }

  /** Reads the chat, then asks with what goes with it. */
  async look(): Promise<void> {
    const wait = this.#state.at === "answering";
    const reading = this.#take({ at: "reading" });
    const contents = await this.#read();
    if (contents && this.#state === reading) await this.#ask(contents, false, wait);
  }

  /** An answer started or ended in this page: nothing can be pressed while one runs, and the chat
   * is read again once it has ended. */
  answered(): void {
    const { at } = this.#state;
    if (this.#cancelled || at === "deleting") return;
    const isWaiting = at === "answering";
    if (this.#service.answering()) {
      if (!isWaiting) this.#take({ at: "answering" });
    } else if (isWaiting) void this.look();
  }

  /** Deletes the chat when a press may, and the chat is still as it was asked about. Resolves to
   * what went with it, a deletion cancelled after its delete was sent included, or to undefined
   * when nothing was deleted. */
  async delete(): Promise<ChatContents | undefined> {
    const asked = this.#state;
    if (this.#cancelled || asked.at !== "asking" || !asked.ready) return undefined;
    const { contents } = asked;
    this.#take({ at: "deleting" });
    const now = await this.#read();
    if (!now) return undefined;
    if (!isSame(now, contents)) {
      await this.#ask(now, true, true);
      return undefined;
    }
    const result = await this.#service.remove();
    if (result.ok) return contents;
    const { status, text: problem } = result.trouble;
    if (status === NOT_FOUND) this.#take({ at: "unread", problem, gone: true });
    else this.#take({ at: "asking", contents, ready: true, changed: false, problem });
    return undefined;
  }

  /** Ends the deletion: it shows nothing more, and sends no delete it hasn't sent. */
  cancel(): void {
    this.#cancelled = true;
  }

  async #read(): Promise<ChatContents | undefined> {
    const read = this.#service.answering() ? undefined : await this.#service.read();
    if (this.#cancelled) return undefined;
    if (read === undefined || this.#service.answering()) {
      this.#take({ at: "answering" });
      return undefined;
    }
    if (read.ok) return read.data;
    const { status, text } = read.trouble;
    this.#take({ at: "unread", problem: text, gone: status === NOT_FOUND });
    return undefined;
  }

  async #ask(contents: ChatContents, changed: boolean, wait: boolean): Promise<void> {
    const asking = this.#take({ at: "asking", contents, ready: !wait, changed });
    if (!wait) return;
    await new Promise((resolve) => setTimeout(resolve, this.#hold));
    if (this.#state === asking) this.#take({ at: "asking", contents, ready: true, changed });
  }

  #take(state: ChatDeletionState): ChatDeletionState {
    if (this.#cancelled) return state;
    this.#state = state;
    this.#show(state);
    return state;
  }
}
