/**
 * How a machine from a profile with `modelGateway: true` reaches this host's
 * model gateway.
 *
 * A VM is reached over ssh, so its session's own ssh carries a reverse forward
 * (`-R`) to where the gateway answers here, and nothing listens on a public
 * address. `proxyForward` picks what the forward lands on in the VM: a random
 * port on its loopback, the default, tried again on another when it is taken;
 * or a unix socket, which the host inside relays to a loopback port of its own.
 * `ExitOnForwardFailure=yes` makes a forward that failed end the ssh before the
 * host starts, which is what lets the start be tried again.
 *
 * The token never goes in a command line: ssh passes no variable by name, and
 * a command line is readable by every user of either host. The host command is
 * wrapped in a `sh -c` that reads one line from its stdin and exports it under
 * each key variable, and that line is the start's `input`.
 */

import { randomBytes, randomInt } from 'node:crypto';

export { GATEWAY_SOCKET, GATEWAY_URL_VARIABLES, GATEWAY_VARIABLES } from '@ahpd/sdk';

/** What the `-R` forward lands on in the machine. */
export type ProxyForward = 'port' | 'socket';

/** The values `ssh.proxyForward` takes. */
export const PROXY_FORWARDS: readonly ProxyForward[] = ['port', 'socket'];

/** One forward from the machine to the gateway here. */
export interface GatewayForward {
  /** The port on the machine's loopback, or the socket path there. */
  remote: { port: number } | { socket: string };
  /** Where the gateway answers on this host. */
  local: { host: string; port: number };
}

/** How many starts a session's host gets, the first among them, before a forward that keeps failing ends it. */
export const FORWARD_TRIES = 5;

/** The first port a forward picks from, above the ones a service usually holds. */
const LOWEST_PORT = 20_000;

/** One past the last. */
const PAST_PORT = 60_000;

/** A variable name the wrapper may write into its script. */
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Where the gateway answers on this host, from its URL. */
export const localOf = (url: string): { host: string; port: number } => {
  const parsed = new URL(url);
  const port = Number(parsed.port === '' ? (parsed.protocol === 'https:' ? 443 : 80) : parsed.port);
  return { host: parsed.hostname, port };
};

/** A forward to `local`, on a fresh port or socket of the kind `mode` names. */
export const pickForward = (mode: ProxyForward, local: { host: string; port: number }): GatewayForward => ({
  remote: mode === 'socket'
    ? { socket: `/tmp/ahpd-gateway-${randomBytes(8).toString('hex')}.sock` }
    : { port: randomInt(LOWEST_PORT, PAST_PORT) },
  local,
});

/** The `ssh` options one forward adds, before the destination. */
export const forwardArgs = (forward: GatewayForward): string[] => {
  const to = `${forward.local.host}:${String(forward.local.port)}`;
  if ('port' in forward.remote) return ['-o', 'ExitOnForwardFailure=yes', '-R', `${String(forward.remote.port)}:${to}`];
  // A socket a forward before this one left behind is removed before the bind,
  // so a stale path never fails the start.
  return ['-o', 'ExitOnForwardFailure=yes', '-o', 'StreamLocalBindUnlink=yes', '-R', `${forward.remote.socket}:${to}`];
};

/** The URL the machine's agent calls, for a forward to a port. */
export const forwardedUrl = (forward: GatewayForward): string | undefined =>
  ('port' in forward.remote ? `http://127.0.0.1:${String(forward.remote.port)}` : undefined);

/**
 * Whether an ssh that ended before its host spoke did so because its forward
 * failed: `ExitOnForwardFailure` ends it with 255 and ssh's own sentence.
 */
export const forwardFailed = (ended: { code: number | null; stderr: string }): boolean =>
  ended.code === 255 && /forwarding failed/i.test(ended.stderr);

/**
 * The `sh -c` script that reads the token from stdin and starts the host with
 * it under each key variable.
 *
 * The line is read into a variable of the script's own, exported under each
 * name, and unset, so the host and its agents see the token only where they
 * read their key. A start whose stdin closed before the line ends with 70.
 */
export const tokenScript = (keys: readonly string[]): string => {
  for (const name of keys) {
    if (!VARIABLE.test(name)) throw new Error(`${name} is not a variable name the model gateway's token can be given under`);
  }
  const exports = keys.map((name) => `${name}="$AHPD_GATEWAY_TOKEN"`).join(' ');
  return `IFS= read -r AHPD_GATEWAY_TOKEN || exit 70; export ${exports}; unset AHPD_GATEWAY_TOKEN; exec "$@"`;
};
