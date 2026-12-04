/**
 * `ahpd cgroup exec`: start one program under a kernel memory cap (#39512).
 *
 * The services driver writes a row that declares a kernel cap as
 *
 *     ahpd cgroup exec <service> --max <bytes> [--swap-max <bytes>] [--oom-group 0|1] -- '<command>'
 *
 * and this runs at every start, with no daemon up - exactly like `ahpd secrets exec`, whose line it can sit inside
 * or outside of. The line carries BYTES, never a person's spelling: the driver parses the row's size once
 * (`bytesOfSize` in the services plugin, the same reader the poll uses) so there is one size parser, not two.
 *
 * Nothing is started unless the leaf is made, every cap file is read back with the value written, and this process
 * reads its own cgroup as the leaf. A host that cannot give the cap says which file or path failed and exits 69
 * (EX_UNAVAILABLE); a line that cannot be read exits 64 (EX_USAGE). A started program's exit code or signal is what
 * this answers, and on the way out the empty leaf is given back.
 *
 * process-compose signals this wrapper's whole process group, and the program stays in that group, so a stop
 * reaches the program without this relay; the relay is for a direct signal to this pid.
 */

import { spawn as nodeSpawn } from 'node:child_process';
import { constants } from 'node:os';
import {
  type CgroupCaps,
  type CgroupFs,
  type Placement,
  ownCgroup,
  placeService,
  releaseService,
  systemCgroupFs,
} from '../cgroup.js';

/** The words this takes after `cgroup exec`, read. */
export interface CgroupLine {
  readonly service: string;
  readonly caps: CgroupCaps;
  /** The program, one shell word, run with `/bin/sh -c`. */
  readonly command: string;
  /**
   * Check only (#39512): make the leaf and set and read back every cap, and stop there. The driver runs this at a
   * put that declares a kernel cap, so a host that cannot give the cap refuses the ROW rather than failing every
   * start; nothing is started and no process moves.
   */
  readonly check?: boolean;
}

/** How a run ended: the program's exit code, or the signal that ended it. */
export type ExecEnd = { readonly code: number } | { readonly signal: NodeJS.Signals };

/** Exit codes when nothing was started: the line is wrong, or this host cannot give the cap (sysexits). */
export const EXIT_USAGE = 64;
export const EXIT_UNAVAILABLE = 69;

const BYTES = /^\d+$/u;

/**
 * Read the line: a service name, `--max` in whole bytes, then optional `--swap-max` (whole bytes) and
 * `--oom-group 0|1`, `--`, and the command. Anything else is one sentence naming the word that was not understood:
 * a cap that was meant but not written must refuse, never fall back to an uncapped start.
 */
export function readCgroupLine(words: readonly string[]): CgroupLine | string {
  const service = words[0];
  if (service === undefined) return 'a service name is required';
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/u.test(service)) return `"${service}" is not a service name (letters, digits, "_", "." or "-", not leading with a separator)`;
  let maxBytes: number | undefined;
  let swapMaxBytes: number | undefined;
  let oomGroup: boolean | undefined;
  let check = false;
  let at = 1;
  for (; at < words.length; at += 1) {
    const word = words[at]!;
    if (word === '--') break;
    if (word === '--check') { check = true; at += 1; continue; }
    const value = words[at + 1];
    if (value === undefined) return `${word} has no value`;
    if (word === '--max') {
      if (!BYTES.test(value)) return `--max "${value}" is not a whole number of bytes (the driver writes the row's size already parsed)`;
      maxBytes = Number(value);
    }
    else if (word === '--swap-max') {
      if (!BYTES.test(value)) return `--swap-max "${value}" is not a whole number of bytes`;
      swapMaxBytes = Number(value);
    }
    else if (word === '--oom-group') {
      if (value !== '0' && value !== '1') return `--oom-group "${value}" is neither 0 nor 1`;
      oomGroup = value === '1';
    }
    else return `"${word}" is not a word this takes (--max, --swap-max, --oom-group, --)`;
    at += 1;
  }
  if (at === words.length) return 'the command follows "--" and none was given';
  const command = words.slice(at + 1).join(' ');
  if (command === '') return 'the command after "--" is empty';
  if (maxBytes === undefined) return '--max is required: a row wrapped for a cap never starts uncapped';
  return { service, caps: { maxBytes, ...(swapMaxBytes === undefined ? {} : { swapMaxBytes }), ...(oomGroup === undefined ? {} : { oomGroup }) }, command, ...(check ? { check: true } : {}) };
}

