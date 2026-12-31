// The Upload dialog, as the page draws it (page.ts), opened by the header's Upload button and by
// an empty context's own: sl-upload-dropzone over the page's uploads (uploads.ts) into the target,
// a status line under it of what the target's uploads note, as a file already in the context, and
// then the target, the context the files go into, named by its path over a tree browser of its
// own, an sl-context-tree, in which the person picks another. The tree offers the explicit
// contexts alone, since a query context's items are what its filter selects. As the dialog opens,
// the target is the context of the view it is opened from, or the root for a query context; the
// tree marks it, expanding down to it, and the tree focuses its row. The dropzone takes files only
// while the target's path shows: at once for a context the page knows, and else once its path is
// read; when it can't be, a note says why, and picking the row again reads it again. Files go into
// the target that shows as they are put in, whatever is picked after. Each target's stored uploads
// are attached as it becomes the target, so one waiting for its file lists. The uploads belong to
// the page, so closing the dialog leaves them running.
// See ../../docs/client.md

import "@standards-lab/web-components/upload-dropzone.js";
import type {
  FilesSelectDetail,
  UploadCancelDetail,
  UploadDropzone,
} from "@standards-lab/web-components/upload-dropzone.js";

import "./components/context-path.ts";
import "./components/context-tree.ts";

import type { ContextPath } from "./components/context-path.ts";
import type { ContextTree, TreeEventDetail } from "./components/context-tree.ts";
import type { PathStep } from "./context-paths.ts";
import { ContextTreeModel } from "./context-tree.ts";
import { pathNames } from "./domains/contexts.ts";
import type { contexts } from "./domains/contexts.ts";
import { find } from "./find.ts";
import { contextPaths, goneText } from "./page-contexts.ts";
import { uploads } from "./page-uploads.ts";
import { ROOT } from "./selection.ts";

/** What the dialog says of a target whose path can't be read. */
export const UNREAD_REFUSES = "The context couldn't be read, so no file is uploaded into it.";

const idsOf = (path: readonly PathStep[] | undefined): string | undefined =>
  path?.map(({ id }) => id).join();

/** The page's Upload dialog, `dialog#upload`, reading contexts through `service`, and opening on
 * the context that `from` gives, by its id: that of the view shown. */
export class UploadDialog {
  #service: ReturnType<typeof contexts>;
  #tree: ContextTree;
  #path: ContextPath;
  #dropzone: UploadDropzone;
  #status: HTMLElement;
  #note: HTMLElement;
  #from: () => string;
  #target = ROOT;
  #isAllowed = false;
  #turn = 0;
  #model: ContextTreeModel | undefined;

  constructor(service: ReturnType<typeof contexts>, from: () => string) {
    this.#service = service;
    this.#from = from;
    const dialog = find<HTMLDialogElement>(document, "dialog#upload");
    this.#tree = find(dialog, "sl-context-tree");
    this.#path = find(dialog, ".upload-target sl-context-path");
    this.#dropzone = find(dialog, "sl-upload-dropzone");
    this.#status = find(dialog, ".upload-status");
    this.#note = find(dialog, ".upload-note");
    const tree = this.#tree;
    tree.addEventListener("expand", (event) => void this.#model?.expand(event.detail.id));
    tree.addEventListener("collapse", (event) => this.#model?.collapse(event.detail.id));
    tree.addEventListener("more", (event) => void this.#model?.more(event.detail.id));
    tree.addEventListener("select", (event) => {
      const { id } = (event as CustomEvent<TreeEventDetail>).detail;
      if (id !== this.#target || !this.#isAllowed) this.#choose(id);
    });
    const shared = uploads();
    shared.addEventListener("change", () => this.#rows());
    this.#dropzone.addEventListener("files-select", (event) =>
      shared.add(this.#target, (event as CustomEvent<FilesSelectDetail>).detail.files),
    );
    this.#dropzone.addEventListener("upload-cancel", (event) =>
      shared.cancel((event as CustomEvent<UploadCancelDetail>).detail.id),
    );
    dialog.addEventListener("command", (event) => {
      if ((event as CommandEvent).command === "show-modal") this.#open();
    });
    if (dialog.open) this.#open();
  }

  #open(): void {
    const model = new ContextTreeModel(
      this.#service,
      (nodes) => {
        this.#tree.nodes = nodes;
      },
      ({ kind }) => kind === "explicit",
    );
    this.#model = model;
    void model.expand(ROOT);
    this.#choose(this.#from(), (path) => void model.reveal(path));
  }

  #choose(id: string, reveal: (path: readonly PathStep[]) => void = () => undefined): void {
    const turn = ++this.#turn;
    const steps = contextPaths.steps(id);
    const kind = steps?.at(-1)?.kind;
    if (kind === "query") {
      this.#choose(ROOT);
      return;
    }
    this.#target = id;
    this.#tree.selected = id;
    this.#isAllowed = false;
    this.#path.names = undefined;
    if (steps && kind === "explicit") this.#allow(steps);
    else this.#refuse();
    if (steps) reveal(steps);
    void this.#service.path(id).then((result) => {
      if (turn !== this.#turn) return;
      if (!result.ok) {
        if (contextPaths.isGone(id)) this.#refuse(goneText(id));
        else if (!this.#isAllowed) this.#refuse(UNREAD_REFUSES);
        return;
      }
      if (result.data.at(-1)?.kind === "query") {
        this.#choose(ROOT);
        return;
      }
      if (idsOf(result.data) !== idsOf(steps)) reveal(result.data);
      this.#allow(result.data);
    });
  }

  #allow(path: readonly PathStep[]): void {
    this.#path.names = pathNames(path);
    if (this.#isAllowed) return;
    this.#isAllowed = true;
    this.#dropzone.disabled = false;
    this.#note.hidden = true;
    this.#rows();
    void uploads().attach(this.#target);
  }

  #refuse(why = ""): void {
    this.#isAllowed = false;
    this.#dropzone.disabled = true;
    this.#note.textContent = why;
    this.#note.hidden = why === "";
    this.#rows();
  }

  #rows(): void {
    const shared = uploads();
    this.#dropzone.uploads = shared.rows(this.#target);
    this.#status.textContent = shared.notes(this.#target).join(" ");
  }
}
