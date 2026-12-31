// The context view: the context's head (context-head.ts), then the files the context covers, in the
// client's own rows (file-rows.ts), a page at a time in sl-pagination, each mapped from the API's
// item (domains/items.ts), an item covered from below with its place beneath this context, each
// placement's path read once a view. The view is a column of fixed rows around one region, the
// list, which takes the height the rows leave it and scrolls inside, the pager's summary and
// controls in view. The first page is read at the service's default size; a page or page size asked
// for is read in its place, the old rows staying until it is, abandoning a read still running. A
// read that fails says why in the rows' place, and is tried again there. Once the context is known
// to be deleted, as the 404 of a read tells too, that place says so, with the way to the root,
// under the uploads that failed there, and the person stays. Opening an item navigates to its item
// view under the context. With no files there is no pager: the list says why, and an explicit
// context offers Upload, which opens on it, and a query context its filter (filter-dialog.ts).
//
// Files are uploaded from the header's Upload dialog (upload-dialog.ts); on mounting, the view
// attaches the context's stored uploads (uploads.ts), so one completed before a reload is placed,
// and each item placed in the context reads the list's page again. The context's failed uploads
// stand first, on the first page. Try again goes on with one, and first asks for its file when the
// page no longer has it, and Leave it out discards one. One whose item the list's page holds as
// placed in the context is done, so a file never stands as both. A failed upload that arrives moves
// no row that a person points at, that has the focus, or that a scrolled list shows: a list longer
// than its region is scrolled by as much as came over them, and a shorter one takes the upload in
// once the person is done there. While one is out of sight, a button at the end of the summary's
// line leads to it, taking no room. As rows go, the focus stays with what it was on, or goes to the
// row of the nearest failed upload, not to its buttons, so that a key held down does nothing to it,
// or to the view's heading.
//
// The root context's view is at the base, which sets the root's id as the `context` attribute; a
// route that names a context sets its id. It renders into light DOM, so the page's sheets style it.
// Loaded on its first visit.
// See ../../../docs/client.md

import { html, nothing, render } from "lit";
import type { TemplateResult } from "lit";

import type { Problem } from "@standards-lab/web-app-sdk/api.js";
import "@standards-lab/web-components/pagination.js";
import type {
  PageChangeDetail,
  PageSizeChangeDetail,
} from "@standards-lab/web-components/pagination.js";

import { api, problemText } from "../api.ts";
import { RowKeys } from "../components/row-keys.ts";
import type { Context } from "../domains/contexts.ts";
import {
  NOTHING_FITS,
  NOTHING_HERE,
  READING,
  fileRow,
  items,
  placeBelow,
} from "../domains/items.ts";
import type { FileRow, PageQuery } from "../domains/items.ts";
import { openFilter } from "../filter-dialog.ts";
import { go } from "../navigate.ts";
import { contextPaths, contextsService, goneText } from "../page-contexts.ts";
import { ROOT } from "../selection.ts";
import { uploads } from "../page-uploads.ts";
import type { FailedUpload, PlacedDetail } from "../uploads.ts";
import { contextHead } from "./context-head.ts";
import { itemHref, nothingAt, whileShown } from "./context-tabs.ts";
import { failedList, fileList } from "./file-rows.ts";

/** The context view's tag, which the router mounts. */
export const contextTag = "app-context";

const NOT_FOUND = 404;
const PAGE_SIZES = [10, 20, 50, 100];
const IN_SIGHT = 0.01;

interface FilePage {
  rows: FileRow[];
  here: string[];
  number: number | null;
  size: number;
  total: number | null;
  more: boolean;
  kind: Context["kind"] | undefined;
}

type Listing =
  | { state: "reading" }
  | { state: "ready"; page: FilePage }
  | { state: "failed"; problem: Problem }
  | { state: "gone" };

interface Held {
  key: string | undefined;
  act: string | undefined;
  next: string | undefined;
}

const scrollerOf = (element: Element): Element | undefined => {
  for (let up: Element | null = element; up; up = up.assignedSlot ?? up.parentElement) {
    if (getComputedStyle(up).overflowY !== "visible") return up;
  }
  return undefined;
};

const isFile = (row: Element): boolean => row.matches(".file-row");

const files = (count: number): string => `${count} ${count === 1 ? "file" : "files"}`;

const failedText = (count: number): string =>
  `${count} failed ${count === 1 ? "upload" : "uploads"}`;

