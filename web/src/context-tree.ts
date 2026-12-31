// A context tree, the side pane's or a dialog's, as the app holds it: each context the tree has
// read, with the children read so far a page at a time through the contexts service's children
// route, and which are expanded and loading, handed to the tree browser
// (components/context-tree.ts) as its nodes after each change. The tree starts at the root
// context. Expanding a context reads its first page of children, once; reading more reads the next
// page from the last page's cursor; revealing a context's path expands each of its ancestors,
// reading pages until the next one down shows. A context created, renamed, or moved takes its
// place by name among its parent's children read so far, unless it sorts past them while more are
// unread, where a later page reads it; a context deleted leaves the tree with its subtree, and a
// page asked for before that doesn't bring it back.
// See ../../docs/client.md

import type { TreeNode } from "./components/tree-rows.ts";
import type { Context, contexts } from "./domains/contexts.ts";
import { ROOT } from "./selection.ts";

/** What the tree reads through: the contexts service's children route. */
export type ChildrenReader = Pick<ReturnType<typeof contexts>, "children">;

interface Entry {
  id: string;
  parent?: string;
  name: string;
  kind: Context["kind"];
  expanded: boolean;
  children?: string[];
  next?: string;
  more: boolean;
  reading?: Promise<boolean>;
}

/** Whether a tree offers a context. */
export type Offers = (context: Pick<Context, "id" | "kind">) => boolean;

/** The context tree's state over `reader`, which calls `show` with the nodes after each change. A
 * context that `offers` refuses is left out, with what is beneath it; the root never is. */
export class ContextTreeModel {
  #reader: ChildrenReader;
  #show: (nodes: TreeNode[]) => void;
  #offers: Offers;
  #entries = new Map<string, Entry>();
  #removed: string[] = [];

  constructor(
    reader: ChildrenReader,
    show: (nodes: TreeNode[]) => void,
    offers: Offers = () => true,
  ) {
    this.#reader = reader;
    this.#show = show;
    this.#offers = offers;
    this.#entries.set(ROOT, {
      id: ROOT,
      name: "root",
      kind: "explicit",
      expanded: false,
      more: false,
    });
  }

  /** The tree's nodes: the root context's, with each expanded context's children read so far. */
  nodes(): TreeNode[] {
    const node = (entry: Entry): TreeNode => {
      const read = entry.children?.map((id) => this.#entries.get(id) as Entry).filter(this.#offers);
      const expandable = entry.kind === "explicit" && !(read?.length === 0 && !entry.more);
      return {
        id: entry.id,
        name: entry.name,
        kind: entry.kind,
        expandable,
        expanded: expandable && entry.expanded,
        children: read?.map(node),
        more: entry.more,
        loading: entry.reading !== undefined,
      };
    };
    return [node(this.#entries.get(ROOT) as Entry)];
  }

  /** Expands context `id`, once the tree holds it, reading its first page of children unless it
   * has; resolves once they are read. */
  async expand(id: string): Promise<void> {
    const entry = this.#entries.get(id);
    if (!entry || entry.kind !== "explicit") return;
    entry.expanded = true;
    this.#changed();
    if (entry.children === undefined) await this.#read(entry);
  }

  /** Collapses context `id`, keeping the children it has read. */
  collapse(id: string): void {
    const entry = this.#entries.get(id);
    if (!entry) return;
    entry.expanded = false;
    this.#changed();
  }

  /** Reads context `id`'s next page of children, when more follow those read; resolves once it is
   * read. */
  async more(id: string): Promise<void> {
    const entry = this.#entries.get(id);
    if (entry?.more) await this.#read(entry);
  }

  /** Expands each context of `path`, a context's path from the root, above the context itself,
   * reading each one's pages until the next context down is among its children or none are left;
   * resolves once the context shows, or once a read fails or the path leaves the tree. */
  async reveal(path: readonly Pick<Context, "id">[]): Promise<void> {
    const before = this.#removed.length;
    for (let at = 0; at < path.length - 1; at++) {
      const entry = this.#entries.get(path[at].id);
      if (!entry) return;
      await this.expand(entry.id);
      const below = path[at + 1].id;
      while (!entry.children?.includes(below)) {
        if (this.#removed.includes(below, before)) return;
        if (!entry.more || !(await this.#read(entry))) return;
      }
    }
  }

  /** Places `context`, created, renamed, or moved, in the tree under its parent, by name among the
   * children the parent has read, unless the parent hasn't read them or it sorts past them while
   * more follow. */
  put(context: Pick<Context, "id" | "parent_id" | "name" | "kind">): void {
    let entry = this.#entries.get(context.id);
    if (entry) this.#detach(entry);
    else {
      entry = {
        id: context.id,
        name: context.name,
        kind: context.kind,
        expanded: false,
        more: false,
      };
      this.#entries.set(entry.id, entry);
    }
    entry.name = context.name;
    entry.parent = context.parent_id ?? undefined;
    this.#attach(entry);
    this.#changed();
  }

  /** Takes context `id` and its subtree out of the tree, and out of the pages being read. */
  remove(id: string): void {
    this.#removed.push(id);
    const entry = this.#entries.get(id);
    if (!entry || id === ROOT) return;
    this.#detach(entry);
    const drop = (at: Entry): void => {
      this.#entries.delete(at.id);
      for (const child of at.children ?? []) {
        const below = this.#entries.get(child);
        if (below) drop(below);
      }
    };
    drop(entry);
    this.#changed();
  }

  #detach(entry: Entry): void {
    const parent = entry.parent === undefined ? undefined : this.#entries.get(entry.parent);
    if (parent?.children) parent.children = parent.children.filter((id) => id !== entry.id);
  }

  #attach(entry: Entry): void {
    const parent = entry.parent === undefined ? undefined : this.#entries.get(entry.parent);
    if (!parent?.children) return;
    const names = parent.children.map((id) => this.#entries.get(id)?.name ?? "");
    let index = names.findIndex((name) => entry.name < name);
    if (index === -1) {
      if (parent.more) return;
      index = names.length;
    }
    parent.children = parent.children.toSpliced(index, 0, entry.id);
  }

  #read(entry: Entry): Promise<boolean> {
    entry.reading ??= this.#pages(entry).then((isRead) => {
      entry.reading = undefined;
      this.#changed();
      return isRead;
    });
    this.#changed();
    return entry.reading;
  }

  async #pages(entry: Entry): Promise<boolean> {
    for (;;) {
      const before = this.#removed.length;
      const result = await this.#reader.children(entry.id, entry.next);
      if (!result.ok) {
        if (entry.children === undefined) entry.expanded = false;
        return false;
      }
      const page = result.data;
      const items = page.items.filter(({ id }) => !this.#removed.includes(id, before));
      for (const { id, name, kind } of items) {
        if (this.#entries.has(id)) continue;
        this.#entries.set(id, { id, parent: entry.id, name, kind, expanded: false, more: false });
      }
      const read = entry.children ?? [];
      const ids = items.map(({ id }) => id);
      entry.children = [...read, ...ids.filter((id) => !read.includes(id))];
      entry.more = page.more;
      entry.next = page.next;
      if (!page.more || items.some(this.#offers)) return true;
    }
  }

  #changed(): void {
    this.#show(this.nodes());
  }
}
