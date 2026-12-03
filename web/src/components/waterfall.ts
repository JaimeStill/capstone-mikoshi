// The latency waterfall, Lit with a shadow root: lanes on one shared time axis, each a label, a
// track of bars for its spans and ticks for its marks, and a summary at its end. It knows no SDK
// and no domain: the app maps what it measures onto lanes, labelling each. It is display-only: it
// sends no event, holds nothing focusable, and binds no key. It runs one one-second timer, only
// while connected and a lane holds an open span. Its times are RFC 3339 instants, and the shapes
// it takes, their validation, and its axis are waterfall-axis.ts's.

import { css, html, LitElement, nothing, type PropertyDeclarations } from "lit";
import { repeat } from "lit/directives/repeat.js";
import { styleMap } from "lit/directives/style-map.js";

import elements from "@standards-lab/web-foundation/baseline/elements.css" with { type: "css" };
import reset from "@standards-lab/web-foundation/baseline/reset.css" with { type: "css" };
import utilities from "@standards-lab/web-foundation/utilities.css" with { type: "css" };
import { define } from "@standards-lab/web-foundation/dom.js";

import {
  axisRange,
  axisTicks,
  durationText,
  hasOpenSpan,
  placeLanes,
  validLanes,
} from "./waterfall-axis.ts";
import type { PlacedLane, WaterfallLane } from "./waterfall-axis.ts";

export type {
  WaterfallLane,
  WaterfallMark,
  WaterfallSpan,
  WaterfallTime,
} from "./waterfall-axis.ts";

/** The tag the element defines. */
export const tagName = "sl-waterfall";

/** What the element shows in place of lanes when it has none, unless the host sets `empty` or
 * slots `empty`. */
export const EMPTY_TEXT = "Nothing to show yet.";

const percent = (fraction: number): string => `${(fraction * 100).toFixed(3)}%`;

const whole = (text: string): string => text.replace(/ /g, " ");

function spoken(lane: PlacedLane): string {
  const parts = lane.spans.map((span) =>
    span.open ? `open, ${durationText(span.duration)}` : durationText(span.duration),
  );
  if (lane.marks.length > 0) {
    parts.push(lane.marks.length === 1 ? "1 mark" : `${lane.marks.length} marks`);
  }
  return parts.join("; ");
}

/**
 * Lanes on one time axis, from `origin`, its zero, to `end` or, with none, to the latest time a
 * lane holds, an open span's being now. Above the lanes the axis labels a few ticks, 0s and each
 * step after, chosen for the range (waterfall-axis.ts's `axisTicks`), each also a faint line down
 * every track. Each lane is a row: its label, its track, and its summary, the label column as wide
 * as the widest label up to a third of the width and the summary column a fixed width, so neither
 * a summary that grows nor a new span moves another lane. In a frame under 36rem wide, each lane's
 * label and summary sit on a line above its track. A span is a bar, an open one growing to now each
 * second; a mark is a tick. A label, and each comma-separated part of a summary, stays whole. A
 * lane with nothing on its axis shows its label and an empty track; no lanes shows `empty`, or the
 * `empty` slot's content, in a line holding a lane's height. The lanes are a list, labelled
 * `label`, each item reading as its label, each span's duration, its marks' count, and its summary;
 * the axis and the tracks are hidden from assistive technology. Nothing animates but the tick.
 */
export class Waterfall extends LitElement {
  static styles = [
    reset,
    elements,
    utilities,
    css`
      :host {
        display: block;
      }

      .frame {
        container-type: inline-size;
      }

      .grid {
        display: grid;
        grid-template-columns: fit-content(33%) minmax(0, 1fr) 24ch;
        column-gap: var(--space-xs);
      }

      .axis {
        grid-column: 2;
        position: relative;
        block-size: 1lh;
        font-size: var(--text-xs);
        color: var(--fg-2);
      }

      .tick {
        position: absolute;
        inset-block-start: 0;
      }

      .lanes,
      .empty {
        grid-column: 1 / -1;
        margin: 0;
      }

      .lanes {
        display: grid;
        grid-template-columns: subgrid;
      }

      .lane {
        position: relative;
        grid-column: 1 / -1;
        display: grid;
        grid-template-columns: subgrid;
        align-items: center;
        padding-block: var(--space-2xs);
      }

      .lane + .lane {
        border-block-start: var(--line-s) solid var(--border);
      }

      .head {
        display: contents;
      }

      .label {
        grid-column: 1;
        grid-row: 1;
      }

      .track {
        grid-column: 2;
        grid-row: 1;
      }

      .summary {
        grid-column: 3;
        grid-row: 1;
        font-variant-numeric: tabular-nums;
      }

      .label,
      .part {
        display: inline-block;
        max-inline-size: 100%;
        overflow-wrap: anywhere;
      }

      .track {
        position: relative;
        block-size: 1lh;
        border-radius: var(--radius-sm);
        background-color: var(--bg-1);
        overflow: hidden;
      }

      .line,
      .bar,
      .mark {
        position: absolute;
        inset-block: 0;
      }

      .line {
        border-inline-start: var(--line-s) solid var(--border);
      }

      .bar {
        min-inline-size: var(--line-m);
        border-radius: var(--radius-sm);
        background-color: var(--color-primary, var(--blue));
      }

      .bar.open {
        background-color: color-mix(in srgb, var(--color-primary, var(--blue)) 60%, transparent);
      }

      .mark {
        inline-size: var(--line-m);
        background-color: var(--fg-2);
      }

      .empty {
        display: flex;
        align-items: center;
        min-block-size: calc(1lh + 2 * var(--space-2xs));
        color: var(--fg-2);
      }

      @container (inline-size < 36rem) {
        .grid,
        .lanes,
        .lane {
          grid-template-columns: minmax(0, 1fr);
        }

        .axis,
        .lanes,
        .lane,
        .empty {
          grid-column: 1;
        }

        .lane {
          row-gap: var(--space-3xs);
        }

        .head {
          display: flex;
          flex-wrap: wrap;
          align-items: baseline;
          justify-content: space-between;
          gap: 0 var(--space-xs);
        }

        .track {
          grid-column: 1;
          grid-row: 2;
        }
      }
    `,
  ];

