// The contexts' paths of names a page knows, so a view under a context, which opens with its path
// (views/context-tabs.ts), is drawn at once wherever the page has met the context: in a path it
// read, among a context's children, in a row of the list of all chats, or created, renamed, or
// moved here. Each context is kept by its name and its parent, so a renamed or moved one's new path
// is its descendants' as well. A context that was deleted, here or, as a read found, elsewhere, is
// known as gone, and so are those beneath it, until a read finds one of them at another place.
// See ../../docs/client.md

import type { Context, Kind } from "./domains/contexts.ts";
import { ROOT } from "./selection.ts";

/** A context as a path names it, with its kind where what tells of it says that. */
export type PathStep = Pick<Context, "id" | "name"> & Partial<Pick<Context, "kind">>;

interface Known {
  name: string;
  parent?: string;
  kind?: Kind;
}

/** Paths of names, by their contexts' ids; the root's is known from the start. Dispatches `change`
 * each time what it says of a context may differ, and first `gone`, a CustomEvent of its id, as one
 * is found to be deleted. */
export class ContextPaths extends EventTarget {
  #known = new Map<string, Known>([[ROOT, { name: "root", kind: "explicit" }]]);
  #gone = new Map<string, boolean>();
  #changes = 0;

  /** The number of changes told so far, which a read notes as it is asked for. */
  get changes(): number {
    return this.#changes;
  }

  /** Context `id`'s path of names, the root's left out, or undefined when a part isn't known. */
  names(id: string): string[] | undefined {
    return this.steps(id)
      ?.slice(1)
      .map(({ name }) => name);
  }

  /** Context `id`'s path, from the root down to itself, or undefined when a part isn't known. */
  steps(id: string): PathStep[] | undefined {
    const steps: PathStep[] = [];
    for (const step of this.#up(id)) {
      const known = this.#known.get(step);
      if (!known) return undefined;
      steps.push({ id: step, name: known.name, kind: known.kind });
      if (step === ROOT) return steps.reverse();
    }
    return undefined;
  }

  /** Whether context `id`, or one it was beneath, is known to be deleted. */
  isGone(id: string): boolean {
    return this.#up(id).some((step) => this.#gone.has(step));
  }

  /** Whether context `id` is context `above` or, as far as is known, beneath it. */
  isWithin(id: string, above: string): boolean {
    for (const step of this.#up(id)) if (step === above) return true;
    return false;
  }

  /** Whether a context that is gone was known before that, so that it was deleted meanwhile. */
  wasMet(id: string): boolean {
    return this.#up(id).some((step) => this.#gone.get(step));
  }

  /** Takes a read of `path`, from the root down, asked for after `changes` changes. One asked for
   * before a change tells only of contexts not known yet. */
  read(path: readonly PathStep[], changes: number): void {
    this.#tell(path.map((step, at) => this.#learn(step, path[at - 1]?.id, changes)));
  }

  /** Takes `path`, from the root down, as something read before now shows it: it tells only of
   * contexts not known yet. */
  saw(path: readonly PathStep[]): void {
    this.read(path, -1);
  }

  /** Takes `children`, a page of context `parent`'s, asked for after `changes` changes. */
  below(parent: string, children: readonly PathStep[], changes: number): void {
    this.#tell(children.map((step) => this.#learn(step, parent, changes)));
  }

  /** Takes `context` as it was just created, renamed, or moved. */
  changed({ parent_id, ...step }: PathStep & Pick<Context, "parent_id">): void {
    this.#changes += 1;
    this.#tell([this.#learn(step, parent_id ?? undefined, this.#changes)]);
  }

  /** Forgets context `id`, which is gone. */
  gone(id: string): void {
    if (this.#gone.has(id)) return;
    this.#changes += 1;
    this.#gone.set(id, this.#known.delete(id));
    this.dispatchEvent(new CustomEvent<string>("gone", { detail: id }));
    this.#tell([true]);
  }

  #learn({ id, name, kind }: PathStep, parent: string | undefined, changes: number): boolean {
    const before = this.#known.get(id);
    const isLate = changes !== this.#changes;
    if (isLate && (before || this.#gone.has(id))) return false;
    const now: Known = { name, parent, kind: kind ?? before?.kind };
    const wasGone = this.#gone.delete(id);
    this.#known.set(id, now);
    return wasGone || before?.name !== name || before.parent !== parent || before.kind !== now.kind;
  }

  #tell(changes: boolean[]): void {
    if (changes.includes(true)) this.dispatchEvent(new Event("change"));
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
