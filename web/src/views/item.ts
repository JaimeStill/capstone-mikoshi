// The item view, an item seen from a context: the context's path and tab row, none of its links
// current, as the item is none of the context's three views; the bar (action-bar.ts), the item's
// name as the view's heading with Download, Details, and Delete; how far the item has been read,
// where it isn't wholly; then the item's content, and beside it or over it its details
// (item-details.ts), which Details and the key I show and hide. What stands over the content takes
// half the view at most, and scrolls past that; the content has the height that is left, and alone
// scrolls in it, so that a wheel, a finger, or a key moves it from anywhere over it. It is drawn
// once: neither the details nor a change of its room draws it anew, and a text keeps the line at
// its top. An analysis shares the height with its origin, which scrolls by itself.
// The item is read through the items service. Until that read is answered nothing but the path and
// the tab row shows, as what stands over the content would move it, and the content's place says
// that the file is being read. Its content is shown in sl-artifact-viewer, read through the content
// route as text or as a Blob, whichever the viewer's viewOf asks for the media type; Download has
// the browser save the same route's answer.
// How far it has been read is told by the service's record of the item's runs and by the item's own
// events, read from the stream's start, `events?item=<id>`, through web-app-sdk's sseSequence,
// which reconnects from the last event's cursor, and kept in an EventFeed (sdk/event-feed.ts) that
// ends as the view goes: domains/stages.ts tells the latest run from both, once a frame as events
// arrive, and the record is read again while the events are ahead of it, and once they are no
// longer heard, a read that is still under way then ending, as the browser would have the new one
// wait for it. The line that says it is there from the item's first read, or not at all, and stays
// until the item is left, its words changing in place: each state has its room in it, and so do the
// two buttons of a run that ended early. See why opens the details at the reason. Process again
// retries the ingest through the items service, once at a time and whether the view is left
// meanwhile or not; a refusal shows under it unless the record then says that the run goes on. A
// focus on a button that goes moves to the line. Until the record is read the item's own state
// stands, but for an end that the events tell, which is believed and has the record read again. As
// a run ends the item is read again for what the run found, a sound's length, its content standing
// as it is.
// Delete opens the page's item-delete dialog (page.ts) on its heading, asking to delete the item by
// its name and, when it is placed in any context, saying how many lose it; its red Delete deletes
// the item through the items service, once at a time, and, on the 204, closes the dialog and
// replaces the item view with the view of the context it was seen from, whose list reads its page
// again; a refusal shows its problem in the dialog, which stays open. Delete binds no key, and an
// ingest in flight runs on. An item that was deleted elsewhere, as its events or a 404 to any of
// its reads and writes tell, gives its content's place to a line that says so, over the way to the
// context, and takes everything else that was read of it along but its name; its actions then say
// why they can't be used. A place where nothing was found as it was opened, and no item had been
// read in this page, says that alone, with the same way, and so does a place under a context that
// isn't there, with the way to the root. A context that was deleted while the item is open leaves
// the item as it is, which it may well outlast: a line under the bar says so, over the way to the
// root, where the way of an item that is gone leads then as well.
// An analysis's origin, in sl-analysis-origin, has its contexts labelled by their paths and its
// cited and continued items by their names as their reads arrive, each linked to the client's own
// route: a context to its view, and an item to its view under the context the origin's citations
// were resolved in, a bound analysis's target and any other's context. Any other failed read of the
// item or its content shows the viewer's error state with the problem. The view's route sets the
// context's id as the `context` attribute and the item's as `item`. It renders into light DOM, as
// the context view does. Loaded on its first visit.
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
import {
  DELETED as CONTEXT_GONE,
  NOTHING,
  NOWHERE,
  contextPaths,
  contextsService,
} from "../page-contexts.ts";
import { pathNames } from "../domains/contexts.ts";
import { INGEST_STATES, items, retryable } from "../domains/items.ts";
import type { FoundItem, IngestState, IngestStory } from "../domains/items.ts";
import { isDeleted, runOf } from "../domains/stages.ts";
import { KeptPlace } from "../kept-place.ts";
import { go } from "../navigate.ts";
import { areas } from "../page-areas.ts";
import { find } from "../find.ts";
import { EventFeed } from "../sdk/event-feed.ts";
import type { Received } from "../sdk/event-feed.ts";
import { ROOT } from "../selection.ts";
import { ActionBar } from "./action-bar.ts";
import {
  TO_ROOT,
  contextHref,
  contextTabs,
  itemHref,
  nothingAt,
  whileShown,
} from "./context-tabs.ts";
import { DETAILS_KEY, DETAILS_KEY_LABEL, ItemDetails } from "./item-details.ts";

