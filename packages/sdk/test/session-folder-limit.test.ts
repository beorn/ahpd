import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { ROOT } from '../src/host/channels.js';
import { outsideFolder, refusesWriteIn } from '../src/host/folderlimit.js';
import { parseAccessLine } from '../src/host/accesslines.js';
import { idOf } from '../src/sessions/catalog.js';
import { fileSessions, memorySessions } from '../src/sessions/sessions.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, SessionPlace, Start } from '../src/types/agent.js';
import type { Bag } from '../src/types/common.js';
import type { Peer } from '../src/types/rpc.js';
import type { Session } from '../src/types/session.js';
import type { SessionStore } from '../src/types/sessions.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';

/*
 * A session an agent placed with `writesOnlyIn`, the folder limit of a manager
 * bot's talk: every chat of it may write in that folder and nowhere else. The
 * host refuses a write request outside it before a person is asked, and hands
 * each backend `Start.refusesWrite` to ask before its own mode. A read goes
 * anywhere.
 */

let dir: string;
let folder: string;
let outside: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-folder-limit-'));
  folder = join(dir, 'bot');
  outside = join(dir, 'project');
  mkdirSync(folder);
  mkdirSync(outside);
});
afterEach(() => { clearFolder(dir); });

it('reads a path inside the folder as inside, and one out of it by .. or a link as outside', () => {
  expect(outsideFolder(join(folder, 'notes.md'), folder)).toBe(false);
  expect(outsideFolder(join(folder, 'new', 'deep', 'file.md'), folder)).toBe(false);
  expect(outsideFolder('relative.md', folder)).toBe(false);
  expect(outsideFolder(`file://${join(folder, 'a.md')}`, folder)).toBe(false);
  expect(outsideFolder(join(outside, 'a.md'), folder)).toBe(true);
  expect(outsideFolder(join(folder, '..', 'project', 'a.md'), folder)).toBe(true);
  expect(outsideFolder(join(folder, 'missing', '..', '..', 'a.md'), folder)).toBe(true);
  expect(outsideFolder('../project/a.md', folder)).toBe(true);
  // A folder that starts with the limit's name is another folder.
  expect(outsideFolder(`${folder}-other/a.md`, folder)).toBe(true);
  expect(refusesWriteIn(undefined, join(outside, 'a.md'))).toBeUndefined();
  expect(refusesWriteIn(folder, join(outside, 'a.md'))).toContain('writes only in');
});

// A directory link needs a privilege on Windows that a test run may not hold.
it.skipIf(!posix)('reads a write through a link that leaves the folder as outside', () => {
  symlinkSync(outside, join(folder, 'out'), 'dir');
  expect(outsideFolder(join(folder, 'out', 'a.md'), folder)).toBe(true);
  expect(outsideFolder(join(folder, 'out'), folder)).toBe(true);
});

/** A client keeping every action envelope it was sent. */
const listening = (): Peer & { heard: { channel: string; action: Bag }[] } => {
  const heard: { channel: string; action: Bag }[] = [];
  return {
    heard,
    send: () => {},
    notify: (method, params) => { if (method === 'action') heard.push(params as { channel: string; action: Bag }); },
    request: async () => ({}),
    answered: () => {},
    close: () => {},
  };
};

const until = async (ready: () => boolean, what: string): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (Date.now() < end) {
    if (ready()) return;
    await new Promise((done) => { setTimeout(done, 5); });
  }
  throw new Error(`${what} never happened in ${WAIT_MS} ms`);
};

/** Whether the host put the turn's question up on the chat, which it never does for a call it refused. */
const asked = (p: ReturnType<typeof listening>, turnId: string): boolean =>
  p.heard.some((one) => one.action.type === 'chat/toolCallReady' && one.action.turnId === turnId);

/** One answer a backend was handed: the call, whether it was approved, and who decided. */
type Answer = { call: string; approved: boolean; source: string | undefined };

/**
 * The echo backend, placed with `place`, asking about one call in each turn:
 * a write, or a read where the message starts with `read `, of the path the
 * rest of the message names.
 */
const limited = (place: SessionPlace | undefined, starts: Start[], answers: Answer[]): Agent => {
  const base = echo({ path: dir, pace: 0 });
  return {
    ...base,
    provider: 'limited',
    ...(place === undefined ? {} : { placeSession: () => place }),
    create: (start: Start): Session => {
      starts.push(start);
      const session = base.create(start) as Session;
      return {
        ...session,
        sendMessage: (...args: Parameters<Session['sendMessage']>) => {
          session.sendMessage(...args);
          const [turnId, message] = args as unknown as [string, { text?: string } | string];
          const text = typeof message === 'string' ? message : String(message?.text ?? '');
          const reading = text.startsWith('read ');
          const path = reading ? text.slice('read '.length) : text;
          const toolCallId = `call-${turnId}`;
          start.emit('chat', { type: 'chat/toolCallStart', turnId, toolCallId, toolName: reading ? 'Read' : 'Write', displayName: 'File' });
          start.emit('chat', {
            type: 'chat/toolCallReady', turnId, toolCallId, invocationMessage: 'File', toolInput: path, confirmationTitle: 'File?',
            permissionKind: reading ? 'read' : 'write', permissionPath: path,
          });
        },
        confirm: (toolCallId: string, approved: boolean, _optionId?: string, source?: string) => {
          answers.push({ call: toolCallId, approved, source });
          return true;
        },
      };
    },
  };
};

