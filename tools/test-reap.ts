import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { constants } from 'node:os';
import { TEST_RUN_LABEL } from '../packages/computer/src/testrun.ts';

/*
 * What a test run started, stopped when the run ends.
 *
 * A run names itself in `AHPD_TEST_RUN`, and every process it starts inherits
 * the name, a detached one and one whose parent has exited among them; Windows
 * cannot read it, and stops the runner's own tree instead. Every
 * container and volume ahpd makes while the name is set carries the label
 * `ahpd.test-run=<name>` - `packages/computer/src/testrun.ts`. So what the run
 * left is found by its own name and nothing else: another run on the same
 * machine, or a person's own containers, carry another name or none.
 *
 * A thing that cannot be stopped or removed is one line, never a throw: every
 * test has passed or failed by the time this runs.
 */

/** The variable a test run is named by. */
export const TEST_RUN = 'AHPD_TEST_RUN';

/** A process carrying the run's name: its pid, its parent's, and its group where the platform has one. */
interface Carrier {
  pid: number;
  ppid: number;
  pgid?: number;
}

/** How long one command of the cleanup may take. */
const COMMAND_MS = 60_000;

/** How long the processes are given to go after they are stopped. */
const GONE_MS = 5_000;

/**
 * How long Windows is given to go after its trees are stopped: each pass of
 * its stop loop starts PowerShell for a CIM listing, and a listing there can
 * take seconds, so the passes need more than `GONE_MS`.
 */
const WINDOWS_GONE_MS = 15_000;

/**
 * This process's environment without the run's name, for the commands the
 * cleanup runs itself: a `ps` or a `docker` carrying the name would be found
 * among the run's processes.
 */
const quiet = (): NodeJS.ProcessEnv => {
  const env = { ...process.env };
  delete env[TEST_RUN];
  return env;
};

/** One command of the cleanup's own, run to its end. */
const command = (program: string, args: string[]) => spawnSync(program, args, {
  env: quiet(),
  encoding: 'utf8',
  timeout: COMMAND_MS,
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
  maxBuffer: 64 * 1024 * 1024,
});

/** What a command that failed said, in one line. */
const failure = (ran: ReturnType<typeof command>): string =>
  ran.error?.message ?? (ran.stderr.trim().split(/\r?\n/u)[0] || `exit ${String(ran.status ?? ran.signal ?? 'unknown')}`);

/** Wait `ms` without yielding: the cleanup also runs in an `exit` handler. */
const pause = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** A `/proc/<pid>/stat` line's parent and group, read after the command name, which may hold spaces. */
const statOf = (pid: string): { ppid: number; pgid: number } => {
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  const [, ppid, pgid] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  return { ppid: Number(ppid), pgid: Number(pgid) };
};

/** On Linux: every process whose environment holds the run's name, from `/proc`. */
const onLinux = (run: string): { carriers: Carrier[]; group: number } => {
  const wanted = `${TEST_RUN}=${run}`;
  const carriers = readdirSync('/proc').filter((one) => /^\d+$/u.test(one)).flatMap((pid) => {
    try {
      if (!readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(wanted)) return [];
      return [{ pid: Number(pid), ...statOf(pid) }];
    }
    // Gone since the listing, or another user's.
    catch { return []; }
  });
  return { carriers, group: statOf('self').pgid };
};

/**
 * On macOS: every process whose environment holds the run's name, from `ps`.
 *
 * `-E` prints each process's environment after its command, as it was when
 * the process started, which is when it was given the name.
 */
const onMac = (run: string): { carriers: Carrier[]; group: number } => {
  const wanted = `${TEST_RUN}=${run}`;
  const listed = command('ps', ['-A', '-E', '-ww', '-o', 'pid=,ppid=,pgid=,command=']);
  if (listed.status !== 0) throw new Error(`ps: ${failure(listed)}`);
  let group = 0;
  const carriers = listed.stdout.split('\n').flatMap((line) => {
    const row = /^\s*(\d+)\s+(\d+)\s+(\d+)\s(.*)$/u.exec(line);
    if (row === null) return [];
    const [pid, ppid, pgid] = [Number(row[1]), Number(row[2]), Number(row[3])];
    if (pid === process.pid) group = pgid;
    return (row[4] ?? '').split(/\s+/u).includes(wanted) ? [{ pid, ppid, pgid }] : [];
  });
  return { carriers, group };
};

