// The item view, an item seen from a context: the context's path and tab row, none of its links
// current, as the item is none of the context's three views; the bar (action-bar.ts), the item's
// name as the view's heading with Download, Details, and Delete; where its ingest stands; then the
// item's content, and beside it or over it its details (item-details.ts), which Details and the
// key I show and hide. What stands over the content takes half the view at most, and scrolls past
// that; the content has the height that is left, and alone scrolls in it, so that a wheel, a
// finger, or a key moves it from anywhere over it. It is drawn once: neither the details nor a
// change of its room draws it anew, and a text keeps the line at its top. An analysis shares the
// height with its origin, which scrolls by itself.
// The item is read through the items service, and its actions wait for that read. Its content is
// shown in sl-artifact-viewer, read through the content route as text or as a Blob, whichever the
// viewer's viewOf asks for the media type; Download has the browser save the same route's answer.
// Where the ingest stands is told by the service's record of the item's runs and by the item's own
// events, read from the stream's start, `events?item=<id>`, through web-app-sdk's sseSequence,
// which reconnects from the last event's cursor, and kept in an EventFeed (sdk/event-feed.ts) that
// ends as the view goes: domains/stages.ts tells the latest run from both, once a frame as events
// arrive, and the record is read again while the events are ahead of it. An ingest that ended
// failed, cancelled, or incomplete shows Retry after its state, its room held while it is hidden:
// it retries the ingest through the items service, and is disabled until that is answered; a
// refusal shows its problem in an alert, which takes no room while empty. Delete opens the page's
// item-delete dialog (page.ts) on its heading, asking to delete the item by its name and, when it
// is placed in any context, saying how many lose it; its red Delete deletes the item through the
// items service and, on the 204, closes the dialog and replaces the item view with the view of the
// context it was seen from, whose list reads its page again, and a refusal shows its problem in the
// dialog, which stays open. Delete binds no key, and an ingest in flight runs on.
// An analysis's origin, in sl-analysis-origin, has its contexts labelled by their paths and its
// cited and continued items by their names as their reads arrive, each linked to the client's own
// route: a context to its view, and an item to its view under the context the origin's citations
// were resolved in, a bound analysis's target and any other's context. A failed read of the item or
// its content shows the viewer's error state with the problem. The view's route sets the context's
// id as the `context` attribute and the item's as `item`. It renders into light DOM, as the context
// view does. Loaded on its first visit.
// See ../../../docs/client.md
// See ../../../docs/events.md

import "@standards-lab/web-components/artifact-viewer.js";
import { viewOf } from "@standards-lab/web-components/artifact-viewer.js";
import { sseSequence } from "@standards-lab/web-app-sdk/events/sse.js";
import { register } from "@standards-lab/web-foundation/keys.js";
import download from "@standards-lab/web-icons/octicon/download-16";
import info from "@standards-lab/web-icons/octicon/info-16";
import trash from "@standards-lab/web-icons/octicon/trash-16";

import "../components/analysis-origin.ts";
import type { Origin } from "../components/analysis-origin.ts";
import { ROOT_LABEL } from "../components/context-path.ts";
import { originIds } from "../components/origin-fields.ts";
import { actionDialog } from "../action-dialog.ts";
import { api, apiBase, problemText } from "../api.ts";
import { contextsService } from "../page-contexts.ts";
import { pathNames } from "../domains/contexts.ts";
import { INGEST_STATES, items, retryable } from "../domains/items.ts";
import type { FoundItem, IngestState, IngestStory } from "../domains/items.ts";
import { runOf } from "../domains/stages.ts";
import type { ItemRun } from "../domains/stages.ts";
import { KeptPlace } from "../kept-place.ts";
import { go } from "../navigate.ts";
import { areas } from "../page-areas.ts";
import { find } from "../find.ts";
import { EventFeed } from "../sdk/event-feed.ts";
import { ROOT } from "../selection.ts";
import { ActionBar } from "./action-bar.ts";
import { contextHref, contextTabs, itemHref } from "./context-tabs.ts";
import { DETAILS_KEY, DETAILS_KEY_LABEL, ItemDetails } from "./item-details.ts";

/** The item view's tag, which the router mounts. */
export const itemTag = "app-item";

/** What the item view's heading says until the item's read gives its name. */
export const ITEM_HEADING = "Item";

/** What the Retry button says. */
export const RETRY_LABEL = "Retry";

