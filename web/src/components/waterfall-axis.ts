// The latency waterfall's axis and lanes, apart from its rendering: the times it takes, the range
// its shared axis spans, the ticks it labels, and each lane's spans and marks placed on that axis,
// clamped to it. It touches no DOM, so its logic runs anywhere.

import { formatDuration } from "@standards-lab/web-foundation/format.js";

/** A time as the waterfall takes it: an RFC 3339 instant, as an event's JSON carries it, such as
 * `2026-12-02T10:15:30.250Z`. A value of any other form is dropped. */
export type WaterfallTime = string;

/** A span, a bar from `start` to `end`; with no `end`, it is open and runs to now. */
export interface WaterfallSpan {
  start: WaterfallTime;
  end?: WaterfallTime;
}

/** A mark, a tick at one point in time, `at`. */
export interface WaterfallMark {
  at: WaterfallTime;
}

/** A lane, one row on the shared axis: its unique `key`, its `label`, its spans and marks, and a
 * free-text `summary` shown at its end, its comma-separated parts each kept whole. */
export interface WaterfallLane {
  key: string;
  label: string;
  spans?: readonly WaterfallSpan[];
  marks?: readonly WaterfallMark[];
  summary?: string;
}

/** A span placed on the axis: `from` and `to`, fractions of the axis from 0 to 1, clamped to it;
 * whether it is `open`; and its own `duration` in milliseconds, unclamped, an open one's to now. */
export interface PlacedSpan {
  from: number;
  to: number;
  open: boolean;
  duration: number;
}

/** A lane placed on the axis: its spans and marks inside the axis, a mark as its fraction of it. */
export interface PlacedLane {
  key: string;
  label: string;
  summary: string;
  spans: PlacedSpan[];
  marks: number[];
}

/** The shortest range the axis spans, in milliseconds, so an axis with nothing on it has ticks. */
export const MIN_RANGE = 1000;

/** The most intervals the axis divides its range into. */
export const MAX_INTERVALS = 4;

const rfc3339 = /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;

const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;
const day = 24 * hour;

const steps = [
  1,
  2,
  5,
  10,
  20,
  50,
  100,
  200,
  500,
  second,
  2 * second,
  5 * second,
  10 * second,
  15 * second,
  30 * second,
  minute,
  2 * minute,
  5 * minute,
  10 * minute,
  15 * minute,
  30 * minute,
  hour,
  2 * hour,
  3 * hour,
  6 * hour,
  12 * hour,
  day,
];

