/*
 * The check that answers a waiting question once a grant, Allow All or a
 * config change makes it allowed: each question of this host, one at a time,
 * its kept approval read against the rules now, and the allowed ones approved
 * as policy approves a new question. A managed ask, a question that needs a
 * person and a client tool's question stay waiting.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentSideEffects.ts#L1852-L1910
 */

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHost } from '../src/host.js';
import { fileUsers } from '../src/access/users.js';
import { ROOT } from '../src/host/channels.js';
import { fileResources } from '../src/resources/resources.js';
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
 * The case's folder, a home of its own beside it, and a files folder beside
 * the case's folder: a read outside the session's working folder asks, where
 * one inside it is answered without a person.
 */
let dir: string;
let files: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-pending-'));
  files = `${realpathSync(dir)}-files`;
  mkdirSync(files);
  const home = join(dir, 'home');
  mkdirSync(home);
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
});
afterEach(() => {
  vi.unstubAllEnvs();
  clearFolder(dir);
  clearFolder(files);
});

/** An envelope as a client reads it. */
interface Heard {
  channel: string;
  action: Bag;
  origin?: { clientId: string; clientSeq: number };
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

/** One question a turn asks: its tool, its host-only fields, and its contributor. */
interface Call {
  tool?: string;
  asked?: Bag;
  contributor?: Bag;
}

/**
 * The echo backend, asking a person about each call of `calls` in every turn it
 * is sent, and keeping every answer it is handed with who decided.
 */
const asking = (answers: Answer[], calls: Call[], sources: (string | undefined)[] = []): Agent => {
  const base = echo({ path: dir, pace: 50 });
  return {
    ...base,
    create: (start: Start): Session => {
      const session = base.create(start) as Session;
      return {
        ...session,
        sendMessage: (...args: Parameters<Session['sendMessage']>) => {
          session.sendMessage(...args);
          const turnId = args[0];
          calls.forEach((one, at) => {
            const toolCallId = `call-${turnId}-${at}`;
            start.emit('chat', {
              type: 'chat/toolCallStart', turnId, toolCallId, toolName: one.tool ?? 'Read', displayName: one.tool ?? 'Read',
              ...(one.contributor === undefined ? {} : { contributor: one.contributor }),
            });
            start.emit('chat', {
              type: 'chat/toolCallReady', turnId, toolCallId, invocationMessage: 'Read a file', toolInput: 'a.txt',
              confirmationTitle: 'Read a file?', ...one.asked,
            });
          });
        },
        confirm: (toolCallId: string, approved: boolean, optionId?: string, decisionSource?: string) => {
          answers.push([toolCallId, approved, optionId]);
          sources.push(decisionSource);
          return true;
        },
        // Every config change is taken, so a session's `autoApprove` can be
        // turned on by a config change as Allow All turns it on.
        setConfig: () => true,
      };
    },
  };
};

/** A host serving `agent`, with one client watching the root, the session and its chat. */
const serving = async (agent: Agent, over: Partial<HostOptions> = {}) => {
  const host = createHost({ path: dir, agents: [agent], resources: fileResources(), ...over });
  const p = listening();
  const client = host.accept(p);
  await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'echo' } });
  const chat = ((await client.handle({ method: 'subscribe', params: { channel: SESSION } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  const dispatch = async (channel: string, action: Bag): Promise<void> => {
    await client.handle({ method: 'dispatchAction', params: { channel, action } });
    await settle();
  };
  /** A turn begun, and the questions its backend puts in it, once they are all said. */
  const turn = async (turnId: string, count: number): Promise<Bag[]> => {
    await dispatch(chat, { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'user' } } });
    await until(() => p.heard.filter((one) => one.action.type === 'chat/toolCallReady' && one.action.turnId === turnId).length >= count, 'the questions');
    await settle();
    return p.heard.filter((one) => one.action.type === 'chat/toolCallReady' && one.action.turnId === turnId).map((one) => one.action);
  };
  return { host, p, dispatch, chat, turn };
};

it('approves the other waiting Read question once Allow in this Session keeps a Read grant', async () => {
  const answers: Answer[] = [];
  const sources: (string | undefined)[] = [];
  const first = join(files, 'a.txt');
  const second = join(files, 'b.txt');
  writeFileSync(first, 'a');
  writeFileSync(second, 'b');
  const { host, p, dispatch, chat, turn } = await serving(asking(answers, [
    { tool: 'Read', asked: { permissionKind: 'read', permissionPath: first } },
    { tool: 'Read', asked: { permissionKind: 'read', permissionPath: second } },
  ], sources));
  const ready = await turn('t1', 2);
  expect(ready).toHaveLength(2);
  // The folder grant covers both reads; answer the first question with it,
  // read off the question's own options so the git-root walk is not repeated.
  const folder = ((ready[0] as Bag).options as Bag[]).find((one) => typeof one.id === 'string'
    && (one.id as string).startsWith('allow-session-rules:') && typeof one.label === 'string' && one.label.includes('Files in'));
  expect(folder).toBeDefined();
  const grant = String((folder as Bag).id);
  await dispatch(chat, { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-t1-0', approved: true, confirmed: 'user-action', selectedOptionId: grant });
  await until(() => answers.length >= 2, 'both answers');
  expect(answers).toEqual([['call-t1-0', true, grant], ['call-t1-1', true, undefined]]);
  expect(sources).toEqual([undefined, 'host_policy']);
  // Said on the chat as the host says a question a rule answered.
  expect(p.heard.some((one) => one.action.type === 'chat/toolCallReady' && one.action.toolCallId === 'call-t1-1' && one.action.confirmed === 'not-needed')).toBe(true);
  await host.close();
});

it('Allow All approves every waiting question of the session but a managed ask', async () => {
  const answers: Answer[] = [];
  const { host, p, dispatch, turn } = await serving(asking(answers, [
    { tool: 'Read', asked: { permissionKind: 'read', permissionPath: join(files, 'a.txt') } },
    { tool: 'Read', asked: { permissionKind: 'read', permissionPath: join(files, 'b.txt') } },
    { tool: 'Read', asked: { permissionKind: 'read', permissionPath: join(files, 'c.txt'), managedApprovalRequired: true } },
  ]));
  await turn('t1', 3);
  await dispatch(SESSION, { type: 'session/configChanged', config: { autoApprove: 'autoApprove' } });
  await until(() => answers.length >= 2, 'the two approvals');
  expect(answers).toEqual([['call-t1-0', true, undefined], ['call-t1-1', true, undefined]]);
  expect(answers.some((one) => one[0] === 'call-t1-2')).toBe(false);
  expect(p.heard.some((one) => one.action.type === 'chat/toolCallReady' && one.action.toolCallId === 'call-t1-2' && one.action.confirmed === 'not-needed')).toBe(false);
  await host.close();
});

it('an ask rule\'s question stays waiting after Allow All', async () => {
  const answers: Answer[] = [];
  const vault = join(dir, 'vault');
  mkdirSync(vault);
  const note = join(vault, 'notes.txt');
  writeFileSync(note, 'secret');
  const usersPath = join(dir, 'users.json');
  writeFileSync(usersPath, JSON.stringify({ users: [{ id: 'ana', roles: ['member'], token: '', ask: [`folder:${vault}`] }] }));
  const users = fileUsers({ path: usersPath });
  const host = createHost({
    path: dir, users, resources: fileResources(),
    agents: [asking(answers, [{ tool: 'Read', asked: { permissionKind: 'read', permissionPath: note } }])],
  });
  const token = await users.mint('ana');
  const p = listening();
  const client = host.accept(p);
  await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: 'ahpd://users', token } });
  await client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'echo' } });
  const chat = ((await client.handle({ method: 'subscribe', params: { channel: SESSION } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  await client.handle({ method: 'dispatchAction', params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'user' } } } } });
  await until(() => p.heard.some((one) => one.action.type === 'chat/toolCallReady' && one.action.turnId === 't1'), 'the question');
  await client.handle({ method: 'dispatchAction', params: { channel: SESSION, action: { type: 'session/configChanged', config: { autoApprove: 'autoApprove' } } } });
  await settle();
  expect(answers).toEqual([]);
  expect(p.heard.some((one) => one.action.type === 'chat/toolCallReady' && one.action.toolCallId === 'call-t1-0' && one.action.confirmed === 'not-needed')).toBe(false);
  await host.close();
});

