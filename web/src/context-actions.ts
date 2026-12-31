// What a person does to a context, and the dialog each action opens, as the page draws them
// (page.ts): New context creates an explicit or a query context under an explicit one, a query
// context's filter written in the filter editor; Rename renames the context; Move moves it under a
// parent picked in a tree browser of its own, which opens down to the context's place and offers
// neither the context, with what is beneath it, nor a query context; and Delete names it, says how
// many contexts are beneath it and how many chats are in all of them, and deletes it only once all
// of that is read, asking again when any of it has changed (context-deletion.ts). A view's bar
// opens them (views/context-head.ts), each on the context whose view held the button when it was
// pressed, and a dialog acts on that one alone, whichever is open by the time its form is sent. As
// it opens it reads the context's path again, so it names the context as it is now, and says so
// when it is gone. Each dialog's form calls the contexts service, shows the problem of a refusal,
// the conditions a refused filter names among it, and, on success, closes and tells what changed
// (context-changes.ts).
// See ../../docs/contexts.md

import type { Problem, Result } from "@standards-lab/web-app-sdk/api.js";

import "./components/context-path.ts";
import "./components/context-tree.ts";
import "./components/filter-editor.ts";

import { actionDialog, paragraph } from "./action-dialog.ts";
import type { ActionDialog } from "./action-dialog.ts";
import type { ContextPath } from "./components/context-path.ts";
import type { ContextTree, TreeEventDetail } from "./components/context-tree.ts";
import type { FilterEditor } from "./components/filter-editor.ts";
import { api, problemText } from "./api.ts";
import { tellContext } from "./context-changes.ts";
import { ContextDeletion } from "./context-deletion.ts";
import type { CountFailure, Counts, DeletionService, DeletionState } from "./context-deletion.ts";
import { ContextTreeModel } from "./context-tree.ts";
import { FILTER_FIELDS, pathNames, refusedConditions } from "./domains/contexts.ts";
import type { Context } from "./domains/contexts.ts";
import { sessions } from "./domains/sessions.ts";
import { find } from "./find.ts";
import { GONE, contextPaths, contextProblem, contextsService } from "./page-contexts.ts";
import { ROOT } from "./selection.ts";

/** What can be done to a context in a dialog of this module's. */
export type ContextAction = "create" | "rename" | "move" | "delete";

/** What a refused filter says of its conditions: each refused one's number, counted from 1, and
 * its index in the filter sent. */
export function refusedText(indexes: readonly number[]): string {
  const each = indexes.map((index) => `condition ${index + 1} (filter[${index}])`);
  return `The server refused ${each.join(", ")}.`;
}

const counted = (n: number, one: string): string =>
  `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}`;

/** What a delete takes and what it leaves, a sentence each: the contexts beneath the context, the
 * chats in all of them, and the rules and files. */
export function costTexts({ contexts, chats }: Counts): string[] {
  const where = contexts === 0 ? "in it" : "in it and beneath it";
  return [
    contexts === 0
      ? "No context is beneath it."
      : `It has ${counted(contexts, "context")} beneath it, which ${contexts === 1 ? "goes" : "go"} too.`,
    chats === 0
      ? `No chat is ${contexts === 0 ? "in it" : "in it or beneath it"}.`
      : `${counted(chats, "chat")} ${where} ${chats === 1 ? "goes" : "go"} too, with everything said in ${chats === 1 ? "it" : "them"}.`,
    contexts === 0
      ? "Its tool rules go too. Files and saved analyses stay in Mikoshi, and only leave it."
      : "Their tool rules go too. Files and saved analyses stay in Mikoshi, and only leave these contexts.",
  ];
}

const CHANGED = "Nothing was deleted: the context changed. This is what goes now.";

const NOT_FOUND = 404;

interface Opening {
  id: string;
  name: string;
  busy: boolean;
}

const UNREAD: Record<CountFailure["what"], string> = {
  names: "Its name and place couldn't be read",
  contexts: "The contexts beneath it couldn't be counted",
  chats: "The chats in it couldn't be counted",
};

/** The page's actions on contexts, each in its dialog. */
export class ContextActions {
  readonly #service = contextsService();
  readonly #openings = new Map<HTMLDialogElement, Opening>();
  readonly #open: Record<ContextAction, (id: string) => void>;