/** The epoch milliseconds of `value`, an RFC 3339 instant, or null for any other value. */
export function timeOf(value: unknown): number | null {
  if (typeof value !== "string" || !rfc3339.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

interface Span {
  start: number;
  end: number | null;
}

function spansOf(lane: WaterfallLane): Span[] {
  const spans: Span[] = [];
  for (const span of Array.isArray(lane.spans) ? lane.spans : []) {
    const start = timeOf(span?.start);
    if (start === null) continue;
    if (span.end === undefined) {
      spans.push({ start, end: null });
      continue;
    }
    const end = timeOf(span.end);
    if (end !== null && end >= start) spans.push({ start, end });
  }
  return spans;
}

function marksOf(lane: WaterfallLane): number[] {
  const marks = Array.isArray(lane.marks) ? lane.marks : [];
  return marks.map((mark) => timeOf(mark?.at)).filter((at): at is number => at !== null);
}

/** The lanes worth showing: each an object with a non-empty string `key` not taken by an earlier
 * lane and a string `label`, in their order. */
export function validLanes(lanes: unknown): WaterfallLane[] {
  if (!Array.isArray(lanes)) return [];
  const seen = new Set<string>();
  return lanes.filter((lane): lane is WaterfallLane => {
    if (typeof lane !== "object" || lane === null) return false;
    const { key, label } = lane as Partial<WaterfallLane>;
    if (typeof key !== "string" || key === "" || typeof label !== "string" || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

/** Whether any lane holds an open span with a valid start, which grows as time passes. */
export function hasOpenSpan(lanes: readonly WaterfallLane[]): boolean {
  return lanes.some((lane) => spansOf(lane).some((span) => span.end === null));
}

/**
 * The axis's range in milliseconds from `origin`, its zero, or null when `origin` doesn't parse.
 * With a valid `end`, it runs to `end`; otherwise to the latest time the lanes hold, a span's start
 * or end or a mark, an open span's end being `now`. It is never shorter than MIN_RANGE.
 */
export function axisRange(
  origin: unknown,
  end: unknown,
  lanes: readonly WaterfallLane[],
  now: number,
): number | null {
  const zero = timeOf(origin);
  if (zero === null) return null;
  let latest = timeOf(end);
  if (latest === null) {
    latest = zero;
    for (const lane of lanes) {
      for (const span of spansOf(lane)) latest = Math.max(latest, span.start, span.end ?? now);
      for (const at of marksOf(lane)) latest = Math.max(latest, at);
    }
  }
  return Math.max(latest - zero, MIN_RANGE);
}

/** The ticks the axis labels over `range` milliseconds, each its offset from zero: 0 and each
 * multiple of the smallest step from 1 ms up through 1, 2, and 5, then the clock's seconds,
 * minutes, hours, and days, that divides the range into at most MAX_INTERVALS whole intervals. */
export function axisTicks(range: number): number[] {
  const span = Math.max(range, MIN_RANGE);
  const step =
    steps.find((candidate) => Math.floor(span / candidate) <= MAX_INTERVALS) ??
    day * Math.ceil(span / day / MAX_INTERVALS);
  const ticks: number[] = [];
  for (let at = 0; at <= span; at += step) ticks.push(at);
  return ticks;
}

/** A duration of `ms` milliseconds as the waterfall shows it: in milliseconds under a second, in
 * seconds to a tenth under a minute when not whole, and otherwise by the foundation's
 * formatDuration in its narrow style, as "0s", "10s", or "1m 30s". */
export function durationText(ms: number): string {
  if (ms > 0 && ms < second) {
    return new Intl.NumberFormat(undefined, {
      style: "unit",
      unit: "millisecond",
      unitDisplay: "narrow",
      maximumFractionDigits: 0,
    }).format(ms);
  }
  if (ms < minute && ms % second !== 0) {
    return new Intl.NumberFormat(undefined, {
      style: "unit",
      unit: "second",
      unitDisplay: "narrow",
      maximumFractionDigits: 1,
    }).format(ms / second);
  }
  return formatDuration(ms, undefined, { style: "narrow" });
}

/**
 * Each lane of `lanes` placed on the axis from `origin` over `range` milliseconds, at `now`: a span
 * whose start or end doesn't parse, or which ends before it starts, is dropped, as is a mark whose
 * time doesn't parse; an open span ends at `now`; a span or mark wholly outside the axis is
 * dropped, and a span reaching past either end is clamped to it.
 */
export function placeLanes(
  lanes: readonly WaterfallLane[],
  origin: unknown,
  range: number | null,
  now: number,
): PlacedLane[] {
  const zero = timeOf(origin);
  return lanes.map((lane) => {
    const placed: PlacedLane = {
      key: lane.key,
      label: lane.label,
      summary: typeof lane.summary === "string" ? lane.summary : "",
      spans: [],
      marks: [],
    };
    if (zero === null || range === null) return placed;
    for (const span of spansOf(lane)) {
      const end = span.end ?? Math.max(now, span.start);
      const from = (span.start - zero) / range;
      const to = (end - zero) / range;
      if (to < 0 || from > 1) continue;
      placed.spans.push({
        from: Math.max(0, from),
        to: Math.min(1, to),
        open: span.end === null,
        duration: end - span.start,
      });
    }
    for (const at of marksOf(lane)) {
      const fraction = (at - zero) / range;
      if (fraction >= 0 && fraction <= 1) placed.marks.push(fraction);
    }
    return placed;
  });
}
