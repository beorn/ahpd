import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { TEST_RUN_LABEL } from '../packages/computer/src/testrun.ts';
import { posix } from './posix.ts';
import { reap } from './test-reap.ts';

/*
 * The launcher, over a vitest run of a fixture of this file's own.
 *
 * Each case starts `test-run.mjs` on a fixture folder whose one test reports
 * what it sees and waits to be released, and checks what is left once the
 * launcher has exited. The run the launcher makes has a name of its own, so
 * the process this file leaves running for the other run stays.
 */

const launcher = fileURLToPath(new URL('./test-run.mjs', import.meta.url));
const setup = fileURLToPath(new URL('./test-tmpdir.ts', import.meta.url));

/** Generous: the launcher starts a vitest, and Windows lists its processes with PowerShell. */
const CASE_MS = 60_000;

/** What `docker version` names as the engine's system, or nothing where Docker does not answer. */
const engine = ((): string | undefined => {
  try { return execFileSync('docker', ['version', '--format', '{{.Server.Os}}'], { stdio: 'pipe' }).toString().trim(); }
  catch { return undefined; }
})();

/** A small image with `true` in it, for a container that is made and never started. */
const IMAGE = 'debian:bookworm-slim';

/**
 * Which process has `pid` now: its start time, or nothing when no process has
 * it. A pid freed by an exit can be given to the next process, which this
 * tells apart.
 */
