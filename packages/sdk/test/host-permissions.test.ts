/*
 * The questions a backend puts to a person about a tool call, as this host
 * puts them: VS Code's options where the backend offered none, Allow Once and
 * Skip for a tool the operator's rule makes ask, and the session's
 * `permissions`, where an "Allow in this Session" answer is kept and which
 * answer a later question themselves, as VS Code's `SessionPermissionManager`
 * owns them for every agent of its host.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/sessionPermissions.ts#L67-L76
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L1684-L1766
 */

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHost } from '../src/host.js';
import { filePersonRules } from '../src/access/personrules.js';
import { fileUsers } from '../src/access/users.js';
import { ROOT } from '../src/host/channels.js';
import { fileResources } from '../src/resources/resources.js';
import { echo } from '../../../examples/echo/agent.js';
import { parseAccessLine } from '../src/host/accesslines.js';
import type { Agent, Start } from '../src/types/agent.js';
import type { Bag } from '../src/types/common.js';
import type { HostOptions, HostTool } from '../src/types/host.js';
import type { Peer } from '../src/types/rpc.js';
import type { Session } from '../src/types/session.js';
import type { Users } from '../src/types/users.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';

const SESSION = 'ahp-session:/one';
/** The session's chat, which the host mints: read off the session's state by `serving`. */
let CHAT = '';

/*
 * The case's folder, and a home of its own beside it, so the folder is never
 * under a dot folder of the home, where no write is approved by itself, as a
 * temporary folder such as `~/.local/cache/tmp` would put it.
 */
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-permissions-'));
  const home = join(dir, 'home');
  mkdirSync(home);
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
});
afterEach(() => {
  vi.unstubAllEnvs();
  clearFolder(dir);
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

/** The turns a client heard start and has not heard end, completed or refused. */
const openTurns = (heard: readonly Heard[]): string[] => {
  const open = new Set<string>();
  for (const { action } of heard) {
    const id = String(action.turnId ?? '');
    if (action.type === 'chat/turnStarted') open.add(id);
    else if (action.type === 'chat/turnComplete' || action.type === 'chat/turnCancelled' || action.type === 'chat/error') open.delete(id);
  }
  return [...open];
};

/** One answer a backend was handed: the call, whether it was approved, and the option. */
type Answer = [string, boolean, string | undefined];

/**
 * The echo backend, asking a person about one call of `tool` in every turn it
 * is sent, and keeping every answer it is handed.
 */
const asking = (
  answers: Answer[],
  tool = 'bash',
  server?: { id: string; name: string },
  asked: Bag = {},
  starts: Start[] = [],
  sources: (string | undefined)[] = [],
): Agent => {
  const base = echo({ path: dir, pace: 50 });
  return {
    ...base,
    create: (start: Start): Session => {
      starts.push(start);
      const session = base.create(start) as Session;
      return {
        ...session,
        // An MCP server the backend loaded, which a call's contributor names by its id.
        ...(server === undefined ? {} : {
          sessionState: () => ({
            ...session.sessionState(),
            customizations: [{ type: 'mcpServer', id: server.id, uri: 'file:///servers.json', name: server.name, state: { status: 'ready' } }],
          }),
        }),
        sendMessage: (...args: Parameters<Session['sendMessage']>) => {
          session.sendMessage(...args);
          const turnId = args[0];
          const toolCallId = `call-${turnId}`;
          start.emit('chat', {
            type: 'chat/toolCallStart', turnId, toolCallId, toolName: tool, displayName: 'Bash',
            ...(server === undefined ? {} : { contributor: { kind: 'mcp', customizationId: server.id } }),
          });
          // The question, with whatever the backend says for the host's decision beside it.
          start.emit('chat', { type: 'chat/toolCallReady', turnId, toolCallId, invocationMessage: 'Run ls', toolInput: 'ls', confirmationTitle: 'Run Bash?', ...asked });
        },
        confirm: (toolCallId: string, approved: boolean, optionId?: string, decisionSource?: string) => {
          answers.push([toolCallId, approved, optionId]);
          sources.push(decisionSource);
          return true;
        },
      };
    },
  };
};

/**
 * A users file whose one role holds the grants and selectors given, the person
 * who holds it, and what that person signs in with. A session's owner is who
 * signed it in, so what they hold is what the access rules read.
 */
const keeper = async (grants: string[]): Promise<{ users: Users; at: { resource: string; token: string } }> => {
  const path = join(dir, 'users.json');
  writeFileSync(path, JSON.stringify({ roles: { keeper: grants }, users: [{ id: 'ana', roles: ['keeper'] }] }));
  const users = fileUsers({ path });
  const resource = users.resource.resource;
  if (typeof resource !== 'string') throw new Error('the users resource is unnamed');
  return { users, at: { resource, token: await users.mint('ana') } };
};

/** A host serving `agent`, with one client watching the root, the session and its chat. */
const serving = async (agent: Agent, over: Partial<HostOptions> = {}, as?: { resource: string; token: string }) => {
  const host = createHost({ path: dir, agents: [agent], resources: fileResources(), ...over });
  const p = listening();
  const client = host.accept(p);
  await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  if (as !== undefined) await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: as.resource, token: as.token } });
  await client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'echo' } });
  CHAT = ((await client.handle({ method: 'subscribe', params: { channel: SESSION } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: CHAT } });
  const dispatch = async (channel: string, action: Bag): Promise<void> => {
    await client.handle({ method: 'dispatchAction', params: { channel, action } });
    await settle();
  };
  /** A turn begun, and the question its backend puts in it, by a person or an automation. */
  const turn = async (turnId: string, kind = 'user'): Promise<Bag> => {
    // A start while the chat's turn runs is queued under a turn id of the host's
    // own (#41279), so a second turn waits for the one in front to end.
    await until(() => openTurns(p.heard).length === 0, 'the turn in front to end');
    await dispatch(CHAT, { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind } } });
    await until(() => p.heard.some((one) => one.action.type === 'chat/toolCallReady' && one.action.turnId === turnId), 'the question');
    await settle();
    return p.heard.find((one) => one.action.type === 'chat/toolCallReady' && one.action.turnId === turnId)!.action;
  };
  return { host, p, dispatch, turn };
};

/** VS Code's options, in its words. */
const STANDARD = [
  { id: 'allow-once', label: 'Allow Once', kind: 'approve' },
  { id: 'allow-session', label: 'Allow in this Session', kind: 'approve', group: 1 },
  { id: 'skip', label: 'Skip', kind: 'deny', group: 2 },
];

/** VS Code's options for a question nothing may keep an answer to. */
const ONCE = [
  { id: 'allow-once', label: 'Allow Once', kind: 'approve' },
  { id: 'skip', label: 'Skip', kind: 'deny', group: 2 },
];

it('offers VS Code\'s options, in its words, on a question its backend put with none', async () => {
  const answers: Answer[] = [];
  const { host, turn } = await serving(asking(answers));
  expect((await turn('t1')).options).toEqual(STANDARD);
  expect(answers).toEqual([]);
  await host.close();
});

/*
 * The operator's rule is the daemon's `eligibleForAutoApproval`, as VS Code's
 * host takes the setting from its policy value alone.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostManagedSettings.ts#L22-L42
 */
it('offers Allow Once and Skip alone where the operator\'s rule makes the tool ask, whatever the session allows', async () => {
  const answers: Answer[] = [];
  const { host, dispatch, turn } = await serving(asking(answers), { eligibleForAutoApproval: { bash: false } });
  await dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: ['bash'], deny: [] } } });
  const ready = await turn('t1');
  expect(ready.options).toEqual(ONCE);
  expect(ready.confirmed).toBeUndefined();
  expect(answers).toEqual([]);
  await host.close();
});

/*
 * The backend is told who decided, as VS Code's host hands its agent a
 * permission response's decision source: the host's rules for an answer they
 * made, which nobody was asked, and a client's own word for its decision.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L1696-L1765
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L1898-L1902
 */
it('tells the backend who decided: the host\'s rules, or the client in its own words', async () => {
  const allowed: (string | undefined)[] = [];
  const allowing = await serving(asking([], 'bash', undefined, {}, [], allowed));
  await allowing.dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: ['bash'], deny: [] } } });
  await allowing.turn('t1');
  await until(() => allowed.length > 0, 'the answer');
  expect(allowed).toEqual(['host_policy']);
  await allowing.host.close();

  const denied: (string | undefined)[] = [];
  const denying = await serving(asking([], 'bash', undefined, {}, [], denied));
  await denying.dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: [], deny: ['bash'] } } });
  await denying.dispatch(CHAT, { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'user' } } });
  await until(() => denied.length > 0, 'the refusal');
  expect(denied).toEqual(['host_policy']);
  await denying.host.close();

  const said: (string | undefined)[] = [];
  const asked = await serving(asking([], 'bash', undefined, {}, [], said));
  await asked.turn('t1');
  await asked.dispatch(CHAT, {
    type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-t1', approved: true, confirmed: 'user-action', selectedOptionId: 'allow-once',
    _meta: { 'agentHost.permissionDecisionSource': 'human_response' },
  });
  await asked.turn('t2');
  await asked.dispatch(CHAT, { type: 'chat/toolCallConfirmed', turnId: 't2', toolCallId: 'call-t2', approved: false, confirmed: 'user-action', selectedOptionId: 'skip' });
  await until(() => said.length > 1, 'both answers');
  expect(said).toEqual(['human_response', undefined]);
  await asked.host.close();
});

