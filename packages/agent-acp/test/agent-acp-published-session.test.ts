/*
 * The conversation a hab record runs, published on its agent row (hh #43361).
 *
 * Hab registers a hosted seat as an `acp` record whose `env` holds
 * `HAB_ACP_PID_PREFIX`, `HAB_ACP_SESSION_URI` and `HAB_ACP_CHAT_URI`, and the
 * engine admits only that one conversation. A client attaches to the seat when
 * the record's row says which one it is: `session: { key: "default", uri }`.
 *
 * The two URIs are identifiers, not credentials, so the engine's schema keeps
 * them in the record; every other variable, the session id and the pid prefix
 * included, still goes to the vault. The row derives `session` from the stored
 * plain value only, never from the vault, so a record stored before the change
 * (a `$secret` reference) publishes none, and so does a record that is not one
 * of hab's one-conversation records.
 *
 * Each case runs the real daemon over stdio with the real plugin, in a folder of
 * its own, and reads what it wrote to disk; a restart is a second daemon over
 * the same folder.
 */

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { clearFolder } from '../../../tools/holders.ts';
import { WAIT_MS } from '../../../tools/wait.ts';

type Bag = Record<string, any>;

const ROOT = 'ahp-root://';
const AGENTS = 'x-ahpd-agents://';
const REPO = join(import.meta.dirname, '../../..');
const MAIN = 'packages/server/src/main.ts';
const SOURCE = './packages/agent-acp/src/index.ts';
const KEY = 'sk-a-key-nobody-may-read';
const FIRST = 'ahp-session:/hab-seat-first';
const SECOND = 'ahp-session:/hab-seat-second';
const CHAT = 'ahp-chat:/hab-seat-first/default';

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'ahpd-acp-published-')); });
afterEach(() => { clearFolder(home); });

