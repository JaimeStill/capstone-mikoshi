// The signal-flow view, which spans every context, so it has no context's path or tab row. While it
// is shown it holds one read of the relay's events from the end, `events?start=end`, through
// web-app-sdk's sseSequence, which reconnects from the last event's cursor, kept in an EventFeed
// (sdk/event-feed.ts) and ended when the view goes. Its fixed rows are its head, the heading and
// the Events button; the job row, the Job select, 48ch wide whatever its options say, each option a
// job the events hold, the latest to start first, named by its file and its start time, the read's
// status line, and the chosen job's file on a line of its own; and the pressure row, two lines each
// cut with an ellipsis, its whole text its title: the jobs queued and not yet started, with the
// oldest's wait, ticking each second, and the retries, each attempt after the first started and
// each attempt failed, with its job's file and its replica. A job whose content no event read names
// a file for is named by the first item the items read finds over that content, asked once per
// content and kept while the view lives. Its one region is the chosen job's latency waterfall,
// sl-waterfall: upload, for an upload this browser started, queue, docproc, docinfer, model calls,
// batch commit, and relay to browser, as domains/signals.ts reads them from the events. The select
// shows the latest job until a person chooses one, which it keeps. Events, by the show-modal
// command, opens the Events dialog, the foundation's dialog column: its heading, which it opens on,
// and Close, a body whose one frame holds sl-event-log to its height, so the log scrolls inside, of
// every event read, oldest first, each with its extensions and its subject led by its file's name
// where known, and an actions row of the count read and a Close button. Everything shown is redrawn
// once a frame as events arrive, in rows that keep their size. It renders into light DOM, as the
// context view does. Loaded on its first visit, with the latency waterfall, sl-waterfall, and
// sl-event-log.
// See ../../../docs/events.md

import "@standards-lab/web-components/event-log.js";
import type { LogEvent } from "@standards-lab/web-components/event-log.js";
import { sseSequence } from "@standards-lab/web-app-sdk/events/sse.js";
import { formatDateTime } from "@standards-lab/web-foundation/format.js";
import x from "@standards-lab/web-icons/octicon/x-16";

import "../components/waterfall.ts";

import { api } from "../api.ts";
import { items } from "../domains/items.ts";
import {
  eventFile,
  jobOption,
  jobWaterfall,
  jobsOf,
  pressureOf,
  queueText,
  retriesText,
  unnamedContents,
} from "../domains/signals.ts";
import type { Job } from "../domains/signals.ts";
import { EventFeed } from "../sdk/event-feed.ts";
import { uploads } from "../page-uploads.ts";

/** The signal-flow view's tag, which the router mounts. */
export const signalsTag = "app-signals";

/** The relay's read the view holds, under the API's base: from the end, every event. */
export const EVENTS_PATH = "events?start=end";

/** What the button that opens the Events dialog says, and the dialog's heading. */
export const EVENTS_LABEL = "Events";

/** What the waterfall says while no job has been read. */
export const NO_JOB = "No job read yet.";

const DIALOG_ID = "signals-events";

const startTime = (ms: number): string => formatDateTime(ms, undefined, { timeStyle: "medium" });

const counted = (n: number): string => `${n} ${n === 1 ? "event" : "events"} read`;

