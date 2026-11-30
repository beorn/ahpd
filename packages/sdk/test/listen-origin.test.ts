import { afterEach, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { FOREIGN_ORIGIN_GATE, listen } from '../src/listen.js';
import type { Listener } from '../src/types/listen.js';

/*
 * The page origin, over a real socket (#39719).
 *
 * Measured on the 0.16 fork before this check: a tokenless host admitted a
 * handshake carrying a foreign `Origin` and answered `resourceRead
 * file:///etc/hostname` and `resourceWrite`. A browser sends that header
 * without being asked, so the handshake is where a page this host does not
 * serve is turned away - before any token is looked at.
 */

let running: Listener | undefined;

afterEach(async () => {
  await running?.close();
  running = undefined;
});

/** Nothing is served: what matters here is whether the socket opens. */
const nothing = () => ({ handle: async () => ({}), close: () => {} });

/** What a handshake with this `Origin` was answered, as a socket that opened or the sentence that refused it. */
const knock = (port: number, origin?: string): Promise<'open' | string> => new Promise((resolve) => {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`, origin === undefined ? {} : { origin });
  socket.on('open', () => { socket.close(); resolve('open'); });
  socket.on('unexpected-response', (_request, response) => {
    let body = '';
    response.on('data', (chunk) => { body += String(chunk); });
    response.on('end', () => resolve(`${String(response.statusCode)} ${body}`));
  });
  socket.on('error', (error: Error) => resolve(error.message));
});

it('turns away a handshake from a page this host does not serve, and admits its own loopback page', async () => {
  running = await listen({ port: 0 }, nothing);
  const refused = await knock(running.port, 'http://evil.example');
  expect(refused).toContain('403');
  expect(refused).toContain(FOREIGN_ORIGIN_GATE);
  // The page this host serves itself is a loopback name at the bound port.
  expect(await knock(running.port, `http://127.0.0.1:${running.port}`)).toBe('open');
  // A program sends no Origin at all, and is not a page.
  expect(await knock(running.port)).toBe('open');
});

it('admits an origin a deployment named, and nothing else', async () => {
  running = await listen({ port: 0, origins: ['https://hightea.example.invalid'] }, nothing);
  expect(await knock(running.port, 'https://hightea.example.invalid')).toBe('open');
  expect(await knock(running.port, 'https://other.example.invalid')).toContain(FOREIGN_ORIGIN_GATE);
});

it('still refuses a tokenless client whose origin is allowed: the two guards are independent', async () => {
  running = await listen({ port: 0, token: 'sesame' }, nothing);
  expect(await knock(running.port, `http://127.0.0.1:${running.port}`)).toContain('401');
  expect(await knock(running.port, 'http://evil.example')).toContain('403');
});

it('reads a function of origins per request, since the port is known only after the bind', async () => {
  running = await listen({ port: 0, origins: () => [`http://127.0.0.1:${running?.port}`] }, nothing);
  expect(await knock(running.port, `http://127.0.0.1:${running.port}`)).toBe('open');
  expect(await knock(running.port, 'http://evil.example')).toContain(FOREIGN_ORIGIN_GATE);
});
