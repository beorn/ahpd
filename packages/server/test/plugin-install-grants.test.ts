/*
 * A served install or update gives a plugin only the grants its caller holds.
 *
 * `plugin:install` is the right to run a plugin's code, not to hand that code
 * every grant its manifest asks for. A request that says `grant: true` writes a
 * grant only when the caller holds it; otherwise it answers 403, names the
 * grants, and writes none. The install itself stands: the package stays and the
 * entry is enabled, with no grants.
 *
 * npm is a fake here, so no case needs a registry, a network or a package, and
 * the configuration is a temporary directory rather than this machine's.
 */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Runner } from '../src/install.js';
import { updatePlugins } from '../src/install.js';
import { ROOT } from '../src/commands/authorize.js';
import type { Options } from '../src/commands/options.js';
import { cliRegistry } from '../src/commands/registry.js';
import { servedRegistry } from '../src/commands/served.js';
import { clearFolder } from '../../../tools/holders.ts';

/** The npm every served command in this file runs, swapped per case. */
const npm = vi.hoisted(() => ({ runner: undefined as Runner | undefined }));

vi.mock('../src/install.js', async (original) => {
  const actual = await original<typeof import('../src/install.js')>();
  return {
    ...actual,
    run: ((program, argv) => {
      if (npm.runner === undefined) throw new Error('no fake npm for this case');
      return npm.runner(program, argv);
    }) satisfies Runner,
  };
});

/** The plugin every case installs or moves. */
const PLUGIN = '@x/plugin';