/** Why an item's actions can't be used until its read gives it. */
export const READING = "The item is being read.";

/** Why they can't be used when that read failed. */
export const NOT_READ = "The item couldn't be read.";

/** What the item-delete dialog says of an item placed in `n` contexts: nothing for none, else how
 * many lose it. */
export const placedText = (n: number): string =>
  n === 0
    ? ""
    : `It is placed in ${n} ${n === 1 ? "context, which loses" : "contexts, which lose"} it.`;

/** The relay's read of item `id`'s events, under the API's base: from the stream's start. */
export const itemEventsPath = (id: string): string => `events?item=${encodeURIComponent(id)}`;

/** The milliseconds between two reads of an item's record while its events are ahead of it. */
export const STORY_AGAIN = 1000;

type Action = "download" | "details" | "delete";

type Viewer = HTMLElementTagNameMap["sl-artifact-viewer"];

interface IngestField {
  list: HTMLElement;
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
    alternative.setAttribute("aria-hidden", "true");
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
  const row = document.createElement("div");
  row.dataset.field = "ingest";
  const term = document.createElement("dt");
  term.textContent = "Ingest";
  const detail = document.createElement("dd");
  detail.append(value);
  row.append(term, detail);
  const list = document.createElement("dl");
  list.className = "item-meta";
  list.append(row);
  const alert = document.createElement("p");
  alert.className = "item-ingest-problem";
  alert.setAttribute("role", "alert");
  return { list, show, retry, alert };
}

function save(item: FoundItem): void {
  const link = document.createElement("a");
  link.href = new URL(`items/${encodeURIComponent(item.id)}/content`, apiBase()).href;
  link.download = item.name;
  link.click();
}

function askDelete(context: string, item: FoundItem, signal: AbortSignal): () => void {
  const { dialog, form, problem, submit } = actionDialog("item-delete");
  const name = find<HTMLElement>(dialog, ".item-delete-name");
  const placed = find<HTMLElement>(dialog, ".item-delete-contexts");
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
  signal.addEventListener("abort", () => dialog.close());
  return () => {
    name.textContent = item.name;
    placed.textContent = placedText(item.contexts.length);
    placed.hidden = item.contexts.length === 0;
    problem.textContent = "";
    submit.disabled = false;
    dialog.showModal();
  };
}

function follow(
  item: FoundItem,
  { show, retry, alert }: IngestField,
  details: ItemDetails,
  signal: AbortSignal,
): void {
  const { id } = item;
  const service = items(api());
  const feed = new EventFeed(
    sseSequence({ client: api(), path: itemEventsPath(id), attempts: 5, delay: 1000 }),
  );
  let story: IngestStory | undefined;
  let answered: IngestState | undefined;
  let asked = 0;
  let isReading = false;
  let readAt = 0;
  let seen = 0;
  let isRead = false;
  let again: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  const runNow = (): ItemRun | undefined => story && runOf(story, feed.events, item.type);
  const render = () => {
    const run = runNow();
    const state = answered ?? run?.state ?? item.ingest;
    show(state);
    retry.hidden = !retryable(state);
    details.status(state);
    if (run) details.run(run);
    const isAhead = run?.behind === true && (isRead || feed.events.length > seen);
    if (!isAhead || again !== undefined || isReading) return;
    const wait = Math.max(0, readAt + STORY_AGAIN - performance.now());
    again = setTimeout(() => void read(), wait);
  };
  const read = async () => {
    clearTimeout(again);
    again = undefined;
    asked += 1;
    isReading = true;
    const mine = asked;
    const { length } = feed.events;
    const result = await service.story(id, signal);
    if (signal.aborted || mine !== asked) return;
    isReading = false;
    readAt = performance.now();
    seen = length;
    isRead = result.ok;
    answered = undefined;
    if (result.ok) story = result.data;
    else if (!story) details.unread(problemText(result.problem));
    render();
  };
  retry.addEventListener(
    "click",
    () => {
      void (async () => {
        retry.disabled = true;
        alert.textContent = "";
        const result = await service.retry(id, signal);
        if (signal.aborted) return;
        retry.disabled = false;
        if (!result.ok) {
          alert.textContent = problemText(result.problem);
          return;
        }
        answered = result.data.state;
        void read();
        render();
      })();
    },
    { signal },
  );
  feed.addEventListener(
    "change",
    () => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        render();
      });
    },
    { signal },
  );
  signal.addEventListener("abort", () => {
    feed.stop();
    clearTimeout(again);
    cancelAnimationFrame(frame);
  });
  render();
  feed.start();
  void read();
}

