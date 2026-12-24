import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { uriOf } from '@ahpd/sdk';
import { createHost } from '../../sdk/src/host.js';
import { fileResources } from '../../sdk/src/resources/resources.js';
import { acpAgent } from '../src/index.js';
import { anyone, signIn } from './people.js';
import type { Agent } from '../../sdk/src/types/agent.js';
import type { Peer } from '../../sdk/src/types/rpc.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolderSoon } from '../../../tools/holders.ts';

/*
 * A session held to its folder, a manager bot's talk, on an ACP agent.
 *
 * Two ways an ACP agent writes through this host: the client's file port,
 * `fs/write_text_file`, which the host itself carries out, and a permission it
 * asks before its own tool edits a file. A write out of the folder is refused
 * on both, whatever mode the agent is in. The scripted subprocess in
 * `test/fixtures/acp-server.mjs` makes both for real: `writeout` writes a
 * file beside the folder, and `permedit` asks to edit one.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

function peer(): Peer & { notes: { method: string; params: unknown }[] } {
  const notes: { method: string; params: unknown }[] = [];
  return {
    notes,
    send: () => {},
    notify: (method, params) => notes.push({ method, params }),
    request: async () => ({}),
    answered: () => {},
    close: async () => {},
  };
}

/** Wait for a check to hold, by the clock. */
const until = async (check: () => boolean, what: string): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => { setTimeout(r, 5); });
  }
  throw new Error(`${what} never happened in ${WAIT_MS} ms`);
};

type Note = { channel: string; action: Record<string, unknown> };

const actions = (p: ReturnType<typeof peer>, channel: string): Note[] => p.notes
  .filter((n) => n.method === 'action')
  .map((n) => n.params as Note)
  .filter((e) => e.channel === channel);

/** Everything the server said, as prose. */
const prose = (p: ReturnType<typeof peer>, chatUri: string): string => actions(p, chatUri)
  .filter((e) => e.action.type === 'chat/delta')
  .map((e) => String(e.action.content))
  .join('');

const made: string[] = [];
const running: { client: ReturnType<ReturnType<typeof createHost>['accept']>; uri: string }[] = [];

afterEach(async () => {
  for (const one of running.splice(0)) {
    await one.client.handle({ method: 'disposeSession', params: { channel: one.uri } });
  }
  for (const path of made.splice(0)) await clearFolderSoon(path);
});

/** A connected client with one ACP session in `folder`, held to it where `held`. */
async function talking(held: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-acp-folder-'));
  made.push(root);
  const folder = join(root, 'bot');
  mkdirSync(folder);
  const base = acpAgent({ command: process.execPath, args: [FIXTURE], env: { ACP_LOG: join(root, 'requests.jsonl') }, provider: 'acp' });
  // The agent places the session as the bot plugin places a manager's talk.
  const agent: Agent = held ? { ...base, placeSession: () => ({ writesOnlyIn: folder }) } : base;
  const host = createHost({ path: root, agents: [agent], users: anyone(), resources: fileResources() });
  const p = peer();
  const client = host.accept(p);
  await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
  await signIn(client);
  await client.handle({
    method: 'dispatchAction',
    params: { channel: 'ahp-root://', action: { type: 'root/configChanged', config: { workspaceTrust: { enabled: true, trustedUris: [uriOf(root)] } } } },
  });
  const uri = 'ahp-session:/folder';
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'acp', workingDirectories: [`file://${folder}`] } });
  const opened = await client.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot: { state: { defaultChat: string } } };
  const chatUri = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chatUri } });
  running.push({ client, uri });
  const begin = (turnId: string, text: string): void => {
    void client.handle({
      method: 'dispatchAction',
      params: { channel: chatUri, action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text, origin: { kind: 'user' } } } },
    });
  };
  return { client, p, chatUri, folder, root, begin };
}

it('refuses a file write out of the folder through the client\'s port, and writes one inside', async () => {
  const { p, chatUri, folder, root, begin } = await talking(true);

  begin('t1', 'writeout');
  await until(() => prose(p, chatUri).includes('writeout='), 'the outside write\'s answer');
  // The write inside the folder that the script makes first went through.
  expect(readFileSync(join(folder, 'written.txt'), 'utf8')).toBe('written by the server');
  expect(prose(p, chatUri)).toContain('writeout=refused');
  expect(prose(p, chatUri)).toContain('writes only in');
  expect(existsSync(join(root, 'outside.txt'))).toBe(false);
});

it('writes out of the folder for a session that is not held to one', async () => {
  const { p, chatUri, root, begin } = await talking(false);

  begin('t1', 'writeout');
  await until(() => prose(p, chatUri).includes('writeout='), 'the outside write\'s answer');
  expect(prose(p, chatUri)).toContain('writeout=done');
  expect(readFileSync(join(root, 'outside.txt'), 'utf8')).toBe('out of the folder');
});

it('refuses the agent\'s own edit of a file out of the folder, with nobody asked', async () => {
  const { p, chatUri, begin } = await talking(true);

  begin('t1', 'permedit');
  await until(() => prose(p, chatUri).includes('permedit='), 'the edit\'s answer');
  expect(prose(p, chatUri)).toContain('permedit=no-once');
  // The host answered, so no question went up on the chat.
  expect(actions(p, chatUri).some((one) => one.action.type === 'chat/toolCallReady' && one.action.toolCallId === 'call-edit'
    && one.action.permissionKind === 'write')).toBe(false);
});

it('puts the agent\'s own edit of a file inside the folder to a person', async () => {
  const { p, chatUri, begin } = await talking(true);

  begin('t1', 'permeditin');
  await until(() => actions(p, chatUri).some((one) => one.action.type === 'chat/toolCallReady' && one.action.toolCallId === 'call-edit'),
    'the edit\'s question');
  expect(prose(p, chatUri)).not.toContain('permedit=no-once');
});
