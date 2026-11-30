// The side pane's actions on the selected context, and the dialog each opens, as the page draws them
// (page.ts): New context creates an explicit or a query context under the selected explicit
// context, a query context's filter written in the filter editor; Rename renames the selected
// context; Move moves it under a parent picked in a tree browser of its own; and Delete deletes it,
// asking again with the count of its descendants when it has any. The root offers neither Rename,
// Move, nor Delete, and a query context, a leaf, offers no New context, saying why. Each dialog's
// form calls the contexts service, shows the problem of a refusal, the conditions a refused filter
// names among it, and, on success, closes and tells the host what changed.
// See ../../docs/contexts.md

import "./components/context-path.ts";
import "./components/context-tree.ts";
import "./components/filter-editor.ts";

import type { Problem } from "@standards-lab/web-app-sdk/api.js";

import type { ContextPath } from "./components/context-path.ts";
import type { ContextTree, TreeEventDetail } from "./components/context-tree.ts";
import type { FilterEditor } from "./components/filter-editor.ts";
import { ContextTreeModel } from "./context-tree.ts";
import { descendants, FILTER_FIELDS, pathNames, refusedConditions } from "./domains/contexts.ts";
import type { Context, contexts } from "./domains/contexts.ts";
import { ROOT } from "./selection.ts";

/** The contexts service the actions call. */
export type ContextsService = ReturnType<typeof contexts>;

/** What the actions tell the app once a change lands: the context created, the context renamed or
 * moved, as the server answered it, and the context deleted, as it was. */
export interface ActionHost {
  created(context: Context): void;
  changed(context: Context): void;
  deleted(context: Context): void;
}

/** The text a problem shows: its title, then its detail when it has one. */
export function problemText(problem: Problem): string {
  return problem.detail ? `${problem.title}: ${problem.detail}` : problem.title;
}

/** What a refused filter says of its conditions: each refused one's number, counted from 1, and
 * its index in the filter sent. */
export function refusedText(indexes: readonly number[]): string {
  const each = indexes.map((index) => `condition ${index + 1} (filter[${index}])`);
  return `The server refused ${each.join(", ")}.`;
}

interface Dialog {
  dialog: HTMLDialogElement;
  form: HTMLFormElement;
  problem: HTMLElement;
  submit: HTMLButtonElement;
}

function find<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`the page has no ${selector}`);
  return element;
}

function dialogOf(id: string): Dialog {
  const dialog = find<HTMLDialogElement>(document, `dialog#${id}`);
  return {
    dialog,
    form: find(dialog, "form"),
    problem: find(dialog, ".context-problem"),
    submit: find(dialog, "button[type=submit]"),
  };
}

/** The actions in `side`, the side pane, over `service`, telling `host` what changed. */
export class ContextActions {
  #service: ContextsService;
  #host: ActionHost;
  #buttons: Record<"create" | "rename" | "move" | "delete", HTMLButtonElement>;
  #note: HTMLElement;
  #path: Context[] | undefined;
  #busy = false;

