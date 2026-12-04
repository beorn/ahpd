/**
 * A host inside a machine that reaches its models through the outer host's
 * model gateway.
 *
 * The outer host starts this one with the session's token under each key
 * variable and the gateway's URL under each url variable, and names them all in
 * `AHPD_GATEWAY_VARIABLES`: an agent's child environment holds a provider's
 * variables back unless they are named, so they are added to `childEnvPass`.
 *
 * A VM whose ssh forwards a unix socket rather than a port has no URL an agent
 * can read, so this host listens on a loopback port of its own, pipes each
 * connection to that socket, and sets each variable named in
 * `AHPD_GATEWAY_URL_VARIABLES` to it. The three variables are removed from this
 * process's environment, so a shell a session runs inherits none of them.
 *
 * The socket is the forward's: sshd made it on this machine for the session's
 * ssh, and nothing removes it when that ssh ends. So this host removes it when
 * its relay closes and when it exits, and a forward that finds a stale one is
 * told to remove it first (`StreamLocalBindUnlink=yes`).
 */

import { unlinkSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import type { Server } from 'node:net';
import { GATEWAY_SOCKET, GATEWAY_URL_VARIABLES, GATEWAY_VARIABLES } from '@ahpd/sdk';

/** A variable name this host may pass on. */
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** What the outer host's gateway asks of this one. */
export interface GatewayInside {
  /** The variables to add to `childEnvPass`. */
  pass: string[];
  /** The relay to a forwarded socket, when there is one. */
  relay?: Server;
}

/** The names a comma-separated variable holds, each a variable name. */
const namesIn = (value: string | undefined): string[] =>
  (value ?? '').split(',').map((one) => one.trim()).filter((one) => VARIABLE.test(one));

/**
 * What the environment this host was started with says of the gateway, with
 * the relay listening when a socket was forwarded. Nothing for a host started
 * any other way.
 */
/**
 * Fork (#38120, decision pending @cto): the gateway's names as the host's own trusted `childEnvPass` entries,
 * which pass a credential-looking name a configured entry never can.
 */
export const trustedPass = (inside: Pick<GatewayInside, 'pass'>): string[] => inside.pass.map((name) => `=${name}`);

export const gatewayInside = async (env: NodeJS.ProcessEnv = process.env): Promise<GatewayInside | undefined> => {
  const pass = namesIn(env[GATEWAY_VARIABLES]);
  const socket = env[GATEWAY_SOCKET];
  const urls = namesIn(env[GATEWAY_URL_VARIABLES]);
  delete env[GATEWAY_VARIABLES];
  delete env[GATEWAY_SOCKET];
  delete env[GATEWAY_URL_VARIABLES];
  if (pass.length === 0 && (socket === undefined || socket === '')) return undefined;
  if (socket === undefined || socket === '') return { pass };
  const relay = createServer((client) => {
    const upstream = connect(socket);
    const end = (): void => { client.destroy(); upstream.destroy(); };
    client.on('error', end);
    upstream.on('error', end);
    client.pipe(upstream).pipe(client);
  });
  await new Promise<void>((done, failed) => {
    relay.once('error', failed);
    relay.listen(0, '127.0.0.1', () => { relay.off('error', failed); done(); });
  });
  // The relay never keeps this host up on its own.
  relay.unref();
  // The forward's socket goes with the relay, and with this host.
  const unlink = (): void => {
    try { unlinkSync(socket); }
    catch { /* already gone, or the ssh's end took it */ }
  };
  relay.once('close', () => {
    unlink();
    process.off('exit', unlink);
  });
  process.once('exit', unlink);
  const address = relay.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  for (const name of urls) env[name] = `http://127.0.0.1:${String(port)}`;
  return { pass: [...new Set([...pass, ...urls])], relay };
};
