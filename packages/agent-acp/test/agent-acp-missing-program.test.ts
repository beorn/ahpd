import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { installLine, knownAgents } from '@ahpd/sdk';
import type { AgentView, Bag, Engine } from '@ahpd/sdk';
import { loadPlugins } from '../../server/src/plugins.js';
import { acpAgent } from '../src/index.js';
import { clearFolder } from '../../../tools/holders.ts';

/* What an ACP agent says of its program: the name it cannot find, or nothing. */

const windows = process.platform === 'win32';
const file = windows ? 'tool-acp.cmd' : 'tool-acp';
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-missing-'));
  writeFileSync(join(dir, file), '');
  chmodSync(join(dir, file), 0o755);
});
afterEach(() => { clearFolder(dir); });

const asked = (command: string, env?: Record<string, string>): string | undefined =>
  acpAgent({ command, ...(env === undefined ? {} : { env }) }).missingProgram?.();

it('names a command that is not on the PATH', () => {
  expect(asked('ahpd-no-such-program-acp')).toBe('ahpd-no-such-program-acp');
});

it('finds a command on the PATH its record sets, and not on another', () => {
  expect(asked('tool-acp', { PATH: dir })).toBeUndefined();
  expect(asked('tool-acp', { PATH: join(dir, 'none') })).toBe('tool-acp');
});

it('reads an absolute command as the file it names', () => {
  expect(asked(join(dir, file))).toBeUndefined();
  expect(asked(join(dir, 'none'))).toBe(join(dir, 'none'));
});

it('says nothing of a relative command, which is read against a session\'s folder', () => {
  expect(asked('./none/tool-acp')).toBeUndefined();
});

it('says its program is missing though it declares what a machine needs', () => {
  expect(acpAgent({ command: 'ahpd-no-such-program-acp', machine: { part: 'amp' } as never }).missingProgram?.()).toBe('ahpd-no-such-program-acp');
});

/*
 * The same answers from a record of the `acp` engine, as the agents channel
 * reads them on each row: the program and the hint read from the record as it
 * is now, so an edit is checked without a restart.
 */

const REPO = join(import.meta.dirname, '../../..');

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

/** One host record, its config read at each call. */
const viewOf = (id: string, held: () => Bag): AgentView => ({
  id, engine: 'acp', owner: 'host', name: id, description: undefined, icon: undefined, model: undefined,
  get config() { return held(); },
});

const shippedLine = (id: string): string | undefined => {
  const known = knownAgents[id];
  return known === undefined ? undefined : installLine(known, process.platform) ?? known.page;
};

it('hints the record\'s own line, then its page, then its shipped row\'s', async () => {
  const engine = await engineOf();
  const hintOf = (id: string, config: Bag): string | undefined => engine.open(viewOf(id, () => config)).installHint?.();

  expect(hintOf('antigravity', { install: { all: 'echo own line' } })).toBe('echo own line');
  expect(hintOf('antigravity', { page: 'https://example.test/install' })).toBe('https://example.test/install');
  expect(hintOf('antigravity', {})).toBe(shippedLine('antigravity'));
  expect(shippedLine('antigravity')).toBeDefined();
});

it('hints nothing for a command no shipped row runs', async () => {
  const engine = await engineOf();
  expect(engine.open(viewOf('custom', () => ({ command: 'ahpd-no-such-program-acp' }))).installHint?.()).toBeUndefined();
  // The row's line installs the row's command, not one the record put in its place.
  expect(engine.open(viewOf('antigravity', () => ({ command: 'ahpd-no-such-program-acp' }))).installHint?.()).toBeUndefined();
});

it('names a missing program of a record whose row has a machine block', async () => {
  const engine = await engineOf();
  const agent = engine.open(viewOf('codex', () => ({ command: 'ahpd-no-such-program-acp' })));
  expect(agent.missingProgram?.()).toBe('ahpd-no-such-program-acp');
});

it('reads an edit of the command at the next ask', async () => {
  const engine = await engineOf();
  let config: Bag = { command: 'ahpd-no-such-program-acp', env: { PATH: dir } };
  const agent = engine.open(viewOf('custom', () => config));
  expect(agent.missingProgram?.()).toBe('ahpd-no-such-program-acp');

  config = { command: 'tool-acp', env: { PATH: dir } };
  expect(agent.missingProgram?.()).toBeUndefined();
});