  constructor(side: ParentNode, service: ContextsService, host: ActionHost) {
    this.#service = service;
    this.#host = host;
    const button = (action: string) => find<HTMLButtonElement>(side, `[data-action="${action}"]`);
    this.#buttons = {
      create: button("create"),
      rename: button("rename"),
      move: button("move"),
      delete: button("delete"),
    };
    this.#note = find(side, ".context-actions-note");
    this.#create();
    this.#rename();
    this.#move();
    this.#delete();
  }

  /** Acts on the context `path` ends at, the selected context's path from the root; undefined,
   * while it is read or when it can't be, disables every action. */
  select(path: Context[] | undefined): void {
    this.#path = path;
    const context = path?.at(-1);
    const root = context?.id === ROOT;
    this.#buttons.create.disabled = !context || context.kind === "query";
    this.#note.hidden = context?.kind !== "query";
    for (const action of ["rename", "move", "delete"] as const) {
      this.#buttons[action].hidden = root;
      this.#buttons[action].disabled = !context || root;
    }
  }

  get #context(): Context | undefined {
    return this.#path?.at(-1);
  }

  #opening(parts: Dialog, open: (context: Context) => void): void {
    parts.dialog.addEventListener("command", (event) => {
      const context = this.#context;
      if ((event as CommandEvent).command !== "show-modal") return;
      if (!context) {
        event.preventDefault();
        return;
      }
      parts.form.reset();
      parts.problem.textContent = "";
      for (const subject of parts.dialog.querySelectorAll<ContextPath>(
        ".context-subject sl-context-path",
      )) {
        subject.names = pathNames(this.#path ?? []);
      }
      open(context);
    });
  }

  #submitting(parts: Dialog, submit: (context: Context) => Promise<void>): void {
    parts.form.addEventListener("submit", (event) => {
      event.preventDefault();
      const context = this.#context;
      if (!context || this.#busy) return;
      this.#busy = true;
      parts.submit.disabled = true;
      parts.problem.textContent = "";
      void submit(context).finally(() => {
        this.#busy = false;
        parts.submit.disabled = false;
      });
    });
  }

  #create(): void {
    const parts = dialogOf("context-create");
    const name = find<HTMLInputElement>(parts.form, "input[name=name]");
    const editor = find<FilterEditor>(parts.form, "sl-filter-editor");
    editor.fields = FILTER_FIELDS;
    const kind = () =>
      find<HTMLInputElement>(parts.form, "input[name=kind]:checked").value as Context["kind"];
    parts.form.addEventListener("change", () => {
      editor.hidden = kind() !== "query";
    });
    this.#opening(parts, () => {
      editor.reset();
      editor.hidden = true;
    });
    this.#submitting(parts, async (parent) => {
      const query = kind() === "query";
      editor.refused = [];
      const result = await this.#service.create({
        parent_id: parent.id,
        name: name.value,
        kind: kind(),
        filter: query ? editor.filter : null,
      });
      if (result.ok) {
        parts.dialog.close();
        this.#host.created(result.data);
        return;
      }
      const refused = query ? refusedConditions(result.problem) : [];
      editor.refused = refused;
      parts.problem.textContent = [
        ...(refused.length > 0 ? [refusedText(refused)] : []),
        problemText(result.problem),
      ].join(" ");
    });
  }

  #rename(): void {
    const parts = dialogOf("context-rename");
    const name = find<HTMLInputElement>(parts.form, "input[name=name]");
    this.#opening(parts, (context) => {
      name.value = context.name;
    });
    this.#submitting(parts, async (context) => {
      const result = await this.#service.rename(context.id, name.value);
      if (!result.ok) {
        parts.problem.textContent = problemText(result.problem);
        return;
      }
      parts.dialog.close();
      this.#host.changed(result.data);
    });
  }

  #move(): void {
    const parts = dialogOf("context-move");
    const tree = find<ContextTree>(parts.form, "sl-context-tree");
    const target = find<ContextPath>(parts.form, ".context-target sl-context-path");
    let model: ContextTreeModel | undefined;
    let parent: string | undefined;
    tree.addEventListener("expand", (event) => void model?.expand(event.detail.id));
    tree.addEventListener("collapse", (event) => model?.collapse(event.detail.id));
    tree.addEventListener("more", (event) => void model?.more(event.detail.id));
    tree.addEventListener("select", (event) => {
      const { id } = (event as CustomEvent<TreeEventDetail>).detail;
      parent = id;
      tree.selected = id;
      parts.submit.disabled = false;
      void this.#service.path(id).then((result) => {
        if (parent === id) target.names = result.ok ? pathNames(result.data) : undefined;
      });
    });
    this.#opening(parts, () => {
      parent = undefined;
      tree.selected = undefined;
      target.names = undefined;
      parts.submit.disabled = true;
      model = new ContextTreeModel(this.#service, (nodes) => {
        tree.nodes = nodes;
      });
      void model.expand(ROOT);
    });
    this.#submitting(parts, async (context) => {
      if (parent === undefined) return;
      const result = await this.#service.move(context.id, parent);
      if (!result.ok) {
        parts.problem.textContent = problemText(result.problem);
        return;
      }
      parts.dialog.close();
      this.#host.changed(result.data);
    });
  }

  #delete(): void {
    const parts = dialogOf("context-delete");
    const count = find<HTMLElement>(parts.form, ".context-descendants");
    let confirm: number | undefined;
    const ask = (n: number | undefined) => {
      confirm = n;
      count.hidden = n === undefined;
      count.textContent =
        n === undefined
          ? ""
          : `It has ${n} ${n === 1 ? "descendant" : "descendants"}, which the delete removes too.`;
      parts.submit.textContent =
        n === undefined
          ? "Delete"
          : `Delete it and its ${n} ${n === 1 ? "descendant" : "descendants"}`;
    };
    this.#opening(parts, () => ask(undefined));
    this.#submitting(parts, async (context) => {
      const result = await this.#service.remove(context.id, confirm);
      if (result.ok) {
        parts.dialog.close();
        this.#host.deleted(context);
        return;
      }
      const n = descendants(result.problem);
      if (n !== undefined) ask(n);
      else parts.problem.textContent = problemText(result.problem);
    });
  }
}
