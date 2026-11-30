// The side pane's context tree, as the app holds it: each context the tree has read, with the
// children read so far a page at a time through the contexts service's children route, and which
// are expanded and loading, handed to the tree browser (components/context-tree.ts) as its nodes
// after each change. The tree starts at the root context. Expanding a context reads its first
// page of children, once; reading more reads the next page from the last page's cursor; revealing
// a context's path expands each of its ancestors, reading pages until the next one down shows.
// See ../../docs/client.md

import type { TreeNode } from "./components/tree-rows.ts";
import type { Context, contexts } from "./domains/contexts.ts";
import { ROOT } from "./selection.ts";

/** What the tree reads through: the contexts service's children route. */
export type ChildrenReader = Pick<ReturnType<typeof contexts>, "children">;

interface Entry {
  id: string;
  name: string;
  kind: Context["kind"];
  expanded: boolean;
  children?: string[];
  next?: string;
  more: boolean;
  reading?: Promise<boolean>;
}

/** The context tree's state over `reader`, which calls `show` with the nodes after each change. */
export class ContextTreeModel {
  #reader: ChildrenReader;
  #show: (nodes: TreeNode[]) => void;
  #entries = new Map<string, Entry>();

  constructor(reader: ChildrenReader, show: (nodes: TreeNode[]) => void) {
    this.#reader = reader;
    this.#show = show;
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
      const read = entry.children?.map((id) => this.#entries.get(id) as Entry);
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
    for (let at = 0; at < path.length - 1; at++) {
      const entry = this.#entries.get(path[at].id);
      if (!entry) return;
      await this.expand(entry.id);
      const below = path[at + 1].id;
      while (!entry.children?.includes(below)) {
        if (!entry.more || !(await this.#read(entry))) return;
      }
    }
  }

  #read(entry: Entry): Promise<boolean> {
    entry.reading ??= this.#reader.children(entry.id, entry.next).then((result) => {
      entry.reading = undefined;
      if (result.ok) {
        const page = result.data;
        for (const { id, name, kind } of page.items) {
          if (!this.#entries.has(id)) {
            this.#entries.set(id, { id, name, kind, expanded: false, more: false });
          }
        }
        entry.children = [...(entry.children ?? []), ...page.items.map(({ id }) => id)];
        entry.more = page.more;
        entry.next = page.next;
      } else if (entry.children === undefined) {
        entry.expanded = false;
      }
      this.#changed();
      return result.ok;
    });
    this.#changed();
    return entry.reading;
  }

  #changed(): void {
    this.#show(this.nodes());
  }
}