const identity = (pid: number): string | undefined => {
  if (process.platform === 'linux') {
    try {
      const stat = readFileSync(`/proc/${String(pid)}/stat`, 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      return fields[0] === 'Z' ? undefined : fields[19];
    }
    catch { return undefined; }
  }
  const ran = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' });
  return ran.status === 0 && ran.stdout.trim() !== '' ? ran.stdout.trim() : undefined;
};

/** What the fixture's test saw: its run, its home and folders, and the vitest it runs in. */
interface Seen {
  run: string;
  vitest: number;
  scratch: string;
  home: string;
  homedir: string;
  config: string;
  cache: string;
  state: string;
  grandchild?: number;
}

/** How the fixture's test ends: it passes, it fails, or the case stops the run with a signal. */
type Mode = 'success' | 'error' | 'SIGINT' | 'SIGTERM' | 'SIGKILL';

/**
 * A grandchild of the test, detached and left with no living parent, that
 * outlives a `SIGTERM` and ends itself after twenty seconds.
 */
const GRANDCHILD = "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); setTimeout(() => process.exit(0), 20000).unref();";

/** A fixture folder of one test, its vitest config, and the files the test and the case talk through. */
const fixtureOf = (detach: boolean) => {
  const folder = mkdtempSync(join(tmpdir(), 'ahpd-test-run-fixture-'));
  const files = { seen: join(folder, 'seen.json'), release: join(folder, 'release'), config: join(folder, 'vitest.config.mjs') };
  const parent = `
    const child = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(GRANDCHILD)}], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    console.log(child.pid);
  `;
  writeFileSync(files.config, `export default { test: { globals: true, globalSetup: [${JSON.stringify(setup)}] } };`);
  writeFileSync(join(folder, 'child.test.mjs'), `
    import { execFileSync } from 'node:child_process';
    import { existsSync, renameSync, writeFileSync } from 'node:fs';
    import { homedir } from 'node:os';
    import { setTimeout as delay } from 'node:timers/promises';
    it('reports what it sees and waits to be released', async () => {
      const seen = {
        run: process.env.AHPD_TEST_RUN, vitest: process.ppid, scratch: process.env.TMPDIR,
        home: process.env.HOME, homedir: homedir(),
        config: process.env.XDG_CONFIG_HOME, cache: process.env.XDG_CACHE_HOME, state: process.env.XDG_STATE_HOME,
      };
      if (${JSON.stringify(detach)}) seen.grandchild = Number(execFileSync(process.execPath, ['-e', ${JSON.stringify(parent)}]).toString().trim());
      writeFileSync(process.env.TEST_SEEN + '.new', JSON.stringify(seen));
      renameSync(process.env.TEST_SEEN + '.new', process.env.TEST_SEEN);
      for (let i = 0; i < 2000 && !existsSync(process.env.TEST_RELEASE); i++) await delay(10);
      if (!existsSync(process.env.TEST_RELEASE)) throw new Error('the case did not release the fixture');
      if (process.env.TEST_EXIT === 'error') throw new Error('deliberate test failure');
    }, 30000);
  `);
  return { folder, ...files };
};

/** Make a container and a volume labelled with run `run` where Docker answers, and return their names. */
const dockerOf = (run: string): string[] => {
  if (engine === undefined) return [];
  const label = `${TEST_RUN_LABEL}=${run}`;
  const name = `ahpd-test-run-${run}`;
  execFileSync('docker', ['volume', 'create', '--label', label, name], { stdio: 'pipe' });
  // A Windows engine runs no Linux image, and a volume is what it can make.
  if (engine === 'linux') execFileSync('docker', ['create', '--name', name, '--label', label, IMAGE, 'true'], { stdio: 'pipe' });
  return [name];
};

/** The containers and volumes labelled with run `run` that are still there. */
const leftOf = (run: string): string[] => {
  if (engine === undefined) return [];
  const listed = (args: string[]) => execFileSync('docker', [...args, '--filter', `label=${TEST_RUN_LABEL}=${run}`], { stdio: 'pipe' })
    .toString().split(/\r?\n/u).filter((one) => one.trim() !== '');
  return [...listed(['ps', '-aq']), ...listed(['volume', 'ls', '-q'])];
};

/**
 * Run the launcher on a fixture and end its test as `mode` says; return what
 * the test saw, the launcher's exit and output, and what was still there once
 * the launcher had exited. That is read before this case's own cleanup, which
 * would otherwise do the launcher's work for it.
 */
const launch = async (mode: Mode, detach: boolean) => {
  const fixture = fixtureOf(detach);
  // A process of this run, not the launcher's, which the launcher's cleanup leaves.
  const sibling = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore', windowsHide: true });
  const runner = spawn(process.execPath, [launcher, '--config', fixture.config, '--root', fixture.folder, '--maxWorkers', '1'], {
    env: { ...process.env, TEST_SEEN: fixture.seen, TEST_RELEASE: fixture.release, TEST_EXIT: mode },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const exited = once(runner, 'exit') as Promise<[number | null, NodeJS.Signals | null]>;
  let output = '';
  for (const stream of [runner.stdout, runner.stderr]) stream.on('data', (chunk: Buffer) => { output += chunk.toString(); });
  let seen: Seen | undefined;
  try {
    for (let i = 0; i < 4000 && !existsSync(fixture.seen) && runner.exitCode === null; i++) await delay(10);
    if (!existsSync(fixture.seen)) throw new Error(`the fixture's test did not report:\n${output}`);
    seen = JSON.parse(readFileSync(fixture.seen, 'utf8')) as Seen;
    const before = seen.grandchild === undefined ? undefined : identity(seen.grandchild);
    const docker = mode === 'SIGKILL' ? dockerOf(seen.run) : [];
    if (mode === 'SIGKILL') process.kill(seen.vitest, 'SIGKILL');
    else if (mode === 'SIGINT' || mode === 'SIGTERM') runner.kill(mode);
    else writeFileSync(fixture.release, '');
    const exit = await exited;
    return {
      seen, exit, output, before, docker,
      after: seen.grandchild === undefined ? undefined : identity(seen.grandchild),
      scratch: existsSync(seen.scratch),
      left: leftOf(seen.run),
      sibling: identity(sibling.pid ?? 0),
    };
  }
  finally {
    if (runner.exitCode === null && runner.signalCode === null) runner.kill('SIGKILL');
    await exited;
    if (seen !== undefined) reap(seen.run, { say: () => {} });
    sibling.kill('SIGKILL');
    rmSync(fixture.folder, { recursive: true, force: true });
  }
};

/*
 * A run that ends by itself, or is stopped by a signal at the launcher or by
 * one that kills vitest, leaves nothing of its own: not the grandchild a test
 * left with no living parent, not its folder, not its home. A vitest killed
 * with `SIGKILL` runs no teardown, so what removes the run's labelled
 * container and volume then is the launcher. The launcher exits with vitest's
 * code.
 *
 * POSIX only: Windows cannot read another process's environment, so a process
 * whose parent has exited is in no tree there and is not found, and it has no
 * signal one process can send another.
 */
it.skipIf(!posix).each([
  ['success', 0], ['error', 1], ['SIGINT', 130], ['SIGTERM', 143], ['SIGKILL', 137],
] as const)('stops a detached grandchild of the run after %s', async (mode, status) => {
  const ran = await launch(mode, true);
  expect(ran.exit, ran.output).toEqual([status, null]);
  expect(ran.before).not.toBeUndefined();
  expect(ran.after).toBeUndefined();
  expect(ran.scratch).toBe(false);
  expect(ran.sibling).not.toBeUndefined();
  if (mode === 'SIGKILL' && engine !== undefined) expect(ran.docker).not.toEqual([]);
  expect(ran.left).toEqual([]);
}, CASE_MS);

/*
 * The run's home is in the run's folder, and so are its config, cache and
 * state folders; none of them is the person's, and none is left after the run.
 * `homedir()` names it too, which Windows reads from `USERPROFILE`.
 */
it.each([['success', 0], ['error', 1]] as const)('gives the run a home of its own and exits with vitest\'s code after %s', async (mode, status) => {
  const ran = await launch(mode, false);
  expect(ran.exit, ran.output).toEqual([status, null]);
  const { scratch, home, homedir, config, cache, state } = ran.seen;
  expect(home).toBe(join(scratch, 'home'));
  expect(home).not.toBe(process.env.HOME);
  expect(homedir).toBe(home);
  expect([config, cache, state]).toEqual([join(scratch, 'config'), join(scratch, 'cache'), join(scratch, 'state')]);
  expect(ran.scratch).toBe(false);
}, CASE_MS);
