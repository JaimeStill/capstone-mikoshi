// The Upload dialog, as the page draws it (page.ts), opened by the header's Upload button: the
// target, the context the files go into, named by its path over a tree browser of its own, an
// sl-context-tree, in which the person picks another; then sl-upload-dropzone over the page's
// uploads (uploads.ts) into the target, and a status line under it of what the target's uploads
// note, as a file already in the context. As it opens, the target is the selected context when its
// path is read and it is explicit, else the root, the tree marks it, expanding down to it, and the
// tree focuses its row; opened by a button that names a context in its data-into, it is that one.
// A context picked in the tree becomes the target once its path is read; the dropzone is disabled
// until then, and stays disabled, a note under it saying why, for a query context and for one
// whose path can't be read. Each target's stored uploads are attached as it becomes the target, so
// one waiting for its file lists. The uploads belong to the page, so closing the dialog leaves
// them running.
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
import { ContextTreeModel } from "./context-tree.ts";
import { pathNames } from "./domains/contexts.ts";
import type { Context, contexts } from "./domains/contexts.ts";
import { find } from "./find.ts";
import { ROOT } from "./selection.ts";
import { uploads } from "./page-uploads.ts";

/** What the dialog says of a query context as the target: why it takes no files. */
export const QUERY_REFUSES =
  "A query context's items are what its filter selects, so no file is uploaded into it.";

/** What the dialog says of a target whose path can't be read. */
export const UNREAD_REFUSES = "The context couldn't be read, so no file is uploaded into it.";

/** The page's Upload dialog, `dialog#upload`, reading contexts through `service`. */
export class UploadDialog {
  #service: ReturnType<typeof contexts>;
  #tree: ContextTree;
  #path: ContextPath;
  #dropzone: UploadDropzone;
  #status: HTMLElement;
  #note: HTMLElement;
  #selected: Context[] | undefined;
  #target = ROOT;
  #model: ContextTreeModel | undefined;

  constructor(service: ReturnType<typeof contexts>) {
    this.#service = service;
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
      if (id !== this.#target) this.#choose(id);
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
      const { command, source } = event as CommandEvent;
      if (command === "show-modal") this.#open((source as HTMLElement | null)?.dataset.into);
    });
  }

  /** Takes `path`, the selected context's path from the root, as the target the dialog opens on;
   * undefined, while it is read or when it can't be, opens it on the root. */
  select(path: Context[] | undefined): void {
    this.#selected = path;
  }

  #open(into?: string): void {
    const model = new ContextTreeModel(this.#service, (nodes) => {
      this.#tree.nodes = nodes;
    });
    this.#model = model;
    const selected = this.#selected;
    const explicit = selected?.at(-1)?.kind === "explicit";
    const path = explicit && selected ? selected : undefined;
    this.#target = path?.at(-1)?.id ?? ROOT;
    this.#tree.selected = this.#target;
    this.#path.names = path ? pathNames(path) : [];
    this.#allow();
    const isElsewhere = into !== undefined && into !== this.#target;
    if (isElsewhere) this.#choose(into);
    void model.expand(ROOT).then(async () => {
      const way = isElsewhere ? await this.#service.path(into) : undefined;
      const down = way ? way.ok && way.data : path;
      if (down && this.#model === model) void model.reveal(down);
    });
  }

  #choose(id: string): void {
    this.#target = id;
    this.#tree.selected = id;
    this.#path.names = undefined;
    this.#dropzone.disabled = true;
    this.#note.hidden = true;
    this.#rows();
    void this.#service.path(id).then((result) => {
      if (this.#target !== id) return;
      const context = result.ok ? result.data.at(-1) : undefined;
      if (result.ok) this.#path.names = pathNames(result.data);
      if (!context) this.#refuse(UNREAD_REFUSES);
      else if (context.kind === "query") this.#refuse(QUERY_REFUSES);
      else this.#allow();
    });
  }

  #allow(): void {
    this.#dropzone.disabled = false;
    this.#note.hidden = true;
    this.#rows();
    void uploads().attach(this.#target);
  }

  #refuse(why: string): void {
    this.#dropzone.disabled = true;
    this.#note.textContent = why;
    this.#note.hidden = false;
  }

  #rows(): void {
    const shared = uploads();
    this.#dropzone.uploads = shared.rows(this.#target);
    this.#status.textContent = shared.notes(this.#target).join(" ");
  }
}
