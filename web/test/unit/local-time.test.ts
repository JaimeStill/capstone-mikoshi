// A time value's two forms under a zone injected, so no case reads the machine's: a local date and
// time is sent as its UTC instant to the second, across a zone's change of offset and east of UTC
// as west of it, and a UTC instant, or one with an offset, is shown back in local time; neither
// form reads a value that isn't one.

import assert from "node:assert/strict";
import { test } from "node:test";

import { localToUTC, utcToLocal } from "../../src/components/local-time.ts";
import type { Zone } from "../../src/components/local-time.ts";

const fixed =
  (minutes: number): Zone =>
  () =>
    minutes;

const SPRING_FORWARD = Date.UTC(2026, 2, 8, 7);
const eastern: Zone = (at) => (at.getTime() < SPRING_FORWARD ? 300 : 240);

test("a local date and time is sent as its UTC instant", () => {
  assert.equal(localToUTC("2026-01-01T00:00", fixed(300)), "2026-01-01T05:00:00Z");
  assert.equal(localToUTC("2026-01-01T09:00", fixed(-540)), "2026-01-01T00:00:00Z");
  assert.equal(localToUTC("2026-01-01T00:00:30", fixed(0)), "2026-01-01T00:00:30Z");
  assert.equal(localToUTC("2026-03-01T00:00", fixed(-330)), "2026-02-28T18:30:00Z");
});

test("a local time takes the offset its zone has at that time", () => {
  assert.equal(localToUTC("2026-01-15T12:00", eastern), "2026-01-15T17:00:00Z");
  assert.equal(localToUTC("2026-07-01T12:00", eastern), "2026-07-01T16:00:00Z");
});

test("a UTC instant is shown back in local time, its seconds only where they aren't zero", () => {
  assert.equal(utcToLocal("2026-01-01T05:00:00Z", fixed(300)), "2026-01-01T00:00");
  assert.equal(utcToLocal("2026-01-01T00:00:00Z", fixed(-540)), "2026-01-01T09:00");
  assert.equal(utcToLocal("2026-07-01T16:00:00Z", eastern), "2026-07-01T12:00");
  assert.equal(utcToLocal("2026-01-01T00:00:30Z", fixed(0)), "2026-01-01T00:00:30");
  assert.equal(utcToLocal("2026-01-01T07:00:00+02:00", fixed(300)), "2026-01-01T00:00");
});

test("a round trip gives back the local time", () => {
  for (const local of ["2026-01-15T08:45", "2026-07-04T23:59", "2026-12-31T00:00"]) {
    assert.equal(utcToLocal(localToUTC(local, eastern), eastern), local);
  }
});

test("neither form reads a value that isn't one", () => {
  for (const text of ["", "audio", "2026-01-01", "2026-01-01 00:00"]) {
    assert.equal(localToUTC(text, fixed(0)), "", text);
  }
  for (const text of ["", "audio", "2026-01-01T00:00", "2026-13-45T00:00:00Z"]) {
    assert.equal(utcToLocal(text, fixed(0)), "", text);
  }
});
