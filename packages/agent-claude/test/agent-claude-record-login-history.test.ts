import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import type { Bag } from '@ahpd/sdk';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * A session on a login the daemon does not run as, read back by the real SDK (#41494).
 *
 * One host carries agents on several Claude logins: each record names its own
 * `CLAUDE_CONFIG_DIR`, and the CLI writes that record's transcripts there. The
 * SDK's readers ask the daemon's own store, so a record on another login found
 * no session and read back no turns, while its live session ran. The record's
 * store is handed to the same SDK readers through their `sessionStore` option
 * (@cto c8b519ed: one reader, pointed at the record's store), with no mock, so
 * an SDK that reads a store another way fails here.
 */

const DAEMON = mkdtempSync(join(tmpdir(), 'ahpd-daemon-login-'));
const RECORD = mkdtempSync(join(tmpdir(), 'ahpd-record-login-'));
const configBefore = process.env.CLAUDE_CONFIG_DIR;
process.env.CLAUDE_CONFIG_DIR = DAEMON;
afterAll(() => {
  if (configBefore === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = configBefore;
  clearFolder(DAEMON);
  clearFolder(RECORD);
});

const { claude } = await import('../src/claude.js');

const CWD = '/work/project';

let clock = Date.parse('2026-01-01T00:00:00.000Z');
let count = 0;

/** A transcript as the CLI writes one: each entry chained to the one before it, a compaction where `compactAfter` says. */
function transcript(session: string, texts: string[], compactAfter?: number): Bag[] {
  let last: string | null = null;
  const entries: Bag[] = [];
  const entry = (type: string, extra: Bag): void => {
    count += 1;
    const uuid = `00000000-0000-4000-8000-${String(count).padStart(12, '0')}`;
    clock += 1000;
    entries.push({
      parentUuid: last, isSidechain: false, userType: 'external', cwd: CWD, sessionId: session, version: '2.1.0',
      type, uuid, timestamp: new Date(clock).toISOString(), ...extra,
    });
    last = uuid;
  };
  texts.forEach((text, at) => {
    entry('user', { message: { role: 'user', content: text } });
    entry('assistant', {
      message: { id: `msg_${count + 1}`, type: 'message', role: 'assistant', model: 'claude-opus-5', content: [{ type: 'text', text: `${text}!` }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 1 } },
    });
    if (at === compactAfter) {
      entry('system', {
        parentUuid: null, logicalParentUuid: last, subtype: 'compact_boundary', content: 'Conversation compacted', level: 'info',
        compactMetadata: { trigger: 'manual', preTokens: 1000 },
      });
      entry('user', {
        message: { role: 'user', content: 'This session is being continued from a previous conversation that ran out of context.' },
        isCompactSummary: true, isVisibleInTranscriptOnly: true,
      });
    }
  });
  return entries;
}

/** Writes a session where a record whose `CLAUDE_CONFIG_DIR` is `login` leaves it. */
function writtenUnder(login: string, session: string, entries: Bag[]): void {
  const project = join(login, 'projects', CWD.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, `${session}.jsonl`), entries.map((one) => `${JSON.stringify(one)}\n`).join(''));
}

const texts = (turns: unknown): unknown[] => (turns as Bag[] | undefined ?? []).map((turn) => (turn.message as Bag | undefined)?.text);

/**
 * @failure #41494: a record on a login other than the daemon's finds no session and reads back no turns,
 * so its history and restored snapshots are empty while the live session works.
 */
it('finds and reads back a session on the login the record names, as it does on the daemon\'s own', async () => {
  const other = 'a1b2c3d4-0000-4000-8000-000000000001';
  const own = 'a1b2c3d4-0000-4000-8000-000000000002';
  writtenUnder(RECORD, other, transcript(other, ['one', 'two']));
  writtenUnder(DAEMON, own, transcript(own, ['one', 'two']));

  const onRecordLogin = claude({ paths: [CWD], preset: { env: { CLAUDE_CONFIG_DIR: RECORD } } });
  const onDaemonLogin = claude({ paths: [CWD] });

  expect(await onRecordLogin.find?.(other)).toMatchObject({ id: other });
  expect(texts(await onRecordLogin.transcript?.(other, undefined, undefined))).toEqual(['one', 'two']);
  // The daemon's own login reads as it did, and the same turns.
  expect(texts(await onDaemonLogin.transcript?.(own, undefined, undefined))).toEqual(['one', 'two']);
  // A record reads its own login only: the daemon's session is not one of its own.
  expect(await onRecordLogin.find?.(own)).toBeUndefined();
});

/** @failure #41494: the turns before a compaction, read through the store as well, come from the daemon's login, not the record's. */
it('reads the turns before a compaction from the record\'s login', async () => {
  const id = 'a1b2c3d4-0000-4000-8000-000000000003';
  writtenUnder(RECORD, id, transcript(id, ['one', 'two', 'three'], 0));

  const agent = claude({ paths: [CWD], preset: { env: { CLAUDE_CONFIG_DIR: RECORD } } });

  expect(texts(await agent.transcript?.(id, undefined, undefined))).toEqual(['one', 'two', 'three']);
});

/** A session that ran one worker, written under `login` as the CLI lays it out: the worker beside it, with its meta file. */
function withWorker(login: string, session: string): void {
  let last: string | null = null;
  const chain = (type: string, extra: Bag, sidechain = false): Bag => {
    count += 1;
    const uuid = `00000000-0000-4000-8000-${String(count).padStart(12, '0')}`;
    clock += 1000;
    const one: Bag = {
      parentUuid: last, isSidechain: sidechain, userType: 'external', cwd: CWD, sessionId: session, version: '2.1.0',
      type, uuid, timestamp: new Date(clock).toISOString(), ...(sidechain ? { agentId: 'a1' } : {}), ...extra,
    };
    last = uuid;
    return one;
  };
  const main = [
    chain('user', { message: { role: 'user', content: 'spawn a worker' } }),
    chain('assistant', { message: { id: 'm1', type: 'message', role: 'assistant', model: 'claude-opus-5', content: [{ type: 'tool_use', id: 'toolu_task', name: 'Agent', input: { subagent_type: 'Explore', description: 'List files', prompt: 'list the files' } }], stop_reason: 'tool_use', usage: { input_tokens: 10, output_tokens: 1 } } }),
    chain('user', { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_task', content: 'done' }] } }),
  ];
  writtenUnder(login, session, main);
  last = null;
  const worker = [
    chain('user', { message: { role: 'user', content: 'list the files' } }, true),
    chain('assistant', { message: { id: 'sm1', type: 'message', role: 'assistant', model: 'claude-opus-5', content: [{ type: 'text', text: 'Found three files.' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 1 } } }, true),
  ];
  const folder = join(login, 'projects', CWD.replace(/[^A-Za-z0-9]/g, '-'), session, 'subagents');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'agent-a1.jsonl'), worker.map((one) => `${JSON.stringify(one)}\n`).join(''));
  writeFileSync(join(folder, 'agent-a1.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'List files', toolUseId: 'toolu_task', spawnDepth: 1 }));
}

/** @failure #41494: a restored session on the record's login lists no workers, through either reader, so its worker chats are gone. */
it.each([['the files', {}], ['the SDK', { subagentsFrom: 'sdk' }]] as const)('restores a worker from the record\'s login, read through %s', async (_reader, preset) => {
  const id = `a1b2c3d4-0000-4000-8000-00000000001${Object.keys(preset).length}`;
  withWorker(RECORD, id);

  const agent = claude({ paths: [CWD], preset: { ...preset, env: { CLAUDE_CONFIG_DIR: RECORD } } });
  const found = await agent.subagents?.(id);

  expect(found?.map((one) => one.toolCallId)).toEqual(['toolu_task']);
  expect(found?.[0]?.turns[0]?.message).toMatchObject({ text: 'list the files' });
});