/** The item view's tag, which the router mounts. */
export const itemTag = "app-item";

/** What the item view's heading says until the item's read gives its name. */
export const ITEM_HEADING = "Item";

/** What the button says that opens the details at the reason why a run ended early. */
export const SEE_WHY = "See why";

/** What the button says that retries the ingest. */
export const PROCESS_AGAIN = "Process again";

/** What an item's view says of how far it has been read, by its ingest state. */
export const HOW_READ: Readonly<Record<IngestState, string>> = {
  pending: "Mikoshi hasn't begun to read this file.",
  running: "Mikoshi is still reading this file. A search finds all of it once that is done.",
  completed: "Mikoshi has read all of this file.",
  incomplete: "Mikoshi read only part of this file, so a search may miss some of it.",
  failed:
    "Mikoshi couldn't read all of this file, so a search may miss what is in it. It stopped at Processing.",
  cancelled: "The reading of this file was stopped, so a search may miss what is in it.",
};

/** What stands in the content's place of an item that was deleted elsewhere. */
export const GONE = "This file is gone: it was deleted.";

/** What the way from there to the context is called. */
export const TO_CONTEXT = "Open its context";

/** Why the actions of a deleted item can't be used. */
export const DELETED = "The file was deleted.";

/** Why an item's actions can't be used until its read gives it. */
export const READING = "The item is being read.";

/** What stands in the content's place until then. */
export const READING_FILE = "Reading the file…";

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

const READ_LASTS_MS = 10_000;

const isOver = (state: IngestState): boolean => state !== "pending" && state !== "running";

type Action = "download" | "details" | "delete";

const known = new Set<string>();

type Viewer = HTMLElementTagNameMap["sl-artifact-viewer"];

interface Reading {
  element: HTMLElement;
  show(state: IngestState): void;
  say(problem: string): void;
  asks(isAsking: boolean): void;
}

function readingLine(seeWhy: () => void, processAgain: () => void): Reading {
  const words = document.createElement("span");
  words.className = "alternatives";
  const held = INGEST_STATES.map((state) => {
    const room = document.createElement("span");
    room.textContent = HOW_READ[state];
    room.setAttribute("aria-hidden", "true");
    return room;
  });
  const said = document.createElement("span");
  said.setAttribute("role", "status");
  words.append(...held, said);
  const line = document.createElement("p");
  line.className = "item-reading-words";
  line.tabIndex = -1;
  line.append(words);
  const button = (word: string, press: () => void) => {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "button";
    element.textContent = word;
    element.addEventListener("click", press);
    return element;
  };
  const why = button(SEE_WHY, seeWhy);
  const again = button(PROCESS_AGAIN, processAgain);
  const actions = document.createElement("div");
  actions.className = "item-reading-actions";
  actions.append(why, again);
  const alert = document.createElement("p");
  alert.className = "item-reading-problem";
  alert.setAttribute("role", "alert");
  const element = document.createElement("div");
  element.className = "item-reading";
  element.hidden = true;
  element.append(line, actions, alert);
  return {
    element,
    show: (state) => {
      if (element.dataset.state === state) return;
      element.dataset.state = state;
      if (state !== "completed") element.hidden = false;
      said.textContent = HOW_READ[state];
      const hasEnded = retryable(state);
      if (!hasEnded) alert.textContent = "";
      if (!hasEnded && actions.contains(document.activeElement)) {
        line.focus({ preventScroll: true });
      }
      actions.hidden = !hasEnded;
    },
    say: (problem) => (alert.textContent = problem),
    asks: (isAsking) => (again.ariaDisabled = isAsking ? "true" : null),
  };
}

