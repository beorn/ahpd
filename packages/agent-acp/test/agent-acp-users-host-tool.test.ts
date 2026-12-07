import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { createHost } from '../../sdk/src/host.js';
import { toolServers } from '../../sdk/src/tools/server.js';
import { acpAgent } from '../src/index.js';
import { anyone, signIn } from './people.js';
import type { Bag, HostTool } from '@ahpd/sdk';
import type { ToolsServers } from '../../sdk/src/tools/server.js';
import type { Peer } from '../../sdk/src/types/rpc.js';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * A host tool on a host that has a users directory, called by sessions nobody
 * in that directory owns (#41798).
 *
 * The host's own session (root, under `rootOwner` `host` or `none`) works for
 * the host, as `actingFor` answers everywhere else, so its host-tool calls run
 * as the host's do. A users directory with nobody in it is the Trial's own
 * file, {"roles":{},"users":[]}, and must not refuse the host its own tools.
 * A person's session is still held to that person's file rules.
 *
 * The scripted subprocess in `test/fixtures/acp-server.mjs` POSTs `tools/call`
 * on the endpoint the session was handed (`mreq`), as a real agent does.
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

const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => { setTimeout(r, 1); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

type Note = { channel: string; action: Record<string, unknown> };

const actions = (p: ReturnType<typeof peer>, channel: string): Note[] => p.notes
  .filter((n) => n.method === 'action')
  .map((n) => n.params as Note)
  .filter((e) => e.channel === channel);

const prose = (p: ReturnType<typeof peer>, chatUri: string): string => actions(p, chatUri)
  .filter((e) => e.action.type === 'chat/delta')
  .map((e) => String(e.action.content))
  .join('');

/** What the agent was told for each request, in the order it made them. */
const results = (p: ReturnType<typeof peer>, chatUri: string): { isError: boolean; content: Bag[] }[] =>
  [...prose(p, chatUri).matchAll(/mcp=(\S+)/g)]
    .map((one) => JSON.parse(decodeURIComponent(one[1] as string)) as { isError: boolean; content: Bag[] });

const endedTurn = async (p: ReturnType<typeof peer>, chatUri: string): Promise<void> => {
  await until(() => actions(p, chatUri).some((e) => e.action.type === 'chat/turnComplete'));
};

/** A host tool that declares the one file it reads, so a call is held to the caller's rules. */
const hostTool = (ran: string[]): HostTool => ({
  definition: {
    name: 'read_note',
    title: 'Read a note',
    description: 'Read one note by its path',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  },
  resourceInputs: ['path'],
  run: () => {
    ran.push('read_note');
    return 'the note';
  },
});

const opened: { client: ReturnType<ReturnType<typeof createHost>['accept']>; uri: string }[] = [];
const listening: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const one of opened.splice(0)) {
    await one.client.handle({ method: 'disposeSession', params: { channel: one.uri } });
  }
  for (const stop of listening.splice(0)) await stop();
});

/** A real listener in front of the host's tools endpoints, as the daemon serves them. */
const serve = async (servers: ToolsServers): Promise<{ origin: string }> => {
  const server = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
    incoming.on('end', () => {
      const method = incoming.method ?? 'GET';
      const port = (server.address() as AddressInfo).port;
      const request = new Request(`http://127.0.0.1:${port}${incoming.url ?? '/'}`, {
        method,
        headers: incoming.headers as Record<string, string>,
        ...(method === 'GET' ? {} : { body: Buffer.concat(chunks) }),
      });
      void servers.request(request).then(async (answer) => {
        if (answer === undefined) {
          outgoing.writeHead(404).end();
          return;
        }
        outgoing.writeHead(answer.status, Object.fromEntries(answer.headers));
        outgoing.flushHeaders();
        const body = answer.body?.getReader();
        if (body === undefined) {
          outgoing.end();
          return;
        }
        for (;;) {
          const chunk = await body.read();
          if (chunk.done) break;
          outgoing.write(Buffer.from(chunk.value));
        }
        outgoing.end();
      }).catch(() => { outgoing.end(); });
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  listening.push(() => new Promise<void>((resolve) => { server.close(() => { resolve(); }); }));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

/**
 * One ACP session on a host with a users directory, opened by root or by a
 * signed-in person, whose agent calls the host tool once.
 */
async function calledOnce(as: { root: 'host' | 'none' } | { person: string }) {
  const path = mkdtempSync(join(tmpdir(), 'ahpd-acp-users-tool-'));
  let origin = '';
  const servers = toolServers({ origin: () => origin, name: 'ahpd', version: 'test' });
  origin = (await serve(servers)).origin;
  const ran: string[] = [];
  const people = anyone();
  const host = createHost({
    path,
    agents: [acpAgent({ command: process.execPath, args: [FIXTURE], provider: 'acp', honoursTrust: true })],
    users: {
      ...people,
      // A person here is bounded to no folder, and may not reach the host's
      // disk through a tool that declares a path.
      verify: async (token) => {
        const person = await people.verify(token);
        return person === undefined ? undefined : { ...person, fileReach: () => ({ kind: 'bounded', selectors: [] }) };
      },
    },
    ...('root' in as ? { rootOwner: as.root } : {}),
    tools: [hostTool(ran)],
    toolsServers: servers,
  });
  const p = peer();
  const client = 'root' in as ? host.accept(p, undefined, true) : host.accept(p);
  await client.handle({
    method: 'initialize',
    params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] },
  });
  if ('person' in as) await signIn(client, as.person);
  const uri = 'ahp-session:/users-tool';
  await client.handle({
    method: 'createSession',
    params: { channel: uri, provider: 'acp', workingDirectories: [`file://${path}`] },
  });
  const chatUri = ((await client.handle({ method: 'subscribe', params: { channel: uri } })) as {
    snapshot: { state: { defaultChat: string } };
  }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chatUri } });
  opened.push({ client, uri });
  client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: `mreq=read_note={"path":"${path}/note.txt"}=-`, origin: { kind: 'user' } } } },
  });
  await endedTurn(p, chatUri);
  return { ran, results: results(p, chatUri) };
}

const RAN = [{ isError: false, content: [{ type: 'text', text: 'the note' }] }];

it('runs a host tool for the host\'s own session (root:host) on a host with a users directory', async () => {
  const { ran, results: told } = await calledOnce({ root: 'host' });
  expect(told).toEqual(RAN);
  expect(ran).toEqual(['read_note']);
});

it('runs a host tool for a session nobody owns (rootOwner none) on a host with a users directory', async () => {
  const { ran, results: told } = await calledOnce({ root: 'none' });
  expect(told).toEqual(RAN);
  expect(ran).toEqual(['read_note']);
});

it('still refuses a person\'s session a path outside that person\'s file rules', async () => {
  const { ran, results: told } = await calledOnce({ person: 'alice' });
  expect(ran).toEqual([]);
  expect(told).toHaveLength(1);
  expect(told[0]?.isError).toBe(true);
  // Refused by the person\'s own rules, never as a call nobody owns.
  expect(JSON.stringify(told[0]?.content)).not.toContain('nobody it can name');
});
