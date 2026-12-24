import { posix } from '../../../tools/posix.ts';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { readParts } from '../src/parts.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * The bump script, run the way the workflow runs it.
 *
 * A copy of it in a directory of its own, beside the parts file it reads and
 * writes, so a case writes a file and never the one that ships: the script's
 * paths are relative to itself, and a copy is a whole checkout to it. The
 * registry it is given is a file rather than the feed, so nothing here asks the
 * network or npm.
 */

const SCRIPT = fileURLToPath(new URL('../../../scripts/parts-bump.mjs', import.meta.url));

const loose: string[] = [];
afterEach(() => {
  for (const one of loose.splice(0)) clearFolder(one);
});

/** An archive part at a version, as the file it is read from spells one. */
const partOf = (id: string, version: string): Record<string, unknown> => ({
  id,
  name: id,
  kind: 'archive',
  version,
  archives: {
    'linux-x64': { url: `https://example.test/${id}-x64.tar.gz`, sha256: 'ab'.repeat(32) },
    'linux-arm64': { url: `https://example.test/${id}-arm64.tar.gz`, sha256: 'cd'.repeat(32) },
  },
  bin: [id],
  paths: { [id]: id },
});

/** The goose part, the one part these cases bump or refuse. */
const GOOSE = partOf('goose', '1.53.0');

/** A registry entry for a part at a version, with the archive and sum each platform is given. */
const entryOf = (
  id: string,
  version: string,
  archive: (platform: string) => string = (platform) => `https://example.test/${id}-${platform}.tar.gz`,
  sha256 = (): string => 'ab'.repeat(32),
): Record<string, unknown> => ({
  id,
  version,
  distribution: {
    binary: {
      'linux-x86_64': { archive: archive('x64'), sha256: sha256() },
      'linux-aarch64': { archive: archive('arm64'), sha256: sha256() },
    },
  },
});

/** One run of the script over a parts file of `parts` and a registry of `agents`. */
const bump = (parts: unknown[], agents: unknown[], dry = false, flags: string[] = []) => {
  const at = mkdtempSync(join(tmpdir(), 'ahpd-bump-'));
  loose.push(at);
  mkdirSync(join(at, 'scripts'), { recursive: true });
  mkdirSync(join(at, 'packages/computer/images'), { recursive: true });
  writeFileSync(join(at, 'scripts/parts-bump.mjs'), readFileSync(SCRIPT));
  const file = join(at, 'packages/computer/images/versions.json');
  writeFileSync(file, `${JSON.stringify(parts, null, 2)}\n`);
  const registry = join(at, 'registry.json');
  writeFileSync(registry, JSON.stringify({ agents }));
  const run = spawnSync(process.execPath, [
    join(at, 'scripts/parts-bump.mjs'), '--registry', registry, ...(dry ? ['--dry-run'] : []), ...flags,
  ], { encoding: 'utf8' });
  return {
    said: `${run.stdout ?? ''}${run.stderr ?? ''}`,
    file,
    wrote: (): Record<string, unknown>[] => JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>[],
  };
};

it('never proposes a prerelease, and proposes the release that follows it', () => {
  const candidate = bump([GOOSE], [entryOf('goose', '1.54.0-rc.1')], true);

  // The registry is offering a version somebody is still working on: the part
  // stays where it is and the run says why rather than moving to it.
  expect(candidate.said).toContain('skipped goose: the registry has 1.54.0-rc.1, a prerelease, and goose is on a release');
  expect(candidate.said).not.toContain('bumped goose');
  expect(candidate.said).toContain('Nothing moved.');

  // And the release it is a candidate for is the one that moves it.
  const released = bump([GOOSE], [entryOf('goose', '1.54.0')], true);
  expect(released.said).toContain('bumped goose 1.53.0 -> 1.54.0, 2 archives');
});

it('bumps only the parts --only names, and every part but those --except names', () => {
  const parts = [GOOSE, partOf('cursor', '2.0.0')];
  const agents = [entryOf('goose', '1.54.0'), entryOf('cursor', '2.1.0')];

  // The workflow's two pull requests: one part in the first, the rest in the second.
  const one = bump(parts, agents, true, ['--only', 'goose']);
  expect(one.said).toContain('bumped goose 1.53.0 -> 1.54.0');
  expect(one.said).not.toContain('cursor');

  const rest = bump(parts, agents, true, ['--except', 'goose']);
  expect(rest.said).toContain('bumped cursor 2.0.0 -> 2.1.0');
  expect(rest.said).not.toContain('goose');

  const both = bump(parts, agents, true, ['--only', 'goose', '--except', 'cursor']);
  expect(both.said).toContain('--only and --except do not go together');
  expect(both.said).not.toContain('bumped');
});

