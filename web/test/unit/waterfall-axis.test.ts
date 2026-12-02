// The latency waterfall's axis and lanes: which times parse, the range the axis spans with and
// without a fixed end, the ticks it labels and their text, and each lane's spans and marks placed
// on the axis, clamped to it, a bad time dropped.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  axisRange,
  axisTicks,
  durationText,
  hasOpenSpan,
  MIN_RANGE,
  placeLanes,
  timeOf,
  validLanes,
} from "../../src/components/waterfall-axis.ts";
import type { WaterfallLane } from "../../src/components/waterfall-axis.ts";

const ORIGIN = "2026-12-02T10:00:00Z";
const zero = Date.parse(ORIGIN);
const at = (seconds: number): string => new Date(zero + seconds * 1000).toISOString();

describe("timeOf", () => {
  test("parses an RFC 3339 instant, with a fraction or an offset", () => {
    assert.equal(timeOf("2026-12-02T10:00:00Z"), zero);
    assert.equal(timeOf("2026-12-02T10:00:00.250Z"), zero + 250);
    assert.equal(timeOf("2026-12-02T11:00:00+01:00"), zero);
  });

  test("drops any other value: epoch milliseconds, a date alone, prose, an impossible date", () => {
    for (const value of [zero, String(zero), "2026-12-02", "Dec 2, 2026", "", null, undefined]) {
      assert.equal(timeOf(value), null, JSON.stringify(value));
    }
    assert.equal(timeOf("2026-13-45T10:00:00Z"), null);
  });
});

describe("axisRange", () => {
  test("runs to a fixed end, whatever the lanes hold", () => {
    const lanes = [{ key: "a", label: "A", spans: [{ start: at(1), end: at(90) }] }];
    assert.equal(axisRange(ORIGIN, at(30), lanes, zero), 30_000);
  });

  test("with no end, runs to the latest start, end, or mark", () => {
    const lanes: WaterfallLane[] = [
      { key: "a", label: "A", spans: [{ start: at(2), end: at(7) }] },
      { key: "b", label: "B", marks: [{ at: at(12) }, { at: at(3) }] },
    ];
    assert.equal(axisRange(ORIGIN, undefined, lanes, zero + 60_000), 12_000);
  });

  test("with no end and an open span, runs to now", () => {
    const lanes = [{ key: "a", label: "A", spans: [{ start: at(2) }] }];
    assert.equal(axisRange(ORIGIN, undefined, lanes, zero + 25_000), 25_000);
  });

  test("a fixed end that doesn't parse counts as none", () => {
    const lanes = [{ key: "a", label: "A", marks: [{ at: at(4) }] }];
    assert.equal(axisRange(ORIGIN, "soon", lanes, zero), 4_000);
  });

  test("is never shorter than MIN_RANGE, and is null while the origin doesn't parse", () => {
    assert.equal(axisRange(ORIGIN, undefined, [], zero), MIN_RANGE);
    assert.equal(axisRange(ORIGIN, ORIGIN, [], zero), MIN_RANGE);
    assert.equal(axisRange("now", undefined, [], zero), null);
  });
});

describe("axisTicks", () => {
  test("divides the range into a few whole steps, from 0", () => {
    assert.deepEqual(axisTicks(1_000), [0, 500, 1_000]);
    assert.deepEqual(axisTicks(12_000), [0, 5_000, 10_000]);
    assert.deepEqual(axisTicks(19_400), [0, 5_000, 10_000, 15_000]);
    assert.deepEqual(axisTicks(40_000), [0, 10_000, 20_000, 30_000, 40_000]);
    assert.deepEqual(axisTicks(150_000), [0, 60_000, 120_000]);
    assert.deepEqual(axisTicks(3 * 3_600_000), [0, 3_600_000, 7_200_000, 10_800_000]);
  });

  test("labels its ticks in the steps' own units", () => {
    assert.deepEqual(axisTicks(40_000).map(durationText), ["0s", "10s", "20s", "30s", "40s"]);
    assert.deepEqual(axisTicks(150_000).map(durationText), ["0s", "1m", "2m"]);
    assert.deepEqual(axisTicks(1_000).map(durationText), ["0s", "500ms", "1s"]);
  });

  test("past a few days, steps in whole days", () => {
    const ticks = axisTicks(20 * 86_400_000);
    assert.ok(ticks.length <= 5);
    assert.ok(ticks.every((tick) => tick % 86_400_000 === 0));
  });
});

