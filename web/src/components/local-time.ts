// A time value between its two forms: the date and time a `datetime-local` field holds, in the
// browser's zone, and the UTC RFC 3339 instant a filter sends. The zone is a parameter, so the
// conversion runs the same on any machine.

/** A zone: the minutes UTC is ahead of the zone's local time at the instant `at`, as `Date`'s
 * `getTimezoneOffset` reads it (300 for UTC-5). */
export type Zone = (at: Date) => number;

/** The browser's zone. */
export const browserZone: Zone = (at) => at.getTimezoneOffset();

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i;
const MINUTE = 60_000;

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** The UTC RFC 3339 instant, to the second, of `local`, a `datetime-local` value in `zone`: the
 * browser's by default, so "2026-01-01T00:00" in UTC-5 is "2026-01-01T05:00:00Z". Empty where
 * `local` is no such value. */
export function localToUTC(local: string, zone: Zone = browserZone): string {
  const parts = LOCAL.exec(local);
  if (!parts) return "";
  const [year, month, day, hour, minute, second] = parts.slice(1).map((part) => Number(part ?? 0));
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  const guess = wall + zone(new Date(wall)) * MINUTE;
  const instant = wall + zone(new Date(guess)) * MINUTE;
  return new Date(instant).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** The `datetime-local` value, in `zone`, of `utc`, an RFC 3339 instant: the browser's zone by
 * default, to the minute, with the seconds where they aren't zero. Empty where `utc` is no such
 * instant. */
export function utcToLocal(utc: string, zone: Zone = browserZone): string {
  if (!INSTANT.test(utc)) return "";
  const instant = Date.parse(utc);
  if (Number.isNaN(instant)) return "";
  const local = new Date(instant - zone(new Date(instant)) * MINUTE);
  const date = `${pad(local.getUTCFullYear(), 4)}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`;
  const time = `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
  const seconds = local.getUTCSeconds();
  return `${date}T${time}${seconds === 0 ? "" : `:${pad(seconds)}`}`;
}