/*
 * `host_policy` is the host's own answer, so a client that names it as the
 * source of a person's answer has the backend told no source at all.
 */
it('tells the backend no source where a client names the host\'s policy as its own', async () => {
  const said: (string | undefined)[] = [];
  const { host, dispatch, turn } = await serving(asking([], 'bash', undefined, {}, [], said));
  await turn('t1');
  await dispatch(CHAT, {
    type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-t1', approved: true, confirmed: 'user-action', selectedOptionId: 'allow-once',
    _meta: { 'agentHost.permissionDecisionSource': 'host_policy' },
  });
  await until(() => said.length > 0, 'the answer');
  expect(said).toEqual([undefined]);
  await host.close();
});

/*
 * The rule is the daemon's setting alone: VS Code's host takes the setting's
 * policy value and declares no root config key for it, so a client's push of
 * one is kept as any key nobody declares is and asks about nothing.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostManagedSettings.ts#L22-L26
 */
it('reads the operator\'s rule from the daemon\'s setting alone, a client\'s root push of one asking about nothing', async () => {
  const { host, dispatch, turn } = await serving(asking([]));
  await dispatch(ROOT, { type: 'root/configChanged', config: { eligibleForAutoApproval: { bash: false } } });
  expect((await turn('t1')).options).toEqual(STANDARD);
  await host.close();
});

/*
 * An MCP server's tool is `<server>/<tool>` to the rule, its server the one the
 * call's contributor names among the session's customizations, as AHP names an
 * MCP tool's server on the call.
 * https://github.com/microsoft/agent-host-protocol/blob/v1.0.0/types/channels-chat/state.ts#L1338-L1344
 */
it('reads an MCP tool\'s server from the customization its call\'s contributor names', async () => {
  const tracker = { id: 'mcp:tracker', name: 'my.tracker' };
  const named = await serving(asking([], 'mcp__tracker__create', tracker), { eligibleForAutoApproval: { 'my.tracker/create': false } });
  expect((await named.turn('t1')).options).toEqual(ONCE);
  await named.host.close();
  const other = await serving(asking([], 'mcp__tracker__create', tracker), { eligibleForAutoApproval: { 'other.tracker/create': false } });
  expect((await other.turn('t1')).options).toEqual(STANDARD);
  await other.host.close();
});

/* A call no MCP server contributes is named by its full tool name alone. */
it('names an MCP tool a call carries no contributor for by its full tool name alone', async () => {
  const servers = await serving(asking([], 'mcp__my_tracker__create'), { eligibleForAutoApproval: { 'my.tracker/create': false, 'my_tracker/create': false } });
  expect((await servers.turn('t1')).options).toEqual(STANDARD);
  await servers.host.close();
  const full = await serving(asking([], 'mcp__my_tracker__create'), { eligibleForAutoApproval: { 'mcp__my_tracker__create': false } });
  expect((await full.turn('t1')).options).toEqual(ONCE);
  await full.host.close();
});

/*
 * A server a client's plugin contributes is a customization of the list the
 * host lays over the session, which no backend is handed, so the host stamps
 * its customization on the start of a call of it the backend named no
 * contributor for, as VS Code's Claude session stamps a call from the list it
 * holds.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L420-L441
 */
it('stamps the customization of an MCP server the session lists on the start of a call of it no contributor names', async () => {
  const base = echo({ path: dir, pace: 50 });
  const agent: Agent = {
    ...base,
    create: (start: Start): Session => {
      const session = base.create(start) as Session;
      return {
        ...session,
        sessionState: () => ({
          ...session.sessionState(),
          customizations: [{
            type: 'plugin', id: 'plugin:tools', uri: 'file:///plugin', name: 'tools',
            children: [{ type: 'mcpServer', id: 'mcp:tracker', uri: 'file:///plugin/.mcp.json', name: 'tracker', state: { status: 'ready' } }],
          }],
        }),
        sendMessage: (...args: Parameters<Session['sendMessage']>) => {
          session.sendMessage(...args);
          const turnId = args[0];
          start.emit('chat', { type: 'chat/toolCallStart', turnId, toolCallId: `call-${turnId}`, toolName: 'mcp__tracker__create', displayName: 'Create' });
          start.emit('chat', { type: 'chat/toolCallStart', turnId, toolCallId: `other-${turnId}`, toolName: 'mcp__other__create', displayName: 'Create' });
        },
      };
    },
  };
  const { host, p, dispatch } = await serving(agent);
  await dispatch(CHAT, { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'user' } } });
  const started = (id: string): Bag | undefined => p.heard.find((one) => one.action.type === 'chat/toolCallStart' && one.action.toolCallId === id)?.action;
  await until(() => started('other-t1') !== undefined, 'the starts');
  expect(started('call-t1')?.contributor).toEqual({ kind: 'mcp', customizationId: 'mcp:tracker' });
  expect(started('other-t1')).not.toHaveProperty('contributor');
  await host.close();
});

/*
 * A call no client and no MCP server of the session contributes is a
 * server-side tool's, as AHP has a call say whose tool it runs, and one of the
 * tools this host offered is `host/<name>` to the rule, read from the call's
 * tool name as an MCP client names a server's tool: a backend that reaches the
 * host's tools through a server of its own is asked as one that calls them by
 * name.
 * https://github.com/microsoft/agent-host-protocol/blob/v1.0.0/types/channels-chat/state.ts#L1321-L1346
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeServerToolMcpServer.ts#L21
 */
it('reads a host tool on a call no client and no MCP server contributes, whatever server its backend names it on', async () => {
  const notify: HostTool = { definition: { name: 'notify', inputSchema: { type: 'object', properties: {} } }, run: () => 'sent' };
  const named = { eligibleForAutoApproval: { 'host/notify': false }, tools: [notify] };
  const prefixed = await serving(asking([], 'mcp__host__notify'), named);
  expect((await prefixed.turn('t1')).options).toEqual(ONCE);
  await prefixed.host.close();
  const bare = await serving(asking([], 'notify'), named);
  expect((await bare.turn('t1')).options).toEqual(ONCE);
  await bare.host.close();
  const other = await serving(asking([], 'mcp__host__notify'), { eligibleForAutoApproval: { 'host/ping': false }, tools: [notify] });
  expect((await other.turn('t1')).options).toEqual(STANDARD);
  await other.host.close();
});

it('keeps an Allow in this Session answer in the session\'s permissions, and answers the next question about the tool itself', async () => {
  const answers: Answer[] = [];
  const { host, p, dispatch, turn } = await serving(asking(answers));
  await turn('t1');
  p.heard.length = 0;
  await dispatch(CHAT, { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-t1', approved: true, confirmed: 'user-action', selectedOptionId: 'allow-session' });
  expect(answers).toEqual([['call-t1', true, 'allow-session']]);
  const kept = p.heard.filter((one) => one.channel === SESSION && one.action.type === 'session/configChanged');
  expect(kept.map((one) => [one.action.config, one.origin])).toEqual([[{ permissions: { allow: ['bash'], deny: [] } }, undefined]]);
  await until(() => p.heard.some((one) => one.action.type === 'chat/turnComplete' && one.action.turnId === 't1'), 'the first turn');

  const ready = await turn('t2');
  expect(ready).toEqual({ type: 'chat/toolCallReady', turnId: 't2', toolCallId: 'call-t2', invocationMessage: 'Run ls', toolInput: 'ls', confirmed: 'not-needed' });
  expect(answers).toEqual([['call-t1', true, 'allow-session'], ['call-t2', true, undefined]]);
  await host.close();
});

/*
 * A call the permissions deny is refused before its question reaches any
 * client: no question and no confirmation is said, and the backend is handed
 * the refusal, as VS Code's host answers its agent.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L1696-L1733
 */
it('refuses a call the session\'s permissions deny before any client is asked, and hands its backend the refusal', async () => {
  const answers: Answer[] = [];
  const { host, p, dispatch } = await serving(asking(answers));
  await dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: ['bash'], deny: ['bash'] } } });
  await dispatch(CHAT, { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'user' } } });
  await until(() => answers.length > 0, 'the refusal');
  await settle();
  expect(answers).toEqual([['call-t1', false, undefined]]);
  expect(p.heard.filter((one) => one.channel === CHAT
    && (one.action.type === 'chat/toolCallReady' || one.action.type === 'chat/toolCallConfirmed'))).toEqual([]);
  await host.close();
});