it('moves a part already on a prerelease to a newer prerelease, of the same core or a later one', () => {
  const held = partOf('goose', '1.54.0-rc.1');

  const sameCore = bump([held], [entryOf('goose', '1.54.0-rc.2')], true);
  expect(sameCore.said).toContain('bumped goose 1.54.0-rc.1 -> 1.54.0-rc.2, 2 archives');

  // dsh's case: a later core, still a candidate.
  const laterCore = bump([held], [entryOf('goose', '1.55.0-rc.1')], true);
  expect(laterCore.said).toContain('bumped goose 1.54.0-rc.1 -> 1.55.0-rc.1, 2 archives');

  // Tags compare as semver orders them, not as strings: rc.10 follows rc.9.
  const tenth = bump([partOf('goose', '1.54.0-rc.9')], [entryOf('goose', '1.54.0-rc.10')], true);
  expect(tenth.said).toContain('bumped goose 1.54.0-rc.9 -> 1.54.0-rc.10, 2 archives');
});

it('leaves a part on a prerelease where it is when the feed has an older one, and says not newer', () => {
  const older = bump([partOf('goose', '1.54.0-rc.2')], [entryOf('goose', '1.54.0-rc.1')], true);
  expect(older.said).toContain('skipped goose: the registry has 1.54.0-rc.1, which is not newer than 1.54.0-rc.2');
  expect(older.said).toContain('Nothing moved.');
});

it('skips a part whose archive url is not a plain https url, by name', () => {
  const at = bump([GOOSE], [entryOf('goose', '1.54.0', (platform) => `http://example.test/goose-${platform}.tar.gz`)], true);

  expect(at.said).toContain('skipped goose:');
  expect(at.said).toContain('http://example.test/goose-x64.tar.gz');
  expect(at.said).not.toContain('bumped goose');
});

it('writes a file that reads, skipping the part whose version is not one version', () => {
  // A feed that answers `latest`, which compares as newer than any version and
  // is not one: written, it would refuse the whole file at the next start. The
  // run still writes, because the part beside it has a move of its own.
  const at = bump(
    [GOOSE, partOf('pi', '0.0.34')],
    [entryOf('goose', 'latest'), entryOf('pi', '0.0.35')],
  );

  expect(at.said).toContain('skipped goose: the registry has latest, which is not one version');
  expect(at.said).toContain('bumped pi 0.0.34 -> 0.0.35, 2 archives');
  expect(at.said).toContain('Wrote ');

  const parts = readParts(at.file);
  expect(parts.map((one) => one.id)).toEqual(['goose', 'pi']);
  expect(parts[0]?.version).toBe('1.53.0');
  expect(parts[0]?.archives?.['linux-x64']?.url).toBe('https://example.test/goose-x64.tar.gz');
  expect(parts[1]?.version).toBe('0.0.35');
});

/**
 * An npm on `PATH` that records where it ran and with what, and writes a lock
 * there, standing in for the one that resolves the graph.
 */
const NPM_STANDIN = `#!/bin/sh
echo "$(pwd) $*" >> "$NPM_LOG"
echo '{ "lockfileVersion": 3 }' > package-lock.json
`;

