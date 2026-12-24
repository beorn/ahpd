import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { uriOf } from '@ahpd/sdk';
import { createHost } from '../../sdk/src/host.js';
import { fileResources } from '../../sdk/src/resources/resources.js';
import { shellTerminals } from '../../sdk/src/machines/terminals.js';
import { acpAgent } from '../src/index.js';
import { anyone, signIn } from './people.js';
import { hostRuntimePort, runtimeFolder, runtimeRefusal } from '../../computer/test/support/runtime.js';
import type { Agent } from '../../sdk/src/types/agent.js';
import type { ComputerPort } from '../../sdk/src/types/computers.js';
import type { Peer } from '../../sdk/src/types/rpc.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder, clearFolderSoon } from '../../../tools/holders.ts';

/*
 * A manager's terminals on an ACP agent, inside the sandbox.
 *
 * The host's terminals an ACP agent asks for with `terminal/create` start
 * through `Start.computers.sandboxed` while the chat's sandbox is on, and a
 * manager's chat starts on with its folder as its one writable path. The port
 * here runs `@ahpio/sandbox-runtime` on this host, as the computer plugin's
 * does. The cases skip where the runtime cannot run here, and say why.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

function peer(): Peer & { notes: { method: string; params: unknown }[] } {
  const notes: { method: string; params: unknown }[] = [];
  return {
    notes, send: () => {}, notify: (method, params) => notes.push({ method, params }), request: async () => ({}), answered: () => {}, close: async () => {},
  };
}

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
  .filter((n) => n.method === 'action').map((n) => n.params as Note).filter((e) => e.channel === channel);
const prose = (p: ReturnType<typeof peer>, chatUri: string): string => actions(p, chatUri)
  .filter((e) => e.action.type === 'chat/delta').map((e) => String(e.action.content)).join('');

let refused: string | undefined;
let root: string;
const running: { client: ReturnType<ReturnType<typeof createHost>['accept']>; uri: string }[] = [];
beforeAll(async () => {
  root = runtimeFolder();
  refused = await runtimeRefusal(root);
});
// The folder the last case left for the next, which no case follows.
afterAll(() => { clearFolder(root); });
afterEach(async () => {
  for (const one of running.splice(0)) await one.client.handle({ method: 'disposeSession', params: { channel: one.uri } });
  await clearFolderSoon(root);
  root = runtimeFolder();
});

/** A client with one ACP session in `<root>/bot`, held to it where `held`, on a host whose port runs the runtime. */
async function talking(held: boolean) {
  const folder = join(root, 'bot');
  mkdirSync(folder);
  const base = acpAgent({ command: process.execPath, args: [FIXTURE], env: { ACP_LOG: join(root, 'requests.jsonl') }, provider: 'acp' });
  const agent: Agent = held ? { ...base, placeSession: () => ({ writesOnlyIn: folder }) } : base;
  const computers = { how: async () => undefined, ...hostRuntimePort(root) } as ComputerPort;
  const host = createHost({ path: root, agents: [agent], users: anyone(), resources: fileResources(), terminals: shellTerminals(), computers });
  const p = peer();
  const client = host.accept(p);
  await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
  await signIn(client);
  await client.handle({
    method: 'dispatchAction',
    params: { channel: 'ahp-root://', action: { type: 'root/configChanged', config: { workspaceTrust: { enabled: true, trustedUris: [uriOf(root)] } } } },
  });
  const uri = 'ahp-session:/boxed';
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'acp', workingDirectories: [`file://${folder}`] } });
  const opened = await client.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot: { state: { defaultChat: string } } };
  const chatUri = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chatUri } });
  running.push({ client, uri });
  void client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'boxedrun', origin: { kind: 'user' } } } },
  });
  await until(() => prose(p, chatUri).includes('boxed='), 'the terminal\'s answer');
  return { p, uri, chatUri, folder };
}

it('starts a manager\'s terminal in the sandbox: a write out of the folder fails, and one in it works', async (context) => {
  if (refused !== undefined) context.skip(`the sandbox runtime cannot run here: ${refused}`);
  const { p, chatUri, folder } = await talking(true);
  expect(existsSync(join(folder, 'inside.txt'))).toBe(true);
  expect(existsSync(join(root, 'outside.txt'))).toBe(false);
  expect(prose(p, chatUri)).toContain('Read-only file system');
  expect(prose(p, chatUri)).toContain('finished');
});

it('warns that an ACP agent\'s own commands are not reached', async (context) => {
  if (refused !== undefined) context.skip(`the sandbox runtime cannot run here: ${refused}`);
  const { p, uri } = await talking(true);
  await until(() => JSON.stringify(actions(p, uri)).includes('runs commands of its own'), 'the warning');
});

it('starts a terminal as it is for a session held to no folder', async () => {
  await talking(false);
  expect(existsSync(join(root, 'outside.txt'))).toBe(true);
});