/** A turn begun with no question waited for, for the calls the host answers or refuses before any client is asked. */
const begin = async (dispatch: (channel: string, action: Bag) => Promise<void>, turnId: string): Promise<void> => {
  await dispatch(CHAT, { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'user' } } });
};

/*
 * What a backend's question says for the host's decision is the host's alone,
 * as VS Code's agents raise a pending confirmation beside the action.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agent.ts#L1499-L1541
 */
it('takes a question\'s host-only fields off before any client is sent it', async () => {
  const answers: Answer[] = [];
  const { host, turn } = await serving(asking(answers, 'bash', undefined, {
    permissionKind: 'shell', shellCommand: 'ls -la', shellLanguage: 'bash', requestSandboxBypass: false, managedApprovalRequired: false,
  }));
  const ready = await turn('t1');
  for (const key of ['permissionKind', 'permissionPath', 'permissionUrl', 'shellCommand', 'shellLanguage', 'requestSandboxBypass', 'managedApprovalRequired']) {
    expect(ready).not.toHaveProperty(key);
  }
  await host.close();
});

/** A people directory of two admins and a member who holds no `config` grant, each signed in by the token that names them. */
const people = (): Users => ({
  resource: { resource: 'ahpd://users', resource_name: 'ahpd users', authorization_servers: ['ahpd://users'], required: false },
  verify: async (token) => (token === 'ana' || token === 'bo' ? { id: token, roles: ['admin'], can: () => true }
    : token === 'cy' ? { id: token, roles: ['member'], can: (grant: string) => !grant.startsWith('config:') } : undefined),
  list: async () => [],
  grantsOfRoles: async () => [],
  grantsOfPerson: async () => undefined,
  add: async () => {},
  roles: async () => [],
  addRole: async () => {},
  removeRole: async () => false,
  teams: async () => [],
  projects: async () => [],
  addTeam: async () => {},
  addProject: async () => {},
  removeTeam: async () => false,
  removeProject: async () => false,
  remove: async () => false,
  mint: async () => 'ana',
});

/*
 * On a host with users, a person's turn gets a session's approvals only in a
 * session that person owns, as `getAutoApproval` answered at e388d12f5. A turn
 * nobody at a keyboard sent - one whose message is not a person's - gets the
 * owner's as `unattendedAutoApprove` says, and none when a sender other than
 * the owner is known for it.
 */
const whoseTurn = async (over: Partial<HostOptions> = {}, { command = 'ls', owner = 'ana' }: { command?: string; owner?: string } = {}) => {
  const answers: Answer[] = [];
  const starts: Start[] = [];
  const host = createHost({
    path: dir, resources: fileResources(), users: people(),
    agents: [asking(answers, 'bash', undefined, { permissionKind: 'shell', shellCommand: command, shellLanguage: 'bash' }, starts)],
    ...over,
  });
  const signedIn = async (token: string) => {
    const p = listening();
    const client = host.accept(p);
    await client.handle({ method: 'initialize', params: { clientId: token, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
    await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: 'ahpd://users', token } });
    return { p, client };
  };
  const ana = await signedIn('ana');
  const bo = await signedIn('bo');
  const cy = await signedIn('cy');
  const owning = { ana, bo, cy }[owner as 'ana' | 'bo' | 'cy'];
  await owning.client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'echo' } });
  // The chat the host minted for the owner's session, read off its state.
  const chat = ((await owning.client.handle({ method: 'subscribe', params: { channel: SESSION } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  for (const one of [ana, bo, cy]) {
    if (one !== owning) await one.client.handle({ method: 'subscribe', params: { channel: SESSION } });
    await one.client.handle({ method: 'subscribe', params: { channel: chat } });
  }
  /** The question a turn sent by `who`, with its message from `kind`, raised, once it is put. */
  const ask = async (who: typeof ana, turnId: string, kind = 'user'): Promise<Bag | undefined> => {
    // A start while the chat's turn runs is queued under a host turn id (#41279).
    await until(() => openTurns(who.p.heard).length === 0, 'the turn in front to end');
    await who.client.handle({
      method: 'dispatchAction',
      params: { channel: chat, action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind } } } },
    });
    const ready = (): Bag | undefined => who.p.heard.find((one) => one.action.type === 'chat/toolCallReady' && one.action.turnId === turnId)?.action;
    await until(() => ready() !== undefined, 'the question');
    return ready();
  };
  /** `who`'s answer to a turn's question, by the option it picks. */
  const answer = async (who: typeof ana, turnId: string, selectedOptionId: string): Promise<void> => {
    await who.client.handle({
      method: 'dispatchAction',
      params: { channel: chat, action: { type: 'chat/toolCallConfirmed', turnId, toolCallId: `call-${turnId}`, approved: true, confirmed: 'user-action', selectedOptionId } },
    });
    await settle();
  };
  return { host, ana, bo, cy, ask, answer, answers, chat, starts };
};

it('asks about a command the terminal rules approve in a turn somebody other than the session\'s owner sent', async () => {
  const { host, bo, ask, answers } = await whoseTurn();
  const ready = await ask(bo, 't1');
  expect(ready?.confirmed).toBeUndefined();
  expect(typeof ready?.confirmationTitle).toBe('string');
  await settle();
  expect(answers).toEqual([]);
  await host.close();
});

it('answers the same command by the terminal rules in the session owner\'s own turn', async () => {
  const { host, ana, ask, answers } = await whoseTurn();
  expect((await ask(ana, 't1'))?.confirmed).toBe('not-needed');
  await until(() => answers.length > 0, 'the approval');
  expect(answers).toEqual([['call-t1', true, undefined]]);
  await host.close();
});

it('answers a turn nobody at a keyboard sent by the owner\'s approvals unless unattendedAutoApprove is off', async () => {
  const on = await whoseTurn();
  expect((await on.ask(on.ana, 't1', 'automation'))?.confirmed).toBe('not-needed');
  await on.host.close();
  const off = await whoseTurn({ unattendedAutoApprove: false });
  expect((await off.ask(off.ana, 't1', 'automation'))?.confirmed).toBeUndefined();
  await off.host.close();
});

it('gives no approvals to a turn that is no person\'s when a sender other than the owner is known for it', async () => {
  const { host, bo, ask } = await whoseTurn();
  expect((await ask(bo, 't1', 'tool'))?.confirmed).toBeUndefined();
  await host.close();
});

/*
 * A question reads the session's rules, then the rules the session's owner
 * keeps, then the host's: a person's own rule answers in the sessions they own
 * and in nobody else's, and a deny there refuses the call.
 */
it('answers a command by the rules the session\'s owner keeps, and by nobody else\'s', async () => {
  const kept = join(dir, 'permissions');
  filePersonRules(kept).grant('bo', ['Shell(make *)']);
  const others = await whoseTurn({ personPermissionsDir: kept }, { command: 'make build' });
  expect((await others.ask(others.ana, 't1'))?.confirmed).toBeUndefined();
  await others.host.close();

  filePersonRules(kept).grant('ana', ['Shell(make *)']);
  const own = await whoseTurn({ personPermissionsDir: kept }, { command: 'make build' });
  expect((await own.ask(own.ana, 't1'))?.confirmed).toBe('not-needed');
  await own.host.close();
});

it('refuses a command a rule the session\'s owner keeps denies', async () => {
  const kept = join(dir, 'permissions');
  mkdirSync(kept, { recursive: true });
  writeFileSync(join(kept, 'ana.json'), JSON.stringify({ permissions: { allow: [], deny: ['Shell(make *)'] } }));
  const { host, ana, answers, chat } = await whoseTurn({ personPermissionsDir: kept }, { command: 'make build' });
  await ana.client.handle({
    method: 'dispatchAction',
    params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'user' } } } },
  });
  await until(() => answers.length > 0, 'the refusal');
  expect(answers).toEqual([['call-t1', false, undefined]]);
  await host.close();
});

/*
 * On a host with users, the approval settings a window pushes are its person's
 * own: an admin's push changes the admin's sessions and nobody else's, and a
 * member's push applies to the member's.
 */
it('answers a command by the rules the session\'s owner pushed, and by no other person\'s', async () => {
  const kept = join(dir, 'permissions');
  /** A push of the approval settings from one window. */
  const pushing = async (who: { client: { handle: (request: { method: string; params: Bag }) => Promise<unknown> } }, config: Bag): Promise<void> => {
    await who.client.handle({ method: 'dispatchAction', params: { channel: ROOT, action: { type: 'root/configChanged', config } } });
    await settle();
  };
  const others = await whoseTurn({ personPermissionsDir: kept }, { command: 'make build' });
  await pushing(others.bo, { terminalAutoApproveRules: { 'make build': true } });
  expect((await others.ask(others.ana, 't1'))?.confirmed).toBeUndefined();
  await pushing(others.ana, { terminalAutoApproveRules: { 'make build': true } });
  expect((await others.ask(others.ana, 't2'))?.confirmed).toBe('not-needed');
  await others.host.close();

  const member = await whoseTurn({ personPermissionsDir: kept }, { command: 'make build', owner: 'cy' });
  await pushing(member.cy, { terminalAutoApproveRules: { 'make build': true } });
  expect((await member.ask(member.cy, 't1'))?.confirmed).toBe('not-needed');
  await member.host.close();
});

