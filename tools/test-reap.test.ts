import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { GIT_VOLUME as MACHINE_GIT_VOLUME } from '../packages/computer/src/gitdir.ts';
import { TEST_RUN_LABEL } from '../packages/computer/src/testrun.ts';
import { GIT_VOLUME, leftLine, reap, TEST_RUN } from './test-reap.ts';

/*
 * A run's cleanup, on processes and Docker objects it made under a name of
 * this file's own.
 *
 * Each case names a run of its own, so the run these cases are part of is not
 * the one stopped, and another run on the same machine carries another name:
 * what is stopped and removed here is only what these cases made.
 */

/** Generous: a fresh runner pulls the image first, and Windows starts PowerShell to list its processes. */
const CASE_MS = 120_000;

/** What `docker version` names as the engine's system, or nothing where Docker does not answer. */
const engine = ((): string | undefined => {
  try { return execFileSync('docker', ['version', '--format', '{{.Server.Os}}'], { stdio: 'pipe' }).toString().trim(); }
  catch { return undefined; }
})();

/**
 * What a reap said, less the lines that say Docker could not be listed where
 * Docker does not answer: a run on such a machine made nothing in Docker, and
 * the reaper says the listing failed rather than say nothing, as a cleanup
 * failure is one line and never a red run.
 */
const spoken = (said: string[]): string[] =>
  (engine === undefined ? said.filter((line) => !/^test-reap: the (containers|volumes) of run \S+ could not be listed: /u.test(line)) : said);

/** A small image with `true` in it, for a container that is made and never started. */
const IMAGE = 'debian:bookworm-slim';

/** Node, with the environment of a run named `run`. */
const envOf = (run: string): NodeJS.ProcessEnv => ({ ...process.env, [TEST_RUN]: run });

/** A script that starts a detached node of its own, prints its pid and exits. */
const DETACH = [
  "const { spawn } = require('node:child_process');",
  "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore', windowsHide: true });",
  'child.unref();',
  'console.log(child.pid);',
].join('\n');

/** The pid of a detached grandchild of a process of run `run`, whose parent has exited. */
const orphanOf = (run: string): number =>
  Number(execFileSync(process.execPath, ['-e', DETACH], { env: envOf(run), stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim());

/** Whether `pid` is still there. */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  }
  catch { return false; }
};

/** Wait until `pid` is gone, as a stopped process is once its parent has reaped it, or `ms` has passed. */
const gone = async (pid: number, ms = 5_000): Promise<boolean> => {
  const end = Date.now() + ms;
  while (alive(pid) && Date.now() < end) await new Promise((done) => { setTimeout(done, 50); });
  return !alive(pid);
};

/**
 * A container and a volume labelled with run `run`, where Docker answers, and
 * their names; and the container's own git volume, which Docker makes from its
 * `-v` with no label, as it makes a machine's.
 */
const dockerOf = (run: string): { containers: string[]; volumes: string[] } => {
  if (engine === undefined) return { containers: [], volumes: [] };
  const label = `${TEST_RUN_LABEL}=${run}`;
  const volume = `ahpd-test-reap-${run}`;
  execFileSync('docker', ['volume', 'create', '--label', label, volume], { stdio: 'pipe' });
  // A Windows engine runs no Linux image, and a volume is what it can make.
  if (engine !== 'linux') return { containers: [], volumes: [volume] };
  const container = `ahpd-test-reap-${run}`;
  const own = `${GIT_VOLUME}-${container}`;
  execFileSync('docker', ['create', '--name', container, '--label', label, '-v', `${volume}:/data`, '-v', `${own}:/git`, IMAGE, 'true'], { stdio: 'pipe' });
  return { containers: [container], volumes: [volume, own] };
};

/** The containers labelled with run `run`, and the volumes named for it, that are still there. */
const leftOf = (run: string): string[] => {
  if (engine === undefined) return [];
  const listed = (args: string[]) => execFileSync('docker', args, { stdio: 'pipe' }).toString().split(/\r?\n/u).filter((one) => one.trim() !== '');
  return [
    ...listed(['ps', '-a', '--format', '{{.Names}}', '--filter', `label=${TEST_RUN_LABEL}=${run}`]),
    ...listed(['volume', 'ls', '-q', '--filter', `name=${run}`]),
  ];
};

it('names a machine\'s git volume as the computer does', () => {
  expect(GIT_VOLUME).toBe(MACHINE_GIT_VOLUME);
});

/** A script that starts a node of its own, prints its pid and keeps running. */
const PARENT = [
  "const { spawn } = require('node:child_process');",
  "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });",
  'console.log(child.pid);',
  'setInterval(() => {}, 1000);',
].join('\n');