  constructor() {
    this.#open = {
      create: this.#create(),
      rename: this.#rename(),
      move: this.#move(),
      delete: this.#delete(),
    };
  }

  /** Opens the dialog of `action` on context `id`, once the page knows its path. */
  open(action: ContextAction, id: string): void {
    this.#open[action](id);
  }

  #opening(parts: ActionDialog, open: (opening: Opening) => void): (id: string) => void {
    const subject = find<ContextPath>(parts.dialog, ".context-subject sl-context-path");
    return (id) => {
      const steps = contextPaths.steps(id);
      const name = steps?.at(-1)?.name;
      if (steps === undefined || name === undefined) return;
      const opening = { id, name, busy: false };
      parts.form.reset();
      this.#openings.set(parts.dialog, opening);
      parts.problem.textContent = "";
      parts.submit.disabled = false;
      subject.names = contextPaths.names(id);
      open(opening);
      parts.dialog.showModal();
    };
  }

  #renew(parts: ActionDialog, opening: Opening): void {
    const subject = find<ContextPath>(parts.dialog, ".context-subject sl-context-path");
    const isIdle = () => this.#openings.get(parts.dialog) === opening && !opening.busy;
    void this.#service.path(opening.id).then((result) => {
      if (!isIdle()) return;
      if (result.ok) subject.names = pathNames(result.data);
      else if (result.problem.status === NOT_FOUND) {
        parts.submit.disabled = true;
        parts.problem.textContent = GONE;
      }
    });
  }

  #submitting(
    parts: ActionDialog,
    submit: (id: string) => Promise<Result<Context>>,
    changed: (context: Context, from: string) => void,
    refused: (problem: Problem) => string = () => "",
  ): void {
    parts.form.addEventListener("submit", (event) => {
      event.preventDefault();
      const opening = this.#openings.get(parts.dialog);
      if (!opening || opening.busy || parts.submit.disabled) return;
      const { id } = opening;
      const from = location.pathname;
      const isShown = () => this.#openings.get(parts.dialog) === opening;
      opening.busy = true;
      parts.submit.disabled = true;
      parts.problem.textContent = "";
      void submit(id).then(async (result) => {
        if (result.ok) {
          if (isShown()) parts.dialog.close();
          changed(result.data, from);
          return;
        }
        const text = await contextProblem(id, result.problem);
        if (!isShown()) return;
        opening.busy = false;
        parts.submit.disabled = false;
        parts.problem.textContent = `${refused(result.problem)} ${text}`.trim();
      });
    });
  }

  #create(): (id: string) => void {
    const parts = actionDialog("context-create");
    const name = find<HTMLInputElement>(parts.form, "input[name=name]");
    const editor = find<FilterEditor>(parts.form, "sl-filter-editor");
    editor.fields = FILTER_FIELDS;
    const kind = () =>
      find<HTMLInputElement>(parts.form, "input[name=kind]:checked").value as Context["kind"];
    parts.form.addEventListener("change", () => {
      editor.hidden = kind() !== "query";
    });
    this.#submitting(
      parts,
      (parent) => {
        editor.refused = [];
        return this.#service.create({
          parent_id: parent,
          name: name.value,
          kind: kind(),
          filter: kind() === "query" ? editor.filter : null,
        });
      },
      (context, from) => tellContext({ change: "made", context, from }),
      (problem) => {
        const refused = kind() === "query" ? refusedConditions(problem) : [];
        editor.refused = refused;
        return refused.length > 0 ? refusedText(refused) : "";
      },
    );
    return this.#opening(parts, (opening) => {
      editor.reset();
      editor.hidden = true;
      this.#renew(parts, opening);
    });
  }

  #rename(): (id: string) => void {
    const parts = actionDialog("context-rename");
    const name = find<HTMLInputElement>(parts.form, "input[name=name]");
    this.#submitting(
      parts,
      (id) => this.#service.rename(id, name.value),
      (context) => tellContext({ change: "changed", context }),
    );
    return this.#opening(parts, (opening) => {
      name.value = opening.name;
      this.#renew(parts, opening);
    });
  }

  #move(): (id: string) => void {
    const parts = actionDialog("context-move");
    const tree = find<ContextTree>(parts.form, "sl-context-tree");
    const target = find<ContextPath>(parts.form, ".context-target sl-context-path");
    let model: ContextTreeModel | undefined;
    let parent: string | undefined;
    let moving: Opening | undefined;
    tree.addEventListener("expand", (event) => void model?.expand(event.detail.id));
    tree.addEventListener("collapse", (event) => model?.collapse(event.detail.id));
    tree.addEventListener("more", (event) => void model?.more(event.detail.id));
    tree.addEventListener("select", (event) => {
      if (!moving || moving.busy) return;
      const { id } = (event as CustomEvent<TreeEventDetail>).detail;
      parent = id;
      tree.selected = id;
      target.names = contextPaths.names(id);
      parts.submit.disabled = contextPaths.isGone(moving.id);
      void this.#service.path(id).then((result) => {
        if (parent === id && result.ok) target.names = pathNames(result.data);
      });
    });
    this.#submitting(
      parts,
      (id) => this.#service.move(id, parent ?? ""),
      (context) => tellContext({ change: "changed", context }),
    );
    return this.#opening(parts, (opening) => {
      const steps = contextPaths.steps(opening.id) ?? [];
      moving = opening;
      parent = undefined;
      tree.selected = undefined;
      tree.start = steps.at(-2)?.id;
      target.names = undefined;
      parts.submit.disabled = true;
      model = new ContextTreeModel(
        this.#service,
        (nodes) => {
          tree.nodes = nodes;
        },
        ({ id, kind }) => kind === "explicit" && id !== opening.id,
      );
      void model.reveal(steps);
      this.#renew(parts, opening);
    });
  }

  #delete(): (id: string) => void {
    const parts = actionDialog("context-delete");
    const title = find<HTMLElement>(parts.dialog, "h2");
    const costs = find<HTMLElement>(parts.form, ".context-costs-now");
    const subject = find<ContextPath>(parts.dialog, ".context-subject sl-context-path");
    const service: DeletionService = {
      path: this.#service.path,
      children: this.#service.children,
      chats: (within, signal) => sessions(api()).all({ within, size: 1 }, signal),
      remove: this.#service.remove,
    };
    let deletion: ContextDeletion | undefined;
    let deleting: string | undefined;
    let shown: DeletionState | undefined;
    const showGone = async (state: DeletionState, id: string) => {
      const { problem } =
        state.at === "uncounted"
          ? (state.failures.find((it) => it.problem?.status === NOT_FOUND) ?? {})
          : state.at === "asking"
            ? state
            : {};
      if (problem?.status !== NOT_FOUND) return;
      if ((await contextProblem(id, problem)) !== GONE || shown !== state) return;
      parts.submit.disabled = true;
      parts.problem.textContent = "";
      costs.replaceChildren(paragraph(GONE));
    };
    const again = document.createElement("button");
    again.type = "button";
    again.textContent = "Try again";
    again.addEventListener("click", () => {
      title.focus();
      void deletion?.count();
    });
    find(parts.form, ".context-costs-room").replaceChildren(
      ...costTexts({ contexts: 1000, chats: 1000 }).map((text) => paragraph(text)),
      paragraph(CHANGED),
    );
    const show = (state: DeletionState) => {
      shown = state;
      if (deleting !== undefined) void showGone(state, deleting);
      if (state.at === "asking") subject.names = state.counts.names;
      parts.submit.disabled = state.at !== "asking" || !state.ready;
      parts.problem.textContent =
        state.at === "asking" && state.problem ? problemText(state.problem) : "";
      if (state.at === "counting") {
        costs.replaceChildren(paragraph("Counting the contexts beneath it and the chats…"));
      } else if (state.at === "uncounted") {
        costs.replaceChildren(
          ...state.failures.map(({ what, problem }) =>
            paragraph(
              `${UNREAD[what]}${problem ? `. ${problemText(problem)}` : "."}`,
              "context-uncounted",
            ),
          ),
          paragraph("Nothing can be deleted until what goes is known."),
          again,
        );
      } else if (state.at === "asking" && !(state.changed && state.ready)) {
        costs.replaceChildren(
          ...costTexts(state.counts).map((text) => paragraph(text)),
          ...(state.changed ? [paragraph(CHANGED, "context-changed")] : []),
        );
      }
    };
    parts.dialog.addEventListener("close", () => {
      if (!parts.dialog.open) deletion?.cancel();
    });
    parts.form.addEventListener("submit", (event) => {
      event.preventDefault();
      const current = deletion;
      const deleted = deleting;
      if (!current || deleted === undefined || parts.submit.disabled) return;
      const parent = contextPaths.steps(deleted)?.at(-2)?.id ?? ROOT;
      const from = location.pathname;
      title.focus();
      void current.delete().then((isDeleted) => {
        if (!isDeleted) return;
        if (deletion === current) parts.dialog.close();
        tellContext({ change: "deleted", deleted, parent, from });
      });
    });
    return this.#opening(parts, ({ id }) => {
      deletion?.cancel();
      deleting = id;
      deletion = new ContextDeletion(service, id, show);
      parts.submit.disabled = true;
      void deletion.count();
    });
  }
}

let shared: ContextActions | undefined;

/** The page's actions on contexts, made on the first call. */
export function contextActions(): ContextActions {
  shared ??= new ContextActions();
  return shared;
}