class AppContext extends HTMLElement {
  #id = ROOT;
  readonly #heading = document.createElement("h2");
  readonly #items = document.createElement("div");
  #listing: Listing = { state: "reading" };
  #query: PageQuery = {};
  #isReading = false;
  #read?: AbortController;
  #listening?: AbortController;
  #paths = new Map<string, Promise<Context[] | undefined>>();
  #failed: readonly FailedUpload[] = [];
  #isHeldBack = false;
  #isOutOfSight = false;
  #drawn = "";
  #told = "";
  #attached?: Promise<void>;
  #hasOpenedUpload = false;
  readonly #sight = new IntersectionObserver(
    (entries) => {
      this.#isOutOfSight = (entries.at(-1)?.intersectionRatio ?? 1) < IN_SIGHT;
      this.#draw();
    },
    { threshold: [0, IN_SIGHT] },
  );

  constructor() {
    super();
    this.#heading.className = "visually-hidden";
    this.#heading.textContent = "Files";
    this.#heading.tabIndex = -1;
    this.#heading.autofocus = true;
    this.#items.className = "context-items";
    new RowKeys(this.#items);
    for (const type of ["pointerout", "focusout"]) {
      this.#items.addEventListener(type, () => {
        if (this.#isHeldBack) requestAnimationFrame(() => this.#takeFailed());
      });
    }
  }

  connectedCallback() {
    this.#id = this.getAttribute("context") ?? ROOT;
    this.classList.add("fixed-rows");
    const shared = uploads();
    const { signal } = (this.#listening = new AbortController());
    shared.addEventListener(
      "placed",
      (event) => {
        const { context } = (event as CustomEvent<PlacedDetail>).detail;
        if (context === this.#id) void this.#show(this.#query);
      },
      { signal },
    );
    shared.addEventListener("change", () => this.#takeFailed(), { signal });
    document
      .querySelector("dialog#upload")
      ?.addEventListener("close", () => this.#afterDialog(), { signal });
    this.replaceChildren(contextHead(this.#id, "context", signal), this.#heading, this.#items);
    whileShown(this, () => this.#miss());
    this.#draw();
    this.#attached = shared.attach(this.#id);
    void this.#show({});
  }

  disconnectedCallback() {
    this.#read?.abort();
    this.#listening?.abort();
    this.#sight.disconnect();
  }

  #miss(): void {
    if (!contextPaths.isGone(this.#id) || this.#listing.state === "gone") return;
    this.#read?.abort();
    this.#isReading = false;
    this.#listing = { state: "gone" };
    this.#failed = this.#failures();
    this.#draw();
  }

  #pathOf = (id: string): Promise<Context[] | undefined> => {
    let path = this.#paths.get(id);
    if (!path) {
      path = contextsService()
        .path(id)
        .then((result) => (result.ok ? result.data : undefined));
      this.#paths.set(id, path);
    }
    return path;
  };

  async #show(query: PageQuery): Promise<void> {
    if (contextPaths.isGone(this.#id)) return this.#miss();
    const isOther = query.page !== this.#query.page || query.size !== this.#query.size;
    this.#query = query;
    this.#read?.abort();
    const { signal } = (this.#read = new AbortController());
    this.#isReading = true;
    this.#draw();
    const [listing] = await Promise.all([this.#list(query, signal), this.#attached]);
    if (signal.aborted) return;
    const last = this.#pageBefore(listing);
    if (last !== undefined) return this.#show({ ...query, page: last });
    const wasReady = this.#listing.state === "ready";
    this.#isReading = false;
    this.#listing = listing;
    if (wasReady && listing.state === "ready" && !isOther) this.#takeFailed();
    else this.#turn();
  }

  async #list(query: PageQuery, signal: AbortSignal): Promise<Listing> {
    const id = this.#id;
    const result = await items(api()).covered(id, query, signal);
    if (!result.ok) {
      if (result.problem.status === NOT_FOUND) contextPaths.gone(id);
      return { state: "failed", problem: result.problem };
    }
    const { items: page, page: number, size, total, more } = result.data;
    const places = await Promise.all(page.map((item) => placeBelow(item, id, this.#pathOf)));
    const isEmpty = page.length === 0 && !total;
    return {
      state: "ready",
      page: {
        rows: page.map((item, at) => fileRow(item, places[at])),
        here: page.filter(({ contexts }) => contexts.includes(id)).map((item) => item.id),
        number: number ?? null,
        size,
        total: total ?? null,
        more,
        kind: isEmpty ? (await this.#pathOf(id))?.at(-1)?.kind : undefined,
      },
    };
  }

  #pageBefore(listing: Listing): number | undefined {
    if (listing.state !== "ready") return undefined;
    const { rows, number, size, total } = listing.page;
    if (rows.length > 0 || !total || number === null) return undefined;
    const last = Math.ceil(total / size);
    return last < number ? last : undefined;
  }

  get #isFirstPage(): boolean {
    return this.#listing.state !== "ready" || (this.#listing.page.number ?? 1) === 1;
  }

  #failures(): FailedUpload[] {
    if (this.#listing.state === "ready") uploads().found(this.#id, this.#listing.page.here);
    return uploads().failures(this.#id);
  }

  #turn(): void {
    this.#failed = this.#failures();
    this.#isHeldBack = false;
    this.#draw();
    const region = this.#region;
    if (region) region.scrollTop = 0;
    const pager = this.#items.querySelector("sl-pagination");
    void pager?.updateComplete.then(() => {
      const control = pager.shadowRoot?.activeElement;
      if (control?.matches(":disabled")) this.#rows[0]?.focus({ preventScroll: true });
    });
  }

  #takeFailed(): void {
    if (this.#listing.state === "reading") return;
    const now = new Map(this.#failures().map((it) => [it.id, it]));
    const kept = this.#failed.flatMap(({ id }) => now.get(id) ?? []);
    for (const { id } of kept) now.delete(id);
    const come = [...now.values()];
    this.#isHeldBack = come.length > 0 && this.#mustWait();
    if (come.length > 0) {
      this.#told = come.map(({ name }) => `${name} couldn't be uploaded.`).join(" ");
    }
    this.#failed = this.#isHeldBack ? kept : [...kept, ...come];
    this.#draw();
  }

  get #region(): Element | undefined {
    const list = this.#items.querySelector("ul");
    return list ? scrollerOf(list) : undefined;
  }

  get #rows(): HTMLElement[] {
    return [...this.#items.querySelectorAll<HTMLElement>(".file-row > .row-main")];
  }

  #inUse(): Element[] {
    const rows = [...this.#items.querySelectorAll("li")];
    const used = rows.filter((row) => row.matches(":hover, :focus-within"));
    const region = this.#region;
    if (!region || region.scrollTop <= 0) return used;
    const { top } = region.getBoundingClientRect();
    const first = rows.find((row) => isFile(row) && row.getBoundingClientRect().bottom > top + 1);
    return first ? [...used, first] : used;
  }

  #mustWait(): boolean {
    const used = this.#inUse();
    if (!this.#isFirstPage || !used.some(isFile)) return false;
    const region = this.#region;
    const isLong = region !== undefined && region.scrollHeight > region.clientHeight;
    return !isLong || !used.every(isFile);
  }

  #draw(): void {
    const shared = uploads();
    const count = shared.failures(this.#id).length;
    const sending = shared.rows(this.#id).filter(({ state }) => state === "uploading").length;
    const { state } = this.#listing;
    const drawn = JSON.stringify([
      this.#failed,
      state === "ready" ? this.#listing.page : this.#listing,
      [this.#isReading, this.#isHeldBack, this.#isOutOfSight, count, sending, this.#told],
    ]);
    if (drawn === this.#drawn) return;
    this.#drawn = drawn;
    const row = this.#inUse().find(isFile);
    const before = row?.getBoundingClientRect().top;
    const held = this.#held();
    this.#items.ariaBusy = this.#isReading ? "true" : null;
    render(this.#content(count, sending), this.#items);
    if (row?.isConnected && before !== undefined) {
      const by = row.getBoundingClientRect().top - before;
      const region = this.#region;
      if (by !== 0 && region) region.scrollTop += by;
    }
    this.#sight.disconnect();
    this.#isOutOfSight &&= this.#items.querySelector(".failed-uploads") !== null;
    const failed = this.#items.querySelector(".failed-uploads");
    if (failed) this.#sight.observe(failed);
    if (held) this.#restore(held);
  }

  #content(count: number, sending: number): TemplateResult {
    const listing = this.#listing;
    const isPaged =
      listing.state === "ready" && (listing.page.rows.length > 0 || !!listing.page.total);
    return html`<p class="visually-hidden" role="status">
        ${this.#isReading ? READING : this.#told}
      </p>
      ${isPaged ? this.#note(count, sending) : nothing}
      ${
        isPaged
          ? this.#paged(listing.page)
          : html`<div class="scroll-frame scroll-y">${this.#uploads()}${this.#unlisted()}</div>`
      }`;
  }

  #note(count: number, sending: number): TemplateResult | typeof nothing {
    const isAway = count > 0 && (this.#isHeldBack || !this.#isFirstPage || this.#isOutOfSight);
    if (this.#isReading)
      return html`<span class="context-items-note" aria-hidden="true">${READING}</span>`;
    if (isAway) {
      return html`<button type="button" class="context-items-note" @click=${this.#toFailed}>
        ${failedText(count)}
      </button>`;
    }
    if (sending === 0) return nothing;
    return html`<span class="context-items-note" aria-hidden="true">Uploading ${files(sending)}…</span>`;
  }

  #paged({ rows, number, size, total, more }: FilePage): TemplateResult {
    return html`<sl-pagination
      .page=${number}
      .size=${size}
      .total=${total}
      .more=${more}
      .pageSizes=${[...new Set([size, ...PAGE_SIZES])].sort((a, b) => a - b)}
      @page-change=${(event: CustomEvent<PageChangeDetail>) => {
        const { page } = event.detail;
        if (page !== null) void this.#show({ page, size });
      }}
      @page-size-change=${(event: CustomEvent<PageSizeChangeDetail>) =>
        void this.#show({ page: 1, size: event.detail.size })}
      >${this.#uploads()}${fileList(rows, this.#open, this.#isReading)}</sl-pagination
    >`;
  }

  #uploads(): TemplateResult | typeof nothing {
    if (this.#failed.length === 0 || !this.#isFirstPage) return nothing;
    return failedList(this.#failed, this.#again, this.#leave);
  }

  #unlisted(): TemplateResult {
    const listing = this.#listing;
    if (listing.state === "gone") {
      return html`<div class="list-empty" role="alert">${nothingAt(goneText(this.#id))}</div>`;
    }
    if (listing.state === "failed" && !this.#isReading) {
      return html`<div class="list-failure" role="alert">
        <p><strong>Couldn't read the files.</strong> ${problemText(listing.problem)}</p>
        <button type="button" class="button" @click=${() => void this.#show(this.#query)}>
          Try again
        </button>
      </div>`;
    }
    if (listing.state !== "ready")
      return html`<p class="list-waiting">
        <span class="list-dot motion-pulse"></span>${READING}
      </p>`;
    const { kind } = listing.page;
    return html`<div class="list-empty">
      <p>${kind === "query" ? NOTHING_FITS : NOTHING_HERE}</p>
      ${kind === "query" ? this.#filter() : kind === "explicit" ? this.#upload() : nothing}
    </div>`;
  }

  #upload(): TemplateResult {
    return html`<button
      type="button"
      class="button"
      commandfor="upload"
      command="show-modal"
      @click=${() => (this.#hasOpenedUpload = true)}
    >
      Upload
    </button>`;
  }

  #filter(): TemplateResult {
    return html`<button
      type="button"
      class="button"
      @click=${async () => {
        const path = await this.#pathOf(this.#id);
        if (path && this.isConnected) openFilter(path);
      }}
    >
      See its filter
    </button>`;
  }

  #held(): Held | undefined {
    const { activeElement } = document;
    if (!(activeElement instanceof HTMLElement) || !this.#items.contains(activeElement)) {
      return undefined;
    }
    const key = activeElement.closest<HTMLElement>("[data-key]")?.dataset.key;
    const shown = [...this.#items.querySelectorAll<HTMLElement>(".failed-uploads > li")];
    const from = shown.findIndex(({ dataset }) => dataset.key === key);
    const nearest = [...shown.slice(from + 1), ...shown.slice(0, Math.max(from, 0)).reverse()];
    const stays = ({ dataset }: HTMLElement) => this.#failed.some(({ id }) => id === dataset.key);
    const next = from === -1 ? undefined : nearest.find(stays)?.dataset.key;
    return { key, act: activeElement.dataset.act, next };
  }

  #restore({ key, act, next }: Held): void {
    const { activeElement } = document;
    if (activeElement !== null && activeElement !== document.body) return;
    const row = (id: string | undefined) =>
      id === undefined
        ? null
        : this.#items.querySelector<HTMLElement>(`[data-key="${CSS.escape(id)}"]`);
    const own = row(key);
    const button = act === undefined ? own : own?.querySelector<HTMLElement>(`[data-act="${act}"]`);
    (button ?? row(next) ?? this.#heading).focus({ preventScroll: true });
  }

  #afterDialog(): void {
    if (!this.#hasOpenedUpload) return;
    this.#hasOpenedUpload = false;
    requestAnimationFrame(() => {
      const { activeElement } = document;
      if (activeElement === null || activeElement === document.body) {
        this.#heading.focus({ preventScroll: true });
      }
    });
  }

  #open = (id: string): void => {
    void go(itemHref(this.#id, id));
  };

  #again = (id: string): void => {
    const upload = this.#failed.find((it) => it.id === id);
    if (!upload?.asks) {
      uploads().retry(id);
      return;
    }
    const picker = document.createElement("input");
    picker.type = "file";
    picker.addEventListener("change", () => {
      const [file] = picker.files ?? [];
      if (file) uploads().retry(id, file);
    });
    picker.click();
  };

  #leave = (id: string): void => uploads().leave(id);

  #toFailed = async (): Promise<void> => {
    if (!this.#isFirstPage) await this.#show({ ...this.#query, page: 1 });
    this.#turn();
    this.#items
      .querySelector<HTMLElement>('.failed-uploads [data-act="again"]')
      ?.focus({ preventScroll: true });
  };
}

customElements.define(contextTag, AppContext);
