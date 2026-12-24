/**
 * The one comparison rule a `range` filter uses: in the host's own matcher, which keeps a snapshot and a change from
 * disagreeing, and in a kind that pages at its source, which imports this rather than writing the rule again
 * (hh #42497 step 4).
 */

import type { ListRange } from '../types/lists.js';

/** Whether a value is absent: a missing value never falls in a range. */
const missing = (value: unknown): boolean => value === undefined || value === null;

/** Text compares by code unit, so a date written as an ISO string reads in time order. */
const byCodeUnit = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/**
 * Whether a value falls inside one range, inclusive at both ends. Numbers compare by size when the value and both
 * bounds are numbers, and anything else compares as text by code unit — so a date is an ISO string, with both of its
 * bounds written the same way. A value that is missing never falls in a range, and an end left out is open on that side.
 */
export const withinListRange = (value: unknown, range: ListRange): boolean => {
  if (missing(value)) return false;
  const held = typeof value === 'boolean' ? undefined : Number(value);
  if (held !== undefined && Number.isFinite(held)) {
    const from = range.from === undefined ? undefined : Number(range.from);
    const to = range.to === undefined ? undefined : Number(range.to);
    if ((from === undefined || Number.isFinite(from)) && (to === undefined || Number.isFinite(to))) {
      if (from !== undefined && held < from) return false;
      if (to !== undefined && held > to) return false;
      return true;
    }
  }
  const text = String(value);
  if (range.from !== undefined && byCodeUnit(text, range.from) < 0) return false;
  if (range.to !== undefined && byCodeUnit(text, range.to) > 0) return false;
  return true;
};
