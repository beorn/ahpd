import { relative } from 'node:path';
import { afterAll, beforeAll, expect } from 'vitest';

/** The longest time, in milliseconds, that a file may hold its worker. */
export const HELD_LIMIT_MS = 30_000;

/** How often the measure ticks, in milliseconds. */
const TICK_MS = 250;

/** The longest gap between two tick times, in milliseconds; 0 for fewer than two. */
export function longestGap(times: readonly number[]): number {
  let longest = 0;
  for (let at = 1; at < times.length; at += 1) {
    const gap = times[at]! - times[at - 1]!;
    if (gap > longest) longest = gap;
  }
  return longest;
}

/*
 * The real clock and the real timer, taken while the setup module loads.
 *
 * A case that calls `vi.useFakeTimers` replaces `setInterval` and
 * `process.hrtime` on the global object and on the timers module. The measure
 * keeps the functions it took here, so a fake clock does not stop it or move
 * its time.
 */
const clock = process.hrtime.bigint.bind(process.hrtime);
const every = globalThis.setInterval;
const stop = globalThis.clearInterval;

/** The real time now, in milliseconds. */
const now = (): number => Number(clock() / 1_000_000n);

/** The times the timer ticked, with the time the measure started first. */
let ticks: number[] = [];
let ticking: ReturnType<typeof globalThis.setInterval> | undefined;

/*
 * A held worker is one that runs no timer callback. A gap past the limit means
 * the file ran synchronously for that long, and a file that does so for a
 * minute stops answering vitest at all. The name and the length make the file
 * that did it visible in the report.
 */
beforeAll(() => {
  ticks = [now()];
  ticking = every(() => {
    ticks.push(now());
  }, TICK_MS);
});

afterAll(() => {
  if (ticking !== undefined) stop(ticking);
  ticks.push(now());
  const held = longestGap(ticks);
  if (held <= HELD_LIMIT_MS) return;
  const path = expect.getState().testPath;
  const file = path === undefined ? 'this test file' : relative(process.cwd(), path);
  throw new Error(
    `test-held: ${file} held its worker for ${(held / 1000).toFixed(1)} s, over the ${String(HELD_LIMIT_MS / 1000)} s limit`,
  );
});
