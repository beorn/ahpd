/**
 * One run of a shipped install line, on a person's request, for a host with
 * no terminal to run it in. A host with one runs the same line there.
 *
 * The line is a vendor's own, from `knownAgents`, and never a record's: a
 * record's `install` is text its owner can edit, so running it would run any
 * command a record owner wrote on the host. It is often a script fetched from
 * the internet and piped to a shell, `curl ... | bash`, which is why the host
 * offers it only to `config:change` and asks before it runs.
 *
 * The run gets the daemon's child environment allowlist and no stdin, so a
 * script that asks a question ends at its limit rather than waiting on nobody.
 * At the limit the whole process tree is ended. What it wrote is kept to its
 * last `INSTALL_OUTPUT_CHARS` characters, with every credential value of its
 * environment, and each secret the caller names, replaced.
 */

import { execFile, spawn } from 'node:child_process';
import { childEnvironment, INSTALL_LIMIT_MS, INSTALL_OUTPUT_CHARS, looksLikeCredentialName, reason } from '@ahpd/sdk';
import type { AgentInstall } from '@ahpd/sdk';
import { redactSecret } from './logins.js';

/*
 * The host's own limit and cut, the same whether the line runs here or in a
 * host terminal.
 */
export { INSTALL_LIMIT_MS, INSTALL_OUTPUT_CHARS };

/** One run: the line, the environment it starts from, and what is never shown. */
export interface InstallRun {
  line: string;
  /** The child environment allowlist; the daemon's own allowlist when absent. */
  base?: Readonly<Record<string, string>>;
  /** Values replaced in the output beside the credentials of `base`, such as a record's keys. */
  secrets?: readonly string[];
  /** `INSTALL_LIMIT_MS` when absent. */
  limitMs?: number;
}

/** End a process and every process under it. */
const endTree = (pid: number | undefined): void => {
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
    return;
  }
  // The child leads its own group, so the shell and what it piped to go together.
  try { process.kill(-pid, 'SIGKILL'); }
  catch { /* already gone */ }
};

/** The output with every secret replaced, then cut to its end. */
const shown = (output: string, secrets: readonly string[]): string => {
  let text = output;
  // The longest first, so a secret that holds another is replaced whole.
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) text = redactSecret(text, secret);
  return text.length > INSTALL_OUTPUT_CHARS ? text.slice(-INSTALL_OUTPUT_CHARS) : text;
};

/**
 * Run one install line in the system's shell, once. Never rejects: a line
 * that could not start, failed or ran out of time answers `ok: false`.
 */
export const runInstall = (run: InstallRun): Promise<AgentInstall> => new Promise((done) => {
  const env = { ...(run.base ?? childEnvironment(process.env).env) };
  const secrets = [
    ...Object.entries(env).filter(([name, value]) => looksLikeCredentialName(name) && value !== '').map(([, value]) => value),
    ...(run.secrets ?? []).filter((one) => one !== ''),
  ];
  const windows = process.platform === 'win32';
  const [file, args] = windows
    ? ['powershell', ['-NoProfile', '-NonInteractive', '-Command', run.line]]
    : ['/bin/sh', ['-c', run.line]];
  let output = '';
  let settled = false;
  let timedOut = false;
  const finish = (exitCode: number | null, extra = ''): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    const said = shown(output + extra, secrets);
    done({ ok: exitCode === 0 && !timedOut, exitCode, output: said });
  };
  const child = spawn(file, args, { env, stdio: ['ignore', 'pipe', 'pipe'], detached: !windows, windowsHide: true });
  // Kept a little past the cut, so a secret split at the edge is still whole when replaced.
  const keep = (chunk: Buffer): void => { output = (output + chunk.toString('utf8')).slice(-INSTALL_OUTPUT_CHARS * 2); };
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);
  const timer = setTimeout(() => {
    timedOut = true;
    endTree(child.pid);
    finish(null, `\nThe install ran past ${String(Math.round((run.limitMs ?? INSTALL_LIMIT_MS) / 1000))} s and was ended.`);
  }, run.limitMs ?? INSTALL_LIMIT_MS);
  child.on('error', (error) => { finish(null, `\n${file} could not be started: ${reason(error)}`); });
  child.on('close', (code) => { finish(code); });
});