/** A process of run `run` under this one, and the pid of its own child. */
const treeOf = async (run: string): Promise<{ parent: number; child: number }> => {
  const parent = spawn(process.execPath, ['-e', PARENT], { env: envOf(run), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const child = await new Promise<number>((done) => { parent.stdout.once('data', (chunk: Buffer) => { done(Number(chunk.toString().trim())); }); });
  return { parent: parent.pid ?? 0, child };
};

/** Stop `pid` if it is still there, for a case's own cleanup. */
const end = (pid: number): void => {
  try { process.kill(pid, 'SIGKILL'); }
  catch { /* gone already */ }
};

/*
 * The cleanup at a run's end: a process the run started, its child, and the
 * run's Docker objects go, and another run's stay. Linux and macOS find the
 * processes by the run's name, and Windows by this process's own tree; the
 * other run's process is outside both, its parent having exited.
 */
it('stops the run\'s processes and removes its Docker objects, and nothing of another run', async () => {
  const run = randomUUID();
  const other = randomUUID();
  const said: string[] = [];
  const mine = await treeOf(run);
  const theirs = orphanOf(other);
  try {
    const made = dockerOf(run);
    const kept = dockerOf(other);
    expect(alive(mine.parent) && alive(mine.child)).toBe(true);
    reap(run, { say: (line) => { said.push(line); } });
    expect(spoken(said)).toEqual([]);
    expect(await gone(mine.parent)).toBe(true);
    expect(await gone(mine.child)).toBe(true);
    expect(leftOf(run)).toEqual([]);
    expect(alive(theirs)).toBe(true);
    expect(leftOf(other).sort()).toEqual([...kept.containers, ...kept.volumes].sort());
    expect(made.volumes.length).toBe(engine === undefined ? 0 : engine === 'linux' ? 2 : 1);
  }
  finally {
    reap(run, { say: () => {} });
    reap(other, { say: () => {} });
    for (const pid of [mine.parent, mine.child, theirs]) end(pid);
  }
  expect(leftOf(other)).toEqual([]);
}, CASE_MS);

/*
 * A process whose parent has exited, found by the run's name. Windows cannot
 * read another process's environment, and such a process is in no tree there.
 */
it.skipIf(process.platform === 'win32')('stops a detached process of the run whose parent has exited', async () => {
  const run = randomUUID();
  const orphan = orphanOf(run);
  try {
    expect(alive(orphan)).toBe(true);
    const said: string[] = [];
    reap(run, { say: (line) => { said.push(line); } });
    expect(spoken(said)).toEqual([]);
    expect(await gone(orphan)).toBe(true);
  }
  finally { end(orphan); }
}, CASE_MS);

/*
 * A run stopped by `SIGINT`, as vitest stops one: its handler calls
 * `process.exit()` and no teardown runs, so the cleanup is the `exit` handler's.
 * Windows has no way for one process to send another a `SIGINT`; its Ctrl-C
 * reaches the same `exit` handler.
 */
it.skipIf(process.platform === 'win32')('cleans up after a run stopped by SIGINT', async () => {
  const run = randomUUID();
  const reaper = new URL('./test-reap.ts', import.meta.url).href;
  const script = [
    "import { spawn } from 'node:child_process';",
    `import { armReap } from ${JSON.stringify(reaper)};`,
    // vitest's own answer to the signal, which is there before the setup arms the cleanup.
    "process.once('SIGINT', () => { process.exit(130); });",
    `armReap(${JSON.stringify(run)});`,
    "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });",
    'child.unref();',
    'console.log(child.pid);',
    'setInterval(() => {}, 1000);',
  ].join('\n');
  const made = dockerOf(run);
  let orphan: number | undefined;
  try {
    const runner = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script], {
      env: envOf(run),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    runner.stderr.on('data', (chunk: Buffer) => { err += chunk.toString(); });
    orphan = await new Promise<number>((done, fail) => {
      runner.stdout.once('data', (chunk: Buffer) => { done(Number(chunk.toString().trim())); });
      runner.once('exit', (code) => { fail(new Error(`the run exited ${String(code)} before it started: ${err}`)); });
    });
    expect(alive(orphan)).toBe(true);
    const exited = new Promise<number | null>((done) => { runner.once('exit', (code) => { done(code); }); });
    runner.kill('SIGINT');
    expect(await exited).toBe(130);
    expect(spoken(err.split(/\r?\n/u).filter((line) => line !== ''))).toEqual([]);
    expect(await gone(orphan)).toBe(true);
    expect(leftOf(run)).toEqual([]);
    expect(made.volumes.length).toBe(engine === undefined ? 0 : engine === 'linux' ? 2 : 1);
  }
  finally {
    reap(run, { say: () => {} });
  }
}, CASE_MS);

/** A Windows file time for `ms` before now, as `Win32_Process.CreationDate` gives one. */
const fileTime = (ms: number): bigint => BigInt(Date.now() - ms + 11_644_473_600_000) * 10_000n;

/*
 * The line about a process left on Windows names what the process is, so a
 * sighting says which one stayed: its image, how long it has run, and its
 * command line cut to 200 characters. The listing is stubbed, so the words are
 * checked on every platform.
 */
it('names the image, command line and run time of a process left on Windows', () => {
  const commandLine = 'x'.repeat(250);
  const line = leftLine('run', { pid: 4321, ppid: 1, started: fileTime(600_000), name: 'node.exe', commandLine });
  expect(line).toContain('process 4321 (node.exe, ran ');
  expect(line).toMatch(/ran 6\d\d s/u);
  expect(line).toContain('was left running: it did not stop');
  expect(line).toContain(`command line: ${'x'.repeat(200)}`);
  expect(line).not.toContain('x'.repeat(201));
});
