// The rows of a context's list, as lit's templates: a file's, a button that opens it, and a failed
// upload's, which stands over the files and holds what can be done with it. Both are
// web-components' row: the icon of the file's type, its name, what marks it, and the rest quiet
// under them, each value whole, a path breaking between its names and a media type at its
// separators. A row and its buttons say whose they are by data-key and data-act, for what keeps the
// focus as the rows change. A failed upload's row can take the focus that its neighbor's buttons
// had. Only the first click of several at one place counts, as the row it acts on may go and leave
// another under the pointer.
// See ../../../docs/client.md

import { html, nothing } from "lit";
import type { TemplateResult } from "lit";
import { repeat } from "lit/directives/repeat.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import { contentIcon } from "@standards-lab/web-components/content-icon.js";
import { formatBytes, formatDate } from "@standards-lab/web-foundation/format.js";
import x from "@standards-lab/web-icons/octicon/x-16";

import "../components/context-path.ts";
import type { FileRow } from "../domains/items.ts";
import { ASKS } from "../uploads.ts";
import type { FailedUpload } from "../uploads.ts";

/** What marks an upload that failed. */
export const UPLOAD_FAILED = "Couldn't be uploaded";

/** What a press on a row does, told the id of what the row shows. */
export type Press = (id: string) => void;

const first =
  (press: Press, id: string) =>
  (event: MouseEvent): void => {
    if (event.detail < 2) press(id);
  };

const icon = (mediaType: string): TemplateResult =>
  html`<span class="row-icon">${unsafeHTML(contentIcon(mediaType))}</span>`;

const status = (text: string, tone?: string): TemplateResult =>
  html` <span class="row-status${tone ? ` row-status-${tone}` : ""}">${text}</span>`;

const bytes = (count: number): TemplateResult =>
  html`<span class="text-nowrap">${formatBytes(count)}</span>`;

const typed = (type: string): TemplateResult[] =>
  type
    .split(/(?<=[/.+-])/)
    .map((part, at) => (at === 0 ? html`${part}` : html`<wbr aria-hidden="true" />${part}`));

const part = (content: unknown): TemplateResult => html`<span class="row-part">${content}</span>`;

const fileItem = (row: FileRow, open: Press): TemplateResult => {
  const { id, name, mediaType, type, size, created, place, mark } = row;
  return html`<li class="row file-row">
    <button type="button" class="row-main" data-key=${id} @click=${first(open, id)}>
      ${icon(mediaType)}
      <span class="row-words"
        ><span class="row-name">${name}</span>${mark ? status(mark.text, mark.tone) : nothing}
        <span class="row-quiet"
          >${part(bytes(size))}${part(typed(type))}${
            place ? part(html`in <sl-context-path .names=${place}></sl-context-path>`) : nothing
          }${part(
            html`<time class="text-nowrap" datetime=${created}
              >${formatDate(new Date(created))}</time
            >`,
          )}</span
        ></span
      >
    </button>
  </li>`;
};

/** The list of the files `rows`, each opened by `open`; `isBusy`, while another page is read. */
export const fileList = (rows: readonly FileRow[], open: Press, isBusy: boolean): TemplateResult =>
  html`<ul class="list-bare" aria-label="Files" aria-busy=${isBusy ? "true" : nothing}>
    ${repeat(
      rows,
      ({ id }) => id,
      (row) => fileItem(row, open),
    )}
  </ul>`;

const failedItem = (upload: FailedUpload, again: Press, leave: Press): TemplateResult => {
  const { id, name, type, size, sent, why, asks } = upload;
  const hint = `leave-${id}-hint`;
  return html`<li class="row" data-key=${id} tabindex="-1">
    <div class="row-main">
      ${icon(type)}
      <span class="row-words"
        ><span class="row-name">${name}</span>${status(UPLOAD_FAILED, "failed")}
        <span class="row-quiet"
          >${part(
            sent === undefined ? bytes(size) : html`${bytes(sent)} of ${bytes(size)} sent`,
          )}${part(why)}${asks ? part(ASKS) : nothing}</span
        ></span
      >
    </div>
    <div class="row-actions">
      <button
        type="button"
        class="button"
        data-act="again"
        aria-description=${name}
        @click=${first(again, id)}
      >
        Try again
      </button>
      <button
        type="button"
        class="glyph-button"
        data-act="leave"
        aria-label="Leave it out"
        aria-description=${name}
        interestfor=${hint}
        @click=${first(leave, id)}
      >
        ${unsafeHTML(x)}
      </button>
      <div id=${hint} class="glyph-hint" popover="hint" aria-hidden="true">Leave it out</div>
    </div>
  </li>`;
};

/** The list of the uploads `failed`, each with a button that tries it `again` and one that leaves
 * it out. */
export const failedList = (
  failed: readonly FailedUpload[],
  again: Press,
  leave: Press,
): TemplateResult =>
  html`<ul class="list-bare failed-uploads" aria-label="Files that couldn't be uploaded">
    ${repeat(
      failed,
      ({ id }) => id,
      (upload) => failedItem(upload, again, leave),
    )}
  </ul>`;