function eventsDialog(): [HTMLDialogElement, HTMLElementTagNameMap["sl-event-log"], HTMLElement] {
  const dialog = document.createElement("dialog");
  dialog.id = DIALOG_ID;
  dialog.className = "dialog-wide signals-dialog";
  dialog.setAttribute("aria-labelledby", `${DIALOG_ID}-title`);
  dialog.innerHTML = `<header class="dialog-header">
      <h2 id="${DIALOG_ID}-title" tabindex="-1" autofocus>${EVENTS_LABEL}</h2>
      <button
        type="button"
        class="glyph-button"
        commandfor="${DIALOG_ID}"
        command="close"
        aria-label="Close"
        aria-description=""
        interestfor="${DIALOG_ID}-close-hint"
      >
        ${x}
        <span aria-hidden="true"><kbd>Esc</kbd></span>
      </button>
      <div id="${DIALOG_ID}-close-hint" class="glyph-hint" popover="hint" aria-hidden="true">Close</div>
    </header>
    <div class="dialog-body"></div>
    <footer class="dialog-actions">
      <p class="signals-events-count"></p>
      <button type="button" class="button" commandfor="${DIALOG_ID}" command="close">Close</button>
    </footer>`;
  const log = document.createElement("sl-event-log");
  const frame = document.createElement("div");
  frame.className = "scroll-frame signals-log";
  frame.append(log);
  dialog.querySelector(".dialog-body")?.append(frame);
  const count = dialog.querySelector<HTMLElement>(".signals-events-count");
  if (!count) throw new Error("the Events dialog has no count");
  return [dialog, log, count];
}

class AppSignals extends HTMLElement {
  #feed?: EventFeed;
  #listening?: AbortController;
  #frame = 0;
  #tick?: ReturnType<typeof setInterval>;
  #chosen?: string;
  #jobs = document.createElement("select");
  #status = document.createElement("p");
  #file = document.createElement("p");
  #names = new Map<string, string>();
  #asked = new Set<string>();
  #queue = document.createElement("p");
  #retries = document.createElement("p");
  #waterfall = document.createElement("sl-waterfall");
  #dialog?: HTMLDialogElement;
  #log?: HTMLElementTagNameMap["sl-event-log"];
  #count?: HTMLElement;