/**
 * A process on Windows: its pid, its parent's, when it started, in file time,
 * its image and its command line.
 */
export interface Listed {
  pid: number;
  ppid: number;
  started: bigint;
  name: string;
  commandLine: string;
}

/**
 * On Windows: every process with its parent, its start, its image and its
 * command line, from CIM, but the PowerShell that lists them, which is a child
 * of this process while it runs.
 *
 * One row per process, the fields separated by tabs, so a command line may
 * hold spaces. A line break in a command line becomes a space, so a row stays
 * one line.
 */
const listedOnWindows = (): Listed[] => {
  const script = `Get-CimInstance -ClassName Win32_Process | Where-Object { $_.CreationDate -and $_.ProcessId -ne $PID } | ForEach-Object { "{0}\`t{1}\`t{2}\`t{3}\`t{4}" -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.ToFileTimeUtc(), $_.Name, ($_.CommandLine -replace '\\r?\\n', ' ') }`;
  const listed = command('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
  ]);
  if (listed.status !== 0) throw new Error(`powershell: ${failure(listed)}`);
  return listed.stdout.split(/\r?\n/u).flatMap((line) => {
    const row = /^(\d+)\t(\d+)\t(\d+)\t([^\t]*)\t(.*)$/u.exec(line);
    return row === null ? [] : [{
      pid: Number(row[1]),
      ppid: Number(row[2]),
      started: BigInt(row[3] ?? '0'),
      name: row[4] ?? '',
      commandLine: row[5] ?? '',
    }];
  });
};

/**
 * On Windows: the roots of the trees to stop under this process.
 *
 * Windows has no way to read another process's environment, so what is
 * stopped there is this process's own tree and not the run's name: each child,
 * or with `spare`, each child of a child of `spare`. A child is one that names
 * its parent and started after it, since Windows gives a dead parent's pid to
 * the next process. A process whose parent has already exited names no live
 * parent, so it is not found.
 */
const rootsOnWindows = (spare?: number): Listed[] => {
  const listed = listedOnWindows();
  const started = new Map(listed.map((one) => [one.pid, one.started]));
  const childrenOf = (pid: number): Listed[] => listed
    .filter((one) => one.ppid === pid && one.pid !== pid && one.started >= (started.get(pid) ?? 0n));
  return spare === undefined ? childrenOf(process.pid) : childrenOf(spare).flatMap((one) => childrenOf(one.pid));
};

/** The milliseconds since 1970 of a Windows file time, in 100 ns steps since 1601. */
const since1970 = (started: bigint): number => Number(started / 10_000n) - 11_644_473_600_000;

/** How long a listed process has run, in whole seconds. */
const ranFor = (started: bigint): string =>
  `${String(Math.max(0, Math.floor((Date.now() - since1970(started)) / 1_000)))} s`;

/** A command line cut to 200 characters, counting a character as a code point. */
const cutLine = (commandLine: string): string => Array.from(commandLine).slice(0, 200).join('');

/**
 * What is said about a process on Windows that was left running: its image,
 * how long it has run, and its command line cut to 200 characters.
 *
 * It is a function of one listed row, so a test calls it on any platform.
 */
export const leftLine = (run: string, one: Listed, refused?: string): string =>
  `test-reap: process ${String(one.pid)} (${one.name}, ran ${ranFor(one.started)}) of run ${run} was left running: ${refused ?? 'it did not stop'}; command line: ${cutLine(one.commandLine)}`;

