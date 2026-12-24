import { loggerOf } from '../src/log.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { createHost, ROOT } from '../src/host.js';
import { AUTOMATIONS } from '../src/host/channels.js';
import { memoryAutomations } from '../src/automations/automations.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { ACTS_FOR_META } from '../src/sessions/actsfor.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { sdkVersion } from '../src/version.js';
import { echo } from '../../../examples/echo/agent.js';
import { can, directory, peer, RECORD } from './users-gate-helpers.js';
import type { Agent, RunAsked } from '../src/types/agent.js';
import type { LoaderContext } from '../src/types/plugin.js';
import type { Grant, Users } from '../src/types/users.js';

/*
 * A run an agent sends into a session of its own.
 *
 * An automation whose session template names an agent with `runsIn` is asked
 * of that agent first: where it answers a chat it already has, the run goes
 * there as a `chat` target's run goes, and makes no session. A bot's private
 * session is the one user. The host still asks what it asks of a `chat`
 * target: the automation's owner owns the session, or is the owner it acts for.
 */

const DIR = mkdtempSync(join(tmpdir(), 'ahpd-runs-in-'));

type Client = ReturnType<ReturnType<typeof createHost>['accept']>;

const DEFINITION = {
  title: 'Nightly review',
  enabled: true,
  message: { text: 'review what changed today' },
  session: { provider: 'held', workingDirectories: [`file://${DIR}`], config: { bot: 'ello' } },
  triggers: [],
};

const ONE = 'ahp-automation:/nightly';

/** An agent that answers runs into the chat `into` names, where it names one, and keeps what it was asked. */
const holding = (into: () => { session: string; chat: string } | undefined) => {
  const asked: { settings: Record<string, unknown>; run: RunAsked }[] = [];
  const agent: Agent = {
    ...echo({ path: DIR, pace: 0 }),
    provider: 'held',
    displayName: 'Held',
    runsIn: async (settings, run) => {
      asked.push({ settings: { ...settings }, run });
      const found = into();
      return found === undefined ? undefined : { ...found, text: `wrapped: ${run.text}` };
    },
  };
  return { agent, asked };
};

const write = async (client: Client, definition: Record<string, unknown>): Promise<void> => {
  await client.handle({ method: 'subscribe', params: { channel: AUTOMATIONS } });
  await client.handle({
    method: 'dispatchAction',
    params: { channel: AUTOMATIONS, action: { type: 'automation/createRequested', resource: ONE, definition } },
  });
};

const press = async (client: Client, requestId: string): Promise<string> =>
  ((await client.handle({ method: 'runAutomation', params: { channel: AUTOMATIONS, automation: ONE, requestId } })) as { resource: string }).resource;

const runState = async (client: Client, run: string) =>
  ((await client.handle({ method: 'subscribe', params: { channel: run } })) as {
    snapshot: { state: { lifecycle: { status: string; error?: { message?: string } }; sessions: string[]; primarySession?: string } };
  }).snapshot.state;

