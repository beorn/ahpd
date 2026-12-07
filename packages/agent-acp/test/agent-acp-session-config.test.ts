import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import type { Bag, Session, Start } from '@ahpd/sdk';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { acpAgent } from '../src/index.js';
import type { AcpOptions } from '../src/types.js';

/*
 * #41590 (@cto dae43eef): a record's `sessionConfig` names ACP session config options by the id the server gives
 * them, and the session starts on those values through `session/set_config_option`. What the record declared is
 * held to: an option the server does not name, a value it does not offer, and a record model it does not offer each
 * fail the open naming what it does offer, as `authenticate` does. A client's own choice still only logs, as VS Code's
 * host does. Measured on agy 1.5.25 (#41547): a record model `gemini-4-neon-medium` ran on agy's default, because the
 * level is a separate `thought_level` option and the miss was only a log line.
 *
 * The fixture offers `model` (fast, thorough), `thinking` (off, deep) and a `telemetry` switch; `--no-models` names
 * no model at all.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

const made: string[] = [];
const started: Session[] = [];

afterEach(async () => {
  for (const session of started.splice(0)) await session.close();
  for (const path of made.splice(0)) await clearFolderSoon(path);
});

/**
 * A session opened the way the host opens one: the agent's own defaults under the start settings a client gave, with
 * every request the server heard logged and every line the bridge logged kept.
 */
async function opened(
  options: Partial<AcpOptions>,
  flags: string[] = [],
  settings: Record<string, unknown> = {},
): Promise<{ session: Session; requests: () => { method?: string; params?: Record<string, unknown> }[]; lines: string[] }> {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-session-config-'));
  made.push(dir);
  const log = join(dir, 'requests.jsonl');
  const lines: string[] = [];
  const agent = acpAgent({
    command: process.execPath,
    args: [FIXTURE, ...flags],
    env: { ACP_LOG: log },
    provider: 'acp',
    log: (line) => { lines.push(line); },
    ...options,
  });
  const actions: Bag[] = [];
  const opening: Start = {
    uri: 'ahp-session:/session-config',
    chatUri: 'ahp-chat:/session-config',
    settings: { ...agent.defaults(), ...settings },
    schema: () => ({ type: 'object', properties: {} }),
    emit: (_channel, action) => { actions.push(action); },
    clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
    trusted: () => true,
  };
  const session = await agent.create(opening);
  started.push(session);
  const requests = () => readFileSync(log, 'utf8').split('\n').filter((line) => line !== '')
    .map((line) => JSON.parse(line) as { method?: string; params?: Record<string, unknown> });
  return { session, requests, lines };
}

const configSets = (requests: () => { method?: string; params?: Record<string, unknown> }[]): unknown[][] =>
  requests().filter((one) => one.method === 'session/set_config_option').map((one) => [one.params?.configId, one.params?.value]);

it('starts the session on the record\'s sessionConfig, sent through session/set_config_option by option id', async () => {
  const { requests } = await opened({ sessionConfig: { thinking: 'deep', telemetry: true } });
  expect(configSets(requests)).toEqual(expect.arrayContaining([['thinking', 'deep'], ['telemetry', true]]));
});

it('refuses the open when the record names a value the server does not offer, naming the ones it does', async () => {
  await expect(opened({ sessionConfig: { thinking: 'max' } })).rejects.toThrow('acp offers thinking off, deep, not max');
});

it('refuses the open when the record names an option the server does not have, naming the ones it does', async () => {
  await expect(opened({ sessionConfig: { verbosity: 'loud' } }))
    .rejects.toThrow('acp offers no option verbosity (it offers model, thinking, telemetry)');
});

it('refuses the open when the record\'s model is not one the server offers', async () => {
  await expect(opened({ model: 'careful' })).rejects.toThrow('acp offers model fast, thorough, not careful');
});

it('refuses a record model against a server that names no models at all', async () => {
  await expect(opened({ model: 'fast' }, ['--no-models']))
    .rejects.toThrow('acp names no models, so it cannot hold the model its record names, fast');
});

it('says so when the record cannot be read for a session\'s defaults, and answers with the record as it was built', () => {
  const lines: string[] = [];
  const agent = acpAgent({
    command: 'node',
    provider: 'acp',
    sessionConfig: { thinking: 'deep' },
    log: (line) => { lines.push(line); },
    presetOf: () => { throw new Error('acp.sessionConfig is not an object of option ids'); },
  });
  expect(agent.defaults()).toEqual({ 'acp.thinking': 'deep' });
  expect(lines).toEqual([
    'acp: the record cannot be read (acp.sessionConfig is not an object of option ids), so a session starts on it as it was built; its next turn refuses it',
  ]);
});

it('refuses a sessionConfig key that is the model or the mode, naming the field to use instead', () => {
  expect(() => acpAgent({ command: 'node', sessionConfig: { model: 'fast' } }))
    .toThrow('sessionConfig.model: a record names its model in `model`, not in sessionConfig');
  expect(() => acpAgent({ command: 'node', sessionConfig: { mode: 'code' } }))
    .toThrow('sessionConfig.mode: the mode is the session\'s permissionMode setting, not a sessionConfig key');
});

it('keeps a client\'s own unoffered choice lenient: logged, and the session opens on the server\'s value', async () => {
  // Not the record's: a client asked for it, as VS Code's host lets a session run on another value.
  const { requests, lines } = await opened({}, [], { 'acp.thinking': 'max' });
  expect(configSets(requests)).toEqual([]);
  expect(lines).toContain('acp: the server does not offer acp.thinking "max", so the session runs with the server\'s own');
});

it('a client that moved a record-declared value before the open made its own choice, so it is not held to', async () => {
  const { requests } = await opened({ sessionConfig: { thinking: 'deep' } }, [], { 'acp.thinking': 'off' });
  // `off` is the server's own, so nothing is sent and nothing is refused.
  expect(configSets(requests)).toEqual([]);
});

it('names, once per open, the start values written for another agent\'s options, and not the host\'s own settings', async () => {
  const { lines } = await opened({}, [], { computer: '', 'other.level': 'high', 'other.speed': 'fast' });
  const skipped = lines.filter((line) => line.includes('another agent\'s options'));
  expect(skipped).toEqual(['acp: 2 start value(s) name another agent\'s options, so none is sent: other.level, other.speed']);
  // A bare key is the host's own setting by contract (@cto 0c98a3a9), so it is never named.
  expect(lines.some((line) => line.includes('computer'))).toBe(false);
});
