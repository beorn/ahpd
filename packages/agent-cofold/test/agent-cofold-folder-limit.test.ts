import { WAIT_MS } from '../../../tools/wait.ts';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createFakeModel, createMemoryStore } from '@cofold/agents/testing';
import type { Store } from '@cofold/agents';
import type { Bag, Session, Start } from '@ahpd/sdk';
import { cofoldAgent, cofoldSession } from '../src/index.js';
import { refusesWriteIn } from '../../sdk/src/host/folderlimit.js';
import { startedNow } from '../../sdk/test/support/started.js';
import { FAST_SHELL } from './support/shell.js';
import { clearFolder } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';

/*
 * A session held to a folder, a manager bot's talk, on cofold.
 *
 * The host hands `Start.refusesWrite`, and cofold's `beforeTool` hook asks it
 * before the operator's rule, the mode, or an approval cofold remembers for
 * the session: a tool that writes a path out of the folder is denied in every
 * mode, with the host's sentence, and the turn goes on.
 */

/** Waits for `check` to hold, turning the event loop, and throws once `WAIT_MS` of wall-clock time has passed. */
const when = async (check: () => boolean): Promise<void> => {
  const until = Date.now() + WAIT_MS;
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out waiting');
    await new Promise((r) => { setTimeout(r, 0); });
  }
};

type Note = { channel: 'session' | 'chat' | 'terminal'; action: Bag };

const of = (notes: Note[], type: string): Bag[] =>
  notes.filter((one) => one.action.type === type).map((one) => one.action);

/** How many turns have ended, by any of the three endings. */
const endings = (notes: Note[]): number =>
  notes.filter((one) => one.action.type === 'chat/turnComplete'
    || one.action.type === 'chat/turnCancelled'
    || one.action.type === 'chat/error').length;

const made: string[] = [];
/** A session id of each case's own: cofold keeps a session's store by its id, and a second case on one id would resume the first. */
let count = 0;
afterEach(() => { for (const dir of made.splice(0)) clearFolder(dir); });

/** One session in `<root>/bot` over a scripted model that writes `path` once, held to the folder where `held`. */
async function writing(path: (folder: string) => string, permissionMode: string, held = true, store?: Store, id = `limit-${++count}`) {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-cofold-folder-'));
  made.push(root);
  const folder = join(root, 'bot');
  mkdirSync(folder);
  mkdirSync(join(root, 'project'));
  const model = createFakeModel({
    script: [
      { toolCalls: [{ name: 'write_file', input: { path: path(folder), content: 'written' }, callId: 'c1' }] },
      { text: 'done' },
    ],
    stream: true,
  });
  const agent = cofoldAgent({ adapter: model, shell: FAST_SHELL });
  const notes: Note[] = [];
  const start = {
    uri: `ahp-session:/${id}`,
    chatUri: `ahp-chat:/${id}`,
    settings: { ...agent.defaults(), permissionMode },
    workingDirectory: folder,
    schema: () => agent.schema(),
    emit: (channel: Note['channel'], action: Bag) => { notes.push({ channel, action }); },
    ...(held ? { refusesWrite: (one: string) => refusesWriteIn(folder, one) } : {}),
  } as unknown as Start;
  const session: Session = startedNow(store === undefined ? agent.create(start) : cofoldSession({ adapter: model, shell: FAST_SHELL }, start, store));
  session.sendMessage('t1', 'write it');
  // A question, or the turn's end.
  await when(() => of(notes, 'session/inputNeededSet').length > 0 || endings(notes) === 1);
  return { session, notes, root, folder };
}

const MODES = ['default', 'acceptEdits', 'auto', 'bypassPermissions', 'dontAsk', 'plan'];

it.each(MODES)('refuses a write out of the folder in %s, with nobody asked', async (mode) => {
  const { notes, root } = await writing((folder) => join(folder, '..', 'project', 'a.txt'), mode);
  expect(of(notes, 'session/inputNeededSet')).toEqual([]);
  expect(endings(notes)).toBe(1);
  expect(existsSync(join(root, 'project', 'a.txt'))).toBe(false);
  expect(JSON.stringify(notes)).toContain('writes only in');
});

it('refuses it whatever approval cofold remembers for the tool', async () => {
  const store = createMemoryStore();
  await store.kv({ kind: 'agent', agentId: 'cofold' }).set('approvals/remembered/write_file', true);
  const { notes, root } = await writing((folder) => join(folder, '..', 'project', 'a.txt'), 'default', true, store, 'remembered');
  expect(of(notes, 'session/inputNeededSet')).toEqual([]);
  expect(existsSync(join(root, 'project', 'a.txt'))).toBe(false);
  expect(JSON.stringify(notes)).toContain('writes only in');
});

it('runs a write inside the folder as its mode says', async () => {
  const { notes, folder } = await writing((one) => join(one, 'notes.md'), 'bypassPermissions');
  expect(endings(notes)).toBe(1);
  expect(readFileSync(join(folder, 'notes.md'), 'utf8')).toBe('written');
});

// A directory link needs a privilege on Windows that a test run may not hold.
it.skipIf(!posix)('refuses a write through a link that leaves the folder', async () => {
  const { notes, root } = await writing((folder) => {
    symlinkSync(join(folder, '..', 'project'), join(folder, 'out'), 'dir');
    return join(folder, 'out', 'a.txt');
  }, 'bypassPermissions');
  expect(existsSync(join(root, 'project', 'a.txt'))).toBe(false);
  expect(JSON.stringify(notes)).toContain('writes only in');
});

it('leaves a session that is not held to a folder to its mode', async () => {
  const { notes, root } = await writing((folder) => join(folder, '..', 'project', 'a.txt'), 'bypassPermissions', false);
  expect(endings(notes)).toBe(1);
  expect(readFileSync(join(root, 'project', 'a.txt'), 'utf8')).toBe('written');
});