  connectedCallback() {
    this.classList.add("fixed-rows");
    const heading = document.createElement("h2");
    heading.textContent = "Signals";
    const opener = document.createElement("button");
    opener.type = "button";
    opener.className = "button signals-open-events";
    opener.setAttribute("commandfor", DIALOG_ID);
    opener.setAttribute("command", "show-modal");
    opener.textContent = EVENTS_LABEL;
    const head = document.createElement("div");
    head.className = "signals-head";
    head.append(heading, opener);

    const jobs = this.#jobs;
    jobs.id = "signals-job";
    jobs.className = "signals-jobs";
    const label = document.createElement("label");
    label.htmlFor = jobs.id;
    label.textContent = "Job";
    const choice = document.createElement("div");
    choice.className = "signals-choice";
    this.#status.className = "signals-status text-quiet-s";
    this.#file.className = "signals-file text-truncate";
    choice.append(label, jobs, this.#status, this.#file);

    const pressure = document.createElement("div");
    pressure.className = "signals-pressure";
    this.#queue.className = "signals-queue text-truncate";
    this.#retries.className = "signals-retries text-truncate";
    pressure.append(this.#queue, this.#retries);

    const region = document.createElement("div");
    region.className = "view-region scroll-frame";
    this.#waterfall.empty = NO_JOB;
    region.append(this.#waterfall);

    const [dialog, log, count] = eventsDialog();
    this.#dialog = dialog;
    this.#log = log;
    this.#count = count;

    this.replaceChildren(head, choice, pressure, region, dialog);

    this.#listening?.abort();
    const listening = new AbortController();
    this.#listening = listening;
    const { signal } = listening;
    jobs.addEventListener(
      "change",
      () => {
        this.#chosen = jobs.value;
        this.#render();
      },
      { signal },
    );
    dialog.addEventListener("command", (event) => {
      if ((event as CommandEvent).command === "show-modal") this.#showLog();
    });
    const feed = new EventFeed(
      sseSequence({ client: api(), path: EVENTS_PATH, attempts: 5, delay: 1000 }),
    );
    this.#feed = feed;
    feed.addEventListener("change", () => this.#schedule(), { signal });
    uploads().addEventListener("change", () => this.#schedule(), { signal });
    this.#tick = setInterval(() => this.#showPressure(), 1000);
    this.#render();
    feed.start();
  }

  disconnectedCallback() {
    this.#feed?.stop();
    this.#listening?.abort();
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    clearInterval(this.#tick);
  }

  #schedule(): void {
    if (this.#frame !== 0) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.#render();
    });
  }

  #render(): void {
    const events = this.#feed?.events ?? [];
    const starts = uploads().starts();
    const jobs = jobsOf(events, starts, this.#names);
    this.#resolve(unnamedContents(jobs));
    const shown = jobs.find((job) => job.id === this.#chosen) ?? jobs[0];
    this.#showJobs(jobs, shown);
    const file = shown?.name ?? "";
    if (this.#file.textContent !== file) this.#file.textContent = file;
    this.#file.title = shown ? [file, shown.sha256, shown.id].filter(Boolean).join(" · ") : "";
    const waterfall = this.#waterfall;
    const lanes = shown && jobWaterfall(shown.id, events, starts);
    waterfall.label = shown ? `Latency of ${shown.name}` : "Latency";
    waterfall.origin = lanes?.origin ?? "";
    waterfall.lanes = lanes?.lanes ?? [];
    const feed = this.#feed;
    this.#status.textContent =
      feed?.state === "failed"
        ? `The events couldn't be read: ${feed.failure}`
        : counted(events.length);
    this.#status.title = this.#status.textContent;
    this.#showPressure();
    if (this.#dialog?.open) this.#showLog(jobs);
  }

  #resolve(contents: readonly string[]): void {
    const signal = this.#listening?.signal;
    for (const sha256 of contents) {
      if (this.#asked.has(sha256)) continue;
      this.#asked.add(sha256);
      void items(api())
        .ofContent(sha256, { size: 1 }, signal)
        .then((result) => {
          if (signal?.aborted) {
            this.#asked.delete(sha256);
            return;
          }
          if (!result.ok) return;
          const item = result.data.items[0];
          if (item === undefined) return;
          this.#names.set(sha256, item.name);
          this.#schedule();
        });
    }
  }

  #showJobs(jobs: readonly Job[], shown: Job | undefined): void {
    const select = this.#jobs;
    select.disabled = jobs.length === 0;
    const kept = new Map([...select.options].map((option) => [option.value, option]));
    const options = jobs.map((job) => {
      const option = kept.get(job.id) ?? new Option();
      option.value = job.id;
      const text = jobOption(job, startTime);
      if (option.text !== text) option.text = text;
      return option;
    });
    if (options.length === 0) {
      const none = kept.get("") ?? new Option(NO_JOB, "");
      options.push(none);
    }
    const order = [...select.options];
    if (options.length !== order.length || options.some((option, at) => order[at] !== option)) {
      select.replaceChildren(...options);
    }
    select.value = shown?.id ?? "";
    select.title = select.selectedOptions[0]?.text ?? "";
  }

  #showPressure(): void {
    const pressure = pressureOf(
      this.#feed?.events ?? [],
      Date.now(),
      uploads().starts(),
      this.#names,
    );
    for (const [line, text] of [
      [this.#queue, queueText(pressure)],
      [this.#retries, retriesText(pressure)],
    ] as const) {
      if (line.textContent !== text) line.textContent = text;
      line.title = text;
    }
  }

  #showLog(read?: readonly Job[]): void {
    const events = this.#feed?.events ?? [];
    if (this.#log) {
      const jobs = read ?? jobsOf(events, uploads().starts(), this.#names);
      this.#log.events = events.map((received) => {
        const event = received.event as LogEvent;
        const file = eventFile(received, events, jobs, this.#names);
        if (file === undefined) return event;
        return { ...event, subject: event.subject ? `${file} · ${event.subject}` : file };
      });
    }
    if (this.#count) this.#count.textContent = counted(events.length);
  }
}

customElements.define(signalsTag, AppSignals);
