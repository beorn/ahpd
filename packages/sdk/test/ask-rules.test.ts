/*
 * The ask rules an operator writes on a role, a team, a project or a person's
 * record: a `folder:` or a `file:` entry makes a tool call there a question for
 * a person, answered with Allow Once and Skip alone. Allow All and the
 * session's `autoApprove` cannot answer it, a deny still refuses it, and the
 * same rules are handed to the backend on its start.
 */

import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHost } from '../src/host.js';
import { fileUsers } from '../src/access/users.js';
import { asksFor } from '../src/host/permissions.js';
import { pathRule } from '../src/access/permissionrules.js';
import { ROOT } from '../src/host/channels.js';
import { fileResources, uriOf } from '../src/resources/resources.js';
import { hostTools } from '../src/tools/index.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, Start } from '../src/types/agent.js';
import type { Bag } from '../src/types/common.js';
import type { HostOptions } from '../src/types/host.js';
import type { Peer } from '../src/types/rpc.js';
import type { Session } from '../src/types/session.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';

const SESSION = 'ahp-session:/one';

/*
 * The case's folder, and a home of its own beside it, so the folder is never
 * under a dot folder of the home, where no write is approved by itself.
 */
let dir: string;
let usersPath: string;
let vault: string;
let note: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-ask-'));
  const home = join(dir, 'home');
  mkdirSync(home);
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  usersPath = join(dir, 'users.json');
  vault = join(dir, 'vault');
  mkdirSync(vault);
  note = join(vault, 'notes.txt');
  writeFileSync(note, 'secret');
});
afterEach(() => {
  vi.unstubAllEnvs();
  clearFolder(dir);
});

/** An envelope as a client reads it. */
interface Heard {
  channel: string;
  action: Bag;
}

/** A client keeping every action envelope it was sent. */
const listening = (): Peer & { heard: Heard[] } => {
  const heard: Heard[] = [];
  return {
    heard,
    send: () => {},
    notify: (method, params) => { if (method === 'action') heard.push(params as Heard); },
    request: async () => ({}),
    answered: () => {},
    close: () => {},
  };
};

const settle = async (times = 8): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((done) => { setTimeout(done, 0); });
};

const until = async (ready: () => boolean, what: string, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (ready()) return;
    await settle(1);
  }
  throw new Error(`${what} never happened in ${ms} ms`);
};

/** One answer a backend was handed: the call, whether it was approved, and the option. */
type Answer = [string, boolean, string | undefined];

/**
 * The echo backend, asking a person about one read of `path` in every turn it
 * is sent, and keeping every answer it is handed.
 */
const asking = (answers: Answer[], path: string, starts: Start[] = [], hosted?: { tool: string; input: Bag }): Agent => {
  const base = echo({ path: dir, pace: 50 });
  return {
    ...base,
    create: (start: Start): Session => {
      starts.push(start);
      const session = base.create(start) as Session;
      return {
        ...session,
        sendMessage: (...args: Parameters<Session['sendMessage']>) => {
          session.sendMessage(...args);
          const turnId = args[0];
          const toolCallId = `call-${turnId}`;
          start.emit('chat', { type: 'chat/toolCallStart', turnId, toolCallId, toolName: hosted?.tool ?? 'Read', displayName: hosted?.tool ?? 'Read' });
          start.emit('chat', {
            type: 'chat/toolCallReady', turnId, toolCallId, invocationMessage: 'Read a file',
            confirmationTitle: 'Read a file?',
            // A host tool's call names its path in its input, and no permission path of the backend's.
            ...(hosted === undefined
              ? { toolInput: path, permissionKind: 'read', permissionPath: path }
              : { toolInput: JSON.stringify(hosted.input) }),
          });
        },
        confirm: (toolCallId: string, approved: boolean, optionId?: string) => {
          answers.push([toolCallId, approved, optionId]);
          return true;
        },
      };
    },
  };
};