function goneNote(context: string, why: string): HTMLElement {
  const says = document.createElement("p");
  says.setAttribute("role", "alert");
  says.textContent = why;
  const way = document.createElement("a");
  way.className = "button";
  const isLeft = !contextPaths.isGone(context);
  way.href = contextHref(isLeft ? context : ROOT, "context");
  way.textContent = isLeft ? TO_CONTEXT : TO_ROOT;
  const note = document.createElement("div");
  note.className = "item-gone";
  note.tabIndex = -1;
  note.append(says, way);
  return note;
}

function save(item: FoundItem): void {
  const link = document.createElement("a");
  link.href = new URL(`items/${encodeURIComponent(item.id)}/content`, apiBase()).href;
  link.download = item.name;
  link.click();
}

interface Removal {
  ask(): void;
  told(): void;
}

function removal(context: string, item: FoundItem, gone: () => void, signal: AbortSignal): Removal {
  const { dialog, form, problem, submit } = actionDialog("item-delete");
  const name = find<HTMLElement>(dialog, ".item-delete-name");
  const placed = find<HTMLElement>(dialog, ".item-delete-contexts");
  let isAsking = false;
  let isTold = false;
  form.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      if (isAsking) return;
      isAsking = true;
      submit.disabled = true;
      problem.textContent = "";
      void items(api())
        .remove(item.id)
        .then((result) => {
          if (result.ok) areas.gone(item.id);
          if (signal.aborted) return;
          if (result.ok) {
            dialog.close();
            void go(contextHref(context, "context"), "replace");
            return;
          }
          isAsking = false;
          submit.disabled = false;
          if (isTold || result.problem.status === 404) gone();
          else problem.textContent = problemText(result.problem);
        });
    },
    { signal },
  );
  signal.addEventListener("abort", () => dialog.close());
  return {
    ask: () => {
      name.textContent = item.name;
      placed.textContent = placedText(item.contexts.length);
      placed.hidden = item.contexts.length === 0;
      problem.textContent = "";
      submit.disabled = isAsking;
      dialog.showModal();
    },
    told: () => {
      isTold = true;
      if (!isAsking) gone();
    },
  };
}

interface Followed {
  line: HTMLElement;
  again(): void;
}

