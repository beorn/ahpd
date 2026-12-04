import { PassThrough } from 'node:stream';
import { expect, it } from 'vitest';
import { connectAcpTransport } from '../src/connection.js';

it('reads ACP over embedded streams and waits for the transport to exit on close', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const diagnostics = new PassThrough();
  const ended = Promise.withResolvers<Error>();
  const stop = Promise.withResolvers<void>();
  input.setEncoding('utf8');
  input.on('data', (line: string) => {
    const request = JSON.parse(line) as { id: number; method: string };
    const result = request.method === 'initialize' ? { protocolVersion: 1, agentCapabilities: {} } : { stopReason: 'end_turn' };
    output.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\n');
  });
  const connection = connectAcpTransport({
    command: 'embedded fixture',
    handlers: { update: () => {} },
  }, {
    input, output, diagnostics, ended: ended.promise,
    close: () => {
      input.end();
      stop.resolve();
      return ended.promise.then(() => {});
    },
  });
  await expect(connection.initialize()).resolves.toMatchObject({ protocolVersion: 1 });
  await expect(connection.prompt('fixture', [{ type: 'text', text: 'hello' }])).resolves.toMatchObject({ stopReason: 'end_turn' });
  let closed = false;
  const close = connection.close().then(() => { closed = true; });
  await stop.promise;
  expect(closed).toBe(false);
  diagnostics.end();
  output.end();
  ended.resolve(new Error('fixture exited'));
  await close;
  expect(closed).toBe(true);
});
