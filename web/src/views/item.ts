// The item view, an item seen from a context: the context's path and tab row, none of its links
// current, as the item is none of the context's three views; then the item, read through the items
// service's find, its name as the heading, the heading's row ending in Delete, a trash glyph button
// with its hint, disabled until the read gives the item, at the row's top end, the name wrapping
// beside it; then its type, media type, size, creation, and ingest state. The ingest state follows
// a read of the item's events from the stream's start, `events?item=<id>`, through web-app-sdk's
// sseSequence, which reconnects from the last event's cursor, kept in an EventFeed
// (sdk/event-feed.ts) and ended when the view goes: the item's read gives the state until the
// events show a later one, as domains/stages.ts reads it, redrawn once a frame as events arrive. An
// ingest that ended failed, cancelled, or incomplete shows Retry after its state, a text button
// with no confirm and no key, its room held while it is hidden, so its coming and going moves
// nothing: pressing it retries the ingest through the items service, Retry disabled while the
// request is in flight, and on the 202 the state shows the one the retry answered, pending, until
// the events show a later one; a refusal shows its problem in an alert under the metadata, which
// takes no room while empty. Delete opens the page's item-delete dialog (page.ts) by the show-modal
// command, on its heading, asking to delete the item by its name and, when it is placed in any
// context, saying how many lose it; its red Delete deletes the item through the items service and,
// on the 204, closes the dialog and replaces the item view with the view of the context it was seen
// from, which reads its list again as it mounts, and a refusal shows its problem in the dialog,
// which stays open. Delete binds no key, and an ingest in flight runs on. Then, for a file, its
// Stages, a disclosure holding sl-stage-timeline over the five stages domains/stages.ts reads from
// the same events. The disclosure is open when the item's read says its ingest is pending or
// running, and closes once the events show the ingest ended, unless the person toggled it first;
// otherwise it starts closed. Then its content in sl-artifact-viewer, read through the content
// route as text or as a Blob, whichever the viewer's viewOf asks for the media type; then, for an
// analysis, its origin in sl-analysis-origin, its contexts labelled by their paths and its cited
// and continued items by their names as their reads arrive, each linked to the client's own route:
// a context to its view, and an item to its view under the context the origin's citations were
// resolved in, a bound analysis's target and any other's context. A failed read of the item or its
// content shows the viewer's error state with the problem. The placeholder after them stands for
// what standing-analyses and lineage add. The tab row is the view's fixed row, and the rest, from
// the heading on, its one region, scrolling inside, its scrollbar's room held by the foundation's
// scroll-y, so content arriving moves nothing. Its route sets the context's id as the `context`
// attribute and the item's as `item`. It renders into light DOM, as the context view does. Loaded
// on its first visit, with sl-stage-timeline.
// See ../../../docs/events.md

import "@standards-lab/web-components/artifact-viewer.js";
import { viewOf } from "@standards-lab/web-components/artifact-viewer.js";
import "@standards-lab/web-components/stage-timeline.js";
import { sseSequence } from "@standards-lab/web-app-sdk/events/sse.js";
import { formatBytes, formatDateTime } from "@standards-lab/web-foundation/format.js";
import trash from "@standards-lab/web-icons/octicon/trash-16";

import "../components/analysis-origin.ts";
import type { Origin } from "../components/analysis-origin.ts";
import { ROOT_LABEL } from "../components/context-path.ts";
import { originIds } from "../components/origin-fields.ts";
import { api, problemText } from "../api.ts";
import { contextsService } from "../page-contexts.ts";
import { pathNames } from "../domains/contexts.ts";
import { INGEST_STATES, items, retryable } from "../domains/items.ts";
import type { FoundItem, IngestState } from "../domains/items.ts";
import { ingestOf, stagesOf } from "../domains/stages.ts";
import { go } from "../navigate.ts";
import { areas } from "../page-areas.ts";
import { placeholder } from "../placeholder.ts";
import { find } from "../find.ts";
import { EventFeed } from "../sdk/event-feed.ts";
import { ROOT } from "../selection.ts";
import { contextHref, contextTabs, itemHref } from "./context-tabs.ts";

