import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reap, TEST_RUN } from './test-reap.ts';
import { ASKPASS_VARS, removeRun, TEST_RUN_DIR } from './test-tmpdir.ts';

/*
 * Every test run: `node tools/test-run.mjs <vitest args>` runs `vitest run`
 * with those arguments as its child, and cleans up after it however it exits.
 *
 * The cleanup of `test-tmpdir.ts` runs inside vitest, so a vitest killed with
 * `SIGKILL` or out of memory runs none of it. This process outlives vitest and
 * does it again from outside: it stops every process carrying the run's name
 * and removes the run's Docker objects - `test-reap.ts` - then the run's
 * folder. It exits with vitest's code, or 128 and the signal that ended it.
 *
 * The run gets a folder of its own and a name of its own, which the setup
 * takes, and a home of its own in that folder: `HOME`, `USERPROFILE` on
 * Windows, and the config, cache and state folders name it, so a test reads
 * and writes none of the person's own.
 */

/** Vitest's own entry, run by this Node. */
const VITEST = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));

/*
 * Windows has no process groups. Its vitest shares this console, so a Ctrl-C
 * reaches it there directly, and a second one stops its tree with `taskkill`.
 */
const POSIX = process.platform !== 'win32';

const run = randomUUID();
// By its long name, as the setup makes its own: Windows hands out 8.3 short ones.
const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'ahpd-test-run-')));
const home = join(folder, 'home');
mkdirSync(home);

/*
 * The run's environment: this process's, less the askpass variables an ahpd
 * session's shell carries. A test run may be started from one, and a
 * shell-authentication case must read none of them - `test-tmpdir.ts` names
 * them and deletes them again before a worker starts.
 */
const env = { ...process.env };
for (const name of ASKPASS_VARS) delete env[name];

/*
 * Git reads an identity and config from the environment before it reads the
 * run's own home: a caller that sets `GIT_AUTHOR_NAME`, `GIT_COMMITTER_EMAIL`
 * or `GIT_CONFIG_GLOBAL`, or passes config through `GIT_CONFIG_COUNT` and its
 * pairs or `GIT_CONFIG_PARAMETERS`, would sign the tests' commits with its own
 * name. The run's home is the only git config a test reads.
 */
const IDENTITY = /^GIT_(?:AUTHOR|COMMITTER)_/;
const CONFIG = /^GIT_CONFIG_(?:GLOBAL|COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)$/;
for (const name of Object.keys(env)) {
  if (IDENTITY.test(name) || CONFIG.test(name)) delete env[name];
}

/*
 * Vitest in a process group of its own, so a Ctrl-C at the terminal reaches
 * this process only, which passes it on and is still there when vitest has
 * gone. No input: a process outside the terminal's group that reads it is
 * stopped.
 */
const child = spawn(process.execPath, [VITEST, 'run', ...process.argv.slice(2)], {
  detached: POSIX,
  stdio: ['ignore', 'inherit', 'inherit'],
  windowsHide: true,
  env: {
    ...env,
    [TEST_RUN]: run,
    [TEST_RUN_DIR]: folder,
    TMPDIR: folder,
    TEMP: folder,
    TMP: folder,
    HOME: home,
    /*
     * Windows reads its home from `USERPROFILE`: `os.homedir()` takes it
     * before it asks the system, and needs no `HOMEDRIVE` or `HOMEPATH`.
     */
    ...(POSIX ? {} : { USERPROFILE: home }),
    XDG_CONFIG_HOME: join(folder, 'config'),
    XDG_CACHE_HOME: join(folder, 'cache'),
    XDG_STATE_HOME: join(folder, 'state'),
  },
});

/** Whether vitest has exited, after which its pid may be another process's. */
const ended = () => child.exitCode !== null || child.signalCode !== null;

/*
 * The first `SIGINT` or `SIGTERM` goes to vitest's group, which stops the run
 * as a Ctrl-C at the terminal would. A second one stops the group at once, and
 * so does the first when vitest has not ended the run ten seconds later.
 */
let asked = 0;
const pass = (signal) => {
  asked += 1;
  if (ended() || child.pid === undefined) return;
  if (asked === 1) setTimeout(() => pass(signal), 10_000).unref();
  if (POSIX) {
    try { process.kill(-child.pid, asked === 1 ? signal : 'SIGKILL'); }
    catch { /* gone already */ }
    return;
  }
  if (asked > 1) spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore', windowsHide: true });
};
process.on('SIGINT', pass);
process.on('SIGTERM', pass);

const [code, signal] = await new Promise((done) => {
  child.once('exit', (exitCode, exitSignal) => { done([exitCode, exitSignal]); });
  child.once('error', (error) => {
    console.error(`test-run: vitest did not start: ${error.message}`);
    done([1, null]);
  });
});
reap(run);
removeRun(folder);
process.exitCode = code ?? 128 + (constants.signals[signal] ?? 0);