function follow(
  item: FoundItem,
  details: ItemDetails,
  gone: () => void,
  signal: AbortSignal,
): Followed {
  const { id } = item;
  const service = items(api());
  const client = api();
  const stream: typeof client.stream = async (...request) => {
    const result = await client.stream(...request);
    if (result.ok) hears();
    return result;
  };
  const feed = new EventFeed(
    sseSequence({
      client: { ...client, stream },
      path: itemEventsPath(id),
      attempts: 5,
      delay: 1000,
    }),
  );
  let earlier: readonly Received[] = [];
  let story: IngestStory | undefined;
  let unread: string | undefined;
  let retry = 0;
  let isAsking = false;
  let isReadAgain = false;
  let isHeardAgain = false;
  let isUnheard = false;
  let isSlow = false;
  let slow: ReturnType<typeof setTimeout> | undefined;
  let hasEnded = isOver(item.ingest);
  let isStale = false;
  let reading: AbortController | undefined;
  let readAt = 0;
  let seen = 0;
  let next: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  const heard = (): readonly Received[] => {
    if (earlier.length === 0) return feed.events;
    const ids = new Set(earlier.map(({ event }) => event.id));
    return [...earlier, ...feed.events.filter(({ event }) => !ids.has(event.id))];
  };
  const listen = () => {
    earlier = heard();
    feed.start();
  };
  const hears = () => {
    if (!isUnheard || signal.aborted) return;
    isUnheard = false;
    isHeardAgain = false;
    render();
  };
  const runNow = () => story && runOf(story, heard(), item.type, retry);
  const stateNow = (): IngestState => {
    const told = runNow();
    if (told) return told.state;
    const state = retry > 0 ? "pending" : item.ingest;
    if (isOver(state)) return state;
    const { sha256, created_at: added_at } = item;
    const none: IngestStory = { sha256, profile: "", added_at, state, retries: 0, runs: [] };
    return runOf(none, heard(), item.type, retry).end?.outcome ?? state;
  };
  const ail = () =>
    details.ail({ isUnheard, unread, isSlow, isTrying: isReadAgain || isHeardAgain });
  const renew = async () => {
    if (!isStale) return;
    const found = await service.find(id, signal);
    if (signal.aborted) return;
    if (found.ok) {
      isStale = false;
      details.renew(found.data);
    } else if (found.problem.status === 404) gone();
  };
  const render = () => {
    const run = runNow();
    const state = stateNow();
    const hadEnded = hasEnded;
    hasEnded = isOver(state);
    line.show(state);
    details.status(state);
    if (run) details.run(run);
    ail();
    if (hasEnded && !hadEnded) {
      isStale = true;
      void renew();
      if (!story) void read();
    }
    const isAhead = run?.behind === true && (unread === undefined || heard().length > seen);
    if (!isAhead || next !== undefined || reading) return;
    const wait = Math.max(0, readAt + STORY_AGAIN - performance.now());
    next = setTimeout(() => void read(), wait);
  };
  const read = async () => {
    clearTimeout(next);
    next = undefined;
    reading?.abort();
    const mine = new AbortController();
    reading = mine;
    const { length } = heard();
    clearTimeout(slow);
    slow = setTimeout(() => {
      isSlow = !story && unread === undefined;
      isReadAgain = false;
      ail();
    }, READ_LASTS_MS);
    const result = await service.story(id, AbortSignal.any([signal, mine.signal]));
    if (signal.aborted || mine.signal.aborted) return;
    reading = undefined;
    clearTimeout(slow);
    isSlow = false;
    isReadAgain = false;
    readAt = performance.now();
    seen = length;
    unread = result.ok ? undefined : problemText(result.problem);
    if (result.ok) {
      story = result.data;
      void renew();
    } else if (result.problem.status === 404) gone();
    if (!signal.aborted) render();
  };
  const processAgain = async () => {
    if (isAsking) return;
    isAsking = true;
    line.asks(isAsking);
    line.say("");
    const result = await service.retry(id);
    if (signal.aborted) return;
    if (result.ok) {
      retry = result.data.retries;
      if (isUnheard) listen();
      render();
      void read();
    } else {
      await read();
      if (signal.aborted) return;
      if (retryable(stateNow())) line.say(problemText(result.problem));
    }
    isAsking = false;
    line.asks(isAsking);
  };
  const line = readingLine(
    () => details.openWhy(),
    () => void processAgain(),
  );
  feed.addEventListener(
    "change",
    () => {
      if (feed.state === "failed") {
        isHeardAgain = false;
        if (!isUnheard) void read();
        isUnheard = true;
      }
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (isDeleted(heard(), id)) gone();
        if (!signal.aborted) render();
      });
    },
    { signal },
  );
  signal.addEventListener("abort", () => {
    feed.stop();
    clearTimeout(next);
    clearTimeout(slow);
    cancelAnimationFrame(frame);
  });
  render();
  feed.start();
  void read();
  return {
    line: line.element,
    again: () => {
      if (isReadAgain || isHeardAgain) return;
      isReadAgain = true;
      isHeardAgain = isUnheard;
      ail();
      if (isUnheard) listen();
      void read();
    },
  };
}

class AppItem extends HTMLElement {
  #shown?: AbortController;