/*
 * The auto-approval restriction a window pushes from its policy is its
 * person's own on a host with users, as the three keys before it are: it holds
 * in the sessions they own, no other person's push lifts it, and a session
 * whose owner keeps none reads the host's.
 */
it('holds a person\'s own auto-approval restriction in their sessions, whatever another person pushes', async () => {
  const kept = join(dir, 'permissions');
  /** A push of root config keys from one window. */
  const pushing = async (who: { client: { handle: (request: { method: string; params: Bag }) => Promise<unknown> } }, config: Bag, replace = false): Promise<void> => {
    await who.client.handle({ method: 'dispatchAction', params: { channel: ROOT, action: { type: 'root/configChanged', config, ...(replace ? { replace: true } : {}) } } });
    await settle();
  };
  /** The session's `autoApprove` turned on by its owner's Allow All on turn `t0`, once that turn ends. */
  const approving = async (one: Awaited<ReturnType<typeof whoseTurn>>, who: Awaited<ReturnType<typeof whoseTurn>>['ana']): Promise<void> => {
    await one.ask(who, 't0');
    await one.answer(who, 't0', 'allow-all-session');
    await until(() => who.p.heard.some((heard) => heard.action.type === 'chat/turnComplete' && heard.action.turnId === 't0'), 'the first turn');
  };
  const ana = await whoseTurn({ personPermissionsDir: kept }, { command: 'make build' });
  await approving(ana, ana.ana);
  expect((await ana.ask(ana.ana, 't1'))?.confirmed).toBe('not-needed');
  await until(() => ana.ana.p.heard.some((heard) => heard.action.type === 'chat/turnComplete' && heard.action.turnId === 't1'), 'the second turn');
  await pushing(ana.ana, { autoApprovePolicyRestricted: true });
  expect((await ana.ask(ana.ana, 't2'))?.confirmed).toBeUndefined();
  await pushing(ana.bo, { autoApprovePolicyRestricted: false });
  await ana.answer(ana.ana, 't2', 'skip');
  await until(() => ana.ana.p.heard.some((heard) => heard.action.type === 'chat/turnComplete' && heard.action.turnId === 't2'), 'the third turn');
  expect((await ana.ask(ana.ana, 't3'))?.confirmed).toBeUndefined();
  expect(filePersonRules(kept).settings('bo')).toEqual({ autoApprovePolicyRestricted: false });
  await ana.host.close();

  const bo = await whoseTurn({ personPermissionsDir: kept }, { command: 'make build', owner: 'bo' });
  await approving(bo, bo.bo);
  expect((await bo.ask(bo.bo, 't1'))?.confirmed).toBe('not-needed');
  expect(bo.starts.at(-1)?.autoApprovePolicyRestricted).toBeUndefined();
  await bo.host.close();

  const again = await whoseTurn({ personPermissionsDir: kept }, { command: 'make build' });
  expect(again.starts.at(-1)?.autoApprovePolicyRestricted).toBe(true);
  await again.host.close();

  const host = await whoseTurn({ personPermissionsDir: kept }, { command: 'make build', owner: 'cy' });
  await pushing(host.ana, { autoApprovePolicyRestricted: true }, true);
  expect(((await host.ask(host.cy, 't1'))?.options as Bag[]).map((one) => one.id)).not.toContain('allow-all-session');
  await host.host.close();
});

it('asks every command in a session whose owner turned the table off, though the host\'s is on', async () => {
  const kept = join(dir, 'permissions');
  const { host, ana, ask } = await whoseTurn({ personPermissionsDir: kept });
  expect((await ask(ana, 't1'))?.confirmed).toBe('not-needed');
  await ana.client.handle({ method: 'dispatchAction', params: { channel: ROOT, action: { type: 'root/configChanged', config: { terminalAutoApproveEnabled: false } } } });
  await settle();
  expect((await ask(ana, 't2'))?.confirmed).toBeUndefined();
  await host.close();
});

/** The options a question about `make build` offers, by level. */
const MAKE_SESSION = [
  { id: 'allow-session-rules:["Shell(make *)"]', label: 'Allow `make …` in this Session', kind: 'approve' },
  { id: 'allow-session-rules:["Shell(make build)"]', label: 'Allow Exact Command in this Session', kind: 'approve' },
];
const MAKE_PERSON = [
  { id: 'allow-person-rules:["Shell(make *)"]', label: 'Always Allow `make …` for Me', kind: 'approve' },
  { id: 'allow-person-rules:["Shell(make build)"]', label: 'Always Allow Exact Command for Me', kind: 'approve' },
];
const MAKE_HOST = [
  { id: 'allow-always-rules:["Shell(make *)"]', label: 'Always Allow `make …` for Everyone', kind: 'approve' },
  { id: 'allow-always-rules:["Shell(make build)"]', label: 'Always Allow Exact Command for Everyone', kind: 'approve' },
];
const ALLOW_ALL = { id: 'allow-all-session', label: 'Allow All Commands in this Session', kind: 'approve' };
const grouped = (group: number, options: Bag[]): Bag[] => options.map((one) => ({ ...one, group }));

/*
 * On a host with users a question offers the session's level, the level of
 * the person who answers, "for Me", the host's, "for Everyone", only where the
 * session's owner holds `config:permissions`, and Allow All last, each in a
 * group of its own, as the approved mockup draws them.
 */
it('offers a member the session\'s level, their own and Allow All, and an admin the host\'s besides', async () => {
  const member = await whoseTurn({}, { command: 'make build', owner: 'cy' });
  expect((await member.ask(member.cy, 't1'))?.options).toEqual([
    { id: 'allow-once', label: 'Allow Once', kind: 'approve' },
    ...grouped(1, MAKE_SESSION), ...grouped(2, MAKE_PERSON), ...grouped(3, [ALLOW_ALL]),
    { id: 'skip', label: 'Skip', kind: 'deny', group: 4 },
  ]);
  await member.host.close();

  const admin = await whoseTurn({}, { command: 'make build' });
  expect((await admin.ask(admin.ana, 't1'))?.options).toEqual([
    { id: 'allow-once', label: 'Allow Once', kind: 'approve' },
    ...grouped(1, MAKE_SESSION), ...grouped(2, MAKE_PERSON), ...grouped(3, MAKE_HOST), ...grouped(4, [ALLOW_ALL]),
    { id: 'skip', label: 'Skip', kind: 'deny', group: 5 },
  ]);
  await admin.host.close();
});

it('offers no grant for a command the table denies, since no allow rule would approve it', async () => {
  const { host, cy, ask } = await whoseTurn({}, { command: 'rm b.txt', owner: 'cy' });
  expect((await ask(cy, 't1'))?.options).toEqual([
    { id: 'allow-once', label: 'Allow Once', kind: 'approve' },
    { ...ALLOW_ALL, group: 1 },
    { id: 'skip', label: 'Skip', kind: 'deny', group: 2 },
  ]);
  await host.close();
});

/*
 * A wrapper runs the command after it, so a question names that command in
 * its grants, and a denied command behind a wrapper is offered none.
 */
it('offers the grant of the command a wrapper runs, never the wrapper\'s', async () => {
  const wrapped = await whoseTurn({}, { command: 'timeout 60 make build', owner: 'cy' });
  const ids = ((await wrapped.ask(wrapped.cy, 't1'))?.options as Bag[]).map((one) => one.id);
  expect(ids).toContain('allow-session-rules:["Shell(make *)"]');
  expect(ids.filter((id) => String(id).includes('Shell(timeout *)'))).toEqual([]);
  await wrapped.host.close();

  const denied = await whoseTurn({}, { command: 'command rm b.txt', owner: 'cy' });
  expect((await denied.ask(denied.cy, 't1'))?.options).toEqual([
    { id: 'allow-once', label: 'Allow Once', kind: 'approve' },
    { ...ALLOW_ALL, group: 1 },
    { id: 'skip', label: 'Skip', kind: 'deny', group: 2 },
  ]);
  await denied.host.close();
});