describe("durationText", () => {
  test("shows milliseconds under a second, tenths of a second under a minute", () => {
    assert.equal(durationText(40), "40ms");
    assert.equal(durationText(19_400), "19.4s");
    assert.equal(durationText(20_000), "20s");
    assert.equal(durationText(90_000), "1m 30s");
  });
});

describe("validLanes", () => {
  test("drops a lane without a string label or a unique, non-empty key, keeping the order", () => {
    const lanes = [
      { key: "b", label: "B" },
      { key: "", label: "Blank" },
      { key: "a", label: 7 },
      null,
      { key: "b", label: "Again" },
      { key: "a", label: "A" },
    ];
    assert.deepEqual(
      validLanes(lanes).map((lane) => lane.label),
      ["B", "A"],
    );
    assert.deepEqual(validLanes("lanes"), []);
  });
});

describe("hasOpenSpan", () => {
  test("holds only for an open span whose start parses", () => {
    assert.equal(hasOpenSpan([{ key: "a", label: "A", spans: [{ start: at(1) }] }]), true);
    assert.equal(hasOpenSpan([{ key: "a", label: "A", spans: [{ start: "then" }] }]), false);
    assert.equal(
      hasOpenSpan([{ key: "a", label: "A", spans: [{ start: at(1), end: at(2) }] }]),
      false,
    );
  });
});

describe("placeLanes", () => {
  test("places spans and marks as fractions of the axis, an open span ending now", () => {
    const lanes: WaterfallLane[] = [
      {
        key: "a",
        label: "A",
        summary: "2 calls",
        spans: [{ start: at(2), end: at(4) }, { start: at(6) }],
        marks: [{ at: at(5) }],
      },
    ];
    assert.deepEqual(placeLanes(lanes, ORIGIN, 10_000, zero + 8_000), [
      {
        key: "a",
        label: "A",
        summary: "2 calls",
        spans: [
          { from: 0.2, to: 0.4, open: false, duration: 2_000 },
          { from: 0.6, to: 0.8, open: true, duration: 2_000 },
        ],
        marks: [0.5],
      },
    ]);
  });

  test("clamps a span reaching past either end, keeping its own duration", () => {
    const lanes = [{ key: "a", label: "A", spans: [{ start: at(-5), end: at(15) }] }];
    const [lane] = placeLanes(lanes, ORIGIN, 10_000, zero);
    assert.deepEqual(lane.spans, [{ from: 0, to: 1, open: false, duration: 20_000 }]);
  });

  test("drops a span or mark wholly outside the axis", () => {
    const lanes = [
      {
        key: "a",
        label: "A",
        spans: [
          { start: at(-9), end: at(-2) },
          { start: at(12), end: at(14) },
        ],
        marks: [{ at: at(-1) }, { at: at(11) }],
      },
    ];
    const [lane] = placeLanes(lanes, ORIGIN, 10_000, zero);
    assert.deepEqual([lane.spans, lane.marks], [[], []]);
  });

  test("drops a span or mark whose time doesn't parse, or a span ending before it starts", () => {
    const lanes = [
      {
        key: "a",
        label: "A",
        spans: [
          { start: "then", end: at(2) },
          { start: at(1), end: "later" },
          { start: at(5), end: at(3) },
          { start: String(zero + 1000), end: at(2) },
          { start: at(1), end: at(2) },
        ],
        marks: [{ at: 4000 }, { at: "x" }, { at: at(3) }],
      },
    ] as unknown as WaterfallLane[];
    const [lane] = placeLanes(lanes, ORIGIN, 10_000, zero);
    assert.deepEqual(lane.spans, [{ from: 0.1, to: 0.2, open: false, duration: 1_000 }]);
    assert.deepEqual(lane.marks, [0.3]);
  });

  test("an empty lane, or any lane while the origin doesn't parse, places nothing", () => {
    const lanes = [{ key: "a", label: "A", spans: [{ start: at(1), end: at(2) }] }];
    assert.deepEqual(placeLanes([{ key: "e", label: "E" }], ORIGIN, 10_000, zero), [
      { key: "e", label: "E", summary: "", spans: [], marks: [] },
    ]);
    assert.deepEqual(placeLanes(lanes, "now", null, zero)[0].spans, []);
  });
});
