/**
 * Whether this host can enforce a kernel memory cap, asked before a row is written (#39512).
 *
 * The driver runs the launcher itself in `--check` mode: the launcher makes the leaf, sets every cap, reads each
 * back, and stops — the same code path a start uses, so there is one placement implementation and the answer is the
 * one a start will get. A host that cannot give the leaf (no ancestor distributes the memory controller, a cap file
 * the kernel will not take) answers with its own sentence, and the put refuses the ROW instead of failing every
 * start. Nothing is started and no process moves.
 *
 * The launcher is the driver's own binary (`ownWrapperExecutable`), so the check cannot pass on a different build
 * than the one the row will run.
 */

import { spawnSync } from 'node:child_process';
import { ownWrapperExecutable } from './self-command.js';

/** The check's answer: the leaf the row would get, or why this host cannot give one. */
export type CapCheck = { readonly leaf: string } | { readonly refused: string };

/**
 * Run `ahpd cgroup exec <service> --max <bytes> --check -- 'true'` and read its answer. Bytes, not a person's
 * spelling: the row's size is parsed once, in `record.ts`, before this is asked.
 */
export function checkCgroupCap(
  service: string,
  maxBytes: number,
  run: typeof spawnSync = spawnSync,
  executable: string = ownWrapperExecutable(),
): CapCheck {
  const answer = run(executable, ['cgroup', 'exec', service, '--max', String(maxBytes), '--check', '--', 'true'], {
    encoding: 'utf8',
    timeout: 10_000,
  });
  const stderr = typeof answer.stderr === 'string' ? answer.stderr.trim() : '';
  if (answer.error !== undefined) {
    return { refused: `the ${executable} cgroup check could not be run (${answer.error.message})` };
  }
  if (answer.status !== 0) {
    return { refused: stderr === '' ? `${executable} cgroup check exited ${String(answer.status)} without a reason` : stderr };
  }
  const leaf = (typeof answer.stdout === 'string' ? answer.stdout : '').trim();
  if (leaf === '') return { refused: `${executable} cgroup check answered no leaf, so the cap cannot be placed` };
  return { leaf };
}
