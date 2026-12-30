// A chat's Rename and Delete, in the page's dialogs (page.ts), as its view binds them while it is
// mounted (views/chat.ts). Rename opens on the chat's name and gives it another, on one line, a
// blank one and one of more than 200 characters refused here with the reason. Delete reads the chat
// and names it and what goes with it: a waiting call, a message that wasn't sent, all that was said
// and done in it. It can't be pressed until that is shown, nor while an answer runs in this page,
// and asks again when the chat has changed (chat-deletion.ts). A refusal of the service shows in
// the dialog, which stays open. A deleted chat's notice and the unsent messages the dialog told of
// go with it.
// See ../../docs/chat.md

import { forgetSession } from "./answers.ts";
import { api, problemText } from "./api.ts";
import { ChatDeletion } from "./chat-deletion.ts";
import type { ChatContents, ChatDeletionState } from "./chat-deletion.ts";
import { NAME_LENGTH, chat, chatName, oneLine } from "./domains/chat.ts";
import type { Session } from "./domains/chat.ts";
import { find } from "./find.ts";
import type { Asked } from "./sdk/unsent-messages.ts";
import { readChat, unsent } from "./unsent.ts";

/** What Delete says of a chat while an answer runs in it. */
export const UNDER_WAY = "An answer is under way in this chat. Stop it, or wait for its end.";

/** What Rename says of a blank name. */
export const NAMELESS = "Write a name first.";

/** What the view tells and hears of the chat's actions: `answering`, whether an answer runs in the
 * chat in this page; `renamed`, the chat as the service renamed it; and `deleted`. */
export interface ChatHost {
  answering(): boolean;
  renamed(session: Session): void;
  deleted(): void;
}

/** Why `name`, on one line, can't be a chat's, or undefined. */
export function nameProblem(name: string): string | undefined {
  const { length } = [...name];
  if (length === 0) return NAMELESS;
  if (length <= NAME_LENGTH) return undefined;
  return `A name has at most ${NAME_LENGTH} characters, and this one has ${length}.`;
}

/** What goes with a chat, a sentence each: the calls that wait in it, the messages that weren't
 * sent, and the rest. */
export function goneTexts({ calls, unsent }: { calls: number; unsent: number }): string[] {
  return [
    ...(calls === 0
      ? []
      : [
          calls === 1
            ? "A call waits in it, and will never run."
            : `${calls.toLocaleString("en")} calls wait in it, and will never run.`,
        ]),
    ...(unsent === 0
      ? []
      : [
          unsent === 1
            ? "Your message here that wasn't sent goes too."
            : `Your ${unsent.toLocaleString("en")} messages here that weren't sent go too.`,
        ]),
    "Everything said in it goes, and what its sub-agents did. The analyses that were saved from it stay.",
  ];
}

const CHANGED = "Nothing was deleted: the chat changed. This is what goes now.";

const NOT_FOUND = 404;

const GONE = "This chat is gone already.";

interface Dialog {
  dialog: HTMLDialogElement;
  form: HTMLFormElement;
  problem: HTMLElement;
  submit: HTMLButtonElement;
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

function paragraph(text: string, className = ""): HTMLElement {
  const element = document.createElement("p");
  element.className = className;
  element.textContent = text;
  return element;
}

/** The actions on session `session` of context `context`, until `signal` aborts, which closes their
 * dialogs. */
export class ChatActions {
  #context: string;
  #session: string;
  #host: ChatHost;
  #signal: AbortSignal;
  #rename = dialogOf("chat-rename");
  #delete = dialogOf("chat-delete");
  #opened = 0;
  #deletion: ChatDeletion | undefined;

  constructor(context: string, session: string, host: ChatHost, signal: AbortSignal) {
    this.#context = context;
    this.#session = session;
    this.#host = host;
    this.#signal = signal;
    this.#renaming();
    this.#deleting();
    signal.addEventListener("abort", () => {
      this.#deletion?.cancel();
      this.#rename.dialog.close();
      this.#delete.dialog.close();
    });
  }

  /** Opens Rename on the chat's name, `name`, null while it has none. */
  rename(name: string | null): void {
    const { dialog, problem, submit } = this.#rename;
    this.#opened += 1;
    this.#name.value = name ?? "";
    problem.textContent = "";
    submit.disabled = false;
    dialog.showModal();
  }