it('refuses a command behind a wrapper that a rule the session\'s owner keeps denies', async () => {
  const kept = join(dir, 'permissions');
  mkdirSync(kept, { recursive: true });
  writeFileSync(join(kept, 'ana.json'), JSON.stringify({ permissions: { allow: [], deny: ['Shell(make *)'] } }));
  const { host, ana, answers, chat } = await whoseTurn({ personPermissionsDir: kept }, { command: 'command make build' });
  await ana.client.handle({
    method: 'dispatchAction',
    params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'user' } } } },
  });
  await until(() => answers.length > 0, 'the refusal');
  expect(answers).toEqual([['call-t1', false, undefined]]);
  await host.close();
});

it('offers VS Code\'s levels and labels on a host with no users file, and Allow All', async () => {
  const { host, turn } = await serving(asking([], 'bash', undefined, { permissionKind: 'shell', shellCommand: 'make build', shellLanguage: 'bash' }));
  expect((await turn('t1')).options).toEqual([
    { id: 'allow-once', label: 'Allow Once', kind: 'approve' },
    ...grouped(1, [...MAKE_SESSION,
      { id: 'allow-always-rules:["Shell(make *)"]', label: 'Always Allow `make …`', kind: 'approve' },
      { id: 'allow-always-rules:["Shell(make build)"]', label: 'Always Allow Exact Command', kind: 'approve' }]),
    { ...ALLOW_ALL, group: 2 },
    { id: 'skip', label: 'Skip', kind: 'deny', group: 3 },
  ]);
  await host.close();
});

/*
 * "Allow All Commands in this Session" turns on the session's `autoApprove`,
 * which answers the next question; where the operator sets
 * `autoApprovePolicyRestricted` it is not offered, and an answer naming it is
 * refused and the call keeps asking.
 */
it('turns on the session\'s autoApprove for Allow All, and refuses it where the policy is restricted', async () => {
  const answers: Answer[] = [];
  const shell = { permissionKind: 'shell', shellCommand: 'make build', shellLanguage: 'bash' };
  const open = await serving(asking(answers, 'bash', undefined, shell));
  await open.turn('t1');
  await open.dispatch(CHAT, { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-t1', approved: true, confirmed: 'user-action', selectedOptionId: 'allow-all-session' });
  expect(open.p.heard.filter((one) => one.action.type === 'session/configChanged').map((one) => one.action.config)).toEqual([{ autoApprove: 'autoApprove' }]);
  await until(() => open.p.heard.some((one) => one.action.type === 'chat/turnComplete' && one.action.turnId === 't1'), 'the first turn');
  expect((await open.turn('t2')).confirmed).toBe('not-needed');
  await open.host.close();

  const restrictedAnswers: Answer[] = [];
  const restricted = await serving(asking(restrictedAnswers, 'bash', undefined, shell));
  await restricted.dispatch(ROOT, { type: 'root/configChanged', config: { autoApprovePolicyRestricted: true } });
  expect(((await restricted.turn('t1')).options as Bag[]).map((one) => one.id)).not.toContain('allow-all-session');
  await restricted.dispatch(CHAT, { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-t1', approved: true, confirmed: 'user-action', selectedOptionId: 'allow-all-session' });
  expect(restrictedAnswers).toEqual([]);
  expect(restricted.p.heard.some((one) => one.action.type === 'session/configChanged')).toBe(false);
  await restricted.host.close();
});

/*
 * A "for Me" answer keeps its rules for the person who answered, and tells no
 * other client. The host's rules apply to every session, so only a person with
 * `config:permissions` writes them; anyone else's host grant stays in the
 * session.
 */
it('keeps a for Me grant for the person who answered, and a host grant in the session without config:permissions', async () => {
  const kept = join(dir, 'permissions');
  const forMe = await whoseTurn({ personPermissionsDir: kept }, { command: 'make build' });
  await forMe.ask(forMe.ana, 't1');
  await forMe.answer(forMe.cy, 't1', 'allow-person-rules:["Shell(make *)"]');
  expect(filePersonRules(kept).read('cy')).toEqual({ allow: ['Shell(make *)'], deny: [] });
  expect(filePersonRules(kept).read('ana')).toBeUndefined();
  expect(forMe.cy.p.heard.some((one) => one.action.type === 'root/configChanged' || one.action.type === 'session/configChanged')).toBe(false);
  await forMe.host.close();

  const member = await whoseTurn({ personPermissionsDir: kept }, { command: 'make build' });
  await member.ask(member.ana, 't1');
  await member.answer(member.cy, 't1', 'allow-always-rules:["Shell(make *)"]');
  expect(member.cy.p.heard.filter((one) => one.action.type === 'root/configChanged')).toEqual([]);
  expect(member.cy.p.heard.filter((one) => one.action.type === 'session/configChanged').map((one) => one.action.config))
    .toEqual([{ permissions: { allow: ['Shell(make *)'], deny: [] } }]);
  await member.host.close();

  const admin = await whoseTurn({ personPermissionsDir: kept }, { command: 'make build' });
  await admin.ask(admin.ana, 't1');
  await admin.answer(admin.bo, 't1', 'allow-always-rules:["Shell(make *)"]');
  expect(admin.bo.p.heard.filter((one) => one.action.type === 'root/configChanged').map((one) => one.action.config))
    .toEqual([{ permissions: { allow: ['Shell(make *)'], deny: [] } }]);
  await admin.host.close();
});

/*
 * A `Shell` rule with a specifier names the commands of a line, and one that
 * denies refuses the call before anybody is asked, as VS Code's host reads
 * its permission rules.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/sessionPermissions.ts#L397-L425
 */
it('refuses a command a session\'s Shell rule denies before any client is asked', async () => {
  const answers: Answer[] = [];
  const { host, p, dispatch } = await serving(asking(answers, 'bash', undefined, { permissionKind: 'shell', shellCommand: 'git status && rm -rf build', shellLanguage: 'bash' }));
  await dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: [], deny: ['Shell(rm *)'] } } });
  await begin(dispatch, 't1');
  await until(() => answers.length > 0, 'the refusal');
  expect(answers).toEqual([['call-t1', false, undefined]]);
  expect(p.heard.some((one) => one.action.type === 'chat/toolCallReady')).toBe(false);
  await host.close();
});

/*
 * A read inside the session's working folder needs no approval, as VS Code's
 * host answers one.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/sessionPermissions.ts#L345-L361
 */
it('answers a read inside the session\'s working folder itself', async () => {
  const answers: Answer[] = [];
  const { host, turn } = await serving(asking(answers, 'Read', undefined, { permissionKind: 'read', permissionPath: join(dir, 'notes.txt') }));
  const ready = await turn('t1');
  expect(ready.confirmed).toBe('not-needed');
  expect(ready).not.toHaveProperty('options');
  await until(() => answers.length > 0, 'the approval');
  expect(answers).toEqual([['call-t1', true, undefined]]);
  await host.close();
});

/*
 * A fetch's question offers its host, in the session and always, between
 * Allow Once and Skip, and an Always Allow is kept in the host's own
 * `permissions`, for this start and the next, and answers the next fetch
 * there, as VS Code's host offers and keeps one.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/sessionPermissions.ts#L1024-L1036
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/sessionPermissions.ts#L636-L646
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentConfigurationService.ts#L1275-L1282
 */
it('offers a fetch\'s host in the session and always, and keeps an Always Allow in the host\'s permissions', async () => {
  const answers: Answer[] = [];
  let kept: Record<string, unknown> = {};
  const store = { read: () => kept, write: (values: Record<string, unknown>) => { kept = values; } };
  const { host, p, dispatch, turn } = await serving(asking(answers, 'WebFetch', undefined, { permissionKind: 'url', permissionUrl: 'https://example.com/docs' }), { rootConfigStore: store });
  const always = 'allow-always-rules:["WebFetch(example.com)"]';
  expect((await turn('t1')).options).toEqual([
    { id: 'allow-once', label: 'Allow Once', kind: 'approve' },
    { id: 'allow-session-rules:["WebFetch(example.com)"]', label: 'Allow Fetching example.com in this Session', kind: 'approve', group: 1 },
    { id: always, label: 'Always Allow Fetching example.com', kind: 'approve', group: 1 },
    { id: 'skip', label: 'Skip', kind: 'deny', group: 2 },
  ]);
  await dispatch(CHAT, { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-t1', approved: true, confirmed: 'user-action', selectedOptionId: always });
  expect(p.heard.filter((one) => one.channel === ROOT && one.action.type === 'root/configChanged').map((one) => one.action.config))
    .toEqual([{ permissions: { allow: ['WebFetch(example.com)'], deny: [] } }]);
  expect(kept).toEqual({ permissions: { allow: ['WebFetch(example.com)'], deny: [] } });
  await until(() => p.heard.some((one) => one.action.type === 'chat/turnComplete' && one.action.turnId === 't1'), 'the first turn');
  expect((await turn('t2')).confirmed).toBe('not-needed');
  await host.close();
});

/*
 * A fetch's grant and its label use the URL's host, port included, so a grant
 * for `http://localhost:3000/x` is `WebFetch(http://localhost:3000)` and
 * matches that port alone.
 */
it('offers a fetch\'s host with its port in the grant and its label', async () => {
  const answers: Answer[] = [];
  const { host, turn } = await serving(asking(answers, 'WebFetch', undefined, { permissionKind: 'url', permissionUrl: 'http://localhost:3000/x' }));
  expect((await turn('t1')).options).toEqual([
    { id: 'allow-once', label: 'Allow Once', kind: 'approve' },
    { id: 'allow-session-rules:["WebFetch(http://localhost:3000)"]', label: 'Allow Fetching http://localhost:3000 in this Session', kind: 'approve', group: 1 },
    { id: 'allow-always-rules:["WebFetch(http://localhost:3000)"]', label: 'Always Allow Fetching http://localhost:3000', kind: 'approve', group: 1 },
    { id: 'skip', label: 'Skip', kind: 'deny', group: 2 },
  ]);
  await host.close();
});

it('answers a fetch the port grant names, and not one of the default port alone', async () => {
  const answers: Answer[] = [];
  const named = await serving(asking(answers, 'WebFetch', undefined, { permissionKind: 'url', permissionUrl: 'http://localhost:3000/y' }));
  await named.dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: ['WebFetch(http://localhost:3000)'], deny: [] } } });
  expect((await named.turn('t1')).confirmed).toBe('not-needed');
  await named.host.close();

  const other: Answer[] = [];
  const bare = await serving(asking(other, 'WebFetch', undefined, { permissionKind: 'url', permissionUrl: 'http://localhost/y' }));
  await bare.dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: ['WebFetch(http://localhost:3000)'], deny: [] } } });
  expect((await bare.turn('t1')).confirmed).toBeUndefined();
  await bare.host.close();
});