it('a client tool\'s question stays waiting under Allow All', async () => {
  const answers: Answer[] = [];
  const { host, p, dispatch, turn } = await serving(asking(answers, [
    { tool: 'Read', asked: { permissionKind: 'read', permissionPath: join(files, 'a.txt') } },
    { tool: 'openFile', asked: { permissionKind: 'read', permissionPath: join(files, 'b.txt') }, contributor: { kind: 'client', clientId: 'window' } },
  ]));
  await turn('t1', 2);
  await dispatch(SESSION, { type: 'session/configChanged', config: { autoApprove: 'autoApprove' } });
  await until(() => answers.length >= 1, 'the approval');
  expect(answers).toEqual([['call-t1-0', true, undefined]]);
  expect(answers.some((one) => one[0] === 'call-t1-1')).toBe(false);
  expect(p.heard.some((one) => one.action.type === 'chat/toolCallReady' && one.action.toolCallId === 'call-t1-1' && one.action.confirmed === 'not-needed')).toBe(false);
  await host.close();
});

it('answers once after two config changes in a row', async () => {
  const answers: Answer[] = [];
  const { host, dispatch, turn } = await serving(asking(answers, [
    { tool: 'Read', asked: { permissionKind: 'read', permissionPath: join(files, 'a.txt') } },
  ]));
  await turn('t1', 1);
  await dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: ['Read'], deny: [] } } });
  await dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: ['Read'], deny: [] } } });
  await until(() => answers.length > 0, 'the approval');
  expect(answers).toEqual([['call-t1-0', true, undefined]]);
  await host.close();
});