let home: string;
let configDir: string;
let configFile: string;
const held = { xdg: process.env.XDG_CONFIG_HOME, root: process.env.AHPD_PLUGIN_ROOT, sdk: process.env.AHPD_SDK_FOLDER };
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-install-grants-'));
  process.env.XDG_CONFIG_HOME = home;
  delete process.env.AHPD_PLUGIN_ROOT;
  delete process.env.AHPD_SDK_FOLDER;
  configDir = join(home, 'ahpd');
  configFile = join(configDir, 'config.json');
  mkdirSync(configDir, { recursive: true });
  writeFileSync(configFile, '{}\n');
  // Nothing here asks a registry: a call that did would be a case gone wrong.
  vi.stubGlobal('fetch', () => Promise.reject(new Error('no network in this suite')));
});
afterEach(() => {
  npm.runner = undefined;
  vi.unstubAllGlobals();
  for (const [name, value] of [['XDG_CONFIG_HOME', held.xdg], ['AHPD_PLUGIN_ROOT', held.root], ['AHPD_SDK_FOLDER', held.sdk]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  clearFolder(home);
});

/** Write one package into the plugin root, as npm leaves it. */
const land = (version: string, grants: string[]): void => {
  mkdirSync(join(configDir, 'node_modules', PLUGIN), { recursive: true });
  writeFileSync(join(configDir, 'node_modules', PLUGIN, 'package.json'), JSON.stringify({
    name: PLUGIN, version, ahpd: { entry: './index.js', grants },
  }));
};

/** Name the plugin in the plugin root's dependencies, as npm writes it. */
const depend = (spec: string): void => {
  writeFileSync(join(configDir, 'package.json'), JSON.stringify({ dependencies: { [PLUGIN]: spec } }));
};

/**
 * An npm whose install lands the plugin at `version`, asking for `grants`.
 *
 * An install names its source after `--` and is written into the root's
 * dependencies as a path; an update names `<package>@<version>` last.
 */
const fakeNpm = (version: string, grants: string[]): Runner => async (_program, argv) => {
  if (argv[0] === 'install') {
    land(version, grants);
    if (argv.includes('--')) depend('file:x-plugin');
  }
  return { code: 0, stdout: '', stderr: '' };
};

/** A caller holding exactly the grants named. */
const caller = (grants: string[]) => ({ id: 'sam', roles: ['holder'], can: (grant: string) => grants.includes(grant) });

/** The plugin's entry in the configuration, as the file holds it. */
const entry = (): unknown => {
  const plugins = (JSON.parse(readFileSync(configFile, 'utf8')) as { plugins?: unknown[] }).plugins ?? [];
  return plugins.find((one) => one === PLUGIN || (one as { source?: string }).source === PLUGIN);
};

/** One served plugin command, answered as a status: 200, or the status it was refused with. */
const serve = async (id: string, input: Record<string, unknown>, actor: unknown): Promise<{ status: number; message?: string }> => {
  const served = servedRegistry({
    options: {} as Options,
    configFile,
    running: () => ({ pid: process.pid, url: 'ws://127.0.0.1:9350', host: '127.0.0.1', port: 9350, paths: [], startedAt: '' }),
    turning: () => [],
    restart: () => ({ restartDelayMs: 0 }),
    apply: async () => ({ restart: false, changed: true }),
  });
  const command = served.find(id);
  expect(command, id).toBeDefined();
  return cliRegistry().execute(command!, { surface: 'remote', input, globals: { quiet: true }, request: { actor } })
    .then(() => ({ status: 200 }), (error: { status?: number; message?: string }) => ({
      status: error.status ?? 500,
      ...(error.message === undefined ? {} : { message: error.message }),
    }));
};

it('refuses a served install whose caller does not hold a grant it would give, and keeps the install', async () => {
  npm.runner = fakeNpm('0.1.0', ['terminal:write']);
  const answer = await serve('plugin.install', { name: ['./x-plugin'], grant: true }, caller(['plugin:install']));
  expect(answer.status).toBe(403);
  expect(answer.message).toContain(`terminal:write for ${PLUGIN}`);
  // The package is installed and named, and its entry holds nothing.
  expect(entry()).toBe(PLUGIN);
});

it('writes the grant a served install gives when the caller holds it', async () => {
  npm.runner = fakeNpm('0.1.0', ['terminal:write']);
  const answer = await serve('plugin.install', { name: ['./x-plugin'], grant: true }, caller(['plugin:install', 'terminal:write']));
  expect(answer.status).toBe(200);
  expect(entry()).toEqual({ source: PLUGIN, grants: ['terminal:write'] });
});

it('writes every grant for the deployment token, which holds them all', async () => {
  npm.runner = fakeNpm('0.1.0', ['terminal:write']);
  const answer = await serve('plugin.install', { name: ['./x-plugin'], grant: true }, ROOT);
  expect(answer.status).toBe(200);
  expect(entry()).toEqual({ source: PLUGIN, grants: ['terminal:write'] });
});

it('refuses a person a served update, so no grant is written by one', async () => {
  // An update is the deployment token's alone over HTTP, whatever the person holds.
  land('0.1.0', []);
  depend('^0.1.0');
  writeFileSync(configFile, JSON.stringify({ plugins: [PLUGIN] }));
  npm.runner = fakeNpm('0.2.0', ['terminal:write']);
  const answer = await serve('plugin.update', { name: [`${PLUGIN}@0.2.0`], grant: true }, caller(['config:write', 'terminal:write']));
  expect(answer.status).toBe(403);
  expect(entry()).toBe(PLUGIN);
});

it('writes the grant a served update gives for the deployment token', async () => {
  land('0.1.0', []);
  depend('^0.1.0');
  writeFileSync(configFile, JSON.stringify({ plugins: [PLUGIN] }));
  npm.runner = fakeNpm('0.2.0', ['terminal:write']);
  const answer = await serve('plugin.update', { name: [`${PLUGIN}@0.2.0`], grant: true }, ROOT);
  expect(answer.status).toBe(200);
  expect(entry()).toEqual({ source: PLUGIN, grants: ['terminal:write'] });
});

it('refuses an update the grant its caller does not hold, and writes it when the caller holds it', async () => {
  const update = async (holds: string[]) => {
    land('0.1.0', []);
    depend('^0.1.0');
    writeFileSync(configFile, JSON.stringify({ plugins: [PLUGIN] }));
    return updatePlugins([`${PLUGIN}@0.2.0`], {
      configDir, configFile, sdk: '0.8.0', run: fakeNpm('0.2.0', ['terminal:write']), say: () => {},
      fetch: () => Promise.reject(new Error('no network in this suite')),
      grant: true, mayGrant: (grant) => holds.includes(grant),
    });
  };
  await expect(update([])).rejects.toMatchObject({ status: 403, message: expect.stringContaining(`terminal:write for ${PLUGIN}`) });
  expect(entry()).toBe(PLUGIN);
  await update(['terminal:write']);
  expect(entry()).toEqual({ source: PLUGIN, grants: ['terminal:write'] });
});
