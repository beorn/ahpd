/**
 * A service whose releases live outside the driver's state (#38276 Arc B slice 1, @cto f5b5ee2b): `releases` names
 * the release home, the build makes `<releases>/<sha>`, a release check guards the flip, and a keep command decides
 * what may be reaped.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { currentRelease, deploy, readJournal, resolveVersion, type DeployCommand, type DeployDeclaration } from '../src/index.js';
import { gitSync } from '../../../tools/git.ts';

const FIXTURE_IDENTITY = {
  GIT_AUTHOR_NAME: 'fixture',
  GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'fixture',
  GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
};

/** Every git call in this suite goes through gitSync, the repo's timed wrapper (#ahpd test rule). */
const git = (cwd: string, ...args: string[]): string =>
  gitSync(args, { cwd, env: { ...process.env, ...FIXTURE_IDENTITY } }).trim();

/** A repo with `main` and a `side` branch, a state directory, and a separate release home. */
const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-deploy-releases-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '--quiet', '--initial-branch=main');
  writeFileSync(join(repo, 'file.txt'), 'one\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '--quiet', '-m', 'one');
  const main = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'switch', '--quiet', '-c', 'side');
  writeFileSync(join(repo, 'file.txt'), 'side\n');
  git(repo, 'commit', '--quiet', '-am', 'side');
  const side = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'switch', '--quiet', 'main');
  const commit = (text: string): string => {
    writeFileSync(join(repo, 'file.txt'), `${text}\n`);
    git(repo, 'commit', '--quiet', '-am', text);
    return git(repo, 'rev-parse', 'HEAD');
  };
  return { root, repo, main, side, commit, stateDir: join(root, 'state'), releases: join(root, 'rev') };
};

const sh = (script: string): DeployCommand => ({ command: 'sh', args: ['-c', script] });
/** A build that makes the release folder and stamps it with the sha it was told. */
const STAMPING_BUILD = sh('mkdir -p "$DEPLOY_RELEASE" && printf "%s\\n" "$DEPLOY_SHA" > "$DEPLOY_RELEASE/.release-sha"');
/** A build that makes the release folder as a git worktree of the repo, with no stamp: the HEAD is the proof. */
const worktreeBuild = (repo: string): DeployCommand => sh(`git -C '${repo}' worktree add --quiet --detach "$DEPLOY_RELEASE" "$DEPLOY_SHA"`);

const declaration = (repo: string, releases: string, extra: Partial<DeployDeclaration> = {}): DeployDeclaration => ({
  repo,
  ref: 'main',
  releases,
  keep: { command: 'true' },
  build: STAMPING_BUILD,
  check: { command: 'true' },
  ...extra,
});

/** Forty hex characters that name no commit: a release folder only the prune looks at. */
const fakeSha = (digit: string): string => digit.repeat(40);

