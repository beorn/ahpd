import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { armReap, TEST_RUN } from './test-reap.ts';

/** The variable `test-run.mjs` names the run's folder in, for the setup to take. */
export const TEST_RUN_DIR = 'AHPD_TEST_RUN_DIR';

/**
 * The askpass variables an ahpd session gives the shell of a chat, from
 * `envFor` in `packages/sdk/src/host/shellauth.ts`, which `test-run.mjs` also
 * leaves out of vitest's environment. A run drops them, so a
 * shell-authentication case reads none of them and passes in an ahpd
 * session's shell as in any other.
 */
export const ASKPASS_VARS = [
  'SUDO_ASKPASS',
  'SSH_ASKPASS',
  'SSH_ASKPASS_REQUIRE',
  'GIT_ASKPASS',
  'AHPD_SHELL_AUTH_SOCKET',
  'AHPD_SHELL_AUTH_TOKEN',
] as const;

/**
 * Remove a run's folder, and say a folder Windows will not let go of, not
 * throw it. Every test has passed or failed by now, and a file a process still
 * holds open fails the removal with `EBUSY` or `EPERM`; a throw here failed a
 * job whose tests had all passed. The line names the folder, so a process a
 * test left running is still seen.
 */
export const removeRun = (run: string): void => {
  try {
    rmSync(run, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'ENOTEMPTY') throw error;
    console.warn(`test-tmpdir: ${run} was left behind: ${code ?? 'unknown'}, a file in it is still open`);
  }
};

/*
 * One temporary folder per test run, removed when the run ends.
 *
 * The suites make their working folders with `mkdtempSync(join(tmpdir(), ...))`
 * and leave them behind. Pointing `TMPDIR` at a folder of the run's own, before
 * any worker starts, puts every one of them under it, so one removal clears the
 * run whatever a test forgot. Windows reads `TEMP` or `TMP` rather than
 * `TMPDIR`, so all three name the run's folder.
 *
 * A run `tools/test-run.mjs` started has its folder and its name already, and
 * the launcher removes the folder after vitest exits. The folder's variable is
 * taken out here, before any worker starts, so a vitest a test starts makes a
 * run of its own.
 */
