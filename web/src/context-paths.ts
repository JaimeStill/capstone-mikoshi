// The contexts' paths of names a page knows, so a view under a context, which opens with its path
// (views/context-tabs.ts), is drawn at once wherever the page has met the context: in a path it
// read, among a context's children, in a row of the list of all chats, or created, renamed, or
// moved here. Each context is kept by its name and its parent, so a renamed or moved one's new path
// is its descendants' as well.
// See ../../docs/client.md

import type { Context } from "./domains/contexts.ts";
import { ROOT } from "./selection.ts";

/** A context as a path names it. */
export type PathStep = Pick<Context, "id" | "name">;

/** Paths of names, by their contexts' ids; the root's is known from the start. */
export class ContextPaths {
  #known = new Map<string, { name: string; parent?: string }>();
  #changes = 0;

  /** The number of changes told so far, which a read notes as it is asked for. */
  get changes(): number {
    return this.#changes;
  }

  /** Context `id`'s path of names, the root's left out, or undefined when a part isn't known. */
  names(id: string): string[] | undefined {
    const names: string[] = [];
    for (const step of this.#up(id)) {
      if (step === ROOT) return names.reverse();
      const known = this.#known.get(step);
      if (!known) return undefined;
      names.push(known.name);
    }
    return undefined;
  }

  /** Whether context `id` is context `above` or, as far as is known, beneath it. */
  isWithin(id: string, above: string): boolean {
    for (const step of this.#up(id)) if (step === above) return true;
    return false;
  }

  /** Takes a read of `path`, from the root down, asked for after `changes` changes. One asked for
   * before a change tells only of contexts not known yet. */
  read(path: readonly PathStep[], changes: number): void {
    path.forEach(({ id, name }, at) => {
      if (changes === this.#changes || !this.#known.has(id)) {
        this.#known.set(id, { name, parent: path[at - 1]?.id });
      }
    });
  }

  /** Takes `path`, from the root down, as something read before now shows it: it tells only of
   * contexts not known yet. */
  saw(path: readonly PathStep[]): void {
    this.read(path, -1);
  }

  /** Takes `children`, a page of context `parent`'s, asked for after `changes` changes. */
  below(parent: string, children: readonly PathStep[], changes: number): void {
    for (const { id, name } of children) {
      if (changes === this.#changes || !this.#known.has(id)) this.#known.set(id, { name, parent });
    }
  }

  /** Takes `context` as it was just created, renamed, or moved. */
  changed({ id, name, parent_id }: Pick<Context, "id" | "name" | "parent_id">): void {
    this.#changes += 1;
    this.#known.set(id, { name, parent: parent_id ?? undefined });
  }

  /** Forgets context `id`, which is gone. */
  gone(id: string): void {
    this.#changes += 1;
    this.#known.delete(id);
  }

  #up(id: string): string[] {
    const steps: string[] = [];
    for (let at: string | undefined = id; at !== undefined && !steps.includes(at);) {
      steps.push(at);
      at = this.#known.get(at)?.parent;
    }
    return steps;
  }
}