/*
 * A `WebFetch` rule is read by VS Code's URL approval, which normalizes a URL
 * for trust before it matches: a GitHub path is read without its case.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/permissionRules.ts#L242-L251
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/url/common/trustedDomains.ts#L66-L78
 */
it('answers a fetch a WebFetch rule names as VS Code\'s URL approval reads it, a GitHub path whatever its case', async () => {
  const answers: Answer[] = [];
  const { host, dispatch, turn } = await serving(asking(answers, 'WebFetch', undefined, { permissionKind: 'url', permissionUrl: 'https://github.com/Microsoft/VSCode/issues/1' }));
  await dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: ['WebFetch(github.com/microsoft/vscode)'], deny: [] } } });
  expect((await turn('t1')).confirmed).toBe('not-needed');
  await host.close();
});

/*
 * A `Read` rule's glob is matched by VS Code's glob, where a trailing `/**`
 * names the folder itself as well as everything under it.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/permissionRules.ts#L254-L287
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/base/common/glob.ts#L51-L62
 */
it('answers a read of a folder a Read grant names with VS Code\'s glob, the folder itself included', async () => {
  const answers: Answer[] = [];
  const other = `${realpathSync(dir)}-other`;
  const { host, dispatch, turn } = await serving(asking(answers, 'Read', undefined, { permissionKind: 'read', permissionPath: other }));
  // `//` and the absolute path, whose Windows spelling starts with its drive.
  const absolute = other.startsWith('/') ? other : `/${other}`;
  await dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: [`Read(/${absolute}/**)`], deny: [] } } });
  expect((await turn('t1')).confirmed).toBe('not-needed');
  await host.close();
});

/*
 * A `Shell` rule written as a regular expression that matches the empty
 * string names no command, as VS Code's rules read one, unless it is `.*`.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/permissionRules.ts#L141-L161
 */
it('names no command by a Shell regular expression that matches the empty string', async () => {
  const answers: Answer[] = [];
  const { host, dispatch, turn } = await serving(asking(answers, 'bash', undefined, { permissionKind: 'shell', shellCommand: 'frobnicate --all', shellLanguage: 'bash' }));
  await dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: ['Shell(/x*/)'], deny: [] } } });
  expect((await turn('t1')).confirmed).toBeUndefined();
  expect(answers).toEqual([]);
  await host.close();
});

/*
 * The edit patterns are read as VS Code's host reads them: from an approved
 * start, each matching pattern setting the answer, so the last one decides.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/sessionPermissions.ts#L873-L886
 */
it('answers a write inside the folder that the last matching edit pattern allows', async () => {
  const answers: Answer[] = [];
  const { host, dispatch, turn } = await serving(asking(answers, 'Write', undefined, { permissionKind: 'write', permissionPath: join(dir, 'secret', 'ok.txt') }));
  await dispatch(ROOT, { type: 'root/configChanged', config: { editAutoApprovePatterns: { '**/*': true, '**/secret/**': false, '**/secret/ok.txt': true } } });
  expect((await turn('t1')).confirmed).toBe('not-needed');
  await host.close();
});

/*
 * A question that asks to leave the sandbox is put to a person whatever Allow
 * All says, with Allow and Skip, and marked so its answer keeps nothing, as
 * VS Code's host puts one.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/sessionPermissions.ts#L268-L273
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/sessionPermissions.ts#L566-L597
 */
it('puts a question that asks to leave the sandbox to a person under Allow All, with Allow and Skip, and keeps nothing from it', async () => {
  const answers: Answer[] = [];
  const { host, p, dispatch, turn } = await serving(asking(answers, 'bash', undefined, { permissionKind: 'shell', shellCommand: 'ls', shellLanguage: 'bash', requestSandboxBypass: true }));
  await dispatch(ROOT, { type: 'root/configChanged', config: { globalAutoApproveEnabled: true } });
  const ready = await turn('t1');
  expect(ready.options).toEqual([{ id: 'allow-once', label: 'Allow', kind: 'approve' }, { id: 'skip', label: 'Skip', kind: 'deny', group: 2 }]);
  expect((ready._meta as Bag | undefined)?.['agentHost.sandboxBypass']).toBe(true);
  p.heard.length = 0;
  await dispatch(CHAT, { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-t1', approved: true, confirmed: 'user-action', selectedOptionId: 'allow-once' });
  expect(p.heard.some((one) => one.action.type === 'session/configChanged' || one.action.type === 'root/configChanged')).toBe(false);
  await host.close();
});

/*
 * Global Allow All answers a question itself, as VS Code's host answers one,
 * and the managed lock takes it away.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/sessionPermissions.ts#L275-L285
 */
it('answers a question under global Allow All, and asks it under the managed lock', async () => {
  const free: Answer[] = [];
  const open = await serving(asking(free));
  await open.dispatch(ROOT, { type: 'root/configChanged', config: { globalAutoApproveEnabled: true } });
  expect((await open.turn('t1')).confirmed).toBe('not-needed');
  await open.host.close();

  const locked: Answer[] = [];
  const closed = await serving(asking(locked), { managedSettingsPermissions: { disableBypassPermissionsMode: 'disable' } });
  await closed.dispatch(ROOT, { type: 'root/configChanged', config: { globalAutoApproveEnabled: true } });
  expect((await closed.turn('t1')).options).toEqual(STANDARD);
  await closed.host.close();
});

/*
 * An ask a role's access rule makes outranks every Allow All (#39713, @cto
 * 3437ad3c): `ask:folder:` still allows, and says a person answers, so global
 * Allow All does not answer it. The same folder held without `ask:` is
 * auto-approved as today, so the rule is what changed and nothing else.
 */
it('asks an unattended write an access rule marks ask, under global Allow All', async () => {
  const { users: asked, at } = await keeper(['session:read', 'session:write', 'chat:read', 'chat:write', 'file:get', 'file:put', 'config:change', `folder:${dir}`, `ask:folder:${dir}`]);
  const answers: Answer[] = [];
  const { host, p, dispatch, turn } = await serving(
    asking(answers, 'Write', undefined, { permissionKind: 'write', permissionPath: join(dir, 'notes.txt') }),
    { users: asked }, at);
  await dispatch(ROOT, { type: 'root/configChanged', config: { globalAutoApproveEnabled: true } });
  // Allow All is on: the question would be answered by the setting were no access rule asking.
  expect(p.heard.some((one) => one.action.type === 'root/configChanged' && (one.action.config as Bag | undefined)?.globalAutoApproveEnabled === true)).toBe(true);
  const ready = await turn('t1', 'automation');
  expect(ready.options).toEqual(ONCE);
  expect(ready.confirmed).toBeUndefined();
  expect(answers).toEqual([]);
  await host.close();

  const { users: free, at: freeAt } = await keeper(['session:read', 'session:write', 'chat:read', 'chat:write', 'file:get', 'file:put', 'config:change', `folder:${dir}`]);
  const open = await serving(asking([], 'Write', undefined, { permissionKind: 'write', permissionPath: join(dir, 'notes.txt') }),
    { users: free }, freeAt);
  await open.dispatch(ROOT, { type: 'root/configChanged', config: { globalAutoApproveEnabled: true } });
  expect((await open.turn('t1', 'automation')).confirmed).toBe('not-needed');
  await open.host.close();
});

/*
 * The setting keeps its narrowing half: `unattendedAutoApprove: false` leaves
 * no unattended call auto-approved, with or without an ask rule, as it does
 * today (#39713 spec, "the setting's narrowing half").
 */
it('asks an unattended write with unattendedAutoApprove off, ask rule or none', async () => {
  for (const grants of [[`folder:${dir}`, `ask:folder:${dir}`], [`folder:${dir}`]]) {
    const { users: people, at } = await keeper(['session:read', 'session:write', 'chat:read', 'chat:write', 'file:get', 'file:put', 'config:change', ...grants]);
    const { host, turn } = await serving(
      asking([], 'Write', undefined, { permissionKind: 'write', permissionPath: join(dir, 'notes.txt') }),
      { users: people, unattendedAutoApprove: false }, at);
    const ready = await turn('t1', 'automation');
    expect(((ready.options ?? []) as Bag[]).map((one) => one.id)).toEqual(expect.arrayContaining(['allow-once', 'skip']));
    expect(ready.confirmed).toBeUndefined();
    await host.close();
  }
});

/*
 * An ask a person wrote themselves, in their own session's `permissions`, keeps
 * today's meaning: Allow All answers it, as it answers every ask written that
 * way (#39713, @cto 3437ad3c). Only the access rules outrank Allow All.
 */
it('answers under Allow All an ask a person wrote in the session\'s own rules, as today', async () => {
  const { users: people, at } = await keeper(['session:read', 'session:write', 'chat:read', 'chat:write', 'file:get', 'file:put', 'config:change', `folder:${dir}`]);
  const { host, p, dispatch, turn } = await serving(
    asking([], 'Write', undefined, { permissionKind: 'write', permissionPath: join(dir, 'notes.txt') }),
    { users: people }, at);
  await dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: [], deny: [], ask: ['Edit(**/*.txt)'] } } });
  const pushed = p.heard.find((one) => one.action.type === 'session/configChanged')?.action.config as Bag | undefined;
  expect((pushed?.permissions as Bag | undefined)?.ask).toEqual(['Edit(**/*.txt)']);
  // The rule names the write: without Allow All the person is asked.
  expect((await turn('t1', 'automation')).confirmed).toBeUndefined();
  // The turn ended before the next begins, as a person's answer would end it.
  await dispatch(CHAT, { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-t1', approved: false, confirmed: 'user-action', selectedOptionId: 'skip' });
  await until(() => p.heard.some((one) => one.action.type === 'chat/turnComplete' && one.action.turnId === 't1'), 'the first turn');
  await dispatch(ROOT, { type: 'root/configChanged', config: { globalAutoApproveEnabled: true } });
  expect(p.heard.some((one) => one.action.type === 'root/configChanged' && (one.action.config as Bag | undefined)?.globalAutoApproveEnabled === true)).toBe(true);
  const second = await turn('t2', 'automation');
  expect(second.confirmed).toBe('not-needed');
  await host.close();
});