  static properties = {
    origin: { type: String },
    end: { type: String },
    lanes: { attribute: false },
    empty: { type: String },
    label: { type: String },
  } satisfies PropertyDeclarations;

  /** The axis's zero, an RFC 3339 instant; while it doesn't parse, no lane shows a span or mark. */
  declare origin: string;
  /** The axis's fixed end, an RFC 3339 instant; unset, or not parsing, the axis runs to the
   * latest time a lane holds. */
  declare end: string | undefined;
  /** The lanes, in the order shown; a lane without a string label or a unique non-empty key is
   * dropped. */
  declare lanes: readonly WaterfallLane[];
  /** What shows when there are no lanes, unless the `empty` slot has content. */
  declare empty: string;
  /** The lanes' list's accessible name. */
  declare label: string;

  #timer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    super();
    this.origin = "";
    this.end = undefined;
    this.lanes = [];
    this.empty = EMPTY_TEXT;
    this.label = "Lanes";
  }

  override connectedCallback() {
    super.connectedCallback();
    this.#schedule();
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this.#stop();
  }

  protected override updated() {
    this.#schedule();
  }

  #schedule() {
    if (!this.isConnected || !hasOpenSpan(validLanes(this.lanes))) this.#stop();
    else this.#timer ??= setInterval(() => this.requestUpdate(), 1000);
  }

  #stop() {
    if (this.#timer === null) return;
    clearInterval(this.#timer);
    this.#timer = null;
  }

  #lane(lane: PlacedLane, ticks: readonly number[]) {
    const parts = lane.summary
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "");
    return html`<li class="lane" data-key=${lane.key}>
      <span class="head">
        <span class="label">${whole(lane.label)}</span>
        <span class="summary text-quiet-s"
          >${parts.map(
            (part, index) =>
              html`${index === 0 ? nothing : ", "}<span class="part"
                  >${whole(part)}</span
                >`,
          )}</span
        >
      </span>
      ${
        lane.spans.length + lane.marks.length === 0
          ? nothing
          : html`<span class="visually-hidden">${spoken(lane)}</span>`
      }
      <span class="track" aria-hidden="true">
        ${ticks.map((at) => html`<span class="line" style=${styleMap({ left: percent(at) })}></span>`)}
        ${lane.spans.map(
          (span) =>
            html`<span
              class="bar ${span.open ? "open" : ""}"
              style=${styleMap({ left: percent(span.from), width: percent(span.to - span.from) })}
            ></span>`,
        )}
        ${lane.marks.map(
          (at) => html`<span class="mark" style=${styleMap({ left: percent(at) })}></span>`,
        )}
      </span>
    </li>`;
  }

  render() {
    const now = Date.now();
    const lanes = validLanes(this.lanes);
    const range = axisRange(this.origin, this.end, lanes, now);
    const ticks = range === null ? [] : axisTicks(range);
    const fractions = range === null ? [] : ticks.map((at) => at / range);
    const placed = placeLanes(lanes, this.origin, range, now);
    return html`<div class="frame">
      <div class="grid">
        <div class="axis" aria-hidden="true">
          ${ticks.map(
            (at, index) =>
              html`<span
                class="tick text-numeric"
                style=${styleMap({
                  left: percent(fractions[index]),
                  translate: `-${percent(fractions[index])} 0`,
                })}
                >${durationText(at)}</span
              >`,
          )}
        </div>
        ${
          placed.length === 0
            ? html`<p class="empty"><slot name="empty">${this.empty}</slot></p>`
            : html`<ol class="lanes list-bare" aria-label=${this.label}>
              ${repeat(
                placed,
                (lane) => lane.key,
                (lane) => this.#lane(lane, fractions),
              )}
            </ol>`
        }
      </div>
    </div>`;
  }
}

define(tagName, Waterfall);

declare global {
  interface HTMLElementTagNameMap {
    "sl-waterfall": Waterfall;
  }
}