/** On Windows: stop each tree under this process with `taskkill /T`, until none is left or `WINDOWS_GONE_MS` has passed. */
const stopTreeOnWindows = (run: string, { spare, say }: Required<Pick<ReapOptions, 'say'>> & ReapOptions): void => {
  const end = Date.now() + WINDOWS_GONE_MS;
  const refused = new Map<number, string>();
  for (;;) {
    const left = rootsOnWindows(spare);
    if (left.length === 0) return;
    if (Date.now() > end) {
      for (const one of left) say(leftLine(run, one, refused.get(one.pid)));
      return;
    }
    for (const one of left) {
      const ran = command('taskkill', ['/T', '/F', '/PID', String(one.pid)]);
      if (ran.status !== 0 && alive(one.pid)) refused.set(one.pid, failure(ran));
    }
    waitGone(left.map((one) => one.pid), end);
  }
};

/** The processes carrying the run's name on this platform, and this process's group where it has one. */
const carriersOf = (run: string): { carriers: Carrier[]; group?: number } => {
  if (process.platform === 'linux') return onLinux(run);
  if (process.platform === 'darwin') return onMac(run);
  throw new Error(`no way to read another process's environment on ${process.platform}`);
};

/** Whether `pid` is still there. */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
};

/**
 * Wait until each of `pids` is gone, or `end` has passed.
 *
 * A kill is asked for, not done: `taskkill` answers before the process has
 * exited, and a `SIGKILL` lands when the system gets to it. So the processes
 * are looked for again only once the ones just stopped have gone.
 */
const waitGone = (pids: readonly number[], end: number): void => {
  while (pids.some(running) && Date.now() < end) pause(50);
};

/**
 * Whether `pid` is still running: there, and on Linux not a zombie, which is a
 * process that has exited and waits for its parent to read its status - a
 * parent this synchronous cleanup may be keeping from doing so.
 */