/** The item view's tag, which the router mounts. */
export const itemTag = "app-item";

/** What the item view's heading says until the item's read gives its name. */
export const ITEM_HEADING = "Item";

/** What the Stages disclosure's summary says. */
export const STAGES_LABEL = "Stages";

/** What the Retry button says. */
export const RETRY_LABEL = "Retry";

/** What the Delete button's label and hint say. */
export const DELETE_LABEL = "Delete";

/** What the item-delete dialog says of an item placed in `n` contexts: nothing for none, else how
 * many lose it. */
export const placedText = (n: number): string =>
  n === 0
    ? ""
    : `It is placed in ${n} ${n === 1 ? "context, which loses" : "contexts, which lose"} it.`;

/** The relay's read of item `id`'s events, under the API's base: from the stream's start. */
export const itemEventsPath = (id: string): string => `events?item=${encodeURIComponent(id)}`;

const RUNNING = new Set(["pending", "running"]);

interface Disclosure {
  element: HTMLDetailsElement;
  timeline: HTMLElementTagNameMap["sl-stage-timeline"];
  closing: boolean;
}

const TYPE_LABELS: Record<string, string> = {
  file: "File",
  record: "Record",
  analysis: "Analysis",
};

interface IngestField {
  value: HTMLElement;
  show(state: IngestState): void;
  retry: HTMLButtonElement;
  alert: HTMLElement;
}

function ingestField(): IngestField {
  const state = document.createElement("span");
  state.className = "item-ingest-state alternatives";
  const named = INGEST_STATES.map((name) => {
    const alternative = document.createElement("span");
    alternative.textContent = name;
    return alternative;
  });
  state.append(...named);
  const show = (shown: IngestState) => {
    state.dataset.state = shown;
    for (const alternative of named) {
      if (alternative.textContent === shown) alternative.removeAttribute("aria-hidden");
      else alternative.setAttribute("aria-hidden", "true");
    }
  };
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "button item-retry";
  retry.textContent = RETRY_LABEL;
  retry.hidden = true;
  const value = document.createElement("span");
  value.className = "item-ingest";
  value.append(state, retry);
  const alert = document.createElement("p");
  alert.className = "item-ingest-problem";
  alert.setAttribute("role", "alert");
  return { value, show, retry, alert };
}

function deleteButton(): [HTMLButtonElement, HTMLElement] {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "glyph-button item-delete";
  button.setAttribute("commandfor", "item-delete");
  button.setAttribute("command", "show-modal");
  button.setAttribute("aria-label", DELETE_LABEL);
  button.setAttribute("aria-description", "");
  button.setAttribute("interestfor", "item-delete-hint");
  button.disabled = true;
  button.innerHTML = trash;
  const hint = document.createElement("div");
  hint.id = "item-delete-hint";
  hint.className = "glyph-hint";
  hint.setAttribute("popover", "hint");
  hint.setAttribute("aria-hidden", "true");
  hint.textContent = DELETE_LABEL;
  return [button, hint];
}

function metaList(item: FoundItem, ingest: Node): HTMLDListElement {
  const list = document.createElement("dl");
  list.className = "item-meta";
  const created = document.createElement("time");
  created.dateTime = item.created_at;
  created.textContent = formatDateTime(new Date(item.created_at));
  const fields: [string, string, string | Node][] = [
    ["type", "Type", TYPE_LABELS[item.type] ?? item.type],
    ["media-type", "Media type", item.media_type],
    ["size", "Size", formatBytes(item.size)],
    ["created", "Created", created],
    ["ingest", "Ingest", ingest],
  ];
  list.append(
    ...fields.map(([field, label, value]) => {
      const row = document.createElement("div");
      row.dataset.field = field;
      const term = document.createElement("dt");
      term.textContent = label;
      const detail = document.createElement("dd");
      detail.append(value);
      row.append(term, detail);
      return row;
    }),
  );
  return list;
}

