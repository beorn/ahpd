/** The environment an agent program this host spawns starts with. */

import { isShellName } from './shellenv.js';
import { looksLikeCredentialName } from '../access/vault.js';

/**
 * The names a spawned agent inherits from this host's own environment.
 *
 * A program needs these to start at all: where its programs are, who it is,
 * where its temporary files go, which language it answers in, how to reach a
 * proxy, and where its certificates are. Everything else stays behind, so a
 * provider key that reaches the daemon does not reach a program whose tool
 * calls can print their environment. An entry ending in `*` is a prefix.
 * `SSH_AUTH_SOCK` is not here: an operator who wants a key agent in an agent's
 * shell adds it to `childEnvPass`.
 */
export const DEFAULT_CHILD_ENV: readonly string[] = [
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'USERPROFILE',
  'TMPDIR', 'TMP', 'TEMP',
  'LANG', 'LANGUAGE', 'LC_*', 'XDG_*',
  'TZ', 'TERM', 'COLORTERM', 'NO_COLOR', 'FORCE_COLOR',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY',
  'http_proxy', 'https_proxy', 'no_proxy', 'all_proxy',
  'NODE_USE_ENV_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'SystemRoot', 'SYSTEMROOT', 'SystemDrive', 'COMSPEC', 'PATHEXT', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA',
];

const ENTRY = /^(!)?([A-Za-z_][A-Za-z0-9_]*)(\*)?$/u;

/**
 * What is wrong with the `childEnvPass` entries, one line each.
 *
 * An entry is `NAME`, `NAME*` or `!NAME`, with a name a shell can read. An
 * added entry (not `!NAME`) that looks like a credential is refused: a
 * credential travels through a record's own `env` or a `fromEnv` reference.
 */
export const childEnvPassProblems = (entries: readonly string[]): string[] => {
  const problems: string[] = [];
  for (const entry of entries) {
    const match = ENTRY.exec(entry);
    if (match === null || !isShellName(match[2]!) || (match[1] !== undefined && match[3] !== undefined)) {
      problems.push(`childEnvPass entry ${JSON.stringify(entry)} is not NAME, NAME* or !NAME with a variable name`);
      continue;
    }
    if (match[1] === undefined && looksLikeCredentialName(match[2]!)) {
      problems.push(`@gate/child-env-pass-credential: childEnvPass entry ${JSON.stringify(entry)} looks like a credential; give it to a record's env with { "fromEnv": "${match[2]}" } instead`);
    }
  }
  return problems;
};

/** A child's base environment, and the names of this host's own that it was not given. */
export interface ChildEnvironment {
  readonly env: Record<string, string>;
  /** Sorted, names only. */
  readonly heldBack: readonly string[];
}

const selects = (entry: string, name: string): boolean =>
  entry.endsWith('*') ? name.startsWith(entry.slice(0, -1)) : name === entry;

/**
 * A child's base: the default names, plus the pass entries, minus each `!NAME`.
 *
 * Credential names are held back even when a default or configured entry
 * selects them. Fork (#38120, decision pending @cto): a `=NAME` entry is one the
 * host itself trusts - the names `gatewayInside` hands its agents inside a
 * machine - and passes as is; `childEnvPassProblems` refuses that spelling, so
 * no configured entry can make one. A name the base does not hold is absent,
 * never an empty string.
 * The caller puts the record's own `env` over the result.
 */
export const childEnvironment = (
  base: Readonly<Record<string, string | undefined>>,
  pass: readonly string[] = [],
): ChildEnvironment => {
  const trusted = pass.filter((entry) => entry.startsWith('=')).map((entry) => entry.slice(1));
  const added = pass.filter((entry) => !entry.startsWith('!') && !entry.startsWith('='));
  const removed = pass.filter((entry) => entry.startsWith('!')).map((entry) => entry.slice(1));
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined || removed.includes(name)) continue;
    if (trusted.includes(name)) {
      env[name] = value;
      continue;
    }
    if (looksLikeCredentialName(name)) continue;
    const byDefault = DEFAULT_CHILD_ENV.some((entry) => selects(entry, name));
    if (!byDefault && !added.some((entry) => selects(entry, name))) continue;
    env[name] = value;
  }
  const heldBack = Object.keys(base).filter((name) => base[name] !== undefined && env[name] === undefined).sort();
  return { env, heldBack };
};

const told = new Set<string>();

/** Log the held-back names once per command, names only, at `info`. */
export const heldBackLog = (
  command: string,
  names: readonly string[],
  log: ((line: string, level: 'info') => void) | undefined,
): void => {
  if (log === undefined || told.has(command)) return;
  told.add(command);
  if (names.length === 0) return;
  log(`${command}: ${names.length} variables held back from this agent (${names.join(', ')}); a record names one in its env, or childEnvPass passes it`, 'info');
};

/**
 * The base for the program that reaches a machine.
 *
 * The program is `docker`, `ssh` or the like, run on this host, and it needs
 * the names it reads itself: every `DOCKER_*` name, and `SSH_AUTH_SOCK` for an
 * ssh box. They are added to the base for that program only, and the machine's
 * own `env` goes over the result; the agent inside the machine never sees them
 * unless the program passes them on.
 */
export const machineBase = (
  base: Readonly<Record<string, string>> | undefined,
  host: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> => {
  const own: Record<string, string> = {};
  for (const [name, value] of Object.entries(host)) {
    if (value !== undefined && (name.startsWith('DOCKER_') || name === 'SSH_AUTH_SOCK')) own[name] = value;
  }
  return { ...(base ?? childEnvironment(host).env), ...own };
};