const chatOf = async (client: Client, session: string): Promise<string> =>
  ((await client.handle({ method: 'subscribe', params: { channel: session } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;

/** The texts of a chat's turns. */
const said = async (client: Client, chat: string): Promise<string[]> =>
  ((await client.handle({ method: 'subscribe', params: { channel: chat } })) as { snapshot: { state: { turns: { message: { text: string } }[] } } })
    .snapshot.state.turns.map((one) => one.message.text);

const until = async (done: () => Promise<boolean>): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (!await done()) {
    if (Date.now() > end) throw new Error('still waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** A host with no users, the `held` agent and plain `echo`, and a client. */
async function bare(into: () => { session: string; chat: string } | undefined) {
  const held = holding(into);
  const host = createHost({ path: DIR, agents: [held.agent, echo({ path: DIR, pace: 0 })], automations: memoryAutomations() });
  const client = host.accept(peer());
  await client.handle({ method: 'initialize', params: { clientId: 'a', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  return { host, client, asked: held.asked };
}

it('sends a run whose agent answers into that chat, and makes no session', async () => {
  let own: { session: string; chat: string } | undefined;
  const { client, asked } = await bare(() => own);
  await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/own', provider: 'held' } });
  own = { session: 'ahp-session:/own', chat: await chatOf(client, 'ahp-session:/own') };
  await write(client, DEFINITION);

  const run = await press(client, 'r1');
  await until(async () => (await said(client, own!.chat)).length > 0);

  expect(await said(client, own.chat)).toEqual(['wrapped: review what changed today']);
  const state = await runState(client, run);
  expect(state.sessions).toEqual(['ahp-session:/own']);
  // Asked with the template's config and the run.
  expect(asked).toEqual([{ settings: { bot: 'ello' }, run: { automation: ONE, text: 'review what changed today' } }]);
});

it('makes a session as before where the agent answers nothing, and for an agent with no runsIn', async () => {
  const { client } = await bare(() => undefined);
  await write(client, DEFINITION);
  const first = await press(client, 'r1');
  await until(async () => (await runState(client, first)).primarySession !== undefined);
  expect((await runState(client, first)).primarySession).not.toBe('ahp-session:/own');

  await write(client, { ...DEFINITION, session: { provider: 'echo', workingDirectories: [`file://${DIR}`] } });
  const second = await press(client, 'r2');
  await until(async () => (await runState(client, second)).primarySession !== undefined);
  expect((await runState(client, second)).sessions).toHaveLength(1);
});

it('lets a chat target win over the agent', async () => {
  let asked = 0;
  const { client, asked: heard } = await bare(() => { asked += 1; return undefined; });
  await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/target', provider: 'echo' } });
  const chat = await chatOf(client, 'ahp-session:/target');
  await write(client, { ...DEFINITION, target: { kind: 'chat', session: 'ahp-session:/target', chat } });

  await press(client, 'r1');
  await until(async () => (await said(client, chat)).length > 0);

  expect(await said(client, chat)).toEqual(['review what changed today']);
  expect(asked).toBe(0);
  expect(heard).toEqual([]);
});

/*
 * On a host with users: the run goes only into a session its owner owns, or
 * one that acts for its owner.
 */

const PEOPLE: Record<string, Grant[]> = { soft: ['*:*'], ana: ['*:*'] };

const users = (): Users => ({
  ...directory(PEOPLE),
  principalOf: async (id: string) => (PEOPLE[id] === undefined ? undefined : { id, roles: ['r'], can: can(PEOPLE[id]) }),
});

const context = (): LoaderContext => ({
  path: DIR, paths: [DIR], version: sdkVersion(), hostName: 'test', configDir: DIR, log: loggerOf(() => {}), say: () => {},
});

async function people(into: () => { session: string; chat: string } | undefined) {
  const held = holding(into);
  const { host: plugin, contribution } = pluginHost('bots', context(), { grants: ['session:*', 'chat:*'] });
  const { options } = foldHostOptions({
    path: DIR, agents: [held.agent], automations: memoryAutomations(), sessions: memorySessions(), users: users(),
  }, [contribution]);
  const host = createHost(options);
  for (const one of options.pluginConnects ?? []) one.host = host;
  const as = async (token: string): Promise<Client> => {
    const client = host.accept(peer());
    await client.handle({ method: 'initialize', params: { clientId: token, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
    await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: RECORD.resource, token } });
    return client;
  };
  const conn = plugin.connect();
  await conn.request('initialize', { clientId: 'bots', protocolVersions: ['0.9.0'] });
  return { as, conn };
}

it('refuses a run into a session its owner neither owns nor is acted for by, and sends one into a session that acts for its owner', async () => {
  let into: { session: string; chat: string } | undefined;
  const { as, conn } = await people(() => into);
  const soft = await as('soft');
  const ana = await as('ana');
  await write(soft, DEFINITION);

  // Ana's session: soft's automation does not type in it.
  await ana.handle({ method: 'createSession', params: { channel: 'ahp-session:/anas', provider: 'held' } });
  into = { session: 'ahp-session:/anas', chat: await chatOf(ana, 'ahp-session:/anas') };
  const refused = await soft.handle({ method: 'runAutomation', params: { channel: AUTOMATIONS, automation: ONE, requestId: 'r1' } })
    .then((result) => ({ result }), (error: { message: string }) => ({ refused: error.message }));
  const settled = 'refused' in refused ? refused : await (async () => {
    const run = (refused.result as { resource: string }).resource;
    await until(async () => (await runState(soft, run)).lifecycle.status === 'failed');
    return { refused: (await runState(soft, run)).lifecycle.error?.message };
  })();
  expect(settled).toEqual({ refused: 'This automation is set to run in a chat that belongs to somebody else' });
  expect(await said(ana, into.chat)).toEqual([]);

  // A plugin's session that acts for soft: soft's automation runs there.
  await conn.request('createSession', { channel: 'ahp-session:/softs', provider: 'held', _meta: { [ACTS_FOR_META]: 'user:soft' } });
  into = { session: 'ahp-session:/softs', chat: await chatOf(soft, 'ahp-session:/softs') };
  const run = await press(soft, 'r2');
  await until(async () => (await said(soft, into!.chat)).length > 0);
  expect(await said(soft, into.chat)).toEqual(['wrapped: review what changed today']);
  expect((await runState(soft, run)).sessions).toEqual(['ahp-session:/softs']);
});