class AppItem extends HTMLElement {
  #read?: AbortController;
  #feed?: EventFeed;
  #listening?: AbortController;
  #deleting?: AbortController;
  #frame = 0;

  connectedCallback() {
    const context = this.getAttribute("context") ?? ROOT;
    const id = this.getAttribute("item") ?? "";
    const heading = document.createElement("h2");
    heading.className = "item-name";
    heading.textContent = ITEM_HEADING;
    const [remove, hint] = deleteButton();
    const head = document.createElement("div");
    head.className = "item-head";
    head.append(heading, remove, hint);
    const viewer = document.createElement("sl-artifact-viewer");
    viewer.className = "item-content";
    viewer.noHeader = true;
    viewer.state = "loading";
    const origin = document.createElement("section");
    origin.className = "item-origin";
    origin.hidden = true;
    const region = document.createElement("div");
    region.className = "view-region scroll-frame scroll-y";
    region.append(
      head,
      viewer,
      origin,
      placeholder({
        view: "the item view's versions and lineage",
        fills: [
          { task: "standing-analyses", uses: ["the analysis's versions"] },
          { task: "lineage", uses: ["the lineage walk, a new element in web/src/components"] },
        ],
      }),
    );
    this.classList.add("fixed-rows");
    this.replaceChildren(contextTabs(context), region);
    void this.#show(context, id, head, viewer, origin);
  }

  disconnectedCallback() {
    this.#read?.abort();
    this.#feed?.stop();
    this.#feed = undefined;
    this.#listening?.abort();
    this.#deleting?.abort();
    find<HTMLDialogElement>(document, "dialog#item-delete").close();
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
  }