// POSIX-only: the stand-in npm is a shell script on `PATH`, which Windows does not run.
it.skipIf(!posix)('writes the lock of every part with npm packages from the versions the file pins, and runs nothing', () => {
  const at = mkdtempSync(join(tmpdir(), 'ahpd-bump-'));
  loose.push(at);
  mkdirSync(join(at, 'scripts'), { recursive: true });
  mkdirSync(join(at, 'packages/computer/images'), { recursive: true });
  mkdirSync(join(at, 'bin'), { recursive: true });
  writeFileSync(join(at, 'scripts/parts-bump.mjs'), readFileSync(SCRIPT));
  writeFileSync(join(at, 'bin/npm'), NPM_STANDIN, { mode: 0o755 });
  const parts = [
    GOOSE,
    { id: 'claude', name: 'Claude', kind: 'npm', version: '0.85.1', requires: ['node'], packages: ['@agentclientprotocol/claude-agent-acp', '@anthropic-ai/claude-code@2.1.291'], bin: ['claude'] },
    { id: 'ahpd', name: 'ahpd', kind: 'ahpd', version: '0.8.0', requires: ['node'], plugins: ['@ahpd/agent-cofold'], bin: ['ahpd'] },
  ];
  writeFileSync(join(at, 'packages/computer/images/versions.json'), `${JSON.stringify(parts, null, 2)}\n`);
  const run = spawnSync(process.execPath, [join(at, 'scripts/parts-bump.mjs'), '--locks'], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${join(at, 'bin')}:${process.env.PATH ?? ''}`, NPM_LOG: join(at, 'npm.log') },
  });
  expect(run.status, run.stdout + run.stderr).toBe(0);
  expect(run.stdout).toBe('locked claude\nlocked ahpd\n');

  const manifest = (id: string): unknown => JSON.parse(readFileSync(join(at, 'packages/computer/images/parts', id, 'package.json'), 'utf8'));
  expect(manifest('claude')).toEqual({
    name: 'ahpd-part-claude',
    private: true,
    dependencies: { '@agentclientprotocol/claude-agent-acp': '0.85.1', '@anthropic-ai/claude-code': '2.1.291' },
  });
  expect(manifest('ahpd')).toEqual({ name: 'ahpd-part-ahpd', private: true, dependencies: { '@ahpd/sdk': '0.8.0', '@ahpd/server': '0.8.0' } });
  expect(manifest('ahpd/plugins')).toEqual({ name: 'ahpd-part-ahpd-plugins', private: true, dependencies: { '@ahpd/sdk': '0.8.0', '@ahpd/agent-cofold': '0.8.0' } });
  // A part with no npm packages has no lock.
  expect(existsSync(join(at, 'packages/computer/images/parts/goose'))).toBe(false);
  // npm wrote each lock in the part's own folder, resolving and running nothing.
  expect(readFileSync(join(at, 'npm.log'), 'utf8')).toBe([
    `${join(at, 'packages/computer/images/parts/claude')} install --package-lock-only --ignore-scripts --no-audit --no-fund`,
    `${join(at, 'packages/computer/images/parts/ahpd')} install --package-lock-only --ignore-scripts --no-audit --no-fund`,
    `${join(at, 'packages/computer/images/parts/ahpd/plugins')} install --package-lock-only --ignore-scripts --no-audit --no-fund --legacy-peer-deps`,
    '',
  ].join('\n'));
});

/**
 * An npm on `PATH` that locks what its manifest names as npm does a `file:`
 * dependency: each with the file as its `resolved`, the version its name says
 * and the sha512 of its bytes, or `NPM_WRONG` in place of the sum.
 */
const NPM_LOCKING = `#!${process.execPath}
const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8'));
const packages = { '': { dependencies } };
for (const [name, spec] of Object.entries(dependencies)) {
  const bytes = readFileSync(spec.slice('file:'.length));
  const version = /-(\\d+\\.\\d+\\.\\d+.*)\\.tgz$/.exec(spec)[1];
  packages['node_modules/' + name] = { version, resolved: spec, integrity: process.env.NPM_WRONG ?? 'sha512-' + createHash('sha512').update(bytes).digest('base64') };
}
packages['node_modules/ws'] = { version: '8.18.0', resolved: 'https://registry.npmjs.org/ws/-/ws-8.18.0.tgz', integrity: 'sha512-ws' };
writeFileSync('package-lock.json', JSON.stringify({ lockfileVersion: 3, packages }));
`;

/** One `--release` over the ahpd and goose parts, from a folder holding `tarballs`. */
const releaseOf = (tarballs: string[], env: Record<string, string> = {}) => {
  const at = mkdtempSync(join(tmpdir(), 'ahpd-bump-'));
  loose.push(at);
  for (const dir of ['scripts', 'packages/computer/images', 'bin', 'packed']) mkdirSync(join(at, dir), { recursive: true });
  // A CommonJS stand-in, whatever the folder above says.
  writeFileSync(join(at, 'bin/package.json'), '{ "type": "commonjs" }');
  writeFileSync(join(at, 'scripts/parts-bump.mjs'), readFileSync(SCRIPT));
  writeFileSync(join(at, 'bin/npm'), NPM_LOCKING, { mode: 0o755 });
  const file = join(at, 'packages/computer/images/versions.json');
  writeFileSync(file, `${JSON.stringify([GOOSE, ahpdAt('0.15.0-rc.3')], null, 2)}\n`);
  const before = readFileSync(file, 'utf8');
  for (const name of tarballs) writeFileSync(join(at, 'packed', name), `the bytes of ${name}`);
  const run = spawnSync(process.execPath, [join(at, 'scripts/parts-bump.mjs'), '--release', 'packed'], {
    encoding: 'utf8', cwd: at, env: { ...process.env, PATH: `${join(at, 'bin')}:${process.env.PATH ?? ''}`, ...env },
  });
  const read = (path: string): unknown => JSON.parse(readFileSync(join(at, 'packages/computer/images/parts', path), 'utf8'));
  return {
    said: `${run.stdout}${run.stderr}`, status: run.status, read, file,
    untouched: (): boolean => readFileSync(file, 'utf8') === before && !existsSync(join(at, 'packages/computer/images/parts')),
  };
};

/** The packed packages of the ahpd part, as `pnpm pack` names them, with one no part pins. */
const PACKED = ['ahpd-sdk-0.16.0-rc.1.tgz', 'ahpd-server-0.16.0-rc.1.tgz', 'ahpd-agent-cofold-0.16.0-rc.1.tgz', 'ahpd-computer-0.16.0-rc.1.tgz'];

// POSIX-only: the stand-in npm is a script on `PATH`, which Windows does not run.
it.skipIf(!posix)('writes a release version and locks from its packed packages, as npm will serve them', () => {
  const run = releaseOf(PACKED);
  expect(run.status, run.said).toBe(0);
  expect(run.said).toBe('the ahpd part is 0.16.0-rc.1\n');
  const parts = JSON.parse(readFileSync(run.file, 'utf8')) as { id: string; version: string }[];
  expect(parts.map((one) => [one.id, one.version])).toEqual([['goose', '1.53.0'], ['ahpd', '0.16.0-rc.1']]);
  const sum = (name: string): string => `sha512-${createHash('sha512').update(`the bytes of ${name}`).digest('base64')}`;
  const pinned = { '@ahpd/sdk': '0.16.0-rc.1', '@ahpd/server': '0.16.0-rc.1' };
  expect(run.read('ahpd/package.json')).toEqual({ name: 'ahpd-part-ahpd', private: true, dependencies: pinned });
  expect(run.read('ahpd/package-lock.json')).toMatchObject({
    packages: {
      '': { dependencies: pinned },
      'node_modules/@ahpd/server': { version: '0.16.0-rc.1', resolved: 'https://registry.npmjs.org/@ahpd/server/-/server-0.16.0-rc.1.tgz', integrity: sum('ahpd-server-0.16.0-rc.1.tgz') },
      'node_modules/ws': { resolved: 'https://registry.npmjs.org/ws/-/ws-8.18.0.tgz', integrity: 'sha512-ws' },
    },
  });
  expect(run.read('ahpd/plugins/package-lock.json')).toMatchObject({
    packages: { 'node_modules/@ahpd/agent-cofold': { resolved: 'https://registry.npmjs.org/@ahpd/agent-cofold/-/agent-cofold-0.16.0-rc.1.tgz', integrity: sum('ahpd-agent-cofold-0.16.0-rc.1.tgz') } },
  });
});

// POSIX-only, as the case above.
it.skipIf(!posix)('refuses a release whose packages are missing, differ in version or are not what npm locked, and writes nothing', () => {
  const missing = releaseOf(PACKED.slice(1));
  expect(missing.said).toBe('not released: packed holds no tarball of @ahpd/sdk\n');
  const mixed = releaseOf([...PACKED.slice(1), 'ahpd-sdk-0.15.0.tgz']);
  expect(mixed.said).toBe('not released: packed holds packages of more than one version: 0.15.0, 0.16.0-rc.1\n');
  const wrong = releaseOf(PACKED, { NPM_WRONG: 'sha512-other' });
  expect(wrong.said).toMatch(/^not released: the lock of ahpd does not hold .*ahpd-sdk-0\.16\.0-rc\.1\.tgz\n$/);
  for (const run of [missing, mixed, wrong]) {
    expect(run.status).toBe(1);
    expect(run.untouched()).toBe(true);
  }
});

it('writes the moves a registry entry that is one version does make', () => {
  const at = bump([GOOSE], [entryOf('goose', '1.54.0')]);

  expect(at.said).toContain('bumped goose 1.53.0 -> 1.54.0, 2 archives');
  const parts = readParts(at.file);
  expect(parts[0]?.version).toBe('1.54.0');
  expect(parts[0]?.archives?.['linux-arm64']?.sha256).toBe('ab'.repeat(32));
  // The path of each command in the download is the entry's own, and stays.
  expect(parts[0]?.paths).toEqual({ goose: 'goose' });
});

/** The ahpd part at a version, as the parts file writes it. */
const ahpdAt = (version: string): Record<string, unknown> =>
  ({ id: 'ahpd', name: 'ahpd', kind: 'ahpd', version, requires: ['node'], plugins: ['@ahpd/agent-cofold'], bin: ['ahpd'] });

/**
 * An npm on `PATH` that answers `view <name> dist-tags --json` with `NPM_TAGS`
 * and otherwise writes a lock where it ran, as the stand-in above does.
 */
const NPM_WITH_TAGS = `#!/bin/sh
if [ "$1" = view ]; then printf '%s\\n' "$NPM_TAGS"; exit 0; fi
echo "$(pwd) $*" >> "$NPM_LOG"
echo '{ "lockfileVersion": 3 }' > package-lock.json
`;

/** One run of the script over the ahpd part at `held`, with npm serving `tags` of `@ahpd/server`. */
const bumpAhpd = (held: string, tags: unknown) => {
  const at = mkdtempSync(join(tmpdir(), 'ahpd-bump-'));
  loose.push(at);
  for (const dir of ['scripts', 'packages/computer/images', 'bin']) mkdirSync(join(at, dir), { recursive: true });
  writeFileSync(join(at, 'scripts/parts-bump.mjs'), readFileSync(SCRIPT));
  writeFileSync(join(at, 'bin/npm'), NPM_WITH_TAGS, { mode: 0o755 });
  const file = join(at, 'packages/computer/images/versions.json');
  writeFileSync(file, `${JSON.stringify([ahpdAt(held)], null, 2)}\n`);
  const registry = join(at, 'registry.json');
  writeFileSync(registry, JSON.stringify({ agents: [] }));
  const run = spawnSync(process.execPath, [join(at, 'scripts/parts-bump.mjs'), '--registry', registry], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${join(at, 'bin')}:${process.env.PATH ?? ''}`, NPM_LOG: join(at, 'npm.log'), NPM_TAGS: JSON.stringify(tags) },
  });
  return {
    said: `${run.stdout ?? ''}${run.stderr ?? ''}`,
    status: run.status,
    version: (JSON.parse(readFileSync(file, 'utf8')) as { version?: string }[])[0]?.version,
    manifest: (): unknown => JSON.parse(readFileSync(join(at, 'packages/computer/images/parts/ahpd/package.json'), 'utf8')),
  };
};