  /** Opens Delete on the chat called `name`, and reads what goes with it. */
  delete(name: string): void {
    this.#deletion?.cancel();
    find(this.#delete.dialog, ".chat-delete-name").textContent = name;
    const deletion = new ChatDeletion(
      {
        read: () => this.#read(),
        answering: () => this.#host.answering(),
        remove: () => this.#remove(),
      },
      (state) => this.#show(state),
    );
    this.#deletion = deletion;
    void deletion.look();
    this.#delete.dialog.showModal();
  }

  /** The chat's answer started, went on, or ended in this page. */
  answered(): void {
    this.#deletion?.answered();
  }

  get #name(): HTMLInputElement {
    return find(this.#rename.form, "input[name=name]");
  }

  #renaming(): void {
    const { dialog, form, problem, submit } = this.#rename;
    form.addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        if (submit.disabled) return;
        const name = oneLine(this.#name.value);
        const refused = nameProblem(name);
        problem.textContent = refused ?? "";
        if (refused !== undefined) {
          this.#name.focus();
          return;
        }
        submit.disabled = true;
        const opened = this.#opened;
        void chat(api())
          .rename(this.#context, this.#session, name)
          .then((result) => {
            if (this.#signal.aborted) return;
            if (result.ok) this.#host.renamed(result.data);
            if (opened !== this.#opened) return;
            submit.disabled = false;
            if (result.ok) dialog.close();
            else problem.textContent = problemText(result.problem);
          });
      },
      { signal: this.#signal },
    );
  }

  #deleting(): void {
    const { dialog, form, submit } = this.#delete;
    const title = find<HTMLElement>(dialog, "h2");
    find(form, ".context-costs-room").replaceChildren(
      ...goneTexts({ calls: 1000, unsent: 1000 }).map((text) => paragraph(text)),
      paragraph(CHANGED),
    );
    dialog.addEventListener(
      "close",
      () => {
        if (!dialog.open) this.#deletion?.cancel();
      },
      { signal: this.#signal },
    );
    form.addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        const deletion = this.#deletion;
        if (!deletion || submit.disabled) return;
        title.focus();
        void deletion.delete().then((gone) => {
          if (!gone) return;
          forgetSession(this.#session, gone.unsent);
          dialog.close();
          if (!this.#signal.aborted) this.#host.deleted();
        });
      },
      { signal: this.#signal },
    );
  }

  async #read(): Promise<Asked<ChatContents>> {
    const read = await readChat(this.#context, this.#session);
    if (!read.ok) {
      if (read.trouble.status === NOT_FOUND) unsent().lost(this.#session);
      return read;
    }
    const { active_at, pending } = read.data;
    const messages = unsent()
      .list()
      .filter(({ chat: at, discarded }) => at === this.#session && !discarded);
    return {
      ok: true,
      data: {
        name: chatName(read.data),
        activity: active_at,
        calls: pending.length,
        unsent: messages.map(({ id }) => id),
      },
    };
  }

  async #remove(): Promise<Asked<unknown>> {
    const result = await chat(api()).remove(this.#context, this.#session);
    if (result.ok) return result;
    const { problem } = result;
    return { ok: false, trouble: { status: problem.status, text: problemText(problem) } };
  }

  #show(state: ChatDeletionState): void {
    const { dialog, form, problem, submit } = this.#delete;
    const now = find<HTMLElement>(form, ".context-costs-now");
    submit.disabled = state.at !== "asking" || !state.ready;
    problem.textContent = state.at === "asking" ? (state.problem ?? "") : "";
    if (state.at === "reading") {
      now.replaceChildren(paragraph("Reading the chat…"));
    } else if (state.at === "answering") {
      now.replaceChildren(paragraph(UNDER_WAY));
    } else if (state.at === "unread") {
      const again = document.createElement("button");
      again.type = "button";
      again.textContent = "Read again";
      again.addEventListener("click", () => {
        find<HTMLElement>(dialog, "h2").focus();
        void this.#deletion?.look();
      });
      now.replaceChildren(
        ...(state.gone
          ? [paragraph(GONE)]
          : [
              paragraph(`The chat couldn't be read. ${state.problem}`, "context-uncounted"),
              paragraph("Nothing can be deleted until it is read."),
              again,
            ]),
      );
    } else if (state.at === "asking" && !(state.changed && state.ready)) {
      const { name, calls, unsent } = state.contents;
      find(dialog, ".chat-delete-name").textContent = name;
      now.replaceChildren(
        ...goneTexts({ calls, unsent: unsent.length }).map((text) => paragraph(text)),
        ...(state.changed ? [paragraph(CHANGED, "context-changed")] : []),
      );
    }
  }
}
