/*
 * `plugin-failures.json`: what a load skipped, kept beside `daemon.json`.
 *
 * The cases run the real loader over the real fixtures, because the line the
 * record keeps is the one the loader made and masked: a throw that quotes a
 * credential must reach the file already without it. The file is read back, so
 * the shape and the mode are the ones a reader gets, not the ones a writer
 * meant.
 */
import { posix } from '../../../tools/posix.ts';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { PluginSpec } from '@ahpd/sdk';
import { echo } from '../../../examples/echo/agent.js';
import { SET } from '../src/commands/config.js';
import { PLUGIN_FAILURES_FILE, pluginFailuresOf, pluginFailuresPath, readPluginFailures, writePluginFailures } from '../src/pluginfailures.js';
import { loadPlugins } from '../src/plugins.js';
import { clearFolder } from '../../../tools/holders.ts';

const here = import.meta.dirname;
const fixtures = join(here, 'fixtures');
/** The plugin whose `apply` throws, quoting its write-only and secret options. */
const THROWS = './fixtures/plugin-throws-secret/index.ts';

let home: string;
let directory: string;
let had: string | undefined;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-plugin-failures-'));
  // The daemon's own configuration directory, so `configDir()` reads this
  // case's home and not the one of whoever runs the suite.
  had = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = home;
  directory = join(home, 'ahpd');
  mkdirSync(directory, { recursive: true });
});
afterEach(() => {
  if (had === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = had;
  clearFolder(home);
});

/** Load the specs as a start does, with the fixtures' own manifests. */
const load = (specs: PluginSpec[]) => loadPlugins(specs, {
  base: { path: home, agents: [echo({ path: home })] },
  configDir: fixtures,
  cwd: here,
  log: () => {},
});

it('writes one entry for a plugin that did not load, with its masked line, at 0600', async () => {
  const { alerts, loaded } = await load([{
    name: THROWS,
    options: { apiKey: 'sk-live-3', token: 'tk-live-4', region: 'eu' },
  }]);
  expect(loaded).toEqual([]);

  const at = new Date('2026-12-02T01:42:00.000Z');
  expect(writePluginFailures(directory, alerts, loaded.map((one) => one.name), at)).toBeUndefined();

  const file = pluginFailuresPath();
  expect(file).toBe(join(home, 'ahpd', PLUGIN_FAILURES_FILE));
  // Windows keeps no POSIX mode bits: a file there reads 0666 whatever was asked.
  if (posix) expect(statSync(file).mode & 0o777).toBe(0o600);
  const record = readPluginFailures();
  expect(record?.at).toBe(at.toISOString());
  expect(record?.failures).toHaveLength(1);
  expect(record?.failures[0]?.plugin).toBe('throws-secret');
  expect(record?.failures[0]?.line).toContain('the secret fixture threw');
  expect(record?.failures[0]?.line).toContain('in eu');
  expect(record?.failures[0]?.line).toContain(SET);

  // The line was masked where it was made, so the file holds the masked text.
  const text = readFileSync(file, 'utf8');
  expect(text).not.toContain('sk-live-3');
  expect(text).not.toContain('tk-live-4');
});

it('removes the record when the next load skips no plugin', () => {
  writePluginFailures(directory, { broken: [{ level: 'error', text: 'plugin broken failed: no port' }] }, []);
  expect(existsSync(pluginFailuresPath())).toBe(true);

  expect(writePluginFailures(directory, { broken: [{ level: 'warning', text: 'a warning' }] }, ['broken'])).toBeUndefined();
  expect(existsSync(pluginFailuresPath())).toBe(false);
  expect(readPluginFailures()).toBeUndefined();
});

it('keeps a plugin that loaded out of the record, even when its row holds an error', () => {
  const failures = pluginFailuresOf({
    loaded: [{ level: 'error', text: 'a watcher failed after the load' }],
    broken: [
      { level: 'warning', text: 'one item was skipped' },
      { level: 'error', text: 'plugin broken failed: no port' },
    ],
    'also-broken': [{ level: 'error', text: 'plugin also-broken failed: no name' }],
  }, ['loaded']);

  // The last error is the line that says why, and the ids are sorted.
  expect(failures).toEqual([
    { plugin: 'also-broken', line: 'plugin also-broken failed: no name' },
    { plugin: 'broken', line: 'plugin broken failed: no port' },
  ]);
});

it('removes credentials when persisting new failures and reading older records', () => {
  const at = new Date('2026-12-02T01:42:00.000Z');
  const line = 'the proxy refused token=fixture-test-token and Authorization: Bearer fixture-test-value';
  const failure = { plugin: 'broken', line };
  const expected = { ...failure, line: 'the proxy refused token=<redacted> and Authorization: Bearer <redacted>' };

  expect(writePluginFailures(directory, { broken: [{ level: 'error', text: line }] }, [], at)).toBeUndefined();
  const file = pluginFailuresPath();
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ at: at.toISOString(), failures: [expected] });

  writeFileSync(file, JSON.stringify({ at: at.toISOString(), failures: [failure] }));
  expect(readPluginFailures()).toEqual({ at: at.toISOString(), failures: [expected] });
});

it('reads a file that is not a record as an error with a reason', () => {
  const file = pluginFailuresPath();

  writeFileSync(file, '{ not json');
  expect(() => readPluginFailures()).toThrow(`${file} is not a plugin failure record`);

  writeFileSync(file, JSON.stringify({ at: '2026-12-02T01:42:00.000Z', failures: [{ plugin: 'broken' }] }));
  expect(() => readPluginFailures()).toThrow(`${file} holds a failure that is not a plugin and a line`);

  writeFileSync(file, JSON.stringify({ failures: [] }));
  expect(() => readPluginFailures()).toThrow(`${file} is not a plugin failure record`);
});