  async #show(
    context: string,
    id: string,
    head: HTMLElement,
    viewer: HTMLElementTagNameMap["sl-artifact-viewer"],
    origin: HTMLElement,
  ): Promise<void> {
    this.#read?.abort();
    const read = new AbortController();
    this.#read = read;
    const service = items(api());
    const found = await service.find(id, read.signal);
    if (read.signal.aborted) return;
    if (!found.ok) {
      viewer.message = problemText(found.problem);
      viewer.state = "error";
      return;
    }
    const item = found.data;
    find(head, ".item-name").textContent = item.name;
    this.#delete(context, item, find(head, ".item-delete"));
    const ingest = ingestField();
    const meta = metaList(item, ingest.value);
    head.after(meta, ingest.alert);
    const disclosure = item.type === "file" ? this.#stages(RUNNING.has(item.ingest)) : undefined;
    if (disclosure) ingest.alert.after(disclosure.element);
    this.#follow(id, item.ingest, ingest, disclosure);
    viewer.name = item.name;
    viewer.contentType = item.media_type;
    const { view, content: as } = viewOf(item.media_type);
    viewer.dataset.view = view;
    if (item.origin) this.#showOrigin(item.origin, origin, read.signal);
    const content = await service.content(id, as, read.signal);
    if (read.signal.aborted) return;
    if (!content.ok) {
      viewer.message = problemText(content.problem);
      viewer.state = "error";
      return;
    }
    viewer.content = content.data;
    viewer.state = "ready";
  }

  #delete(context: string, item: FoundItem, button: HTMLButtonElement): void {
    this.#deleting?.abort();
    const deleting = new AbortController();
    this.#deleting = deleting;
    const { signal } = deleting;
    const dialog = find<HTMLDialogElement>(document, "dialog#item-delete");
    const form = find<HTMLFormElement>(dialog, "form");
    const name = find<HTMLElement>(dialog, ".item-delete-name");
    const placed = find<HTMLElement>(dialog, ".item-delete-contexts");
    const problem = find<HTMLElement>(dialog, ".context-problem");
    const submit = find<HTMLButtonElement>(dialog, "button[type=submit]");
    dialog.addEventListener(
      "command",
      (event) => {
        if ((event as CommandEvent).command !== "show-modal") return;
        name.textContent = item.name;
        placed.textContent = placedText(item.contexts.length);
        placed.hidden = item.contexts.length === 0;
        problem.textContent = "";
        submit.disabled = false;
      },
      { signal },
    );
    form.addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        problem.textContent = "";
        void items(api())
          .remove(item.id)
          .then((result) => {
            if (result.ok) areas.gone(item.id);
            if (signal.aborted) return;
            submit.disabled = false;
            if (!result.ok) {
              problem.textContent = problemText(result.problem);
              return;
            }
            dialog.close();
            void go(contextHref(context, "context"), "replace");
          });
      },
      { signal },
    );
    button.disabled = false;
  }

  #stages(running: boolean): Disclosure {
    const element = document.createElement("details");
    element.className = "item-stages";
    element.open = running;
    const summary = document.createElement("summary");
    summary.textContent = STAGES_LABEL;
    const timeline = document.createElement("sl-stage-timeline");
    element.append(summary, timeline);
    const disclosure = { element, timeline, closing: running };
    summary.addEventListener("click", () => (disclosure.closing = false));
    return disclosure;
  }

  #follow(id: string, read: IngestState, ingest: IngestField, disclosure?: Disclosure): void {
    this.#listening?.abort();
    const listening = new AbortController();
    this.#listening = listening;
    const { signal } = listening;
    const feed = new EventFeed(
      sseSequence({ client: api(), path: itemEventsPath(id), attempts: 5, delay: 1000 }),
    );
    this.#feed?.stop();
    this.#feed = feed;
    let since = 0;
    let base = read;
    const render = () => {
      const state = ingestOf(feed.events.slice(since), base);
      ingest.show(state);
      ingest.retry.hidden = !retryable(state);
      if (!disclosure) return;
      const { stages, ended } = stagesOf(feed.events, id);
      disclosure.timeline.stages = stages;
      if (ended && disclosure.closing) {
        disclosure.closing = false;
        disclosure.element.open = false;
      }
    };
    ingest.retry.addEventListener(
      "click",
      () => {
        void (async () => {
          ingest.retry.disabled = true;
          ingest.alert.textContent = "";
          const result = await items(api()).retry(id, signal);
          if (signal.aborted) return;
          ingest.retry.disabled = false;
          if (!result.ok) {
            ingest.alert.textContent = problemText(result.problem);
            return;
          }
          since = feed.events.length;
          base = result.data.state;
          render();
        })();
      },
      { signal },
    );
    feed.addEventListener(
      "change",
      () => {
        if (this.#frame !== 0) return;
        this.#frame = requestAnimationFrame(() => {
          this.#frame = 0;
          render();
        });
      },
      { signal },
    );
    render();
    feed.start();
  }

  #showOrigin(data: Origin, section: HTMLElement, signal: AbortSignal): void {
    const heading = document.createElement("h2");
    heading.textContent = "Origin";
    const element = document.createElement("sl-analysis-origin");
    const scope = data.target_context_id || data.context_id;
    element.links = {
      context: (id) => contextHref(id, "context"),
      item: (id) => itemHref(scope, id),
    };
    element.origin = data;
    section.replaceChildren(heading, element);
    section.hidden = false;
    const label = (id: string, text: string) => {
      if (signal.aborted) return;
      element.labels = { ...element.labels, [id]: text };
    };
    const { contexts: contextIds, items: itemIds } = originIds(data);
    for (const id of contextIds) {
      void contextsService()
        .path(id, signal)
        .then((result) => {
          if (!result.ok) return;
          const names = pathNames(result.data);
          label(id, names.length === 0 ? ROOT_LABEL : names.join("/"));
        });
    }
    for (const id of itemIds) {
      void items(api())
        .find(id, signal)
        .then((result) => {
          if (result.ok) label(id, result.data.name);
        });
    }
  }
}

customElements.define(itemTag, AppItem);