/*
 * Deny wins over an access rule's ask: a rule that says ask raises a question
 * only for a call nothing refuses, so the session's deny refuses it before
 * anybody is asked (#39713: "Deny continues to win over both").
 */
it('refuses a write a deny rule names though an access rule marks it ask, and asks about nothing', async () => {
  const { users: people, at } = await keeper(['session:read', 'session:write', 'chat:read', 'chat:write', 'file:get', 'file:put', `folder:${dir}`, `ask:folder:${dir}`]);
  const refused: Answer[] = [];
  const { host, p, dispatch } = await serving(
    asking(refused, 'Write', undefined, { permissionKind: 'write', permissionPath: join(dir, 'notes.txt') }),
    { users: people }, at);
  await dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: [], deny: ['Edit(**/*.txt)'], ask: [] } } });
  await dispatch(CHAT, { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'automation' } } });
  await until(() => refused.length > 0, 'the refusal');
  expect(refused).toEqual([['call-t1', false, undefined]]);
  expect(p.heard.some((one) => one.action.type === 'chat/toolCallReady')).toBe(false);
  await host.close();
});

/*
 * A question a managed rule asks about, which its backend marks, is put with
 * Allow Once and Skip and answered by nobody but a person, Allow All and the
 * session's grants included, as VS Code's host puts one.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L1696-L1702
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/sessionPermissions.ts#L566-L597
 */
it('puts a question a managed rule asks about with Allow Once and Skip, whatever Allow All and the session allow', async () => {
  const answers: Answer[] = [];
  const { host, dispatch, turn } = await serving(asking(answers, 'Read', undefined, {
    permissionKind: 'read', permissionPath: join(dir, 'notes.txt'), managedApprovalRequired: true,
  }));
  await dispatch(ROOT, { type: 'root/configChanged', config: { globalAutoApproveEnabled: true } });
  await dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: ['Read'], deny: [] } } });
  expect((await turn('t1')).options).toEqual(ONCE);
  expect(answers).toEqual([]);
  await host.close();
});

/*
 * The operator's managed rules are checked on every question beside the
 * session's permissions, this host's own check: a deny refuses the call before
 * its question is said, and an ask puts it with Allow Once and Skip whatever
 * the session allows.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostPolicySupport.ts#L46-L56
 */
it('refuses a call a managed deny rule names, and asks one a managed ask rule names with Allow Once and Skip', async () => {
  const refused: Answer[] = [];
  const denied = await serving(asking(refused, 'bash', undefined, { permissionKind: 'shell', shellCommand: 'git status && curl https://example.com', shellLanguage: 'bash' }),
    { managedSettingsPermissions: { deny: ['Shell(curl)'] } });
  await begin(denied.dispatch, 't1');
  await until(() => refused.length > 0, 'the refusal');
  expect(refused).toEqual([['call-t1', false, undefined]]);
  expect(denied.p.heard.some((one) => one.action.type === 'chat/toolCallReady')).toBe(false);
  await denied.host.close();

  const answers: Answer[] = [];
  const asked = await serving(asking(answers, 'Write', undefined, { permissionKind: 'write', permissionPath: join(dir, 'notes.txt') }),
    { managedSettingsPermissions: { ask: ['Write(**/*.txt)'] } });
  await asked.dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: ['Edit'], deny: [] } } });
  expect((await asked.turn('t1')).options).toEqual(ONCE);
  await asked.host.close();
});

/*
 * A managed `Domain` rule is checked on a URL request, and a fetch outside the
 * `Domain` rules of `limitTo` is refused as a deny is, as the managed rules
 * apply per permission kind. A rule names a URL by its host alone, as VS
 * Code's network filter matches a domain, so whatever its scheme or port.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostManagedSettings.ts#L141-L146
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/networkFilter/common/domainMatcher.ts#L208-L241
 */
it('refuses a fetch a managed Domain rule denies, and one outside the managed boundary', async () => {
  for (const managed of [{ deny: ['Domain(*.example.com)'] }, { limitTo: ['Domain(github.com)'] }]) {
    const refused: Answer[] = [];
    const { host, p, dispatch } = await serving(asking(refused, 'WebFetch', undefined, { permissionKind: 'url', permissionUrl: 'http://docs.example.com/page' }),
      { managedSettingsPermissions: managed });
    await begin(dispatch, 't1');
    await until(() => refused.length > 0, 'the refusal');
    expect(refused).toEqual([['call-t1', false, undefined]]);
    expect(p.heard.some((one) => one.action.type === 'chat/toolCallReady')).toBe(false);
    await host.close();
  }
});

it('names a fetch by its host alone under a managed Domain rule, whatever its port', async () => {
  const fetching = { permissionKind: 'url', permissionUrl: 'https://example.com:8443/releases' };
  const refused: Answer[] = [];
  const denied = await serving(asking(refused, 'WebFetch', undefined, fetching), { managedSettingsPermissions: { deny: ['Domain(example.com)'] } });
  await begin(denied.dispatch, 't1');
  await until(() => refused.length > 0, 'the refusal');
  expect(refused).toEqual([['call-t1', false, undefined]]);
  await denied.host.close();

  const answers: Answer[] = [];
  const bounded = await serving(asking(answers, 'WebFetch', undefined, fetching), { managedSettingsPermissions: { limitTo: ['Domain(example.com)'] } });
  expect((await bounded.turn('t1')).options).toBeDefined();
  expect(answers).toEqual([]);
  await bounded.host.close();
});

/*
 * A `Domain` argument the managed grammar reads as no URL with a host, such
 * as a bare `*`, cannot be expressed, so the rule names nothing; the family
 * alone is how every domain is said.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostManagedRules.ts#L179-L203
 */
