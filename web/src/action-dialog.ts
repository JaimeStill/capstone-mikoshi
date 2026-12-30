// The dialogs of the page's actions (page.ts), each a form over an actions row, as what answers
// them takes hold of their parts: the side pane's (context-actions.ts) and a chat's
// (chat-actions.ts).

import { find } from "./find.ts";

/** The parts of an action's dialog: itself, its form, where a refusal shows, and its submit
 * button. */
export interface ActionDialog {
  dialog: HTMLDialogElement;
  form: HTMLFormElement;
  problem: HTMLElement;
  submit: HTMLButtonElement;
}

/** The parts of the page's action dialog with id `id`. */
export function actionDialog(id: string): ActionDialog {
  const dialog = find<HTMLDialogElement>(document, `dialog#${id}`);
  return {
    dialog,
    form: find(dialog, "form"),
    problem: find(dialog, ".context-problem"),
    submit: find(dialog, "button[type=submit]"),
  };
}

/** A paragraph of what an action says, `text`, with the class `className`. */
export function paragraph(text: string, className = ""): HTMLElement {
  const element = document.createElement("p");
  element.className = className;
  element.textContent = text;
  return element;
}
