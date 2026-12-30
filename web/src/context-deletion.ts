// The deletion of one context, as the Delete dialog shows it (context-actions.ts): it counts the
// contexts beneath the context, by the children read of each one down the tree, and the chats in
// all of them, by the total of the read of every context's sessions, and deletes only once it has
// both. A press on Delete counts the chats again first, since the service's delete checks the
// contexts' number alone, by `confirm`, which every delete here sends. When either number has
// changed, nothing is deleted: it counts again and asks with the new numbers, which must stand for
// `hold` before a press deletes, so the second press of a double click never answers a number that
// a person hasn't seen. A count that fails, or that can't be complete, leaves nothing to delete. A
// deletion cancelled before its delete is sent never sends it.
// See ../../docs/contexts.md

import type { Page, Problem, Result } from "@standards-lab/web-app-sdk/api.js";

import { descendants } from "./domains/contexts.ts";
import type { Context } from "./domains/contexts.ts";

/** What a deletion calls: `children`, a page of a context's direct children; `chats`, a page of the
 * sessions of a context and those beneath it, with their total; and `remove`, the delete, `confirm`
 * the number of contexts beneath. */
export interface DeletionService {
  children(id: string, cursor?: string, signal?: AbortSignal): Promise<Result<Page<Context>>>;
  chats(id: string, signal?: AbortSignal): Promise<Result<Page<unknown>>>;
  remove(id: string, confirm: number): Promise<Result<unknown>>;
}

/** The numbers a deletion asks with: the contexts beneath the context, itself left out, and the
 * chats in it and in them. */
export interface Counts {
  contexts: number;
  chats: number;
}

/** A count that failed: what couldn't be counted, and the service's problem, absent when the
 * service answered without a complete number. */
export interface CountFailure {
  what: keyof Counts;
  problem?: Problem;
}

/** Where a deletion stands: counting; not counted, with each failure; asking with its counts,
 * `ready` once a press deletes, `changed` when they replace numbers asked with before, and
 * `problem` the refusal of the last delete; or deleting. */
export type DeletionState =
  | { at: "counting" }
  | { at: "uncounted"; failures: CountFailure[] }
  | { at: "asking"; counts: Counts; ready: boolean; changed: boolean; problem?: Problem }
  | { at: "deleting"; counts: Counts };

const READS = 6;

/** How many contexts are beneath context `id`, at any depth, each once; or why they can't be
 * counted. */
export async function countBeneath(
  service: Pick<DeletionService, "children">,
  id: string,
  signal?: AbortSignal,
): Promise<number | CountFailure> {
  const found = new Set<string>([id]);
  const unread: { id: string; cursor?: string }[] = [{ id }];
  let failure: CountFailure | undefined;
  while (unread.length > 0) {
    await Promise.all(
      unread.splice(0, READS).map(async ({ id: parent, cursor }) => {
        const result = await service.children(parent, cursor, signal);
        if (!result.ok) {
          failure ??= { what: "contexts", problem: result.problem };
          return;
        }
        const { items, more, next } = result.data;
        for (const child of items) {
          if (found.has(child.id)) continue;
          found.add(child.id);
          if (child.kind !== "query") unread.push({ id: child.id });
        }
        if (!more) return;
        if (next === undefined || next === cursor) failure ??= { what: "contexts" };
        else unread.push({ id: parent, cursor: next });
      }),
    );
    if (failure) return failure;
  }
  return found.size - 1;
}

/** The deletion of context `id` over `service`, which calls `show` with each state it takes. */
export class ContextDeletion {
  #service: DeletionService;
  #id: string;
  #show: (state: DeletionState) => void;
  #hold: number;
  #state: DeletionState = { at: "counting" };
  #cancelled = new AbortController();

  constructor(
    service: DeletionService,
    id: string,
    show: (state: DeletionState) => void,
    hold = 500,
  ) {
    this.#service = service;
    this.#id = id;
    this.#show = show;
    this.#hold = hold;
  }

  /** Counts both numbers, then asks with them. */
  async count(): Promise<void> {
    await this.#count(false);
  }

  /** Deletes the context when it is ready to and the numbers it asks with still hold; resolves to
   * whether the context was deleted, a deletion cancelled after its delete was sent included. */
  async delete(): Promise<boolean> {
    const asked = this.#state;
    const { signal } = this.#cancelled;
    if (signal.aborted || asked.at !== "asking" || !asked.ready) return false;
    const { counts } = asked;
    this.#take({ at: "deleting", counts });
    const chats = await this.#chats();
    if (signal.aborted) return false;
    if (typeof chats !== "number") {
      this.#take({ at: "uncounted", failures: [chats] });
      return false;
    }
    if (chats !== counts.chats) {
      await this.#count(true);
      return false;
    }
    const result = await this.#service.remove(this.#id, counts.contexts);
    if (result.ok) return true;
    if (descendants(result.problem) !== undefined) await this.#count(true);
    else {
      const { problem } = result;
      this.#take({ at: "asking", counts, ready: true, changed: false, problem });
    }
    return false;
  }

  /** Ends the deletion: it shows nothing more, and sends no delete it hasn't sent. */
  cancel(): void {
    this.#cancelled.abort();
  }

  async #count(changed: boolean): Promise<void> {
    const { signal } = this.#cancelled;
    this.#take({ at: "counting" });
    const [contexts, chats] = await Promise.all([
      countBeneath(this.#service, this.#id, signal),
      this.#chats(),
    ]);
    if (typeof contexts !== "number" || typeof chats !== "number") {
      const failures = [contexts, chats].filter((count) => typeof count !== "number");
      this.#take({ at: "uncounted", failures });
      return;
    }
    const counts = { contexts, chats };
    this.#take({ at: "asking", counts, ready: !changed, changed });
    if (!changed) return;
    await new Promise((resolve) => setTimeout(resolve, this.#hold));
    this.#take({ at: "asking", counts, ready: true, changed });
  }

  async #chats(): Promise<number | CountFailure> {
    const result = await this.#service.chats(this.#id, this.#cancelled.signal);
    if (!result.ok) return { what: "chats", problem: result.problem };
    return result.data.total ?? { what: "chats" };
  }

  #take(state: DeletionState): void {
    if (this.#cancelled.signal.aborted) return;
    this.#state = state;
    this.#show(state);
  }
}
