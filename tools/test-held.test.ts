import { describe, expect, it } from 'vitest';
import { HELD_LIMIT_MS, longestGap } from './test-held.ts';

describe('longestGap', () => {
  it('answers the longest time between two ticks', () => {
    expect(longestGap([0, 250, 500, 31_000, 31_250])).toBe(30_500);
  });

  it('answers 0 for fewer than two times', () => {
    expect(longestGap([])).toBe(0);
    expect(longestGap([250])).toBe(0);
  });

  it('names a gap above the limit', () => {
    expect(longestGap([0, 100, HELD_LIMIT_MS + 600])).toBeGreaterThan(HELD_LIMIT_MS);
  });

  it('keeps a gap of exactly the limit under it', () => {
    expect(longestGap([0, HELD_LIMIT_MS])).toBe(HELD_LIMIT_MS);
  });

  it('keeps a file that ticks throughout under the limit', () => {
    expect(longestGap([0, 250, 500, 750, 1_000])).toBeLessThanOrEqual(HELD_LIMIT_MS);
  });
});