class AppItem extends HTMLElement {
  #shown?: AbortController;

  connectedCallback() {
    const context = this.getAttribute("context") ?? ROOT;
    const id = this.getAttribute("item") ?? "";
    this.#shown?.abort();
    this.#shown = new AbortController();
    const { signal } = this.#shown;
    let item: FoundItem | undefined;
    let remove = () => {};
    const bar = new ActionBar<Action>(
      {
        id: "item",
        label: "Item actions",
        actions: [
          {
            id: "download",
            word: "Download",
            glyph: download,
            isMain: true,
            press: () => item && save(item),
          },
          {
            id: "details",
            word: "Details",
            glyph: info,
            key: DETAILS_KEY.toUpperCase(),
            press: () => details.toggle(),
          },
          {
            id: "delete",
            word: "Delete",
            glyph: trash,
            destroys: true,
            press: () => remove(),
          },
        ],
      },
      signal,
    );
    const details = new ItemDetails(
      {
        view: this,
        button: () => find(bar.element, '[data-action="details"]'),
        turned: (isOpen) => bar.turn("details", isOpen),
      },
      signal,
    );
    const refuse = (why?: string) => {
      bar.show(item?.name ?? ITEM_HEADING, { download: why, details: why, delete: why });
      for (const part of [bar.element, ingest.list]) {
        part.classList.toggle("view-unplaced", why === READING);
      }
    };
    const ingest = ingestField();
    refuse(READING);
    const rows = document.createElement("div");
    rows.className = "item-rows fixed-rows";
    rows.append(contextTabs(context), bar.element, ingest.list, ingest.alert);
    const over = document.createElement("div");
    over.className = "item-over scroll-frame";
    over.append(rows);
    const viewer = document.createElement("sl-artifact-viewer");
    viewer.className = "item-content";
    viewer.noHeader = true;
    viewer.state = "loading";
    const origin = document.createElement("section");
    origin.className = "item-origin scroll-frame";
    origin.hidden = true;
    const shown = document.createElement("div");
    shown.className = "item-shown";
    shown.append(viewer, origin);
    const room = document.createElement("div");
    room.className = "item-room";
    room.append(shown, details.beside);
    this.classList.add("fixed-rows");
    this.replaceChildren(over, room, details.over);
    void items(api())
      .find(id, signal)
      .then((found) => {
        if (signal.aborted) return;
        if (!found.ok) {
          refuse(NOT_READ);
          ingest.list.hidden = true;
          details.leave();
          viewer.message = problemText(found.problem);
          viewer.state = "error";
          return;
        }
        item = found.data;
        remove = askDelete(context, item, signal);
        refuse();
        details.show(item);
        const unbind = register(DETAILS_KEY, DETAILS_KEY_LABEL, () => details.toggle());
        signal.addEventListener("abort", unbind);
        follow(item, ingest, details, signal);
        if (item.origin) this.#showOrigin(item.origin, origin, signal);
        void this.#showContent(item, viewer, details, signal);
      });
  }

  disconnectedCallback() {
    this.#shown?.abort();
  }

  async #showContent(
    item: FoundItem,
    viewer: Viewer,
    details: ItemDetails,
    signal: AbortSignal,
  ): Promise<void> {
    viewer.name = item.name;
    viewer.contentType = item.media_type;
    const { view, content: as } = viewOf(item.media_type);
    viewer.dataset.view = view;
    const content = await items(api()).content(item.id, as, signal);
    if (signal.aborted) return;
    if (!content.ok) {
      viewer.message = problemText(content.problem);
      viewer.state = "error";
      return;
    }
    viewer.renderRoot.addEventListener(
      "load",
      ({ target }) => {
        if (view !== "image" || !(target instanceof HTMLImageElement)) return;
        details.picture(target.naturalWidth, target.naturalHeight);
      },
      { capture: true, signal },
    );
    viewer.content = content.data;
    viewer.state = "ready";
    await viewer.updateComplete;
    const body = viewer.renderRoot.querySelector(".body");
    if (body && !signal.aborted) new KeptPlace(body, { followsEnd: false }, signal);
  }

  #showOrigin(data: Origin, section: HTMLElement, signal: AbortSignal): void {
    const heading = document.createElement("h3");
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