const running = (pid: number): boolean => {
  if (!alive(pid)) return false;
  if (process.platform !== 'linux') return true;
  try {
    const stat = readFileSync(`/proc/${String(pid)}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) !== 'Z';
  }
  catch { return false; }
};

/** What the cleanup is told to leave running. */
export interface ReapOptions {
  /** The pid whose own children are left: the runner's workers, which close after the teardown. */
  spare?: number;
  /** Where each line about a thing left behind goes. */
  say?: (line: string) => void;
}

/**
 * Stop every process carrying the run's name, by its group, on Linux and
 * macOS; on Windows, the trees under this process.
 *
 * A group is stopped whole where its leader carries the name, which takes the
 * processes in it that dropped the name from their environment; never this
 * process's own group, which holds the runner and whatever started it. Any
 * other carrier is stopped alone. This process and the children of `spare` are
 * left.
 */
const stopProcesses = (run: string, { spare, say }: Required<Pick<ReapOptions, 'say'>> & ReapOptions): void => {
  if (process.platform === 'win32') {
    stopTreeOnWindows(run, { ...(spare === undefined ? {} : { spare }), say });
    return;
  }
  const end = Date.now() + GONE_MS;
  const refused = new Map<number, string>();
  for (;;) {
    const { carriers, group } = carriersOf(run);
    const left = carriers.filter((one) => one.pid !== process.pid && (spare === undefined || one.ppid !== spare));
    if (left.length === 0) return;
    if (Date.now() > end) {
      for (const one of left) say(`test-reap: process ${String(one.pid)} of run ${run} was left running: ${refused.get(one.pid) ?? 'it did not stop'}`);
      return;
    }
    const pids = new Set(left.map((one) => one.pid));
    for (const one of left) {
      const whole = one.pgid !== undefined && one.pgid > 1 && one.pgid !== group && pids.has(one.pgid);
      try { process.kill(whole ? -(one.pgid as number) : one.pid, 'SIGKILL'); }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'ESRCH') refused.set(one.pid, code ?? String(error));
      }
    }
    waitGone([...pids], end);
  }
};

/**
 * The prefix of the volume a machine's own git directory is in, named for the
 * machine - `GIT_VOLUME` in `packages/computer/src/gitdir.ts`.
 */
export const GIT_VOLUME = 'ahpd-git';

/** Each named volume a container mounts, by the container's name. */
const mountsOf = (containers: string[]): Map<string, string[]> => {
  const inspected = command('docker', ['inspect', '--format', '{{.Name}}{{range .Mounts}}{{if eq .Type "volume"}} {{.Name}}{{end}}{{end}}', ...containers]);
  return new Map(inspected.stdout.split(/\r?\n/u).filter((line) => line.trim() !== '').map((line) => {
    const [name = '', ...volumes] = line.trim().split(' ');
    return [name.replace(/^\//u, ''), volumes];
  }));
};

/**
 * Remove every container carrying the run's label, then every volume.
 *
 * The volumes are the ones carrying the label, and each container's own git
 * volume: Docker makes that one with the container, from its `-v`, so it
 * carries no label, and it is named for the container, so it is no other
 * container's. A volume another container still mounts is refused by Docker,
 * and said.
 */
const removeDocker = (run: string, say: (line: string) => void): void => {
  const filter = `label=${TEST_RUN_LABEL}=${run}`;
  const listOf = (what: string, args: string[]): string[] | undefined => {
    const listed = command('docker', args);
    if (listed.status !== 0) {
      say(`test-reap: the ${what} of run ${run} could not be listed: ${failure(listed)}`);
      return undefined;
    }
    return listed.stdout.split(/\r?\n/u).map((one) => one.trim()).filter((one) => one !== '');
  };
  const removed = (what: string, args: string[], names: string[]): void => {
    if (names.length === 0) return;
    const ran = command('docker', [...args, ...names]);
    if (ran.status !== 0) say(`test-reap: the ${what} ${names.join(', ')} of run ${run} were not all removed: ${failure(ran)}`);
  };
  // No Docker on this machine, so nothing of the run's is in one.
  const probe = command('docker', ['--version']);
  if ((probe.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return;
  const containers = listOf('containers', ['ps', '-aq', '--filter', filter]) ?? [];
  const own = containers.length === 0
    ? []
    : [...mountsOf(containers)].flatMap(([name, volumes]) => volumes.filter((one) => one === `${GIT_VOLUME}-${name}`));
  removed('containers', ['rm', '-f'], containers);
  const volumes = listOf('volumes', ['volume', 'ls', '-q', '--filter', filter]) ?? [];
  removed('volumes', ['volume', 'rm', '-f'], [...new Set([...volumes, ...own])]);
};

/**
 * Stop the run's processes, then remove its containers and volumes.
 *
 * The processes go first, so a `docker run` still in flight makes nothing
 * after the listing. Nothing here throws.
 */
export const reap = (run: string, options: ReapOptions = {}): void => {
  const say = options.say ?? ((line: string) => { console.warn(line); });
  try { stopProcesses(run, { ...options, say }); }
  catch (error) { say(`test-reap: the processes of run ${run} were not stopped: ${error instanceof Error ? error.message : String(error)}`); }
  try { removeDocker(run, say); }
  catch (error) { say(`test-reap: the Docker objects of run ${run} were not removed: ${error instanceof Error ? error.message : String(error)}`); }
};

/**
 * Clean up after the run however it ends, and answer the teardown.
 *
 * The teardown is what a run that ends by itself calls, and it leaves the
 * runner's workers to close after it. A run stopped by `SIGINT` or `SIGTERM`
 * calls no teardown: vitest answers the signal with `process.exit()`, so the
 * cleanup runs in the `exit` handler instead, and takes the workers too. A
 * process with no handler of its own for the signal is given one that exits
 * the same way. The cleanup runs once.
 */
export const armReap = (run: string, say?: (line: string) => void): (() => void) => {
  let done = false;
  const once = (spare?: number): void => {
    if (done) return;
    done = true;
    reap(run, { ...(spare === undefined ? {} : { spare }), ...(say === undefined ? {} : { say }) });
  };
  process.once('exit', () => { once(); });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    if (process.listenerCount(signal) === 0) process.once(signal, () => { process.exit(128 + constants.signals[signal]); });
  }
  return () => { once(process.pid); };
};