/** A host over a users file, with one client signed in as `who`. */
const serving = async (file: unknown, agent: Agent, over: Partial<HostOptions> = {}, who = 'ana') => {
  writeFileSync(usersPath, JSON.stringify(file));
  const users = fileUsers({ path: usersPath });
  const host = createHost({ path: dir, users, agents: [agent], resources: fileResources(), ...over });
  const token = await users.mint(who);
  const p = listening();
  const client = host.accept(p);
  await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: 'ahpd://users', token } });
  await client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'echo' } });
  const chat = ((await client.handle({ method: 'subscribe', params: { channel: SESSION } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  const dispatch = async (channel: string, action: Bag): Promise<void> => {
    await client.handle({ method: 'dispatchAction', params: { channel, action } });
    await settle();
  };
  const turn = async (turnId: string): Promise<Bag> => {
    await dispatch(chat, { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'user' } } });
    await until(() => p.heard.some((one) => one.action.type === 'chat/toolCallReady' && one.action.turnId === turnId), 'the question');
    await settle();
    return p.heard.find((one) => one.action.type === 'chat/toolCallReady' && one.action.turnId === turnId)!.action;
  };
  return { host, p, dispatch, chat, turn };
};

/** VS Code's options for a question nothing may keep an answer to. */
const ONCE = [
  { id: 'allow-once', label: 'Allow Once', kind: 'approve' },
  { id: 'skip', label: 'Skip', kind: 'deny', group: 2 },
];

it('asks with Allow Once and Skip alone for a read under the owner\'s folder rule', async () => {
  const answers: Answer[] = [];
  const { host, turn } = await serving(
    { users: [{ id: 'ana', roles: ['member'], token: '', ask: [`folder:${vault}`] }] },
    asking(answers, note),
  );
  const ready = await turn('t1');
  expect(ready.options).toEqual(ONCE);
  expect(ready.confirmed).toBeUndefined();
  expect(answers).toEqual([]);
  await host.close();
});

it('asks under the owner\'s folder rule whatever Allow All and the session\'s autoApprove say', async () => {
  const answers: Answer[] = [];
  const { host, dispatch, turn } = await serving(
    { users: [{ id: 'ana', roles: ['member'], token: '', ask: [`folder:${vault}`] }] },
    asking(answers, note),
  );
  await dispatch(SESSION, { type: 'session/configChanged', config: { autoApprove: 'autoApprove' } });
  await dispatch(ROOT, { type: 'root/configChanged', config: { globalAutoApproveEnabled: true } });
  expect((await turn('t1')).options).toEqual(ONCE);
  expect(answers).toEqual([]);
  await host.close();
});

it('asks for a host tool whose declared path input is under the owner\'s folder rule, whatever Allow All says', async () => {
  const answers: Answer[] = [];
  const { host, dispatch, turn } = await serving(
    { users: [{ id: 'ana', roles: ['member'], token: '', ask: [`folder:${vault}`] }] },
    asking(answers, note, [], { tool: 'ahp_resource', input: { uri: uriOf(note) } }),
    { tools: hostTools(), fileAccess: 'full' },
  );
  await dispatch(SESSION, { type: 'session/configChanged', config: { autoApprove: 'autoApprove' } });
  await dispatch(ROOT, { type: 'root/configChanged', config: { globalAutoApproveEnabled: true } });
  expect((await turn('t1')).options).toEqual(ONCE);
  expect(answers).toEqual([]);
  await host.close();
});

it('answers a host tool whose declared path input is outside every ask rule as it does today', async () => {
  const answers: Answer[] = [];
  const { host, turn } = await serving(
    { users: [{ id: 'ana', roles: ['member'], token: '', ask: [`folder:${vault}`] }] },
    asking(answers, note, [], { tool: 'ahp_resource', input: { uri: uriOf(join(dir, 'home')) } }),
    { tools: hostTools(), fileAccess: 'full' },
  );
  expect((await turn('t1')).options).not.toEqual(ONCE);
  await host.close();
});

it('matches a path under a folder rule by realpath, and not one that leaves it by .. or a link', () => {
  // A link into the folder matches, since the path is resolved to the folder.
  const into = join(dir, 'link-in');
  symlinkSync(vault, into);
  expect(asksFor([`folder:${vault}`], join(into, 'notes.txt'))).toBe(true);
  // A path that leaves the folder through `..` does not.
  expect(asksFor([`folder:${vault}`], join(vault, '..', 'other.txt'))).toBe(false);
  // A link that leaves the folder does not.
  const outside = join(dir, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(vault, 'link-out'));
  expect(asksFor([`folder:${vault}`], join(vault, 'link-out', 'x.txt'))).toBe(false);
  // A file rule names the file alone.
  expect(asksFor([`file:${note}`], note)).toBe(true);
  expect(asksFor([`file:${note}`], vault)).toBe(false);
});

it('a deny rule on the folder refuses the call before the ask rule is reached', async () => {
  const answers: Answer[] = [];
  const { host, p, dispatch, chat } = await serving(
    { users: [{ id: 'ana', roles: ['member'], token: '', ask: [`folder:${vault}`] }] },
    asking(answers, note),
  );
  await dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: [], deny: [pathRule('Read', vault, true)!] } } });
  await dispatch(chat, { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'user' } } });
  await until(() => answers.length > 0, 'the refusal');
  expect(answers).toEqual([['call-t1', false, undefined]]);
  expect(p.heard.filter((one) => one.action.type === 'chat/toolCallReady')).toEqual([]);
  await host.close();
});

it('a session of another owner, without the rule, answers as today', async () => {
  const answers: Answer[] = [];
  const { host, turn } = await serving(
    {
      users: [
        { id: 'ana', roles: ['member'], token: '', ask: [`folder:${vault}`] },
        { id: 'bo', roles: ['member'], token: '' },
      ],
    },
    asking(answers, note),
    {},
    'bo',
  );
  expect((await turn('t1')).confirmed).toBe('not-needed');
  await host.close();
});

it('hands the owner\'s ask rules to the backend on its start, as Read and Write rules', async () => {
  const starts: Start[] = [];
  const { host, turn } = await serving(
    { users: [{ id: 'ana', roles: ['member'], token: '', ask: [`folder:${vault}`, `file:${note}`] }] },
    asking([], note, starts),
  );
  await turn('t1');
  // A POSIX path is anchored at the root with `//`, as the managed grammar
  // reads it; a Windows path is handed as it is written.
  const anchored = (path: string): string => (path.startsWith('/') ? `//${path.slice(1)}` : path);
  expect(starts[0]?.managedSettings?.permissions?.ask).toEqual([
    `Read(${anchored(vault)}/**)`, `Write(${anchored(vault)}/**)`,
    `Read(${anchored(note)})`, `Write(${anchored(note)})`,
  ]);
  await host.close();
});

it('a start for a session with no owner carries the operator\'s rules only', async () => {
  const starts: Start[] = [];
  const agent = asking([], note, starts);
  const host = createHost({
    path: dir,
    agents: [agent],
    resources: fileResources(),
    managedSettingsPermissions: { ask: ['Write(**/*.txt)'] },
  });
  const p = listening();
  const client = host.accept(p);
  await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'echo' } });
  const chat = ((await client.handle({ method: 'subscribe', params: { channel: SESSION } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  await client.handle({ method: 'dispatchAction', params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'user' } } } } });
  await until(() => p.heard.some((one) => one.action.type === 'chat/toolCallReady' && one.action.turnId === 't1'), 'the question');
  expect(starts[0]?.managedSettings?.permissions?.ask).toEqual(['Write(**/*.txt)']);
  await host.close();
});