export default function setup(project?: { config?: { root?: string } }): () => void {
  /*
   * An ahpd session's shell carries the askpass variables the host gives it,
   * and a run started in that shell must see none of them. Deleted before any
   * worker starts, so the workers inherit an environment without them.
   */
  for (const name of ASKPASS_VARS) delete process.env[name];
  const checkout = project?.config?.root;
  // An archive has no checkout metadata. A worktree's .git can be a file.
  // Answered here rather than through tools/git.ts: this file is loaded by the
  // launcher, as well as by vitest under it, and the launcher runs on node's
  // own type stripping, which does not turn hardened.js into hardened.ts.
  const checkoutGit = (argv: string[]): string => execFileSync('git', argv, { encoding: 'utf8' });
  const gitFile = (name: string): string => checkoutGit([
    '-C', checkout as string, 'rev-parse', '--path-format=absolute', '--git-path', name,
  ]).trim();
  const head = checkout !== undefined && existsSync(join(checkout, '.git')) ? gitFile('HEAD') : undefined;
  const index = head === undefined ? undefined : gitFile('index');
  const snapshot = () => ({
    refs: checkoutGit(['-C', checkout as string, 'for-each-ref', '--format=%(refname) %(objectname)']),
    HEAD: readFileSync(head as string, 'utf8'),
    index: index !== undefined && existsSync(index) ? readFileSync(index).toString('hex') : null,
  });
  const before = head === undefined ? undefined : snapshot();
  const given = process.env[TEST_RUN_DIR] ?? '';
  delete process.env[TEST_RUN_DIR];
  const launched = given !== '' && (process.env[TEST_RUN] ?? '') !== '';
  /*
   * By its long name. A Windows runner's temp folder is an 8.3 short one
   * (`C:\Users\RUNNER~1\...`), and git answers every path by its long name, so
   * a test comparing a folder it made with one git named would be comparing
   * two spellings of the same place.
   */
  const run = launched ? given : realpathSync.native(mkdtempSync(join(tmpdir(), 'ahpd-test-run-')));
  process.env.TMPDIR = run;
  process.env.TEMP = run;
  process.env.TMP = run;
  /*
   * And a plain temporary folder must not discover a repository above the run,
   * including when the machine's temporary directory is inside a checkout: this
   * project's own build hosts keep `TMPDIR` under `/hh/var`, which is inside the
   * `/hh` checkout, where every folder a suite makes would otherwise be part of
   * that work tree and no case about a plain folder could be honest.
   */
  process.env.GIT_CEILING_DIRECTORIES = [run, process.env.GIT_CEILING_DIRECTORIES]
    .filter((path) => path !== undefined && path !== '').join(delimiter);
  /*
   * And no line-ending conversion in any repository a test makes. Git for
   * Windows ships `core.autocrlf=true` in its system config, so a file a test
   * committed as `a\n` comes back from a checkout as `a\r\n`: git doing what
   * that machine asked, and a test of ahpd's own behaviour reading the
   * machine's instead. The command-line form of config outranks every file.
   *
   * And no maintenance in the background. Each `git commit` and `git fetch`
   * starts a detached `git maintenance run --auto`, which works in the
   * repository after the command and the case have ended. No holder check can
   * find it, and on Windows it was still writing in `.git` when a teardown
   * removed the folder, which failed with ENOTEMPTY.
   *
   * And paths longer than Windows allows. A run's home is a folder of its own,
   * so the global config where a machine sets `core.longpaths` is not read,
   * and a test's git would fail on a long path with "Filename too long".
   */
  const pairs = [['core.autocrlf', 'false'], ['core.longpaths', 'true'], ['maintenance.auto', 'false'], ['gc.auto', '0']] as const;
  const count = Number(process.env.GIT_CONFIG_COUNT ?? '0');
  pairs.forEach(([key, value], at) => {
    process.env[`GIT_CONFIG_KEY_${String(count + at)}`] = key;
    process.env[`GIT_CONFIG_VALUE_${String(count + at)}`] = value;
  });
  process.env.GIT_CONFIG_COUNT = String(count + pairs.length);
  /*
   * And a Claude config folder of the run's own, empty. A Claude session reads
   * and watches its config folder, and the person's own `~/.claude` is not a
   * thing a test should list, or be told of a change in. A test that names one
   * still sets its own.
   */
  process.env.CLAUDE_CONFIG_DIR = join(run, 'claude-config');
  /*
   * And a config home of the run's own, for the same reason: cofold's backend
   * reads the person's `~/.config/cofold/config.json` as its harness layer, and
   * a model named there was read into a case that expected none. The daemon's
   * own `~/.config/ahpd` is under it too. A test that names one still sets its
   * own.
   */
  process.env.XDG_CONFIG_HOME = join(run, 'config');
  /*
   * And the folder the host suites serve, inside the run and never made.
   *
   * A host lists, reads and runs git in the folder it serves. A fixed path such
   * as `/home/<name>` is a real home folder on the machine of whoever has that
   * name, so the suite read their files there and nowhere else. A folder no one
   * makes is the same absent folder on every machine. `test/support/work.ts`
   * reads it.
   */
  process.env.AHPD_TEST_WORK = join(run, 'work');
  /*
   * Real files for the filesystem suites, in a repository of the run's own.
   *
   * `test/support/work.ts` reads this name. Only these read fixtures are
   * copied, so a child process still loads its code and plugins from the source
   * checkout while serving this one.
   */
  const source = fileURLToPath(new URL('..', import.meta.url));
  const repository = join(run, 'repository');
  for (const relative of ['LICENSE', 'README.md', 'packages/sdk/src', 'packages/server/package.json']) {
    const target = join(repository, relative);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(source, relative), target, { recursive: true });
  }
  const fixtureGit = (argv: string[]): void => {
    execFileSync('git', argv, { stdio: 'ignore' });
  };
  fixtureGit(['init', '-q', '-b', 'main', repository]);
  fixtureGit(['-C', repository, 'add', '-A']);
  fixtureGit(['-C', repository, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'fixture']);
  process.env.AHPD_TEST_REPOSITORY = repository;
  /*
   * And a name of the run's own, which every process it starts inherits and
   * every container and volume ahpd makes under it is labelled with, so the
   * run stops and removes what it started and nothing else - `test-reap.ts`.
   * Armed now, so a run stopped by a signal, which calls no teardown, is
   * cleaned up on its way out too.
   */
  const name = launched ? process.env[TEST_RUN] as string : randomUUID();
  process.env[TEST_RUN] = name;
  const reap = armReap(name);
  return () => {
    // The run's processes first, so none of them still holds a file in the folder.
    reap();
    // Observe before cleanup, so cleanup cannot hide a checkout mutation.
    const after = before === undefined ? undefined : snapshot();
    if (!launched) removeRun(run);
    /*
     * And the checkout is not a place a run writes in.
     *
     * A suite that hands the daemon this repository as its state directory
     * leaves the file a machine's git directory is named by at the root of it,
     * since that is where `configDir` pointed - and a test leaving a file in
     * the working tree is a person finding it in `git status` long afterwards.
     * Named here rather than checked per package, so a new suite that does it
     * is caught whichever package it is in.
     */
    const stray = join(fileURLToPath(new URL('..', import.meta.url)), 'computers.gitfile');
    if (existsSync(stray)) {
      rmSync(stray, { force: true });
      throw new Error(
        `a test wrote ${stray}: a state directory must be a temporary one, not this repository`,
      );
    }
    if (before !== undefined && after !== undefined) {
      const changed = (Object.keys(before) as (keyof typeof before)[])
        .filter((key) => before[key] !== after[key]);
      if (changed.length !== 0) throw new Error(
        `a test changed checkout Git ${changed.join(', ')} in ${checkout}: use a temporary repository`,
      );
    }
  };
}