/** A host serving the limited agent, one client in it, and a way to send a turn in one chat. */
const serving = async (place: SessionPlace | undefined, sessions: SessionStore = memorySessions(), uri = 'limited:/one') => {
  const starts: Start[] = [];
  const answers: Answer[] = [];
  const lines: string[] = [];
  const host = createHost({ path: dir, agents: [limited(place, starts, answers)], sessions, onEvent: (line) => { lines.push(line); } });
  const p = listening();
  const client = host.accept(p);
  await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'limited', workingDirectories: [`file://${folder}`] } });
  const chat = ((await client.handle({ method: 'subscribe', params: { channel: uri } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  const turn = async (inChat: string, turnId: string, text: string): Promise<void> => {
    await client.handle({
      method: 'dispatchAction',
      params: { channel: inChat, action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text, origin: { kind: 'user' } } } },
    });
    // A refused call is answered and never put up, and any other is put up.
    await until(() => answers.some((one) => one.call === `call-${turnId}`)
      || p.heard.some((one) => one.action.type === 'chat/toolCallReady' && one.action.turnId === turnId), `the question of ${turnId}`);
  };
  return { host, client, p, chat, uri, turn, starts, answers, lines };
};

it('refuses a write outside the folder with host_policy, and lets a write inside through', async () => {
  const { host, p, chat, turn, answers, lines } = await serving({ writesOnlyIn: folder });

  await turn(chat, 't1', join(outside, 'a.md'));
  await until(() => answers.length > 0, 'the refusal');
  expect(answers).toEqual([{ call: 'call-t1', approved: false, source: 'host_policy' }]);
  const denied = lines.flatMap((one) => { const line = parseAccessLine(one); return line?.ok === true && line.record.fields.reason === 'host_policy' ? [line.record] : []; });
  expect(denied).toHaveLength(1);
  expect(denied[0]).toMatchObject({ decision: 'deny', fields: { action: 'tool', rule: 'folder' } });

  // A call the host refuses is never put up, so a question on the chat is one it let through.
  await turn(chat, 't2', join(folder, 'a.md'));
  expect(asked(p, 't2')).toBe(true);
  expect(answers.filter((one) => one.call === 'call-t2' && !one.approved)).toEqual([]);
  await host.close();
});

it('refuses a write that leaves the folder by .., and lets a read outside through', async () => {
  const { host, p, chat, turn, answers } = await serving({ writesOnlyIn: folder });

  await turn(chat, 't1', join(folder, '..', 'project', 'a.md'));
  await until(() => answers.length > 0, 'the refusal');
  expect(answers).toEqual([{ call: 'call-t1', approved: false, source: 'host_policy' }]);

  await turn(chat, 't2', `read ${join(outside, 'a.md')}`);
  expect(asked(p, 't2')).toBe(true);
  expect(answers.filter((one) => one.call === 'call-t2' && !one.approved)).toEqual([]);
  await host.close();
});

it.skipIf(!posix)('refuses a write through a link out of the folder', async () => {
  symlinkSync(outside, join(folder, 'out'), 'dir');
  const { host, chat, turn, answers } = await serving({ writesOnlyIn: folder });

  await turn(chat, 't1', join(folder, 'out', 'a.md'));
  await until(() => answers.length > 0, 'the refusal');
  expect(answers).toEqual([{ call: 'call-t1', approved: false, source: 'host_policy' }]);
  await host.close();
});

it('hands each chat of the session refusesWrite, and a session with no limit none', async () => {
  const { host, client, uri, turn, starts, answers } = await serving({ writesOnlyIn: folder });
  const second = 'ahp-chat:/second';
  await client.handle({ method: 'createChat', params: { channel: uri, chat: second } });
  await client.handle({ method: 'subscribe', params: { channel: second } });
  await until(() => starts.length >= 2, 'the second chat\'s start');

  for (const start of starts) {
    expect(start.refusesWrite?.(join(outside, 'a.md'))).toContain('writes only in');
    expect(start.refusesWrite?.(join(folder, 'a.md'))).toBeUndefined();
  }
  // The host refuses in the second chat too.
  const chatUri = starts.at(-1)?.chatUri ?? second;
  await turn(chatUri, 't9', join(outside, 'b.md'));
  await until(() => answers.length > 0, 'the refusal in the second chat');
  expect(answers).toEqual([{ call: 'call-t9', approved: false, source: 'host_policy' }]);
  await host.close();

  const plain = await serving(undefined, memorySessions(), 'limited:/plain');
  expect(plain.starts[0]?.refusesWrite).toBeUndefined();
  await plain.turn(plain.chat, 't1', join(outside, 'a.md'));
  expect(asked(plain.p, 't1')).toBe(true);
  await plain.host.close();
});

it('keeps the limit with the session, so a restart holds it', async () => {
  const store = join(dir, 'sessions');
  const first = fileSessions({ dir: store });
  const { host } = await serving({ writesOnlyIn: `file://${folder}` }, first);
  // Kept as a path, before the process that asked goes away.
  expect(first.writesOnlyIn?.(idOf('limited:/one'))).toBe(folder);
  await host.close();
  first.close?.();

  // The daemon again, reading the same folder: each start after the restart reads the limit from here.
  const again = fileSessions({ dir: store });
  expect(again.writesOnlyIn?.(idOf('limited:/one'))).toBe(folder);
});
