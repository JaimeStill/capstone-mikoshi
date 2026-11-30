// The tree browser's rows and keys, apart from its rendering: the nodes it takes, the rows they
// show, flattened in document order, and what a key press on a row asks for, as the WAI-ARIA tree
// pattern binds the keys. It touches no DOM, so its logic runs anywhere.
// See https://www.w3.org/WAI/ARIA/apg/patterns/treeview/

/** A node of the tree, as a host hands it in: its id, its name, and its kind, shown beside the
 * name; whether it may have children, `expandable`; whether it is open, `expanded`; its children
 * once the host has any, `children`, undefined until it has read them; whether more children
 * follow those, `more`; and whether the host is reading them, `loading`. */
export interface TreeNode {
  id: string;
  name: string;
  kind: string;
  expandable: boolean;
  expanded?: boolean;
  children?: readonly TreeNode[];
  more?: boolean;
  loading?: boolean;
}

/** One row the tree shows: a node's, or the "more" row closing an expanded node's children when
 * more follow them. `key` is the node's id, or `more:` and the parent's id; `id` is the node's id,
 * or the parent's on a "more" row; `parent` is the key of the row the row is under; `level`,
 * `position`, and `size` are its aria-level, aria-posinset, and aria-setsize. */
export interface Row {
  key: string;
  id: string;
  more: boolean;
  node: TreeNode;
  parent: string | undefined;
  level: number;
  position: number;
  size: number;
}

/** The rows `nodes` show, in document order: each node, then, while it is expanded, its
 * children's rows and its "more" row when more follow. */
export function visibleRows(nodes: readonly TreeNode[]): Row[] {
  const rows: Row[] = [];
  const walk = (level: readonly TreeNode[], parent: TreeNode | undefined, depth: number): void => {
    const size = level.length + (parent?.more ? 1 : 0);
    level.forEach((node, index) => {
      rows.push({
        key: node.id,
        id: node.id,
        more: false,
        node,
        parent: parent?.id,
        level: depth,
        position: index + 1,
        size,
      });
      if (node.expanded && node.children) walk(node.children, node, depth + 1);
    });
    if (parent?.more) {
      rows.push({
        key: `more:${parent.id}`,
        id: parent.id,
        more: true,
        node: parent,
        parent: parent.id,
        level: depth,
        position: size,
        size,
      });
    }
  };
  walk(nodes, undefined, 1);
  return rows;
}

/** What a key press on a row asks for: focus a row by its key; expand, collapse, or select a node
 * by its id; or read more of a node's children, by the node's id. */
export type Action =
  | { focus: string }
  | { expand: string }
  | { collapse: string }
  | { select: string }
  | { more: string };

/** What pressing `key` on the row keyed `active` asks for, among `rows`, or undefined when the key
 * means nothing there: Up and Down move to the previous and next row, Home and End to the first
 * and last; Right expands a closed node or moves to an open one's first child; Left collapses an
 * open node or moves to the row's parent; Enter or Space selects a node, or reads more on a "more"
 * row. */
export function keyAction(rows: readonly Row[], active: string, key: string): Action | undefined {
  const index = rows.findIndex((row) => row.key === active);
  if (index < 0) return undefined;
  const row = rows[index];
  const focus = (at: Row | undefined) => (at ? { focus: at.key } : undefined);
  switch (key) {
    case "ArrowDown":
      return focus(rows[index + 1]);
    case "ArrowUp":
      return focus(rows[index - 1]);
    case "Home":
      return focus(rows[0]);
    case "End":
      return focus(rows.at(-1));
    case "ArrowRight":
      if (row.more || !row.node.expandable) return undefined;
      if (!row.node.expanded) return { expand: row.id };
      return rows[index + 1]?.parent === row.key ? focus(rows[index + 1]) : undefined;
    case "ArrowLeft":
      if (!row.more && row.node.expandable && row.node.expanded) return { collapse: row.id };
      return focus(rows.find(({ key }) => key === row.parent));
    case "Enter":
    case " ":
      return row.more ? { more: row.id } : { select: row.id };
    default:
      return undefined;
  }
}
