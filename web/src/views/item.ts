// The item view, an item seen from a context: the context's path and tab row, none of its links
// current, as the item is none of the context's three views; then the item, read through the items
// service's find, its name as the heading over its type, media type, size, creation, and ingest
// state; then, for a file, its Stages, a disclosure holding sl-stage-timeline over a read of the
// item's events from the stream's start, `events?item=<id>`, through web-app-sdk's sseSequence,
// which reconnects from the last event's cursor, kept in an EventFeed (sdk/event-feed.ts) and ended
// when the view goes: the five stages domains/stages.ts reads from the events, redrawn once a frame
// as events arrive. The disclosure is open when the item's read says its ingest is pending or
// running, and closes once the events show the ingest ended, unless the person toggled it first;
// otherwise it starts closed. Then its content in sl-artifact-viewer, read through the content
// route as text or as a Blob, whichever the viewer's viewOf asks for the media type; then, for an
// analysis, its origin in sl-analysis-origin, its contexts labelled by their paths and its cited
// and continued items by their names as their reads arrive, each linked to the client's own route:
// a context to its view, and an item to its view under the context the origin's citations were
// resolved in, a bound analysis's target and any other's context. A failed read of the item or its
// content shows the viewer's error state with the problem. The placeholder after them stands for
// what standing-analyses and lineage add. The tab row is the view's fixed row, and the rest, from
// the heading on, its one region, scrolling inside. Its route sets the context's id as the
// `context` attribute and the item's as `item`. It renders into light DOM, as the context view
// does. Loaded on its first visit, with sl-stage-timeline.
// See ../../../docs/events.md

import "@standards-lab/web-components/artifact-viewer.js";
import { viewOf } from "@standards-lab/web-components/artifact-viewer.js";
import "@standards-lab/web-components/stage-timeline.js";
import { sseSequence } from "@standards-lab/web-app-sdk/events/sse.js";
import { formatBytes, formatDateTime } from "@standards-lab/web-foundation/format.js";

import "../components/analysis-origin.ts";
import type { Origin } from "../components/analysis-origin.ts";
import { ROOT_LABEL } from "../components/context-path.ts";
import { originIds } from "../components/origin-fields.ts";
import { api, problemText } from "../api.ts";
import { contexts, pathNames } from "../domains/contexts.ts";
import { items } from "../domains/items.ts";
import type { FoundItem } from "../domains/items.ts";
import { stagesOf } from "../domains/stages.ts";
import { placeholder } from "../placeholder.ts";
import { EventFeed } from "../sdk/event-feed.ts";
import { ROOT } from "../selection.ts";
import { contextHref, contextTabs, itemHref } from "./context-tabs.ts";

/** The item view's tag, which the router mounts. */
export const itemTag = "app-item";

/** What the item view's heading says until the item's read gives its name. */
export const ITEM_HEADING = "Item";

/** What the Stages disclosure's summary says. */
export const STAGES_LABEL = "Stages";

/** The relay's read of item `id`'s events, under the API's base: from the stream's start. */
export const itemEventsPath = (id: string): string => `events?item=${encodeURIComponent(id)}`;

const RUNNING = new Set(["pending", "running"]);

const TYPE_LABELS: Record<string, string> = {
  file: "File",
  record: "Record",
  analysis: "Analysis",
};

function metaList(item: FoundItem): HTMLDListElement {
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
    ["ingest", "Ingest", item.ingest],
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
  #frame = 0;

  connectedCallback() {
    const context = this.getAttribute("context") ?? ROOT;
    const id = this.getAttribute("item") ?? "";
    const heading = document.createElement("h2");
    heading.className = "item-name";
    heading.textContent = ITEM_HEADING;
    const viewer = document.createElement("sl-artifact-viewer");
    viewer.className = "item-content";
    viewer.noHeader = true;
    viewer.state = "loading";
    const origin = document.createElement("section");
    origin.className = "item-origin";
    origin.hidden = true;
    const region = document.createElement("div");
    region.className = "view-region scroll-frame";
    region.append(
      heading,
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
    void this.#show(id, heading, viewer, origin);
  }

  disconnectedCallback() {
    this.#read?.abort();
    this.#feed?.stop();
    this.#feed = undefined;
    this.#listening?.abort();
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
  }

  async #show(
    id: string,
    heading: HTMLElement,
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
    heading.textContent = item.name;
    const meta = metaList(item);
    heading.after(meta);
    if (item.type === "file") meta.after(this.#stages(id, RUNNING.has(item.ingest)));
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

  #stages(id: string, running: boolean): HTMLDetailsElement {
    const disclosure = document.createElement("details");
    disclosure.className = "item-stages";
    disclosure.open = running;
    const summary = document.createElement("summary");
    summary.textContent = STAGES_LABEL;
    const timeline = document.createElement("sl-stage-timeline");
    disclosure.append(summary, timeline);
    this.#listening?.abort();
    const listening = new AbortController();
    this.#listening = listening;
    const { signal } = listening;
    let closing = running;
    summary.addEventListener("click", () => (closing = false), { signal });
    const feed = new EventFeed(
      sseSequence({ client: api(), path: itemEventsPath(id), attempts: 5, delay: 1000 }),
    );
    this.#feed?.stop();
    this.#feed = feed;
    const render = () => {
      const { stages, ended } = stagesOf(feed.events, id);
      timeline.stages = stages;
      if (ended && closing) {
        closing = false;
        disclosure.open = false;
      }
    };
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
    return disclosure;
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
      void contexts(api())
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
