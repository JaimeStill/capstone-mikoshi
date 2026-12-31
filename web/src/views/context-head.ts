// The head of a context's own view, its Context tab or its Chat tab: the context's path and its
// tabs (context-tabs.ts), and beside them, in the bar that chats and items have (action-bar.ts),
// what can be done with the context: New context, Rename, Move, Tool rules, and, apart, Delete.
// Which of the path, the tabs, and the actions stand is the layout's (arrangement.css). An action
// opens its dialog on the context of the head whose button was pressed (context-actions.ts,
// rules-dialog.ts). One that can't be used says why: the root can't be changed, a query context has
// none beneath it, and a context that was deleted, that is being read, or that couldn't be read has
// none that can. Another view of a context, as its search, has the same head with actions of its
// own (headWith).
// See ../../../docs/client.md

import moved from "@standards-lab/web-icons/octicon/file-moved-16";
import pencil from "@standards-lab/web-icons/octicon/pencil-16";
import plus from "@standards-lab/web-icons/octicon/plus-16";
import shield from "@standards-lab/web-icons/octicon/shield-16";
import trash from "@standards-lab/web-icons/octicon/trash-16";

import { contextActions } from "../context-actions.ts";
import type { ContextAction } from "../context-actions.ts";
import { DELETED, contextPaths, contextsService } from "../page-contexts.ts";
import { rulesDialog } from "../rules-dialog.ts";
import { ROOT } from "../selection.ts";
import { ActionBar, nameHasRoom } from "./action-bar.ts";
import type { BarParts, Refusals } from "./action-bar.ts";
import { contextNav, contextPath, whileShown } from "./context-tabs.ts";
import type { ContextView } from "./context-tabs.ts";

/** What the root's Rename, Move, and Delete say. */
export const ROOT_FIXED = "The root can't be changed.";

/** What a query context's New context says. */
export const QUERY_LEAF = "A query context has none beneath it.";

const READING = "The context is being read.";

const UNREAD = "The context couldn't be read.";

type HeadAction = ContextAction | "rules";

const every = (why: string): Refusals<HeadAction> => ({
  create: why,
  rename: why,
  move: why,
  rules: why,
  delete: why,
});

const refusals = (id: string, unknown: string): Refusals<HeadAction> => {
  if (contextPaths.isGone(id)) return every(DELETED);
  const context = contextPaths.steps(id)?.at(-1);
  if (!context) return every(unknown);
  const fixed = id === ROOT ? ROOT_FIXED : undefined;
  const leaf = context.kind === "query" ? QUERY_LEAF : unknown;
  return {
    create: context.kind === "explicit" ? undefined : leaf,
    rename: fixed,
    move: fixed,
    rules: undefined,
    delete: fixed,
  };
};

/** The `.context-tabs` block of a view of context `id`, `current` the one shown, if it is one of
 * the two, with what `parts` says can be done there, and its bar, until `signal` aborts. */
export function headWith<Id extends string>(
  id: string,
  current: ContextView | undefined,
  parts: Omit<BarParts<Id>, "lead">,
  signal: AbortSignal,
): [HTMLElement, ActionBar<Id>] {
  const path = contextPath(id);
  const nav = contextNav(id, current);
  const tabs = nav.firstElementChild as HTMLElement;
  const lead = {
    parts: [path, nav],
    sized: tabs.lastElementChild as HTMLElement,
    hasRoom: () => {
      if (nav.checkVisibility()) return tabs.scrollWidth <= tabs.clientWidth;
      return !path.checkVisibility() || nameHasRoom(path);
    },
  };
  const bar = new ActionBar<Id>({ ...parts, lead }, signal);
  const block = document.createElement("div");
  block.className = "context-tabs";
  block.append(bar.element);
  void path.querySelector("sl-context-path")?.updateComplete.then(() => bar.fit());
  return [block, bar];
}

/** The `.context-tabs` block of context `id`'s own view `current`, with the context's actions,
 * until `signal` aborts. */
export function contextHead(id: string, current: ContextView, signal: AbortSignal): HTMLElement {
  const open = (action: ContextAction) => () => contextActions().open(action, id);
  const [block, bar] = headWith<HeadAction>(
    id,
    current,
    {
      id: "context",
      label: "Context actions",
      actions: [
        { id: "create", word: "New context", glyph: plus, isMain: true, press: open("create") },
        { id: "rename", word: "Rename", glyph: pencil, folds: true, press: open("rename") },
        { id: "move", word: "Move", glyph: moved, folds: true, press: open("move") },
        {
          id: "rules",
          word: "Tool rules",
          glyph: shield,
          folds: true,
          press: () => rulesDialog().open(id),
        },
        {
          id: "delete",
          word: "Delete",
          glyph: trash,
          folds: true,
          destroys: true,
          press: open("delete"),
        },
      ],
    },
    signal,
  );
  let unknown = READING;
  const draw = () => bar.allow(refusals(id, unknown));
  draw();
  whileShown(block, draw);
  if (contextPaths.steps(id)?.at(-1)?.kind === undefined) {
    void contextsService()
      .path(id, signal)
      .then(() => {
        unknown = UNREAD;
        draw();
      });
  }
  return block;
}
