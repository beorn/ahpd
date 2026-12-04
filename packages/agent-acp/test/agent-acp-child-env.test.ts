import { mkdtempSync, readFileSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { clearFolder } from '../../../tools/holders.ts';
import { WAIT_MS } from '../../../tools/wait.ts';
import { connectAcp } from '../src/connection.js';
import { machineBase } from '@ahpd/sdk';

/*
 * The environment an ACP server is spawned with.
 *
 * The server here is a script that writes its own environment to a file and
 * exits: the handshake that follows fails, which is this test's own noise.
 */

let dir: string | undefined;
afterEach(() => {
  if (dir !== undefined) clearFolder(dir);
  dir = undefined;
  vi.unstubAllEnvs();
});

/** What a spawned server saw as its environment. */
const envSeenBy = async (options: { base?: Record<string, string>; env?: Record<string, string> }, log?: (line: string) => void, command: string = process.execPath): Promise<Record<string, string>> => {
  dir = mkdtempSync(join(tmpdir(), 'acp-child-env-'));
  const out = join(dir, 'env.json');
  const connection = connectAcp({
    command,
    args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.env))`],
    handlers: { update: () => {} },
    ...options,
    ...(log === undefined ? {} : { log }),
  });
  // Until the file holds the whole of what the server wrote, not only until it
  // exists: on Windows a read can land between the file's creation and its
  // write, and finds it empty.
  const end = Date.now() + WAIT_MS;
  let seen: Record<string, string> | undefined;
  while (seen === undefined && Date.now() < end) {
    try { if (existsSync(out)) seen = JSON.parse(readFileSync(out, 'utf8')) as Record<string, string>; }
    catch { /* written in part so far */ }
    if (seen === undefined) await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  connection.close();
  if (seen === undefined) throw new Error(`the server wrote no environment to ${out} in ${String(WAIT_MS)} ms`);
  return seen;
};

it('sees PATH and its record\'s variable, and not a key the test process holds', async () => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'sk-secret');
  const seen = await envSeenBy({ env: { RECORD_VARIABLE: 'one' } });
  expect(seen['PATH']).toBe(process.env['PATH']);
  expect(seen['RECORD_VARIABLE']).toBe('one');
  expect(seen).not.toHaveProperty('ANTHROPIC_API_KEY');
});

it('takes the base it is handed, with the record over it', async () => {
  const seen = await envSeenBy({ base: { PATH: process.env['PATH'] ?? '', FROM_BASE: 'b', BOTH: 'base' }, env: { BOTH: 'record' } });
  expect(seen['FROM_BASE']).toBe('b');
  expect(seen['BOTH']).toBe('record');
});

it('logs the names it held back and never a value', async () => {
  vi.stubEnv('HELD_BACK_PROBE_KEY', 'sk-never-printed');
  const lines: string[] = [];
  await envSeenBy({}, (line) => lines.push(line));
  const told = lines.filter((line) => line.includes('held back'));
  expect(told.join('\n')).toContain('HELD_BACK_PROBE_KEY');
  expect(told.join('\n')).not.toContain('sk-never-printed');
});

it('says once per PATH which program a bare command runs, and warns of one it cannot find', async () => {
  const bin = mkdtempSync(join(tmpdir(), 'acp-child-bin-'));
  const name = `acp-probe-${String(process.pid)}-${String(Date.now())}`;
  symlinkSync(process.execPath, join(bin, name));
  const path = `${bin}${delimiter}${process.env['PATH'] ?? ''}`;
  const lines: string[] = [];
  await envSeenBy({ base: { PATH: path } }, (line) => lines.push(line), name);
  await envSeenBy({ base: { PATH: path } }, (line) => lines.push(line), name);
  expect(lines.filter((line) => line.startsWith(`${name}: runs `))).toEqual([`${name}: runs ${join(bin, name)}`]);

  // The same name on another PATH can be another program, so it is said again.
  const other = mkdtempSync(join(tmpdir(), 'acp-child-bin-'));
  symlinkSync(process.execPath, join(other, name));
  await envSeenBy({ base: { PATH: `${other}${delimiter}${process.env['PATH'] ?? ''}` } }, (line) => lines.push(line), name);
  clearFolder(other);
  expect(lines.filter((line) => line.startsWith(`${name}: runs `))).toEqual([`${name}: runs ${join(bin, name)}`, `${name}: runs ${join(other, name)}`]);

  const missing = `${name}-absent`;
  const told: string[] = [];
  const connection = connectAcp({ command: missing, base: { PATH: path }, handlers: { update: () => {} }, log: (line, level) => told.push(`${String(level)} ${line}`) });
  connection.close();
  clearFolder(bin);
  expect(told).toContain(`warn ${missing}: not found on this server's PATH, so it cannot start`);
});

it('gives the program that reaches a machine DOCKER_* and SSH_AUTH_SOCK, and the machine\'s own env over it', async () => {
  vi.stubEnv('DOCKER_HOST', 'unix:///run/docker.sock');
  vi.stubEnv('SSH_AUTH_SOCK', '/tmp/agent');
  vi.stubEnv('OPENAI_API_KEY', 'sk-secret');
  const base = machineBase(undefined);
  expect(base['DOCKER_HOST']).toBe('unix:///run/docker.sock');
  expect(base['SSH_AUTH_SOCK']).toBe('/tmp/agent');
  expect(base).not.toHaveProperty('OPENAI_API_KEY');
  const seen = await envSeenBy({ base, env: { DOCKER_HOST: 'tcp://machine:2375' } });
  expect(seen['DOCKER_HOST']).toBe('tcp://machine:2375');
  expect(seen['SSH_AUTH_SOCK']).toBe('/tmp/agent');
});