describe('deploy with a releases home (#38276 Arc B slice 1)', () => {
  it('puts the release and current under releases, keeps the journal in the state directory, and fetches nothing', async () => {
    const { repo, main, side, stateDir, releases } = fixture();
    const result = await deploy({ stateDir, service: 'svc', version: 'main', declaration: declaration(repo, releases) });
    expect(result.outcome.state).toBe('switched, checked');
    expect(result.sha).toBe(main);
    expect(readlinkSync(join(releases, 'current'))).toBe(main);
    expect(currentRelease({ stateDir, service: 'svc', releases })).toBe(main);
    const own = join(stateDir, 'deploy', 'svc');
    expect(existsSync(join(own, 'deploy.log'))).toBe(true);
    expect(existsSync(join(own, 'deploy.lock'))).toBe(false);
    // No object store, no release folder and no link of the driver's own: the build made the only release.
    expect(existsSync(join(own, 'objects'))).toBe(false);
    expect(existsSync(join(own, 'releases'))).toBe(false);
    expect(existsSync(join(own, 'current'))).toBe(false);
    expect(result.steps.map((one) => one.step)).toEqual(['build', 'before_switch', 'switch', 'check']);
    // Resolve reads the declared repo in place, and still refuses a sha the declared ref cannot reach.
    expect(() => resolveVersion({ stateDir, service: 'svc', releases }, { repo, ref: 'main' }, side)).toThrow(/not reachable from main/u);
    expect(existsSync(join(own, 'objects'))).toBe(false);
  });

  it('switches back to the previous release under releases when a check fails with expand-only migrations', async () => {
    const { repo, main, commit, stateDir, releases } = fixture();
    const good = await deploy({ stateDir, service: 'svc', version: 'main', declaration: declaration(repo, releases, { build: worktreeBuild(repo) }) });
    expect(good.outcome.state).toBe('switched, checked');
    const next = commit('two');
    const bad = await deploy({
      stateDir, service: 'svc', version: next,
      declaration: declaration(repo, releases, { build: worktreeBuild(repo), migrations: 'expand-only', check: { command: 'false' } }),
    });
    expect(bad.outcome.state).toBe('switched back, migration stays applied');
    expect(readlinkSync(join(releases, 'current'))).toBe(main);
  });

  it('keeps current, the way back and the listed shas, reaps at most two others per deploy, and prunes nothing when the keep command fails', async () => {
    const { repo, main, commit, stateDir, releases } = fixture();
    const layout = { stateDir, service: 'svc' };
    expect((await deploy({ stateDir, service: 'svc', version: 'main', declaration: declaration(repo, releases) })).outcome.state).toBe('switched, checked');
    // Four unlisted releases, oldest first, the oldest a real git worktree; one listed release; one folder that is no
    // release at all.
    const [oldest, second, third, fourth] = ['1', '2', '3', '4'].map(fakeSha) as [string, string, string, string];
    const listed = fakeSha('a');
    git(repo, 'worktree', 'add', '--quiet', '--detach', join(releases, oldest), main);
    for (const name of [second, third, fourth, listed, 'notes']) mkdirSync(join(releases, name));
    [oldest, second, third, fourth].forEach((name, index) => utimesSync(join(releases, name), 1_000 + index, 1_000 + index));

    const next = commit('two');
    const kept = await deploy({ stateDir, service: 'svc', version: next, declaration: declaration(repo, releases, { keep: sh(`echo; echo ${listed.toUpperCase()}`) }) });
    expect(kept.outcome.state).toBe('switched, checked');
    const left = readdirSync(releases).sort();
    expect(left).toEqual([main, listed, third, fourth, next, 'current', 'notes'].sort());
    // The worktree went through its repository, which no longer lists it.
    expect(git(repo, 'worktree', 'list', '--porcelain')).not.toContain(oldest);
    expect(readJournal(layout).filter((one) => one.event === 'pruned').at(-1)).toMatchObject({ keep: 'command', releases: [oldest, second], deferred: 2 });

    for (const keep of [{ command: 'false' }, sh('echo not-a-sha')]) {
      const failing = await deploy({ stateDir, service: 'svc', version: 'main', declaration: declaration(repo, releases, { keep }) });
      expect(failing.outcome.state).toBe('switched, checked');
      expect(readdirSync(releases).sort()).toEqual(left);
      expect(readJournal(layout).at(-2)).toMatchObject({ event: 'prune-skipped', deployId: failing.deployId });
    }
    expect(String(readJournal(layout).filter((one) => one.event === 'prune-skipped')[1]?.['reason'])).toMatch(/"not-a-sha", which is not a 40-hex sha; nothing was pruned/u);
  });

  it('prunes nothing when current cannot be read, even when the keep command lists nothing (@cto 8f2fb0ff)', async () => {
    const { repo, commit, stateDir, releases } = fixture();
    const layout = { stateDir, service: 'svc' };
    expect((await deploy({ stateDir, service: 'svc', version: 'main', declaration: declaration(repo, releases) })).outcome.state).toBe('switched, checked');
    const old = fakeSha('1');
    mkdirSync(join(releases, old));
    // The check leaves current dangling after the switch (a hand edit or a half-finished flip in the window before the
    // prune); the keep command lists nothing, so only the guard keeps the releases.
    const next = commit('two');
    const dangling = await deploy({ stateDir, service: 'svc', version: next, declaration: declaration(repo, releases, {
      check: sh('ln -sfn gone "$PWD/../current"'),
    }) });
    expect(dangling.outcome.state).toBe('switched, checked');
    expect(readdirSync(releases)).toContain(old);
    expect(readJournal(layout).filter((one) => one.event === 'prune-skipped').at(-1)).toMatchObject({
      deployId: dangling.deployId, reason: 'current could not be read; nothing was pruned',
    });
  });

  it('refuses the flip when the build leaves no release folder or one that names another sha, and current stays put', async () => {
    const { repo, main, side, commit, stateDir, releases } = fixture();
    expect((await deploy({ stateDir, service: 'svc', version: 'main', declaration: declaration(repo, releases) })).outcome.state).toBe('switched, checked');
    const next = commit('two');
    const attempts: { build?: DeployCommand; beforeSwitch?: DeployCommand; step: string; reason: RegExp }[] = [
      { build: { command: 'true' }, step: 'build', reason: new RegExp(`expected the build to make release ${join(releases, next)} for ${next}; found no such directory`, 'u') },
      { build: sh(`mkdir -p "$DEPLOY_RELEASE" && echo ${side} > "$DEPLOY_RELEASE/.release-sha"`), step: 'build', reason: new RegExp(`to name ${next}; found ${side}`, 'u') },
      // No stamp, and a checkout of the wrong commit: the HEAD is read and named.
      { build: sh(`git -C '${repo}' worktree add --quiet --detach "$DEPLOY_RELEASE" ${main}`), step: 'build', reason: new RegExp(`to be a checkout of ${next}; found HEAD ${main}`, 'u') },
      // A before_switch that rewrites the stamp is caught by the check in front of the flip itself.
      { beforeSwitch: sh(`echo ${side} > .release-sha`), step: 'switch', reason: new RegExp(`to name ${next}; found ${side}`, 'u') },
    ];
    for (const { build, beforeSwitch, step, reason } of attempts) {
      const result = await deploy({
        stateDir, service: 'svc', version: next,
        declaration: declaration(repo, releases, { ...(build === undefined ? {} : { build }), ...(beforeSwitch === undefined ? {} : { beforeSwitch }) }),
      });
      expect(result.outcome).toMatchObject({ state: 'failed, last good still live', step });
      expect('reason' in result.outcome ? result.outcome.reason : '').toMatch(reason);
      expect(readlinkSync(join(releases, 'current'))).toBe(main);
      // The next attempt starts from no folder, as a fresh build would.
      rmSync(join(releases, next), { recursive: true, force: true });
      git(repo, 'worktree', 'prune');
    }
  });

  it('refuses releases without a keep command, so commit-time pruning never applies there', async () => {
    const { repo, stateDir, releases } = fixture();
    for (const keep of [undefined, 3]) {
      const { keep: _dropped, ...rest } = declaration(repo, releases);
      const result = await deploy({ stateDir, service: 'svc', version: 'main', declaration: { ...rest, ...(keep === undefined ? {} : { keep }) } });
      expect(result.outcome).toMatchObject({ state: 'refused, invalid declaration' });
      expect('reason' in result.outcome ? result.outcome.reason : '').toMatch(/needs keep as a command/u);
    }
    expect(existsSync(releases)).toBe(false);
    expect(existsSync(join(stateDir, 'deploy', 'svc', 'deploy.lock'))).toBe(false);
  });
});
