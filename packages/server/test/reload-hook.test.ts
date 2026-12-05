import { clearFolder } from '../../../tools/holders.ts';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reloadHook } from '../src/reloadhook.js';

/*
 * vitest resolves a plugin's imports itself and never calls a Node resolve
 * hook, so the hook's own rule is checked here with a stand-in for the next
 * resolver, and a reimport is checked end to end in a `node` of its own.
 */

const REPO = join(import.meta.dirname, '../../..');

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'ahpd-reload-hook-')); });
afterEach(() => { clearFolder(home); });

/** What the hook answers for a specifier the next resolver resolves to `target`. */
const resolved = (specifier: string, parentURL: string | undefined, target: string): string =>
  reloadHook(specifier, { conditions: [], importAttributes: {}, parentURL }, () => ({ url: target, shortCircuit: true })).url;

describe('reloadHook', () => {
  it('leaves an import from a module imported the first time as it is', () => {
    expect(resolved('./plugin.js', 'file:///p/index.js', 'file:///p/plugin.js')).toBe('file:///p/plugin.js');
  });

  it('gives a reimported module\'s relative import its count, and keeps the target\'s own query', () => {
    expect(resolved('./plugin.js', 'file:///p/index.js?reload=2', 'file:///p/plugin.js')).toBe('file:///p/plugin.js?reload=2');
    expect(resolved('./data.js', 'file:///p/index.js?reload=2', 'file:///p/data.js?raw=1')).toBe('file:///p/data.js?raw=1&reload=2');
  });

  it('leaves a bare specifier and anything under node_modules with the one copy every plugin shares', () => {
    expect(resolved('dep', 'file:///p/index.js?reload=2', 'file:///p/node_modules/dep/index.js')).toBe('file:///p/node_modules/dep/index.js');
    expect(resolved('./inner.js', 'file:///p/node_modules/dep/index.js?reload=2', 'file:///p/node_modules/dep/inner.js')).toBe('file:///p/node_modules/dep/inner.js');
  });

  it('leaves a target that is not a file alone', () => {
    expect(resolved('./x.js', 'file:///p/index.js?reload=2', 'node:fs')).toBe('node:fs');
  });
});

/**
 * A TypeScript plugin of two files, as every plugin of this repository is: an
 * `index.ts` that re-exports `./plugin.js`, whose `said` is the word given.
 */
const twoFilePlugin = (said: string): string => {
  const folder = join(home, 'two-file');
  mkdirSync(folder, { recursive: true });
  // ES modules, as a plugin package says, so Node reads them with no warning.
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ type: 'module' }));
  writeFileSync(join(folder, 'plugin.json'), JSON.stringify({ id: 'two-file', main: './index.ts' }));
  writeFileSync(join(folder, 'index.ts'), 'export { apply, name, said } from \'./plugin.js\';\n');
  writeFileSync(join(folder, 'plugin.ts'), `export const name = 'two-file';\nexport const said: string = ${JSON.stringify(said)};\nexport function apply(): void {}\n`);
  return join(folder, 'index.ts');
};

it('runs a two-file TypeScript plugin\'s new code when it is imported again, as `npm run dev` runs it', () => {
  const entry = twoFilePlugin('first');
  const script = join(home, 'reimport.mjs');
  writeFileSync(script, `
import { writeFileSync } from 'node:fs';
const { namePlugin, resolvePlugin } = await import(${JSON.stringify(pathToFileURL(join(REPO, 'packages/server/src/plugins.ts')).href)});
const { sdkVersion } = await import(${JSON.stringify(pathToFileURL(join(REPO, 'packages/sdk/src/version.ts')).href)});
const resolved = resolvePlugin(${JSON.stringify(entry)}, { configDir: ${JSON.stringify(home)}, cwd: ${JSON.stringify(home)} });
const word = (named) => named.module?.said ?? named.failed ?? named.refused;
const first = word(await namePlugin(resolved, sdkVersion(), 0));
writeFileSync(${JSON.stringify(join(home, 'two-file', 'plugin.ts'))}, "export const name = 'two-file';\\nexport const said: string = 'second';\\nexport function apply(): void {}\\n");
const again = word(await namePlugin(resolved, sdkVersion(), 1));
console.log(JSON.stringify({ first, again }));
`);
  // `--import` takes a URL: a Windows path is read as one with the scheme `c:`.
  const ran = spawnSync(process.execPath, ['--conditions', 'development', '--import', pathToFileURL(join(REPO, 'scripts/dev.mjs')).href, script], { cwd: REPO, encoding: 'utf8' });
  // stderr may hold a Node warning, such as type stripping's on Node 22; it is shown when the answer is wrong.
  const last = ran.stdout.trim().split('\n').at(-1) ?? '';
  expect(last, ran.stderr).not.toBe('');
  expect(JSON.parse(last), ran.stderr).toEqual({ first: 'first', again: 'second' });
});

/**
 * A runtime that answers `node:module` without `registerHooks` — Bun does —
 * cannot carry a reimport's count to a plugin's own files. The refusal belongs
 * to that plugin alone: the module the daemon already holds keeps serving, and
 * nothing else in the same call fails. Checked in a `bun` of its own, because
 * Node always has the hook.
 */
const bunAvailable = spawnSync('bun', ['--version'], { encoding: 'utf8' }).status === 0;
it.skipIf(!bunAvailable)('names the reimport refusal on a runtime without module.registerHooks and keeps the old module serving (needs bun on PATH)', () => {
  const entry = twoFilePlugin('first');
  const script = join(home, 'reimport-bun.mjs');
  writeFileSync(script, `
import { writeFileSync } from 'node:fs';
const { namePlugin, resolvePlugin } = await import(${JSON.stringify(pathToFileURL(join(REPO, 'packages/server/src/plugins.ts')).href)});
const { sdkVersion } = await import(${JSON.stringify(pathToFileURL(join(REPO, 'packages/sdk/src/version.ts')).href)});
const resolved = resolvePlugin(${JSON.stringify(entry)}, { configDir: ${JSON.stringify(home)}, cwd: ${JSON.stringify(home)} });
const word = (named) => named.module?.said ?? named.failed ?? named.refused;
const first = await namePlugin(resolved, sdkVersion(), 0);
writeFileSync(${JSON.stringify(join(home, 'two-file', 'plugin.ts'))}, "export const name = 'two-file';\\nexport const said: string = 'second';\\nexport function apply(): void {}\\n");
const again = await namePlugin(resolved, sdkVersion(), 1);
console.log(JSON.stringify({ first: word(first), again: word(again), stillServes: first.module?.said ?? null }));
`);
  const ran = spawnSync('bun', [script], { cwd: REPO, encoding: 'utf8' });
  const last = ran.stdout.trim().split('\n').at(-1) ?? '';
  expect(last, ran.stderr).not.toBe('');
  expect(JSON.parse(last), ran.stderr).toEqual({ first: 'first', again: expect.stringContaining('registerHooks'), stillServes: 'first' });
});