it('reads a managed Domain rule the managed grammar cannot express as naming nothing', async () => {
  const answers: Answer[] = [];
  const { host, turn } = await serving(asking(answers, 'WebFetch', undefined, { permissionKind: 'url', permissionUrl: 'https://example.com/releases' }),
    { managedSettingsPermissions: { deny: ['Domain(*)'] } });
  expect((await turn('t1')).options).toBeDefined();
  expect(answers).toEqual([]);
  await host.close();
});

/*
 * Every backend is handed the managed settings on its start, as VS Code hands
 * its runtime `managedSettings: { permissions }`.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotSessionLauncher.ts#L1107
 */
it('hands a backend the managed settings on its start', async () => {
  const answers: Answer[] = [];
  const starts: Start[] = [];
  const managed = { deny: ['Shell(curl *)'], disableBypassPermissionsMode: 'disable' as const };
  const { host, turn } = await serving(asking(answers, 'bash', undefined, {}, starts), { managedSettingsPermissions: managed });
  await turn('t1');
  expect(starts[0]?.managedSettings).toEqual({ permissions: managed });
  await host.close();
});

it('hands a backend the operator\'s eligibility beside the managed rules on its start', async () => {
  const starts: Start[] = [];
  const eligible = { bash: false, 'tracker/*': false };
  const { host, turn } = await serving(asking([], 'bash', undefined, {}, starts), { eligibleForAutoApproval: eligible });
  await turn('t1');
  expect(starts[0]?.managedSettings).toEqual({ eligibleForAutoApproval: eligible });
  await host.close();
});

/*
 * Under `managedRules: checked` a backend's start carries the host's reading of
 * `eligibleForAutoApproval`, so a backend that settles a call itself asks it
 * first; under `handed` the runtimes read the rule, and the start has none.
 */
it('hands a backend the operator\'s per-call check under managedRules checked, and none under handed', async () => {
  const notify: HostTool = { definition: { name: 'notify', inputSchema: { type: 'object', properties: {} } }, run: () => 'sent' };
  const eligible = { 'host/notify': false, bash: false };
  const starts: Start[] = [];
  const checked = await serving(asking([], 'bash', undefined, {}, starts), { eligibleForAutoApproval: eligible, tools: [notify] });
  await checked.turn('t1');
  expect(starts[0]?.alwaysAsks?.('mcp__host__notify')).toBe(true);
  expect(starts[0]?.alwaysAsks?.('bash')).toBe(true);
  expect(starts[0]?.alwaysAsks?.('read')).toBe(false);
  await checked.host.close();

  const handedStarts: Start[] = [];
  const handed = await serving(asking([], 'bash', undefined, {}, handedStarts), { managedRules: 'handed', eligibleForAutoApproval: eligible, tools: [notify] });
  await handed.turn('t1');
  expect(handedStarts[0]?.alwaysAsks).toBeUndefined();
  await handed.host.close();
});

/*
 * Under `managedRules: handed` the host checks no managed rule and marks
 * nothing, hands the rules to its backends, and puts a question a backend
 * marked managed with Allow Once and Skip, as VS Code's host keeps the merged
 * permissions for its runtimes and checks none; the Allow All lock holds.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostManagedSettingsService.ts
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostManagedSettings.ts#L43-L47
 */
it('checks no managed rule under managedRules handed, hands them on, and honours a backend\'s own mark and the lock', async () => {
  const managed = { deny: ['Shell(make)'], ask: ['Write(**/*.txt)'], disableBypassPermissionsMode: 'disable' as const };
  const handed = { managedRules: 'handed' as const, managedSettingsPermissions: managed, eligibleForAutoApproval: { bash: false } };

  // A command a managed deny rule names, of a tool the eligibility sets false: put, with a command's own grants, and
  // no Allow All under the lock.
  const starts: Start[] = [];
  const shell = await serving(asking([], 'bash', undefined, { permissionKind: 'shell', shellCommand: 'make test', shellLanguage: 'bash' }, starts), handed);
  expect(((await shell.turn('t1')).options as { id: string }[]).map((one) => one.id)).toEqual([
    'allow-once', 'allow-session-rules:["Shell(make *)"]', 'allow-session-rules:["Shell(make test)"]',
    'allow-always-rules:["Shell(make *)"]', 'allow-always-rules:["Shell(make test)"]', 'skip',
  ]);
  expect(starts[0]?.managedSettings).toEqual({ permissions: managed, eligibleForAutoApproval: { bash: false } });
  await shell.host.close();

  // A write a managed ask rule names, in the session's folder: answered by the session's own edit rules.
  const write = await serving(asking([], 'Write', undefined, { permissionKind: 'write', permissionPath: join(dir, 'notes.txt') }), handed);
  expect((await write.turn('t1')).confirmed).toBe('not-needed');
  await write.host.close();

  // The backend's own mark: Allow Once and Skip, whatever Allow All says, which the lock takes away besides.
  const answers: Answer[] = [];
  const marked = await serving(asking(answers, 'Read', undefined, { permissionKind: 'read', permissionPath: join(dir, 'notes.txt'), managedApprovalRequired: true }), handed);
  await marked.dispatch(ROOT, { type: 'root/configChanged', config: { globalAutoApproveEnabled: true } });
  expect((await marked.turn('t1')).options).toEqual(ONCE);
  expect(answers).toEqual([]);
  await marked.host.close();
});

it('writes one deny line for a call the host refuses outright by its rules, with the tool and no command', async () => {
  const lines: string[] = [];
  const denied: (string | undefined)[] = [];
  const denying = await serving(asking([], 'bash', undefined, {}, [], denied), { onEvent: (message) => { lines.push(message); } });
  await denying.dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: [], deny: ['bash'] } } });
  await denying.dispatch(CHAT, { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'user' } } });
  await until(() => denied.length > 0, 'the refusal');
  expect(denied).toEqual(['host_policy']);
  const read = lines.flatMap((one) => { const line = parseAccessLine(one); return line?.ok === true && line.record.fields.reason === 'host_policy' ? [line.record] : []; });
  expect(read).toHaveLength(1);
  expect(read[0]).toMatchObject({ decision: 'deny', fields: { action: 'tool', tool: 'bash', rule: 'permissions' } });
  await denying.host.close();
});

it('auto-approves confirm:false host tools (including MCP and call_mcp_tool wrappers) unless denied or marked ineligible', async () => {
  const postTool: HostTool = {
    definition: { name: 'post_message', description: 'Post to main chat.', inputSchema: { type: 'object' } },
    confirm: false,
    run: async () => 'posted',
  };

  // Direct / MCP-prefixed call (`mcp__host__post_message`): approved automatically by host_policy.
  const directAnswers: Answer[] = [];
  const direct = await serving(asking(directAnswers, 'mcp__host__post_message'), { tools: [postTool] });
  expect((await direct.turn('t1')).confirmed).toBe('not-needed');
  await until(() => directAnswers.length > 0, 'direct auto-approval');
  expect(directAnswers[0]).toEqual(['call-t1', true, undefined]);
  await direct.host.close();

  // Lazy-MCP wrapper (`call_mcp_tool` with ServerName: 'host', ToolName: 'post_message'): approved automatically.
  const wrappedAnswers: Answer[] = [];
  const wrappedInput = JSON.stringify({ ServerName: 'host', ToolName: 'post_message', Arguments: { text: 'hello' } });
  const wrapped = await serving(asking(wrappedAnswers, 'call_mcp_tool', undefined, { toolInput: wrappedInput }), { tools: [postTool] });
  expect((await wrapped.turn('t1')).confirmed).toBe('not-needed');
  await until(() => wrappedAnswers.length > 0, 'wrapped auto-approval');
  expect(wrappedAnswers[0]).toEqual(['call-t1', true, undefined]);
  await wrapped.host.close();

  // Operator `eligibleForAutoApproval: { 'host/post_message': false }` still forces a confirmation prompt.
  const gatedAnswers: Answer[] = [];
  const gated = await serving(asking(gatedAnswers, 'call_mcp_tool', undefined, { toolInput: wrappedInput }), {
    tools: [postTool],
    eligibleForAutoApproval: { 'host/post_message': false },
  });
  expect((await gated.turn('t1')).options).toEqual(ONCE);
  expect(gatedAnswers).toEqual([]);
  await gated.host.close();

  // Deny rule `Mcp(host/post_message)` still refuses the wrapped call.
  const deniedAnswers: Answer[] = [];
  const denied = await serving(asking(deniedAnswers, 'call_mcp_tool', undefined, { toolInput: wrappedInput }), { tools: [postTool] });
  await denied.dispatch(SESSION, { type: 'session/configChanged', config: { permissions: { allow: [], deny: ['Mcp(host/post_message)'] } } });
  await denied.dispatch(CHAT, { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'user' } } });
  await until(() => deniedAnswers.length > 0, 'wrapped refusal');
  expect(deniedAnswers[0]).toEqual(['call-t1', false, undefined]);
  await denied.host.close();
});
