import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { mcpServerLogsTemplate, uriOf } from '@ahpd/sdk';
import type { Bag } from '@ahpd/sdk';
import { createHost } from '../../sdk/src/host.js';
import { toolServers } from '../../sdk/src/tools/server.js';
import type { ToolsServers } from '../../sdk/src/tools/server.js';
import { acpAgent } from '../src/index.js';
import { anyone, signIn } from './people.js';
import type { Peer } from '../../sdk/src/types/rpc.js';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * A client answering one MCP server's sign-in names it by the session and the
 * customization id the host published (AHP authentication.md, "target"). An
 * ACP session is handed its servers as `Start.mcpServers` and, until it
 * published them, held none a target could name, so the host refused every
 * targeted token for it with -32602. The fixture is the real ACP server.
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

const opened: { client: ReturnType<ReturnType<typeof createHost>['accept']>; uri: string }[] = [];

/** The listeners this file bound, so the port is given back. */
const listening: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const one of opened.splice(0)) {
    await one.client.handle({ method: 'disposeSession', params: { channel: one.uri } });
  }
  for (const stop of listening.splice(0)) await stop();
});

/** The host's tools and pass-through, mounted on a loopback listener its sessions can reach. */
const serve = async (servers: ToolsServers): Promise<string> => {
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
        outgoing.end(Buffer.from(await answer.arrayBuffer()));
      }).catch(() => { outgoing.end(); });
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  listening.push(() => new Promise<void>((resolve) => { server.close(() => { resolve(); }); }));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

/** Send one prompt, and settle with its turn. */
const turn = (client: ReturnType<ReturnType<typeof createHost>['accept']>, p: ReturnType<typeof peer>, chatUri: string, turnId: string, text: string): Promise<void> => {
  const ended = (): number => p.notes.filter((n) => n.method === 'action'
    && (n.params as { channel: string; action: Bag }).channel === chatUri
    && ['chat/turnComplete', 'chat/turnCancelled', 'chat/error'].includes(String((n.params as { action: Bag }).action.type))).length;
  const before = ended();
  void client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text, origin: { kind: 'user' } } } },
  });
  return until(() => ended() > before);
};

/** A signed-in client with one ACP session, opened with two configured servers. */
async function talking({ desk = 'https://desk.example/mcp', startTurn = true } = {}) {
  const path = mkdtempSync(join(tmpdir(), 'ahpd-acp-target-'));
  // The address is read when a session asks for an endpoint, so it is filled in
  // after the listener is bound.
  let bound = '';
  const servers = toolServers({ origin: () => bound });
  bound = await serve(servers);
  const host = createHost({
    path,
    agents: [acpAgent({ command: process.execPath, args: [FIXTURE], provider: 'acp' })],
    users: anyone(),
    toolsServers: servers,
    mcpServers: {
      desk: { type: 'http', url: desk },
      files: { type: 'stdio', command: 'mcp-files' },
    },
  });
  const p = peer();
  const client = host.accept(p);
  await client.handle({
    method: 'initialize',
    params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] },
  });
  await signIn(client);
  const uri = 'ahp-session:/one';
  await client.handle({
    method: 'dispatchAction',
    params: {
      channel: 'ahp-root://',
      action: { type: 'root/configChanged', config: { workspaceTrust: { enabled: true, trustedUris: [uriOf(path)] } } },
    },
  });
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'acp', workingDirectories: [uriOf(path)] } });
  const chatUri = ((await client.handle({ method: 'subscribe', params: { channel: uri } })) as {
    snapshot: { state: { defaultChat: string } };
  }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chatUri } });
  opened.push({ client, uri });
  // The server is opened for the first turn, which is where it is handed its servers.
  if (startTurn) await turn(client, p, chatUri, 't1', 'hi');
  return { client, p, uri, chatUri, turn: (turnId: string, text: string) => turn(client, p, chatUri, turnId, text) };
}

/** The MCP servers the session last said it holds, by name. */
const serversSaid = (p: ReturnType<typeof peer>, uri: string): Record<string, Bag> => {
  const said = p.notes
    .filter((n) => n.method === 'action')
    .map((n) => n.params as { channel: string; action: Bag })
    .filter((one) => one.channel === uri && one.action.type === 'session/customizationsChanged')
    .at(-1)?.action.customizations as Bag[] | undefined;
  return Object.fromEntries((said ?? []).filter((one) => one.type === 'mcpServer').map((one) => [String(one.name), one]));
};

