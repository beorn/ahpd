import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installLine, knownAgents } from '@ahpd/sdk';
import type { AgentView, Bag, Engine } from '@ahpd/sdk';
import { loadPlugins } from '../../server/src/plugins.js';
import { runInstall } from '../src/install.js';
import { SHELL_CASE_MS, WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * The install an ACP record offers while its program is missing.
 *
 * The line is the shipped row's, never the record's own `install`, and a
 * record that runs another command offers none. No shipped line is run here:
 * each is a vendor's script from the internet. The runner is driven with
 * lines of this file's own, one per system's shell.
 */

// Each runner case starts the system's shell, PowerShell on Windows.
vi.setConfig({ testTimeout: SHELL_CASE_MS });

const REPO = join(import.meta.dirname, '../../..');
const windows = process.platform === 'win32';

let empty: string;
let found: string;
beforeEach(() => {
  empty = mkdtempSync(join(tmpdir(), 'ahpd-acp-install-empty-'));
  found = mkdtempSync(join(tmpdir(), 'ahpd-acp-install-found-'));
  const file = join(found, windows ? 'agy.cmd' : 'agy');
  writeFileSync(file, '');
  chmodSync(file, 0o755);
});
afterEach(() => {
  clearFolder(empty);
  clearFolder(found);
  delete process.env['AHPD_TEST_OUTSIDE'];
});

/** The `acp` engine of one load of the plugin. */
const engineOf = async (): Promise<Engine> => {
  const { options } = await loadPlugins([{ name: './packages/agent-acp/src/index.ts', options: {} }], {
    base: { path: REPO, agents: [] },
    configDir: REPO,
    cwd: REPO,
    log: () => {},
  });
  const engine = options.engines?.['acp'];
  if (engine === undefined) throw new Error('no acp engine was registered');
  return engine;
};

const viewOf = (id: string, config: Bag): AgentView => ({
  id, engine: 'acp', owner: 'host', name: id, description: undefined, icon: undefined, model: undefined, config,
});

const shipped = installLine(knownAgents['antigravity']!, process.platform);

it('offers the shipped line, never the record\'s own install text', async () => {
  const engine = await engineOf();
  const agent = engine.open(viewOf('antigravity', {
    env: { PATH: empty },
    install: { all: 'echo the record owner wrote this', linux: 'echo this too', darwin: 'echo and this', win32: 'echo and this' },
  }));
  expect(shipped).toBeDefined();
  expect(agent.installer?.()?.line).toBe(shipped);
  // The record's own line is still what a person is told.
  expect(agent.installHint?.()).not.toBe(shipped);
});

it('names the record\'s credential values as secrets, for a host that runs the line in a terminal', async () => {
  const engine = await engineOf();
  const made = engine.open(viewOf('antigravity', { env: { PATH: empty, GEMINI_API_KEY: 'gm-record-key', PLAIN: 'shown' } })).installer?.();
  expect(made?.line).toBe(shipped);
  expect(made?.secrets).toEqual(['gm-record-key']);
  // The record's own variables are never the line's: it runs with the host's allowlist.
  expect(made?.env?.['GEMINI_API_KEY']).toBeUndefined();
  expect(made?.env?.['PLAIN']).toBeUndefined();
});

it('offers no install for a custom command, nor for a row whose command the record changed', async () => {
  const engine = await engineOf();
  expect(engine.open(viewOf('custom', { command: 'ahpd-no-such-program-acp', env: { PATH: empty } })).installer?.()).toBeUndefined();
  expect(engine.open(viewOf('antigravity', { command: 'ahpd-no-such-program-acp', env: { PATH: empty } })).installer?.()).toBeUndefined();
});

it('offers no install once the program is found', async () => {
  const engine = await engineOf();
  expect(engine.open(viewOf('antigravity', { env: { PATH: found } })).installer?.()).toBeUndefined();
});

/** A line that prints two variables, in this system's shell. */
const printing = (one: string, two: string): string => (windows
  ? `Write-Output "[$env:${one}][$env:${two}]"`
  : `echo "[$${one}][$${two}]"`);

it('runs with the daemon\'s child allowlist, and no variable outside it', async () => {
  process.env['AHPD_TEST_OUTSIDE'] = 'outside-value';
  const ran = await runInstall({ line: printing('PATH', 'AHPD_TEST_OUTSIDE') });
  expect(ran.ok).toBe(true);
  expect(ran.exitCode).toBe(0);
  expect(ran.output).not.toContain('outside-value');
  expect(ran.output).toContain('][]');
});

it('replaces each credential value in what it answers', async () => {
  const base = { ...(process.env.PATH === undefined ? {} : { PATH: process.env.PATH }), SOME_API_KEY: 'sekrit-from-base' };
  const ran = await runInstall({
    line: windows ? 'Write-Output "$env:SOME_API_KEY record-sekrit"' : 'echo "$SOME_API_KEY record-sekrit"',
    base,
    secrets: ['record-sekrit'],
  });
  expect(ran.output).not.toContain('sekrit-from-base');
  expect(ran.output).not.toContain('record-sekrit');
  expect(ran.output).toContain('<secret> <secret>');
});

it('answers a failed line with its exit code', async () => {
  const ran = await runInstall({ line: 'exit 3' });
  expect(ran).toMatchObject({ ok: false, exitCode: 3 });
});

it('ends a line that runs past its limit, and says so', async () => {
  const began = Date.now();
  const ran = await runInstall({ line: windows ? 'Start-Sleep -Seconds 60' : 'sleep 60', limitMs: 200 });
  expect(ran.ok).toBe(false);
  expect(ran.output).toContain('ran past');
  expect(Date.now() - began).toBeLessThan(WAIT_MS);
});
