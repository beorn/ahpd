/*
 * The group chats a daemon keeps across a restart.
 *
 * Each case builds a store over a folder, writes to it, and reads it back,
 * often through a second store over the same folder, which is what a restart
 * does. The group's rules are the host's, in `packages/sdk/test/groups.test.ts`.
 */

import { appendFileSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { fileConversations } from '../src/conversationstore.js';
import { clearFolder } from '../../../tools/holders.ts';

let dir: string;
/** Everything the store said was wrong with a file. */
let problems: string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-groups-'));
  problems = [];
});
afterEach(() => { clearFolder(dir); });

/** A store over the test's folder, which is what a daemon builds at its start. */
const open = () => fileConversations({ folder: join(dir, 'conversations'), onProblem: (message) => problems.push(message) });

const HEAD = { id: 'g1', title: 'Plans', createdAt: '2026-12-06T10:00:00.000Z' };

/** A message of a person's, as the group agent keeps one. */
const said = (id: string, text: string) => ({ id, startedAt: '2026-12-06T10:00:01.000Z', message: { text }, responseParts: [], state: 'complete' });

it('keeps a group, its participants as last written, and its messages in order', async () => {
  const store = open();
  await store.create(HEAD, [{ id: 'user:luiz' }]);
  await store.setParticipants('g1', [{ id: 'user:luiz' }, { id: 'bot:ello', speaks: 'mention', reads: false }]);
  await store.append('g1', said('t1', 'one'));
  await store.append('g1', said('t2', 'two'));
  await store.append('g1', said('t3', 'three'));

  expect(await store.read('g1')).toEqual({ head: HEAD, participants: [{ id: 'user:luiz' }, { id: 'bot:ello', speaks: 'mention', reads: false }] });
  expect((await store.turns('g1')).map((one) => one['id'])).toEqual(['t1', 't2', 't3']);
  expect((await store.turns('g1', 2)).map((one) => one['id'])).toEqual(['t2', 't3']);
  expect(await store.list()).toEqual([HEAD]);
  expect(await store.read('none')).toBeUndefined();
  expect(problems).toEqual([]);
});

it('reads the same group through a store opened again, as after a restart', async () => {
  const first = open();
  await first.create(HEAD, [{ id: 'user:luiz' }, { id: 'messaging:c-1', name: 'Maria on WhatsApp' }]);
  await first.append('g1', said('t1', 'hello'));

  const second = open();
  expect(await second.read('g1')).toEqual({ head: HEAD, participants: [{ id: 'user:luiz' }, { id: 'messaging:c-1', name: 'Maria on WhatsApp' }] });
  expect((await second.turns('g1')).map((one) => one['id'])).toEqual(['t1']);
  // A second create of the same group keeps what is there.
  await second.create({ ...HEAD, title: 'Other' }, []);
  expect((await second.read('g1'))?.head.title).toBe('Plans');
});

it('reports a torn line, and keeps the lines around it', async () => {
  const store = open();
  await store.create(HEAD, [{ id: 'user:luiz' }]);
  await store.append('g1', said('t1', 'before'));
  const [file] = readdirSync(join(dir, 'conversations'));
  appendFileSync(join(dir, 'conversations', file!), '{"kind":"turn","tu\n');
  await store.append('g1', said('t2', 'after'));

  expect((await store.turns('g1')).map((one) => one['id'])).toEqual(['t1', 't2']);
  expect(problems).toEqual([expect.stringMatching(/line 4 is not JSON/)]);
});

it('names each file by a hash, so any id makes a safe name', async () => {
  const store = open();
  await store.create({ ...HEAD, id: '../../etc/passwd' }, []);

  expect(readdirSync(join(dir, 'conversations'))).toEqual([expect.stringMatching(/^[0-9a-f]{32}\.jsonl$/)]);
  expect((await store.read('../../etc/passwd'))?.head.id).toBe('../../etc/passwd');
});