/** What a test supplies in place of this host: the filesystem, this process's place and pid, and the spawn. */
export interface ExecOptions {
  readonly fs?: CgroupFs;
  readonly own?: string;
  readonly pid?: number;
  readonly spawn?: typeof nodeSpawn;
  readonly environment?: NodeJS.ProcessEnv;
  readonly stderr?: (text: string) => void;
}

/** The signals process-compose sends a start, and the ones a terminal sends it. */
const RELAYED: readonly NodeJS.Signals[] = ['SIGTERM', 'SIGINT', 'SIGQUIT', 'SIGHUP'];

/**
 * Read the line, place this process in a capped leaf, and run the program until it ends. Nothing is started unless
 * the cap holds: a line that cannot be read, a host with no memory delegation, and a cap file the kernel did not
 * take are each one line on stderr naming the thing and a code saying nothing ran.
 */
export async function cgroupExec(words: readonly string[], options: ExecOptions = {}): Promise<ExecEnd> {
  const say = options.stderr ?? ((text: string) => { process.stderr.write(text); });
  const fs = options.fs ?? systemCgroupFs;
  const line = readCgroupLine(words);
  if (typeof line === 'string') {
    say(`ahpd cgroup exec: ${line}; nothing was started\n`);
    return { code: EXIT_USAGE };
  }
  const pid = options.pid ?? process.pid;
  const own = options.own ?? ownCgroup(fs);
  if (own === undefined) {
    say(`ahpd cgroup exec ${line.service}: this process is not in a cgroup v2 hierarchy (no "0::/…" line in /proc/self/cgroup), so it cannot be capped; nothing was started\n`);
    return { code: EXIT_UNAVAILABLE };
  }
  const placed: Placement | { readonly refused: string } = placeService(own, line.service, line.caps, pid, fs, line.check === true ? { move: false } : {});
  if ('refused' in placed) {
    say(`ahpd cgroup exec ${line.service}: ${placed.refused}\n`);
    return { code: EXIT_UNAVAILABLE };
  }
  if (line.check === true) {
    say(`${placed.leaf}\n`);
    return { code: 0 };
  }
  const spawn = options.spawn ?? nodeSpawn;
  return await new Promise<ExecEnd>((resolve) => {
    const child = spawn('/bin/sh', ['-c', line.command], {
      stdio: 'inherit',
      env: options.environment ?? process.env,
    });
    const relay = (signal: NodeJS.Signals): void => {
      try {
        child.kill(signal);
      }
      catch {
        // The program is already gone; its own end is the answer below.
      }
    };
    for (const signal of RELAYED) process.on(signal, relay);
    let answered = false;
    const end = (answer: ExecEnd): void => {
      if (answered) return;
      answered = true;
      for (const signal of RELAYED) process.off(signal, relay);
      // The kernel may have killed the whole group (memory.oom.group), which takes this wrapper too; when it did
      // not, the leaf is given back. Either way the answer above is the program's own end.
      const leftover = releaseService(placed.leaf, own, pid, fs);
      if (leftover !== undefined) say(`${leftover.refused}\n`);
      resolve(answer);
    };
    child.on('error', (error) => {
      say(`ahpd cgroup exec ${line.service}: the program could not be started (${error.message}); the leaf ${placed.leaf} was given back\n`);
      end({ code: EXIT_UNAVAILABLE });
    });
    child.on('close', (code, signal) => {
      if (signal !== null) end({ signal });
      else end({ code: code ?? 0 });
    });
  });
}

/** `cgroup exec` from argv: the program's end is this process's end. */
export async function runCgroupExec(words: readonly string[]): Promise<never> {
  const end = await cgroupExec(words);
  if ('signal' in end) {
    process.kill(process.pid, end.signal);
    // Reached only if the signal did not end this process: the shell's code for it.
    process.exit(128 + (constants.signals[end.signal] ?? 0));
  }
  process.exit(end.code);
}