// POSIX-only: the stand-in npm is a shell script on `PATH`, which Windows does not run.
it.skipIf(!posix)('moves the ahpd part to a newer release candidate on next, as npm 12 answers its tags', () => {
  const run = bumpAhpd('0.15.0-rc.1', [{ latest: '0.14.0', next: '0.15.0-rc.2' }]);
  expect(run.status, run.said).toBe(0);
  expect(run.said).toContain('bumped ahpd 0.15.0-rc.1 -> 0.15.0-rc.2');
  expect(run.version).toBe('0.15.0-rc.2');
  // The part is installed from its lock, which pins both packages at the new version.
  expect(run.manifest()).toEqual({ name: 'ahpd-part-ahpd', private: true, dependencies: { '@ahpd/sdk': '0.15.0-rc.2', '@ahpd/server': '0.15.0-rc.2' } });
});

// POSIX-only: the stand-in npm is a shell script on `PATH`, which Windows does not run.
it.skipIf(!posix)('moves the ahpd part to the release that follows its candidates, as earlier npm answers its tags', () => {
  const run = bumpAhpd('0.15.0-rc.2', { latest: '0.15.0', next: '0.15.0-rc.2' });
  expect(run.status, run.said).toBe(0);
  expect(run.said).toContain('bumped ahpd 0.15.0-rc.2 -> 0.15.0');
  expect(run.version).toBe('0.15.0');
});

// POSIX-only: the stand-in npm is a shell script on `PATH`, which Windows does not run.
it.skipIf(!posix)('leaves the ahpd part when npm serves nothing newer, and names both versions', () => {
  const run = bumpAhpd('0.15.0', { latest: '0.15.0', next: '0.15.0-rc.2' });
  expect(run.said).toContain('skipped ahpd: npm has 0.15.0, which is not newer than 0.15.0');
  expect(run.version).toBe('0.15.0');
});

// POSIX-only: the stand-in npm is a shell script on `PATH`, which Windows does not run.
it.skipIf(!posix)('leaves the ahpd part when npm names no version it can read', () => {
  const run = bumpAhpd('0.15.0-rc.1', { latest: 'not a version' });
  expect(run.said).toContain('skipped ahpd: npm names no latest or next version of @ahpd/server');
  expect(run.version).toBe('0.15.0-rc.1');
});
