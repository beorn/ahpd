/*
 * Fork (#38120, @dev/6 b1a4c50c, @cpo/host 7a7237d5): what a host started
 * with the outer host's model gateway variables hands its agents, read through
 * the real daemon start - not a helper. The gateway's names reach the one
 * effective list every consumer reads, and the fork's strict hold-back still
 * keeps a credential-looking one out, as it keeps an ambient one out.
 *
 * The daemon is started over stdio, the shape every nested start has, with a
 * synthetic token and URL named in `AHPD_GATEWAY_VARIABLES`, an ambient
 * credential-looking variable nobody named, and a fixture plugin that writes
 * what `host.childEnv()` - the base built from the host's own `childEnvPass` -
 * holds of those names. A configured `childEnvPass` that spells a trusted entry
 * stops the start.
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { clearFolder } from '../../../tools/holders.ts';

const REPO = join(import.meta.dirname, '../../..');
const MAIN = 'packages/server/src/main.ts';
const KEY = 'SYNTH_GW_API_KEY';
const URL_NAME = 'SYNTH_GW_BASE_URL';
const AMBIENT = 'SYNTH_AMBIENT_API_KEY';
const TOKEN = 'synthetic-gateway-token-not-a-credential';

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'ahpd-gateway-child-env-')); });
afterEach(() => { clearFolder(home); });

/** A stdio host with the probe plugin, closed once it answers `initialize`; what it said and wrote. */
const host = (env: Record<string, string>, childEnvPass?: string[]): Promise<{ seen?: Record<string, string | null>; said: string; code: number | null }> => {
  mkdirSync(join(home, 'ahpd'), { recursive: true });
  const config = join(home, 'config.json');
  const out = join(home, 'probe.json');
  writeFileSync(config, JSON.stringify({
    plugins: ['./packages/server/test/fixtures/plugin-child-env'],
    ...(childEnvPass === undefined ? {} : { childEnvPass }),
  }));
  const child = spawn(process.execPath, [MAIN, '--stdio', '--config-file', config, '--no-update-check'], {
    cwd: REPO,
    env: {
      PATH: process.env.PATH ?? '',
      HOME: home,
      XDG_CONFIG_HOME: home,
      XDG_DATA_HOME: join(home, 'data'),
      XDG_STATE_HOME: join(home, 'state'),
      CI: '1',
      NODE_OPTIONS: '--conditions development --import ./scripts/dev.mjs',
      PROBE_OUT: out,
      PROBE_NAMES: [KEY, URL_NAME, AMBIENT].join(','),
      ...env,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let said = '';
  let held = '';
  child.stderr.on('data', (chunk: Buffer) => { said += String(chunk); });
  child.stdout.on('data', (chunk: Buffer) => {
    held += String(chunk);
    if (held.includes('"id":1')) setTimeout(() => { child.stdin.end(); }, 200);
  });
  child.stdin.write(`${JSON.stringify({ id: 1, method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: [] } })}\n`);
  return new Promise((done) => {
    const give = setTimeout(() => { child.stdin.end(); child.kill(); }, 20000);
    child.on('exit', (code) => {
      clearTimeout(give);
      const seen = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) as Record<string, string | null> : undefined;
      done({ ...(seen === undefined ? {} : { seen }), said, code });
    });
  });
};

it('hands its agents the gateway\'s URL, and neither the gateway\'s token nor an ambient credential', async () => {
  const { seen, said } = await host({
    [KEY]: TOKEN,
    [URL_NAME]: 'http://127.0.0.1:45678',
    [AMBIENT]: 'ambient-value',
    AHPD_GATEWAY_VARIABLES: `${KEY},${URL_NAME}`,
  });
  expect(seen, said).toEqual({ [KEY]: null, [URL_NAME]: 'http://127.0.0.1:45678', [AMBIENT]: null });
}, 30000);

it('hands nothing of a credential-looking variable when no gateway names it', async () => {
  const { seen, said } = await host({ [KEY]: TOKEN, [AMBIENT]: 'ambient-value' });
  expect(seen, said).toEqual({ [KEY]: null, [URL_NAME]: null, [AMBIENT]: null });
}, 30000);

it.each([KEY, `=${KEY}`])('stops on a configured childEnvPass entry %s for the gateway\'s credential', async (entry) => {
  const { seen, said, code } = await host({ [KEY]: TOKEN, AHPD_GATEWAY_VARIABLES: KEY }, [entry]);
  expect(code).not.toBe(0);
  expect(seen).toBeUndefined();
  expect(said).toContain(entry);
}, 30000);
