import { existsSync, mkdtempSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import type { Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { childEnvPassProblems, childEnvironment } from '@ahpd/sdk';
import { gatewayInside, trustedPass } from '../src/gatewayrelay.js';
import { posix } from '../../../tools/posix.ts';
import { clearFolder } from '../../../tools/holders.ts';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * A host started inside a machine that reaches its models through the outer
 * host's model gateway: it passes the gateway's variables to its agents, and
 * relays a forwarded socket to a loopback port of its own.
 */

const TOKEN = 'gw-token-0123456789abcdefghijklmnopqrstuvwxyz';

const servers: Server[] = [];
const folders: string[] = [];
afterEach(async () => {
  for (const one of servers.splice(0)) await new Promise<void>((done) => { one.close(() => { done(); }); });
  for (const one of folders.splice(0)) clearFolder(one);
});

it('passes the variables it is told of to its agents, and takes the three out of its own environment', async () => {
  const env: NodeJS.ProcessEnv = {
    PATH: '/usr/bin',
    ANTHROPIC_API_KEY: TOKEN,
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:34567',
    AHPD_GATEWAY_VARIABLES: 'ANTHROPIC_API_KEY,ANTHROPIC_BASE_URL,not a name',
  };
  // Held back from an agent while nothing names them.
  expect(childEnvironment(env).env.ANTHROPIC_API_KEY).toBeUndefined();
  const inside = await gatewayInside(env);
  expect(inside?.pass).toEqual(['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL']);
  expect(env.AHPD_GATEWAY_VARIABLES).toBeUndefined();
  // Fork (#38120): the host passes them as its own trusted entries.
  const child = childEnvironment(env, trustedPass(inside!)).env;
  expect(child.ANTHROPIC_API_KEY).toBe(TOKEN);
  expect(child.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:34567');
});

it('still holds back a credential a configured entry names, and refuses the trusted spelling from configuration (fork, #38120)', () => {
  const env: NodeJS.ProcessEnv = { PATH: '/usr/bin', ANTHROPIC_API_KEY: TOKEN, OPENAI_API_KEY: TOKEN };
  expect(childEnvironment(env, ['ANTHROPIC_API_KEY', 'OPENAI*']).env).toEqual({ PATH: '/usr/bin' });
  expect(childEnvPassProblems(['ANTHROPIC_API_KEY'])).toHaveLength(1);
  expect(childEnvPassProblems(['=ANTHROPIC_API_KEY'])).toHaveLength(1);
});

it('says nothing for a host started any other way', async () => {
  expect(await gatewayInside({ PATH: '/usr/bin', ANTHROPIC_API_KEY: 'own' })).toBeUndefined();
});

// A unix socket is what an ssh `-R` forwards to on a POSIX machine.
it.skipIf(!posix)('relays a loopback port to the forwarded socket, and sets each url variable to it', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'ahpd-gateway-relay-'));
  folders.push(folder);
  const socket = join(folder, 'gateway.sock');
  const upstream = createServer((one) => { one.on('data', (chunk: Buffer) => { one.end(`seen ${chunk.toString('utf8')}`); }); });
  servers.push(upstream);
  await new Promise<void>((done) => { upstream.listen(socket, done); });

  const env: NodeJS.ProcessEnv = {
    ANTHROPIC_API_KEY: TOKEN,
    AHPD_GATEWAY_VARIABLES: 'ANTHROPIC_API_KEY',
    AHPD_GATEWAY_SOCKET: socket,
    AHPD_GATEWAY_URL_VARIABLES: 'ANTHROPIC_BASE_URL',
  };
  const inside = await gatewayInside(env);
  if (inside?.relay !== undefined) servers.push(inside.relay);
  expect(inside?.pass).toEqual(['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL']);
  expect(env.AHPD_GATEWAY_SOCKET).toBeUndefined();
  expect(env.AHPD_GATEWAY_URL_VARIABLES).toBeUndefined();
  const url = new URL(env.ANTHROPIC_BASE_URL ?? '');
  expect(url.hostname).toBe('127.0.0.1');

  const answer = await new Promise<string>((done, failed) => {
    const timer = setTimeout(() => { failed(new Error(`no answer within ${String(WAIT_MS)} ms`)); }, WAIT_MS);
    const client = connect(Number(url.port), '127.0.0.1', () => { client.write('ping'); });
    let said = '';
    client.on('data', (chunk: Buffer) => { said += chunk.toString('utf8'); });
    client.on('end', () => { clearTimeout(timer); done(said); });
    client.on('error', failed);
  });
  expect(answer).toBe('seen ping');
});

// A unix socket is what an ssh `-R` forwards to on a POSIX machine.
it.skipIf(!posix)('removes the forwarded socket when its relay closes', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'ahpd-gateway-relay-'));
  folders.push(folder);
  const socket = join(folder, 'gateway.sock');
  // The socket sshd listens on for the forward.
  const forwarded = createServer();
  servers.push(forwarded);
  await new Promise<void>((done) => { forwarded.listen(socket, done); });
  expect(existsSync(socket)).toBe(true);

  const inside = await gatewayInside({ AHPD_GATEWAY_SOCKET: socket, AHPD_GATEWAY_URL_VARIABLES: 'ANTHROPIC_BASE_URL' });
  const relay = inside?.relay;
  expect(relay).toBeDefined();
  await new Promise<void>((done) => { relay?.close(() => { done(); }); });
  expect(existsSync(socket)).toBe(false);
});