  connectedCallback() {
    const context = this.getAttribute("context") ?? ROOT;
    const id = this.getAttribute("item") ?? "";
    this.#shown?.abort();
    this.#shown = new AbortController();
    const { signal } = this.#shown;
    const reading = new AbortController();
    const live = AbortSignal.any([signal, reading.signal]);
    let item: FoundItem | undefined;
    let removes: Removal | undefined;
    let followed: Followed | undefined;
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
            press: () => {
              if (!item) return;
              save(item);
              void missing();
            },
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
            press: () => removes?.ask(),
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
        again: () => followed?.again(),
      },
      signal,
    );
    const shown = document.createElement("div");
    shown.className = "item-shown";
    const room = document.createElement("div");
    room.className = "item-room";
    const waiting = document.createElement("p");
    waiting.className = "item-waiting";
    waiting.setAttribute("role", "status");
    waiting.textContent = READING_FILE;
    const refuse = (why?: string) => {
      bar.show(item?.name ?? ITEM_HEADING, { download: why, details: why, delete: why });
      for (const part of [bar.element, room]) {
        part.classList.toggle("view-unplaced", why === READING);
      }
      if (why !== READING) waiting.remove();
    };
    const lost = document.createElement("div");
    lost.className = "item-lost";
    lost.setAttribute("role", "alert");
    const leave = (says: string, why: string) => {
      const isHeld = document.activeElement !== document.body;
      reading.abort();
      lost.remove();
      followed?.line.remove();
      refuse(why);
      details.leave();
      const note = goneNote(context, says);
      shown.replaceChildren(note);
      const { activeElement } = document;
      const isLost = activeElement === document.body || !activeElement?.checkVisibility();
      if (isHeld && isLost) note.focus();
    };
    const gone = () => {
      if (live.aborted) return;
      areas.gone(id);
      if (known.has(id)) leave(GONE, DELETED);
      else leave(NOWHERE, NOTHING);
    };
    const miss = () => {
      if (live.aborted || lost.isConnected || !contextPaths.isGone(context)) return;
      if (!contextPaths.wasMet(context)) return leave(NOWHERE, NOTHING);
      lost.replaceChildren(...nothingAt(CONTEXT_GONE));
      bar.element.after(lost);
    };
    const missing = async (): Promise<boolean> => {
      const found = await items(api()).find(id, live);
      const isMissing = !live.aborted && !found.ok && found.problem.status === 404;
      if (isMissing) removes?.told();
      return isMissing;
    };
    refuse(READING);
    const rows = document.createElement("div");
    rows.className = "item-rows fixed-rows";
    rows.append(contextTabs(context), bar.element);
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
    shown.append(waiting, viewer, origin);
    room.append(shown, details.beside);
    this.classList.add("fixed-rows");
    this.replaceChildren(over, room, details.over);
    whileShown(this, miss);
    miss();
    void items(api())
      .find(id, live)
      .then((found) => {
        if (live.aborted) return;
        if (!found.ok && found.problem.status === 404) {
          gone();
          return;
        }
        if (!found.ok) {
          refuse(NOT_READ);
          details.leave();
          viewer.message = problemText(found.problem);
          viewer.state = "error";
          return;
        }
        item = found.data;
        known.add(id);
        const { told } = (removes = removal(context, item, gone, live));
        followed = follow(item, details, told, live);
        rows.append(followed.line);
        refuse();
        details.show(item);
        const unbind = register(DETAILS_KEY, DETAILS_KEY_LABEL, () => details.toggle());
        live.addEventListener("abort", unbind);
        if (item.origin) this.#showOrigin(item.origin, origin, live);
        void this.#showContent(item, viewer, details, missing, live);
      });
  }

  disconnectedCallback() {
    this.#shown?.abort();
  }

  async #showContent(
    item: FoundItem,
    viewer: Viewer,
    details: ItemDetails,
    missing: () => Promise<boolean>,
    signal: AbortSignal,
  ): Promise<void> {
    viewer.name = item.name;
    viewer.contentType = item.media_type;
    const { view, content: as } = viewOf(item.media_type);
    viewer.dataset.view = view;
    const content = await items(api()).content(item.id, as, signal);
    if (signal.aborted) return;
    if (!content.ok) {
      if (content.problem.status === 404 && (await missing())) return;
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
