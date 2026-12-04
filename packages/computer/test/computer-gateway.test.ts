import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { posix } from '../../../tools/posix.ts';
import { forwardArgs, forwardFailed, forwardedUrl, localOf, pickForward, tokenScript } from '../src/gateway.js';

/*
 * The pieces a machine that reaches its models through this host's model
 * gateway is started with: the forward on its ssh, and the `sh -c` that reads
 * the session's token from stdin so it is never in a command line.
 */

const TOKEN = 'gw-token-0123456789abcdefghijklmnopqrstuvwxyz';

// `sh` and its `read` are POSIX; the wrapper runs on the machine, never on a Windows host.
it.skipIf(!posix)('exports the line it reads under each key variable, and keeps no copy of its own', () => {
  const ran = spawnSync('sh', ['-c', tokenScript(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']), 'sh', 'env'], {
    input: `${TOKEN}\n`,
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    encoding: 'utf8',
  });
  expect(ran.status).toBe(0);
  const lines = ran.stdout.split('\n');
  expect(lines).toContain(`ANTHROPIC_API_KEY=${TOKEN}`);
  expect(lines).toContain(`ANTHROPIC_AUTH_TOKEN=${TOKEN}`);
  expect(ran.stdout).not.toContain('AHPD_GATEWAY_TOKEN');
  // The token was never an argument: the command line is the script and the host.
  expect(tokenScript(['ANTHROPIC_API_KEY'])).not.toContain(TOKEN);
});

it.skipIf(!posix)('passes what follows the token on stdin to the host, and ends when there is no line', () => {
  const ran = spawnSync('sh', ['-c', tokenScript(['ANTHROPIC_API_KEY']), 'sh', 'cat'], { input: `${TOKEN}\n{"jsonrpc":"2.0"}\n`, encoding: 'utf8' });
  expect(ran.stdout).toBe('{"jsonrpc":"2.0"}\n');
  const none = spawnSync('sh', ['-c', tokenScript(['ANTHROPIC_API_KEY']), 'sh', 'true'], { input: '', encoding: 'utf8' });
  expect(none.status).toBe(70);
});

it('refuses a key variable that is not a variable name, without naming the token', () => {
  expect(() => tokenScript(['A;rm -rf /'])).toThrow('A;rm -rf / is not a variable name the model gateway\'s token can be given under');
});

it('forwards a port or a socket to where the gateway answers here, and ends the ssh when it cannot', () => {
  const local = localOf('http://127.0.0.1:37537');
  expect(local).toEqual({ host: '127.0.0.1', port: 37537 });
  expect(forwardArgs({ remote: { port: 34567 }, local })).toEqual(['-o', 'ExitOnForwardFailure=yes', '-R', '34567:127.0.0.1:37537']);
  expect(forwardArgs({ remote: { socket: '/tmp/a.sock' }, local }))
    .toEqual(['-o', 'ExitOnForwardFailure=yes', '-o', 'StreamLocalBindUnlink=yes', '-R', '/tmp/a.sock:127.0.0.1:37537']);
  expect(forwardArgs({ remote: { port: 1 }, local: localOf('http://[::1]:9') })).toContain('1:[::1]:9');
  expect(forwardedUrl({ remote: { port: 34567 }, local })).toBe('http://127.0.0.1:34567');
  expect(forwardedUrl({ remote: { socket: '/tmp/a.sock' }, local })).toBeUndefined();
  const picked = pickForward('port', local);
  expect('port' in picked.remote && picked.remote.port >= 20_000 && picked.remote.port < 60_000).toBe(true);
  expect(pickForward('socket', local).remote).toEqual({ socket: expect.stringMatching(/^\/tmp\/ahpd-gateway-[0-9a-f]{16}\.sock$/) });
});

it('reads a failed forward from ssh\'s own end, and nothing else as one', () => {
  expect(forwardFailed({ code: 255, stderr: 'Error: remote port forwarding failed for listen port 34567' })).toBe(true);
  expect(forwardFailed({ code: 255, stderr: 'Error: remote port forwarding failed for listen path /tmp/a.sock' })).toBe(true);
  expect(forwardFailed({ code: 255, stderr: 'ssh: connect to host vm port 22: Connection refused' })).toBe(false);
  expect(forwardFailed({ code: 1, stderr: 'remote port forwarding failed' })).toBe(false);
});