it('takes a token aimed at a configured server of an ACP session, by the id the session published', async () => {
  const { client, p, uri } = await talking();
  const id = 'acp-internal:/mcp/desk#mcp=desk';

  // Asked first, so the refusal this replaces is what an old host answers here.
  await expect(client.handle({
    method: 'authenticate',
    params: { resource: 'https://desk.example/', token: 'desk-token', target: { kind: 'mcpServer', session: uri, customizationId: id } },
  })).resolves.toEqual({});
  expect(serversSaid(p, uri)['desk']).toMatchObject({ id, state: { kind: 'ready' } });

  /*
   * Each server of the session advertises the channel its own log is written
   * to, the host's tools server among them: a client opens one of their output
   * channels and subscribes to it.
   */
  const logs = 'vscode.agentHost/mcpServerLogs';
  const said = serversSaid(p, uri);
  expect((said['desk']?._meta as Bag)[logs]).toBe(mcpServerLogsTemplate(uri, 'desk'));
  expect((said['host']?._meta as Bag)[logs]).toBe(mcpServerLogsTemplate(uri, 'host'));
});

it('still refuses a target that names no server of the session', async () => {
  const { client, uri } = await talking();

  await expect(client.handle({
    method: 'authenticate',
    params: { resource: 'https://desk.example/', token: 'x', target: { kind: 'mcpServer', session: uri, customizationId: 'acp-internal:/mcp/nope#mcp=nope' } },
  })).rejects.toMatchObject({ message: 'Authentication target must identify an MCP server in an existing session' });
});

it('takes a token aimed at a configured server before the first turn, by the id the session published', async () => {
  // The session has run no turn, so nothing is opened yet. The servers it was
  // configured with are its customizations from creation, so the target
  // resolves and the token is held for the open rather than refused with
  // -32602 for a session that published nothing.
  const { client, uri } = await talking({ startTurn: false });

  await expect(client.handle({
    method: 'authenticate',
    params: { resource: 'https://desk.example/', token: 'early', target: { kind: 'mcpServer', session: uri, customizationId: 'acp-internal:/mcp/desk#mcp=desk' } },
  })).resolves.toEqual({});
});

it('stops sending a revoked token upstream, and draws its server expired', async () => {
  const seen: (string | undefined)[] = [];
  const upstream = createServer((incoming, outgoing) => {
    incoming.resume();
    incoming.on('end', () => {
      if (incoming.method !== 'POST') {
        outgoing.writeHead(404).end();
        return;
      }
      seen.push(incoming.headers.authorization);
      outgoing.writeHead(200, { 'content-type': 'application/json' });
      outgoing.end('{"jsonrpc":"2.0","id":1,"result":{}}');
    });
  });
  await new Promise<void>((resolve) => { upstream.listen(0, '127.0.0.1', resolve); });
  const desk = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/mcp`;
  try {
    const { client, p, uri, turn } = await talking({ desk });
    const id = 'acp-internal:/mcp/desk#mcp=desk';

    await expect(client.handle({
      method: 'authenticate',
      params: { resource: 'https://desk.example/', token: 'desk-token', target: { kind: 'mcpServer', session: uri, customizationId: id } },
    })).resolves.toEqual({});
    await turn('t2', 'zzcall');
    expect(seen).toEqual(['Bearer desk-token']);

    await expect(client.handle({
      method: 'authenticate',
      params: { resource: 'https://desk.example/', token: '', target: { kind: 'mcpServer', session: uri, customizationId: id } },
    })).resolves.toEqual({});
    // The backend took the revoke: its pass-through sends no token from here.
    await until(() => (serversSaid(p, uri)['desk']?.state as Bag | undefined)?.reason === 'expired');
    await turn('t3', 'zzcall');
    expect(seen).toEqual(['Bearer desk-token', undefined]);
    expect(serversSaid(p, uri)['desk']).toMatchObject({ state: { kind: 'authRequired', reason: 'expired' } });
  }
  finally {
    upstream.closeAllConnections();
    await new Promise<void>((resolve) => { upstream.close(() => { resolve(); }); });
  }
});