/** One daemon over stdio, in `home`, with the acp plugin: a request and a stop. */
const daemon = async () => {
  mkdirSync(join(home, 'data'), { recursive: true });
  const config = join(home, 'config.json');
  writeFileSync(config, JSON.stringify({ plugins: [SOURCE] }));
  const child = spawn(process.execPath, [MAIN, '--stdio', '--config-file', config, '--no-update-check'], {
    cwd: REPO,
    env: {
      ...process.env,
      XDG_CONFIG_HOME: home,
      XDG_DATA_HOME: join(home, 'data'),
      XDG_STATE_HOME: join(home, 'state'),
      CI: '1',
      NODE_OPTIONS: '--conditions development --import ./scripts/dev.mjs',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let said = '';
  let held = '';
  const waiting = new Map<number, (frame: Bag) => void>();
  child.stderr.on('data', (chunk: Buffer) => { said += String(chunk); });
  child.stdout.on('data', (chunk: Buffer) => {
    held += String(chunk);
    let at = held.indexOf('\n');
    while (at !== -1) {
      const line = held.slice(0, at).trim();
      held = held.slice(at + 1);
      if (line.startsWith('{')) {
        const frame = JSON.parse(line) as Bag;
        if (typeof frame.id === 'number') waiting.get(frame.id)?.(frame);
      }
      at = held.indexOf('\n');
    }
  });
  const exited = new Promise<void>((done) => { child.on('exit', () => { done(); }); });
  let next = 0;
  const request = (method: string, params: Bag): Promise<Bag> => {
    const id = ++next;
    return new Promise((done, fail) => {
      const give = setTimeout(() => { fail(new Error(`${method} had no answer after ${WAIT_MS * 4} ms: ${said}`)); }, WAIT_MS * 4);
      waiting.set(id, (frame) => { clearTimeout(give); waiting.delete(id); done(frame); });
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  };
  const ready = await request('initialize', { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] });
  if (ready.error !== undefined) throw new Error(`initialize refused: ${JSON.stringify(ready.error)}\n${said}`);
  /** A put, answered or refused by name. */
  const put = async (record: Bag): Promise<Bag> => {
    const answer = await request('x-ahpd/agents/put', record);
    if (answer.error !== undefined) throw new Error(`put refused: ${JSON.stringify(answer.error)}\n${said}`);
    return answer.result as Bag;
  };
  /** Every agent row a subscribe answers, by id. */
  const rows = async (): Promise<Record<string, Bag>> => {
    const answer = await request('subscribe', { channel: AGENTS });
    if (answer.error !== undefined) throw new Error(`subscribe refused: ${JSON.stringify(answer.error)}\n${said}`);
    const records = answer.result.snapshot.state.records as { id: string; record: Bag }[];
    return Object.fromEntries(records.map((one) => [one.id, one.record]));
  };
  const stop = async (): Promise<void> => { child.stdin.end(); await exited; };
  return { request, put, rows, stop, said: () => said };
};

/** A hab seat's record, as hab puts it: its program, its pid prefix and its conversation. */
const seat = (uri: string, more: Bag = {}): Bag => ({
  id: 'hab-seat',
  engine: 'acp',
  owner: 'host',
  name: 'Hab seat',
  config: {
    command: process.execPath,
    args: ['-e', ''],
    env: {
      HAB_ACP_PID_PREFIX: join(home, 'seat'),
      HAB_ACP_SESSION_ID: 'c0ffee00-0000-4000-8000-000000000001',
      HAB_ACP_SESSION_URI: uri,
      HAB_ACP_CHAT_URI: CHAT,
      OPENAI_API_KEY: KEY,
      ...more,
    },
  },
});

/** The record a daemon wrote for `id`, read off disk. */
const stored = (id: string): Bag => {
  const files = readdirSync(home, { recursive: true })
    .map((one) => join(home, String(one)))
    .filter((one) => one.endsWith(`${id}.json`) && statSync(one).isFile());
  if (files.length !== 1) throw new Error(`expected one stored record of ${id}, found ${JSON.stringify(files)}`);
  return JSON.parse(readFileSync(files[0] as string, 'utf8')) as Bag;
};

it('keeps the session and chat URIs plain and the rest in the vault, and publishes the session on the row', async () => {
  const host = await daemon();
  try {
    await host.put(seat(FIRST));
    const env = stored('hab-seat').config.env as Bag;
    // (a) The two identifiers stay in the record as written.
    expect(env.HAB_ACP_SESSION_URI).toBe(FIRST);
    expect(env.HAB_ACP_CHAT_URI).toBe(CHAT);
    // Everything else is still a vault reference: the key, the session id and the pid prefix.
    expect(env.OPENAI_API_KEY).toEqual({ $secret: expect.stringContaining('env.OPENAI_API_KEY') });
    expect(env.HAB_ACP_SESSION_ID).toEqual({ $secret: expect.stringContaining('env.HAB_ACP_SESSION_ID') });
    expect(env.HAB_ACP_PID_PREFIX).toEqual({ $secret: expect.stringContaining('env.HAB_ACP_PID_PREFIX') });
    expect(JSON.stringify(stored('hab-seat'))).not.toContain(KEY);
    // (b) The row names the conversation the record runs.
    const row = (await host.rows())['hab-seat'] as Bag;
    expect(row.session).toEqual({ key: 'default', uri: FIRST });
    expect(JSON.stringify(row)).not.toContain(KEY);
  } finally {
    await host.stop();
  }
}, 60000);

it('names the new conversation after a relaunch, and still after a restart, before any session is listed', async () => {
  const first = await daemon();
  try {
    await first.put(seat(FIRST));
    // (c) A relaunch puts the record again with the conversation it now runs.
    await first.put(seat(SECOND));
    expect(((await first.rows())['hab-seat'] as Bag).session).toEqual({ key: 'default', uri: SECOND });
  } finally {
    await first.stop();
  }
  // (d) A second daemon over the same folder reads it from the stored record.
  const second = await daemon();
  try {
    expect(((await second.rows())['hab-seat'] as Bag).session).toEqual({ key: 'default', uri: SECOND });
  } finally {
    await second.stop();
  }
}, 90000);

it('publishes no session for a record stored with the URI in the vault', async () => {
  // (e) A record written before the change: its URI is a vault reference, which
  // a row never reads.
  const first = await daemon();
  await first.stop();
  const folder = join(home, 'ahpd', 'agents');
  mkdirSync(folder, { recursive: true });
  const legacy = seat(FIRST);
  legacy.config.env.HAB_ACP_SESSION_URI = { $secret: 'host:agent/hab-seat/env.HAB_ACP_SESSION_URI' };
  legacy.config.env.HAB_ACP_PID_PREFIX = { $secret: 'host:agent/hab-seat/env.HAB_ACP_PID_PREFIX' };
  delete legacy.config.env.OPENAI_API_KEY;
  delete legacy.config.env.HAB_ACP_SESSION_ID;
  writeFileSync(join(folder, 'hab-seat.json'), JSON.stringify(legacy));
  const host = await daemon();
  try {
    const row = (await host.rows())['hab-seat'] as Bag;
    expect(row, host.said()).toBeDefined();
    expect(row.config.env.HAB_ACP_SESSION_URI).toEqual({ $secret: 'host:agent/hab-seat/env.HAB_ACP_SESSION_URI' });
    expect(row.session).toBeUndefined();
  } finally {
    await host.stop();
  }
}, 90000);

it('publishes no session for a record that is not one of hab\'s one-conversation records', async () => {
  // (f) The URI alone, with no pid prefix: not a hab seat, so no session.
  const host = await daemon();
  try {
    const record = seat(FIRST);
    delete record.config.env.HAB_ACP_PID_PREFIX;
    await host.put(record);
    expect(stored('hab-seat').config.env.HAB_ACP_SESSION_URI).toBe(FIRST);
    expect(((await host.rows())['hab-seat'] as Bag).session).toBeUndefined();
  } finally {
    await host.stop();
  }
}, 60000);
