import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EXIT_NO_IDENTITY, EXIT_NO_PROGRAM_GROUP, EXIT_NO_VALUE, EXIT_SUPERVISOR_GONE, EXIT_USAGE, readExecLine, secretsExec, signalProgramMembers, stopProgramGroup, sweepChildIdentities, withResidentIdentity } from '../src/commands/secrets.js';

/*
 * #38277 slice 2: the secrets wrapper process-compose starts a program
 * through (@cto). A value reaches the child through its environment and
 * nowhere else; a reference with no value starts nothing and says which; a
 * vault file that is not there is refused by its path.
 */

const VALUE = 's3cr3t-test-value';
let dir: string;
let vault: string;
let report: string;
let started: string;
let said: string[];
let spawned: Array<{ file: string; args: readonly string[] }>;

/** A child that writes what it was started with: its argv, and the variable's value. */
const PROBE = `
const fs = require('node:fs');
fs.writeFileSync(process.argv[2], JSON.stringify({ argv: process.argv, value: process.env.TOKEN ?? null, tribeSocket: process.env.TRIBE_SOCKET ?? null, parentArgv: fs.existsSync('/proc/' + process.ppid + '/cmdline') ? fs.readFileSync('/proc/' + process.ppid + '/cmdline', 'utf8') : null, tokenFile: process.env.HAB_ID_TOKEN_FILE ?? null, bearer: process.env.HAB_ID_TOKEN ?? null, serviceToken: process.env.AHPD_SERVICE_TOKEN_FILE ?? null }));
fs.writeFileSync(process.argv[3], 'ran');
`;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-secrets-exec-'));
  vault = join(dir, 'vault.json');
  report = join(dir, 'report.json');
  started = join(dir, 'started');
  writeFileSync(vault, JSON.stringify({ version: 1, secrets: { 'host:api-token': VALUE } }), { mode: 0o600 });
  writeFileSync(join(dir, 'probe.cjs'), PROBE);
  said = [];
  spawned = [];
});
afterEach(() => { clearFolder(dir); });

/** A group id no process is in, so a test that does not care about groups cannot stop the runner's. */
const EMPTY_GROUP = 1_000_000_000;

const options = (extra: Record<string, unknown> = {}) => ({
  vaultFile: vault,
  machine: 'test-machine',
  stderr: (text: string) => { said.push(text); },
  // The real spawn, watched: what the shell was started with is what `ps` would show.
  spawn: ((file: string, args: readonly string[], opts: object) => {
    spawned.push({ file, args });
    return spawn(file, args, opts);
  }) as typeof spawn,
  forward: [],
  // An in-process test leads no process group, and must never stop the runner's. The production default reads the
  // wrapper's own group; here it names a group no process belongs to.
  ownGroup: () => ({ pgid: EMPTY_GROUP, leads: true }),
  ...extra,
});

/** The probe's command line, as the driver would write the program's command. */
const command = (): string => `node ${join(dir, 'probe.cjs')} ${report} ${started}`;

it('reads the line the services driver writes', () => {
  expect(readExecLine(['web', '--env', 'TOKEN=host:api-token', '--env', 'OTHER=team:ops/key', '--', 'run && more'])).toEqual({
    service: 'web',
    env: [['TOKEN', 'host:api-token'], ['OTHER', 'team:ops/key']],
    command: 'run && more',
  });
  expect(readExecLine(['web', '--env', 'TOKEN=host:', '--', 'x'])).toMatch(/^web: --env TOKEN: host: is not a secret name/);
  expect(readExecLine(['web', '--env', 'TOKEN=host:a', 'x'])).toMatch(/^web: "x" is not --env/);
  expect(readExecLine(['web', '--', 'a', 'b'])).toMatch(/must be one quoted word/);
  expect(readExecLine(['web', '--env', 'T=host:a', '--env', 'T=host:b', '--', 'x'])).toBe('web: --env names T twice');
});

it('puts the value in the child\'s environment and nowhere in its argv or in anything it says', async () => {
  const end = await secretsExec(['web', '--env', 'TOKEN=host:api-token', '--', command()], options());

  expect(end).toEqual({ code: 0 });
  const seen = JSON.parse(readFileSync(report, 'utf8')) as { argv: string[]; value: string | null; parentArgv: string | null };
  expect(seen.value).toBe(VALUE);
  expect(JSON.stringify(seen.argv)).not.toContain(VALUE);
  // The shell between the wrapper and the program: its argv is the command, not the value.
  expect(spawned).toEqual([{ file: '/bin/sh', args: ['-c', command()] }]);
  expect(JSON.stringify(spawned)).not.toContain(VALUE);
  if (seen.parentArgv !== null) expect(seen.parentArgv).not.toContain(VALUE);
  expect(said.join('')).not.toContain(VALUE);
});

it('starts nothing when a reference has no value, and says which on which machine', async () => {
  const end = await secretsExec(['web', '--env', 'TOKEN=host:api-token', '--env', 'GONE=host:absent', '--', command()], options());

  expect(end).toEqual({ code: EXIT_NO_VALUE });
  expect(spawned).toEqual([]);
  expect(existsSync(started)).toBe(false);
  expect(said).toEqual(['ahpd secrets exec web: secret host:absent has no value on test-machine; nothing was started\n']);
  expect(said.join('')).not.toContain(VALUE);
});

it('refuses a vault file that is not there by its path, and starts nothing', async () => {
  rmSync(vault);
  const end = await secretsExec(['web', '--env', 'TOKEN=host:api-token', '--', command()], options());

  expect(end).toEqual({ code: EXIT_NO_VALUE });
  expect(spawned).toEqual([]);
  expect(existsSync(started)).toBe(false);
  expect(said).toEqual([`ahpd secrets exec web: no vault at ${vault} on test-machine, so host:api-token cannot be read; nothing was started\n`]);
});

it('refuses a vault that is not JSON without quoting it', async () => {
  writeFileSync(vault, `{"version":1,"secrets":{"host:api-token":"${VALUE}"`);
  const end = await secretsExec(['web', '--env', 'TOKEN=host:api-token', '--', command()], options());

  expect(end).toEqual({ code: EXIT_NO_VALUE });
  expect(existsSync(started)).toBe(false);
  expect(said.join('')).toContain(`${vault} is not a vault`);
  expect(said.join('')).not.toContain(VALUE);
});

it('refuses a line it cannot read and starts nothing', async () => {
  const end = await secretsExec(['web', '--env', 'TOKEN=host:api-token', command()], options());

  expect(end).toEqual({ code: EXIT_USAGE });
  expect(spawned).toEqual([]);
  expect(said[0]).toMatch(/^ahpd secrets exec: web: ".*" is not --env/);
});

it('answers the child\'s own exit code, and its signal', async () => {
  expect(await secretsExec(['web', '--', 'exit 7'], options())).toEqual({ code: 7 });
  expect(await secretsExec(['web', '--', 'kill -TERM $$'], options())).toEqual({ signal: 'SIGTERM' });
});

/*
 * #39156 B: a child runs as itself or not at all. The wrapper drops every identity the parent carries, mints the one
 * the child was declared with (hab signs; ahpd never does), and removes that token when the child ends. Until the
 * hab half lands, asking for a child identity refuses by name and starts nothing.
 */
const identityReport = (): Record<string, string | null> => JSON.parse(readFileSync(report, 'utf8')) as Record<string, string | null>;

it('reads --child, and refuses a repeated or malformed child name', () => {
  expect(readExecLine(['web', '--child', 'worker', '--', 'run'])).toEqual({ service: 'web', env: [], child: 'worker', command: 'run' });
  expect(readExecLine(['web', '--env', 'T=host:a', '--child=worker', '--', 'run'])).toEqual({
    service: 'web', env: [['T', 'host:a']], child: 'worker', command: 'run',
  });
  expect(readExecLine(['web', '--child', 'a', '--child', 'b', '--', 'run'])).toBe('web: --child names a child twice');
  expect(readExecLine(['web', '--child', 'not a name', '--', 'run'])).toBe('web: --child not a name is not a child name');
});

it('keeps the parent\'s identity for a start that names no child, so today\'s emitters still act as themselves', async () => {
  const end = await secretsExec(['web', '--', command()], options({
    environment: { ...process.env, HAB_ID_TOKEN: 'bearer-of-the-parent', HAB_ID_TOKEN_FILE: '/parent/token', AHPD_SERVICE_TOKEN_FILE: '/parent/service-token' },
  }));

  expect(end).toEqual({ code: 0 });
  const seen = identityReport();
  expect(seen['bearer']).toBe('bearer-of-the-parent');
  expect(seen['tokenFile']).toBe('/parent/token');
  expect(seen['serviceToken']).toBe('/parent/service-token');
});

it('never hands the parent\'s identity to a named child', async () => {
  const tokenFile = join(dir, 'child-token');
  writeFileSync(tokenFile, 'child-token-bytes', { mode: 0o600 });
  const end = await secretsExec(['web', '--child', 'worker', '--', command()], options({
    environment: { ...process.env, HAB_ID_TOKEN: 'bearer-of-the-parent', HAB_ID_TOKEN_FILE: '/parent/token', AHPD_SERVICE_TOKEN_FILE: '/parent/service-token' },
    mintChild: async () => ({ actor: 'worker', kind: 'service', tokenFile }),
  }));

  expect(end).toEqual({ code: 0 });
  const seen = identityReport();
  expect(seen['bearer']).toBeNull();
  expect(seen['tokenFile']).toBe(tokenFile);
  expect(seen['serviceToken']).toBeNull();
});

it('mints the child\'s identity, gives it only its own token file, and removes that file when the child ends', async () => {
  const tokenFile = join(dir, 'child-token');
  writeFileSync(tokenFile, 'child-token-bytes', { mode: 0o600 });
  const asked: Array<{ service: string; child: string }> = [];
  const end = await secretsExec(['web', '--child', 'worker', '--', command()], options({
    mintChild: async (request: { service: string; child: string }) => { asked.push({ ...request }); return { actor: 'worker', kind: 'service', tokenFile }; },
  }));

  expect(end).toEqual({ code: 0 });
  expect(asked).toEqual([{ service: 'web', child: 'worker' }]);
  expect(identityReport()['tokenFile']).toBe(tokenFile);
  expect(existsSync(tokenFile)).toBe(false);
});

/*
 * hab's parent selector (#39200, @dev/22 10:14Z) infers the parent from the *caller's* resident
 * HAB_ID_TOKEN/HAB_ID_TOKEN_FILE. The wrapper drops those names from what the child inherits, but the signer is the
 * wrapper's own subprocess and must still see them — the source of a real defect this test was written for: the
 * first cut stripped the environment and then built the default mint from the stripped copy, so hab would have been
 * asked to prove a parent it could not see. This runs the default mint (no injected seam) against a stub hab.
 */
it('gives hab the wrapper\'s resident identity, while the child gets only its minted token file', async () => {
  const tokenFile = join(dir, 'minted-token');
  const hab = join(dir, 'hab');
  writeFileSync(hab, `#!/bin/sh\nprintf '{"tokenFile":"%s","bearer":"%s"}\\n' "$HAB_ID_TOKEN_FILE" "$HAB_ID_TOKEN" > '${join(dir, 'mintenv.json')}'\nprintf 'x' > '${tokenFile}'\nchmod 600 '${tokenFile}'\nprintf '{"actor":"worker","kind":"service","tokenFile":"${tokenFile}"}\\n'\n`, { mode: 0o755 });

  const end = await secretsExec(['web', '--child', 'worker', '--', command()], options({
    environment: {
      ...process.env,
      HAB_CLI_BIN: hab,
      HAB_SESSION_HABITAT_ROOT: dir,
      HAB_ID_TOKEN: 'resident-bearer',
      HAB_ID_TOKEN_FILE: '/parent/token',
      AHPD_SERVICE_TOKEN_FILE: '/parent/service-token',
    },
  }));

  expect(end).toEqual({ code: 0 });
  expect(JSON.parse(readFileSync(join(dir, 'mintenv.json'), 'utf8'))).toEqual({ tokenFile: '/parent/token', bearer: 'resident-bearer' });
  const seen = identityReport();
  expect(seen['tokenFile']).toBe(tokenFile);
  expect(seen['bearer']).toBeNull();
  expect(seen['serviceToken']).toBeNull();
  expect(existsSync(tokenFile)).toBe(false);
});

/*
 * `service-identity.ts` is main.ts's first import and takes the identity out of `process.env` there, so in the real
 * wrapper `secrets exec` sees none of it. What was captured at startup is put back for the mint (and for a start that
 * names no child, which presents its own identity), and a name the environment already has is never overwritten.
 */
it('puts the identity captured at startup back into the environment, never over one already there', () => {
  const environment: NodeJS.ProcessEnv = { PATH: '/bin', HAB_ID_TOKEN: 'from-the-surroundings' };
  const captured = { HAB_ID_TOKEN: 'captured-at-startup', HAB_ID_TOKEN_FILE: '/hh/main.hab/run/parent/token', AHPD_SERVICE_TOKEN_FILE: undefined };

  expect(withResidentIdentity(environment, captured)).toEqual({
    PATH: '/bin',
    HAB_ID_TOKEN: 'from-the-surroundings',
    HAB_ID_TOKEN_FILE: '/hh/main.hab/run/parent/token',
  });
});

it('starts nothing when the mint refuses the child, and says which child and why', async () => {
  const end = await secretsExec(['web', '--child', 'stranger', '--', command()], options({
    mintChild: async () => ({ refused: 'web: child stranger is not in the declaration the service publishes' }),
  }));

  expect(end).toEqual({ code: EXIT_NO_IDENTITY });
  expect(spawned).toEqual([]);
  expect(existsSync(started)).toBe(false);
  expect(said).toEqual(['ahpd secrets exec: web: child stranger is not in the declaration the service publishes; nothing was started\n']);
});

it('starts nothing when hab\'s signer cannot be reached, rather than running as the parent', async () => {
  const end = await secretsExec(['web', '--child', 'worker', '--', command()], options({ environment: {} }));

  expect(end).toEqual({ code: EXIT_NO_IDENTITY });
  expect(spawned).toEqual([]);
  expect(existsSync(started)).toBe(false);
  expect(said.join('')).toContain('HAB_CLI_BIN, HAB_SESSION_HABITAT_ROOT are not set');
});

/*
 * #39156 B, the signer's own contract: the wrapper asks hab, never ahpd, and names only the habitat and the child —
 * hab infers the parent from the wrapper's own proven identity. Each refusal below starts nothing and says which
 * name was wrong; the token is a 0600 file path that is checked again here, so a signer answering with a loose file
 * cannot make a child run with it.
 */
import { EventEmitter } from 'node:events';
import { habMintChild } from '../src/commands/secrets.js';
import { clearFolder } from '../../../tools/holders.ts';

/** A spawn that answers as hab would, and records the argv (and environment) it was asked with. */
const answering = (answer: { code?: number | null; signal?: NodeJS.Signals; stdout?: string; stderr?: string }, seen: string[][], environments?: NodeJS.ProcessEnv[]): typeof spawn =>
  ((file: string, args: readonly string[], options?: { env?: NodeJS.ProcessEnv }) => {
    seen.push([file, ...args]);
    environments?.push({ ...(options?.env ?? {}) });
    const child = new EventEmitter() as unknown as ReturnType<typeof spawn> & { stdout: EventEmitter; stderr: EventEmitter; kill: (signal?: string) => boolean };
    child.stdout = new EventEmitter() as unknown as typeof child.stdout;
    child.stderr = new EventEmitter() as unknown as typeof child.stderr;
    child.kill = () => true;
    setTimeout(() => {
      child.stdout.emit('data', answer.stdout ?? '');
      child.stderr.emit('data', answer.stderr ?? '');
      child.emit('close', answer.code === undefined ? 0 : answer.code, answer.signal ?? null);
    }, 0);
    return child;
  }) as unknown as typeof spawn;

const HAB = { HAB_CLI_BIN: '/nix/store/hab/bin/hab', HAB_SESSION_HABITAT_ROOT: '/hh/main.hab', HAB_SERVICE: 'a-name-the-wrapper-must-ignore' };
const TOKEN = '/hh/main.hab/run/child/token';

it('asks hab for the child alone, letting hab infer the parent, and reads the one line it answers', async () => {
  const seen: string[][] = [];
  const mint = habMintChild({
    environment: { ...HAB },
    spawn: answering({ stdout: `${JSON.stringify({ actor: 'worker', kind: 'service', tokenFile: TOKEN })}\n` }, seen),
    modeOf: () => 0o600,
  });

  expect(await mint({ service: 'web', child: 'worker' })).toEqual({ actor: 'worker', kind: 'service', tokenFile: TOKEN });
  expect(seen).toEqual([['/nix/store/hab/bin/hab', '--hab-dir', '/hh/main.hab', 'mint-child-token', 'worker']]);
});

it('hands hab the wrapper\'s own resident identity, so the signer can prove the parent it inferred', async () => {
  const environments: NodeJS.ProcessEnv[] = [];
  const mint = habMintChild({
    environment: { ...HAB, HAB_ID_TOKEN: 'resident-bearer', HAB_ID_TOKEN_FILE: '/hh/main.hab/run/parent/token' },
    spawn: answering({ stdout: `${JSON.stringify({ actor: 'worker', kind: 'service', tokenFile: TOKEN })}\n` }, [], environments),
    modeOf: () => 0o600,
  });

  expect(await mint({ service: 'web', child: 'worker' })).toEqual({ actor: 'worker', kind: 'service', tokenFile: TOKEN });
  expect(environments).toHaveLength(1);
  expect(environments[0]?.['HAB_ID_TOKEN']).toBe('resident-bearer');
  expect(environments[0]?.['HAB_ID_TOKEN_FILE']).toBe('/hh/main.hab/run/parent/token');
});

it('refuses by name when the environment cannot name the signer, and never falls back to the parent', async () => {
  const seen: string[][] = [];
  const mint = habMintChild({ environment: { HAB_CLI_BIN: '/hab' }, spawn: answering({}, seen) });

  const answer = await mint({ service: 'web', child: 'worker' });
  expect(answer).toEqual({ refused: expect.stringContaining('HAB_SESSION_HABITAT_ROOT is not set') });
  expect(seen).toEqual([]);
});

it('names the default mint timeout and starts nothing', async () => {
  vi.useFakeTimers();
  try {
    const signer = new EventEmitter();
    const kill = vi.fn((signal: NodeJS.Signals) => {
      queueMicrotask(() => { signer.emit('close', null, signal); });
      return true;
    });
    const spawnSigner = (() => Object.assign(signer, { kill })) as unknown as typeof spawn;
    const mint = habMintChild({ environment: HAB, spawn: spawnSigner });
    const result = secretsExec(['web', '--child', 'worker', '--', command()], options({ mintChild: mint }));

    await vi.advanceTimersByTimeAsync(4999);
    expect(kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(kill).toHaveBeenCalledOnce();
    expect(kill).toHaveBeenCalledWith('SIGKILL');
    expect(await result).toEqual({ code: EXIT_NO_IDENTITY });
    expect(said).toEqual(['ahpd secrets exec: web: child worker was not given an identity: hab timed out after 5000 ms; nothing was started\n']);
    expect(spawned).toEqual([]);
  }
  finally {
    vi.useRealTimers();
  }
});

it.each(['SIGTERM', 'SIGKILL'] as const)('names an external %s during minting and starts nothing', async (signal) => {
  const mint = habMintChild({ environment: HAB, spawn: answering({ code: null, signal }, []) });
  const result = await secretsExec(['web', '--child', 'worker', '--', command()], options({ mintChild: mint }));

  expect(result).toEqual({ code: EXIT_NO_IDENTITY });
  expect(said).toEqual([`ahpd secrets exec: web: child worker was not given an identity: hab was terminated by ${signal}; nothing was started\n`]);
  expect(spawned).toEqual([]);
});

it('refuses a signer that could not be run, a nonzero answer, and an answer that is not one JSON line', async () => {
  const failed = habMintChild({ environment: { ...HAB }, spawn: answering({ code: 3, stderr: 'refused: worker is not declared\n' }, []) });
  expect(await failed({ service: 'web', child: 'worker' })).toEqual({ refused: expect.stringContaining('hab answered 3: refused: worker is not declared') });

  // hab logs a structured recovery line after its reason; the refusal must carry the reason, not the log line.
  const logged = habMintChild({
    environment: { ...HAB },
    spawn: answering({ code: 1, stderr: 'hab mint-child-token: HOST_IDENTITY_STALE: the parent generation changed\n{"verb":"hab mint-child-token","outcome":"unknown"}\n' }, []),
  });
  expect(await logged({ service: 'web', child: 'worker' })).toEqual({ refused: expect.stringContaining('hab answered 1: hab mint-child-token: HOST_IDENTITY_STALE: the parent generation changed') });

  const two = habMintChild({ environment: { ...HAB }, spawn: answering({ stdout: 'one\ntwo\n' }, []) });
  expect(await two({ service: 'web', child: 'worker' })).toEqual({ refused: expect.stringContaining('expected one JSON line') });

  const noKind = habMintChild({ environment: { ...HAB }, spawn: answering({ stdout: '{"actor":"worker"}\n' }, []) });
  expect(await noKind({ service: 'web', child: 'worker' })).toEqual({ refused: expect.stringContaining('kind "undefined" is not one of service, seat') });

  const noFile = habMintChild({ environment: { ...HAB }, spawn: answering({ stdout: '{"actor":"worker","kind":"service"}\n' }, []) });
  expect(await noFile({ service: 'web', child: 'worker' })).toEqual({ refused: expect.stringContaining('tokenFile is not an absolute path') });
});

it('refuses a token file that is not 0600 or cannot be read, even when hab named it', async () => {
  const loose = habMintChild({
    environment: { ...HAB },
    spawn: answering({ stdout: `${JSON.stringify({ actor: 'worker', kind: 'service', tokenFile: TOKEN })}\n` }, []),
    modeOf: () => 0o644,
  });
  expect(await loose({ service: 'web', child: 'worker' })).toEqual({ refused: expect.stringContaining('mode 0644, not 0600') });

  const gone = habMintChild({
    environment: { ...HAB },
    spawn: answering({ stdout: `${JSON.stringify({ actor: 'worker', kind: 'service', tokenFile: TOKEN })}\n` }, []),
    modeOf: () => undefined,
  });
  expect(await gone({ service: 'web', child: 'worker' })).toEqual({ refused: expect.stringContaining('cannot be read') });
});

/*
 * #38276: a non-secret path reaches the child through --set, and an identity name may never arrive that way.
 */
it('sets a plain value in the child\'s environment beside the secrets, and never as an identity', async () => {
  const end = await secretsExec(['web', '--set', 'TRIBE_SOCKET=/hh/main.hab/run/tribe.sock', '--env', 'TOKEN=host:api-token', '--', command()], options());
  expect(end).toEqual({ code: 0 });
  const seen = JSON.parse(readFileSync(report, 'utf8')) as Record<string, unknown>;
  expect(seen['tribeSocket']).toBe('/hh/main.hab/run/tribe.sock');
  expect(seen['value']).toBe(VALUE);
  expect(said).toEqual([]);
});

it('refuses --set on an identity name, a duplicate, and a value with a space', () => {
  expect(readExecLine(['web', '--set', 'HAB_ID_TOKEN=x', '--', 'run']))
    .toBe('web: --set HAB_ID_TOKEN is an identity, and an identity is never set plainly; it is minted for the child or not at all');
  expect(readExecLine(['web', '--set', 'TRIBE_SOCKET=/a', '--env', 'TRIBE_SOCKET=host:a', '--', 'run']))
    .toBe('web: --env names TRIBE_SOCKET twice');
  expect(readExecLine(['web', '--set', 'TRIBE_SOCKET=/a b', '--', 'run']))
    .toBe('web: --set TRIBE_SOCKET holds a space or a quote, which this line cannot carry');
});

/*
 * #39355: a restart is this wrapper ending and another one starting, and the new start mints a child identity of its
 * own. Measured on ahpd-codex-trial-services, a `yrd-hightea` tree outlived many restarts of its program: the wrapper
 * signalled the shell it started and nothing under it, so the survivors kept presenting a dead sid@gen. The wrapper is
 * the group process-compose assigned, so its group is the program's group: a stop reaches the WHOLE group, and nothing
 * this start began is still running when the wrapper exits.
 */

/** A program that starts work of its own and stays up, like the real yrd runner. */
const TREE = `
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const grand = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
const stat = fs.readFileSync('/proc/self/stat', 'utf8');
const pgrp = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[2]);
fs.writeFileSync(process.argv[2], JSON.stringify({ self: process.pid, grand: grand.pid, pgrp }));
setInterval(() => {}, 1000);
`;
/** A program whose own command dies at once, leaving the work it started behind (the on_failure respawn shape). */
const CRASHING_TREE = `
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const grand = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
grand.unref();
const stat = fs.readFileSync('/proc/self/stat', 'utf8');
const pgrp = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[2]);
fs.writeFileSync(process.argv[2], JSON.stringify({ self: process.pid, grand: grand.pid, pgrp }));
process.exit(7);
`;

interface TreePids { readonly self: number; readonly grand: number; readonly pgrp: number }

/** A program that dies at once and leaves a survivor that ignores SIGTERM, so the stop cannot finish inside the grace. */
const STUBBORN_CRASHING_TREE = `
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const grand = spawn('/bin/sh', ['-c', 'trap "" TERM; while :; do sleep 0.1; done'], { stdio: 'ignore' });
const stat = fs.readFileSync('/proc/self/stat', 'utf8');
const pgrp = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[2]);
fs.writeFileSync(process.argv[2], JSON.stringify({ self: process.pid, grand: grand.pid, pgrp }));
process.exit(7);
`;

/** The pids of a process group that are still running, read straight from /proc: an independent witness. */
const groupRunning = (pgrp: number): number[] => {
  const running: number[] = [];
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/u.test(entry)) continue;
    let stat: string;
    try { stat = readFileSync(`/proc/${entry}/stat`, 'utf8'); } catch { continue; }
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    if (Number(fields[2]) !== pgrp || fields[0] === 'Z') continue;
    running.push(Number(entry));
  }
  return running;
};

/** Every RUNNING process whose environment carries `needle`: the pid-tree walk, by identity rather than by guess. */
const holdersOf = (needle: string): number[] => {
  const holders: number[] = [];
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/u.test(entry)) continue;
    let environ: string;
    try { environ = readFileSync(`/proc/${entry}/environ`, 'utf8'); } catch { continue; }
    if (!environ.includes(needle)) continue;
    let stat: string;
    try { stat = readFileSync(`/proc/${entry}/stat`, 'utf8'); } catch { continue; }
    if (stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0] === 'Z') continue;
    holders.push(Number(entry));
  }
  return holders;
};

const waitFor = async (what: () => boolean, budgetMs = 5_000): Promise<void> => {
  const deadline = Date.now() + budgetMs;
  while (!what()) {
    if (Date.now() >= deadline) throw new Error('timed out waiting for the program');
    await new Promise((done) => { setTimeout(done, 25); });
  }
};

/**
 * A start whose program tree leads a group of its own. Production's wrapper IS the group leader, so the stop and the
 * spawn naming the same pid is the same shape; an in-process test cannot join a group, so its spawn makes the tree the
 * leader and `ownGroup` names it.
 */
const treeStart = (extra: Record<string, unknown> = {}) => {
  const seen: { group?: number } = {};
  return {
    seen,
    options: options({
      spawn: ((file: string, args: readonly string[], opts: object) => {
        const child = spawn(file, args, { ...(opts as Record<string, unknown>), detached: true });
        if (child.pid !== undefined) seen.group = child.pid;
        return child;
      }) as typeof spawn,
      // Before the spawn there is no group yet; the check only needs to know this start leads one.
      ownGroup: () => ({ pgid: seen.group ?? EMPTY_GROUP, leads: true }),
      ...extra,
    }),
  };
};

it('lets a restart\'s group signal reach the program\'s whole group, and the wrapper answers it without another', async () => {
  writeFileSync(join(dir, 'tree.cjs'), TREE);
  const start = treeStart({ forward: ['SIGTERM'], stopGraceMs: 500 });
  const before = new Set(process.listeners('SIGTERM'));
  const running = secretsExec(['tree', '--', `node ${join(dir, 'tree.cjs')} ${join(dir, 'tree.json')}`], start.options);
  await waitFor(() => existsSync(join(dir, 'tree.json')));
  const tree = JSON.parse(readFileSync(join(dir, 'tree.json'), 'utf8')) as TreePids;
  expect(tree.pgrp).toBe(start.seen.group);
  expect(groupRunning(tree.pgrp)).toContain(tree.grand);
  // process-compose signals the whole group (the wrapper included); the program's share is delivered by hand here,
  // since a real group signal would hit the test runner's own group. The handler invoked below is the one the
  // wrapper would run for its own copy of that signal.
  for (const pid of groupRunning(tree.pgrp)) process.kill(pid, 'SIGTERM');
  const added = process.listeners('SIGTERM').filter((one) => !before.has(one));
  expect(added).toHaveLength(1);
  (added[0] as (signal: NodeJS.Signals) => void)('SIGTERM');
  expect(await running).toEqual({ signal: 'SIGTERM' });
  // Not just the shell: the work the program started is gone with it.
  await waitFor(() => groupRunning(tree.pgrp).length === 0);
  expect(groupRunning(tree.pgrp)).toEqual([]);
});

it('stops the work a crashed program left behind before it answers, so no orphan runs under a dead child token', async () => {
  writeFileSync(join(dir, 'crash.cjs'), CRASHING_TREE);
  const tokenFile = join(dir, 'child-token');
  writeFileSync(tokenFile, 'token', { mode: 0o600 });
  const start = treeStart({
    stopGraceMs: 500,
    mintChild: async () => ({ actor: 'yrd', kind: 'service' as const, tokenFile }),
  });
  const end = await secretsExec(['yrd', '--child', 'yrd', '--', `node ${join(dir, 'crash.cjs')} ${join(dir, 'crash.json')}`], start.options);
  expect(end).toEqual({ code: 7 });
  const tree = JSON.parse(readFileSync(join(dir, 'crash.json'), 'utf8')) as TreePids;
  expect(tree.self).not.toBe(tree.grand);
  await waitFor(() => groupRunning(tree.pgrp).length === 0);
  expect(groupRunning(tree.pgrp)).toEqual([]);
  // The token this start minted was inherited by that tree; nothing live may still carry it.
  expect(holdersOf(tokenFile)).toEqual([]);
});

it('keeps the minted token when the program\'s group survives SIGKILL, so a live survivor keeps its identity', async () => {
  const tokenFile = join(dir, 'child-token');
  writeFileSync(tokenFile, 'token', { mode: 0o600 });
  // A real survivor cannot be spawned reliably in-process, and must not be: the stop's own member read names one,
  // so the receipt is exactly what a live tree produces. The pid is unroutable, so the SIGKILL wave is a caught
  // ESRCH and never a signal to the test runner.
  const survivor = 4_194_303;
  const end = await secretsExec(['yrd', '--child', 'yrd', '--', command()], options({
    readMembers: () => [survivor],
    stopGraceMs: 20,
    mintChild: async () => ({ actor: 'yrd', kind: 'service' as const, tokenFile }),
  }));
  expect(end).toEqual({ code: 0 });
  expect(said.join('')).toContain('still has running members after SIGKILL');
  // Loud names both the pid tree and the start, so the survivor escape is one defect a reader can follow.
  expect(said.join('')).toContain(`pid tree ${survivor}`);
  expect(said.join('')).toContain('from the start of yrd child yrd at');
  expect(said.join('')).toContain('is kept so they can still read it');
  expect(existsSync(tokenFile)).toBe(true);
});

/** A minted token as hab signs it: the start's wrapper pid is in the claims, and the wrapper leads its group. */
const tokenFor = (pid: number): string => `h.${Buffer.from(JSON.stringify({ via: { pid } })).toString('base64url')}.s`;

it('sweeps a kept token once its group is empty, and keeps the one whose group still runs', () => {
  const root = join(dir, 'child-identities');
  const live = join(root, 'a'.repeat(64));
  const dead = join(root, 'b'.repeat(64));
  const empty = join(root, 'c'.repeat(64));
  mkdirSync(live, { recursive: true });
  mkdirSync(dead, { recursive: true });
  mkdirSync(empty, { recursive: true });
  writeFileSync(join(live, 'hab-id-token.g0'), tokenFor(111_111), { mode: 0o600 });
  writeFileSync(join(dead, 'hab-id-token.g0'), tokenFor(222_222), { mode: 0o600 });
  const swept = sweepChildIdentities(root, { readMembers: (pgid) => (pgid === 111_111 ? [4242] : []) });
  expect(swept.kept).toEqual([live]);
  expect(swept.removed.slice().sort()).toEqual([dead, empty].sort());
  expect(existsSync(join(live, 'hab-id-token.g0'))).toBe(true);
  expect(existsSync(dead)).toBe(false);
  expect(existsSync(empty)).toBe(false);
});

it('keeps a child identity whose token cannot be read, so a failed read never deletes a live start', () => {
  const root = join(dir, 'child-identities');
  const bad = join(root, 'd'.repeat(64));
  mkdirSync(bad, { recursive: true });
  writeFileSync(join(bad, 'hab-id-token.g0'), 'not-a-jwt', { mode: 0o600 });
  const swept = sweepChildIdentities(root, { readMembers: () => [] });
  expect(swept.kept).toEqual([]);
  expect(swept.unreadable).toEqual([bad]);
  expect(existsSync(join(bad, 'hab-id-token.g0'))).toBe(true);
});

it('sweeps the child-identity store at the next start, so a dead start\'s token does not leak', async () => {
  const root = join(dir, 'child-identities');
  const dead = join(root, 'b'.repeat(64));
  const empty = join(root, 'c'.repeat(64));
  mkdirSync(dead, { recursive: true });
  mkdirSync(empty, { recursive: true });
  writeFileSync(join(dead, 'hab-id-token.g0'), tokenFor(333_333), { mode: 0o600 });
  const own = join(root, 'e'.repeat(64));
  mkdirSync(own, { recursive: true });
  const tokenFile = join(own, 'hab-id-token.g0');
  writeFileSync(tokenFile, tokenFor(444_444), { mode: 0o600 });
  const end = await secretsExec(['yrd', '--child', 'yrd', '--', command()], options({
    mintChild: async () => ({ actor: 'yrd', kind: 'service' as const, tokenFile }),
    // The new token's start leads a live group; the dead start does not.
    readMembers: (pgid: number) => (pgid === 444_444 ? [process.pid] : []),
  }));
  expect(end).toEqual({ code: 0 });
  expect(existsSync(dead)).toBe(false);
  expect(existsSync(empty)).toBe(false);
  expect(said.join('')).toContain('swept 2 child identity directories whose process group is gone (1 kept)');
});

it('stops the program when the supervisor that started it is gone, so nothing runs untracked', async () => {
  writeFileSync(join(dir, 'tree.cjs'), TREE);
  const tokenFile = join(dir, 'child-token');
  writeFileSync(tokenFile, 'token', { mode: 0o600 });
  // A supervisor that goes away is one whose pid is no longer this start's parent: the kernel reparents the wrapper.
  let supervisor = 4321;
  const start = treeStart({
    stopGraceMs: 500,
    watchMs: 25,
    supervisor: () => supervisor,
    mintChild: async () => ({ actor: 'hightea', kind: 'service' as const, tokenFile }),
  });
  const running = secretsExec(['hightea', '--child', 'hightea', '--', `node ${join(dir, 'tree.cjs')} ${join(dir, 'tree.json')}`], start.options);
  await waitFor(() => existsSync(join(dir, 'tree.json')));
  const tree = JSON.parse(readFileSync(join(dir, 'tree.json'), 'utf8')) as TreePids;
  expect(groupRunning(tree.pgrp)).toContain(tree.grand);
  // A read that fails is never "gone": the program keeps running, the wrapper says it once, and it keeps watching.
  let settled = false;
  void running.then(() => { settled = true; });
  supervisor = undefined as unknown as number;
  await new Promise((done) => { setTimeout(done, 100); });
  expect(settled).toBe(false);
  expect(groupRunning(tree.pgrp)).toContain(tree.grand);
  expect(said.join('')).toContain('cannot be read');
  supervisor = 777;
  expect(await running).toEqual({ code: EXIT_SUPERVISOR_GONE });
  // The whole tree, not just the shell, and the identity that start minted is gone with it.
  await waitFor(() => groupRunning(tree.pgrp).length === 0);
  expect(groupRunning(tree.pgrp)).toEqual([]);
  expect(said.join('')).toContain('supervisor 4321 is gone');
  expect(existsSync(tokenFile)).toBe(false);
});

it('says at the start when a pc-managed program cannot be watched, and runs it anyway', async () => {
  const tokenFile = join(dir, 'child-token');
  writeFileSync(tokenFile, 'token', { mode: 0o600 });
  const end = await secretsExec(['hightea', '--child', 'hightea', '--', `node -e "require('node:fs').writeFileSync('${join(dir, 'unwatched')}', 'ran')"`], options({
    supervisor: () => undefined,
    mintChild: async () => ({ actor: 'hightea', kind: 'service' as const, tokenFile }),
  }));
  expect(end).toEqual({ code: 0 });
  expect(existsSync(join(dir, 'unwatched'))).toBe(true);
  expect(said.join('')).toContain('its exit is not watched');
});

it('keeps its own signal handler installed through the stop, so the group signal cannot end the wrapper early', async () => {
  // In production the wrapper is IN the group it stops, so the group's SIGTERM reaches it. Removing the handler first
  // meant the kernel ended the wrapper before it removed the token or named a survivor (measured live, #39545).
  writeFileSync(join(dir, 'stubborn.cjs'), STUBBORN_CRASHING_TREE);
  const tokenFile = join(dir, 'child-token');
  writeFileSync(tokenFile, 'token', { mode: 0o600 });
  const before = new Set(process.listeners('SIGTERM'));
  const start = treeStart({
    stopGraceMs: 400,
    forward: ['SIGTERM'],
    mintChild: async () => ({ actor: 'hightea', kind: 'service' as const, tokenFile }),
  });
  const running = secretsExec(['hightea', '--child', 'hightea', '--', `node ${join(dir, 'stubborn.cjs')} ${join(dir, 'stubborn.json')}`], start.options);
  await waitFor(() => existsSync(join(dir, 'stubborn.json')));
  const tree = JSON.parse(readFileSync(join(dir, 'stubborn.json'), 'utf8')) as TreePids;
  // The child has exited, so the stop is in flight (the tree it left outlives the grace); the handler must still be there.
  await new Promise((done) => { setTimeout(done, 100); });
  const added = process.listeners('SIGTERM').filter((one) => !before.has(one));
  expect(added).toHaveLength(1);
  expect(await running).toEqual({ code: 7 });
  expect(process.listeners('SIGTERM')).not.toContain(added[0]);
  await waitFor(() => groupRunning(tree.pgrp).length === 0);
  expect(groupRunning(tree.pgrp)).toEqual([]);
});

it('refuses a --child start from a wrapper that leads no process group, rather than leave a restart unable to stop it', async () => {
  const tokenFile = join(dir, 'child-token');
  writeFileSync(tokenFile, 'token', { mode: 0o600 });
  const end = await secretsExec(['yrd', '--child', 'yrd', '--', `node -e 0`], options({
    ownGroup: () => ({ pgid: process.pid + 1, leads: false }),
    mintChild: async () => ({ actor: 'yrd', kind: 'service' as const, tokenFile }),
  }));
  expect(end).toEqual({ code: EXIT_NO_PROGRAM_GROUP });
  expect(said).toEqual([expect.stringContaining('leads no process group')]);
  expect(said[0]).toEqual(expect.stringContaining('nothing was started'));
  expect(spawned).toEqual([]);
});

it('stops a group that outlives the grace by SIGKILL, and a group process-compose kills outright loses nothing', async () => {
  // A group that ignores SIGTERM: the only honest answer is the escalation, and it must reach the whole group.
  const ready = join(dir, 'ready');
  const stubborn = spawn('/bin/sh', ['-c', `trap '' TERM; sleep 300 & echo ok > ${ready}; wait`], {
    detached: true,
    stdio: 'ignore',
  });
  expect(stubborn.pid).toBeDefined();
  try {
    await waitFor(() => existsSync(ready));
    const receipt = await stopProgramGroup(stubborn.pid!, { graceMs: 150, settleMs: 2_000, pollMs: 25 });
    expect(receipt).toEqual({ stopped: true, escalated: true, survivors: [] });
    await waitFor(() => groupRunning(stubborn.pid!).length === 0);
    expect(groupRunning(stubborn.pid!)).toEqual([]);
  } finally {
    try { process.kill(-stubborn.pid!, 'SIGKILL'); } catch { /* already gone */ }
  }

  // process-compose's own escalation: SIGKILL to the wrapper's group reaches the program, because the program is in it.
  const ready2 = join(dir, 'ready2');
  const compose = spawn('/bin/sh', ['-c', `sleep 300 & echo ok > ${ready2}; wait`], { detached: true, stdio: 'ignore' });
  try {
    await waitFor(() => existsSync(ready2));
    expect(groupRunning(compose.pid!).length).toBeGreaterThan(1);
    process.kill(-compose.pid!, 'SIGKILL');
    await waitFor(() => groupRunning(compose.pid!).length === 0);
    expect(groupRunning(compose.pid!)).toEqual([]);
  } finally {
    try { process.kill(-compose.pid!, 'SIGKILL'); } catch { /* already gone */ }
  }
});

it('sends the stop signal to the program once, not twice, when a restart signals the wrapper', async () => {
  // process-compose signals a row's whole process group, the wrapper included, so the program already has the stop
  // signal. A wrapper that answers with a group signal again delivers a second one, and a runner that drops its
  // handler after the first dies on the second before it writes down that it stopped (#49325).
  const counting = `
const fs = require('node:fs');
let seen = 0;
process.on('SIGTERM', () => { seen += 1; fs.writeFileSync(process.argv[2], String(seen)); });
fs.writeFileSync(process.argv[3], 'ready');
setInterval(() => {}, 1000);
`;
  writeFileSync(join(dir, 'term.cjs'), counting);
  const start = treeStart({ forward: ['SIGTERM'], stopGraceMs: 400 });
  const before = new Set(process.listeners('SIGTERM'));
  // `exec` makes the program the group leader itself: one member, so the census is the program's alone.
  const running = secretsExec(['tree', '--', `exec node ${join(dir, 'term.cjs')} ${join(dir, 'count')} ${join(dir, 'ready')}`], start.options);
  await waitFor(() => existsSync(join(dir, 'ready')));
  const members = groupRunning(start.seen.group!);
  expect(members).toHaveLength(1);
  process.kill(members[0]!, 'SIGTERM');
  await waitFor(() => existsSync(join(dir, 'count')));
  const added = process.listeners('SIGTERM').filter((one) => !before.has(one));
  expect(added).toHaveLength(1);
  (added[0] as (signal: NodeJS.Signals) => void)('SIGTERM');
  await new Promise((done) => { setTimeout(done, 150); });
  expect(readFileSync(join(dir, 'count'), 'utf8')).toBe('1');
  // The program ignores the stop signal, so the grace ends in the escalation, never in a second SIGTERM.
  expect(await running).toEqual({ signal: 'SIGKILL' });
});

it('waits the settle time after a hard kill before reading who is left', async () => {
  // A member killed by SIGKILL can take a moment to leave /proc. Reading survivors the instant the kill is sent
  // called a dying tree a survivor: the token was kept and a survivor line printed for a stop that had worked (#49325).
  const events: string[] = [];
  let now = 0;
  let killed = false;
  let left = false;
  const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
  const killSpy = vi.spyOn(process, 'kill').mockImplementation(((pid: number, signal?: NodeJS.Signals | number) => {
    events.push(`kill ${String(signal)} ${String(pid)}`);
    if (signal === 'SIGKILL') killed = true;
    return true;
  }) as typeof process.kill);
  try {
    const receipt = await stopProgramGroup(4_242, {
      graceMs: 100,
      settleMs: 250,
      pollMs: 50,
      readMembers: () => {
        events.push('read');
        return killed && left ? [] : [4_242];
      },
      sleep: async (ms: number) => {
        events.push(`sleep ${String(ms)}`);
        if (killed) left = true;
        now += ms;
      },
    });
    expect(receipt).toEqual({ stopped: true, escalated: true, survivors: [] });
    const at = events.indexOf('kill SIGKILL 4242');
    expect(at).toBeGreaterThan(-1);
    expect(events.slice(at + 1)).toContain('sleep 50');
  } finally {
    killSpy.mockRestore();
    nowSpy.mockRestore();
  }
});

it('relays a non-stop signal to the program once, and never back into the wrapper\'s own relay', async () => {
  // The relay IS the wrapper's handler for each forwarded signal, so a group send of SIGUSR1 would re-enter it forever.
  // This fixture counts what it receives: exactly one, and still one after the relay has had time to loop.
  const counting = `
const fs = require('node:fs');
let seen = 0;
process.on('SIGUSR1', () => { fs.writeFileSync(process.argv[2], String(++seen)); });
fs.writeFileSync(process.argv[3], 'ready');
setInterval(() => {}, 1000);
`;
  writeFileSync(join(dir, 'usr.cjs'), counting);
  const start = treeStart({ forward: ['SIGUSR1'] });
  const before = new Set(process.listeners('SIGUSR1'));
  // The shell that starts the program stays up: it is a member of the group too, and a USR1 default action would end it.
  const running = secretsExec(['tree', '--', `trap '' USR1; node ${join(dir, 'usr.cjs')} ${join(dir, 'count')} ${join(dir, 'ready')}`], start.options);
  await waitFor(() => existsSync(join(dir, 'ready')));
  const added = process.listeners('SIGUSR1').filter((one) => !before.has(one));
  expect(added).toHaveLength(1);
  (added[0] as (signal: NodeJS.Signals) => void)('SIGUSR1');
  await waitFor(() => existsSync(join(dir, 'count')));
  // A loop through the group would keep incrementing (or wedge); a per-member relay delivers once.
  await new Promise((done) => { setTimeout(done, 200); });
  expect(readFileSync(join(dir, 'count'), 'utf8')).toBe('1');
  expect(process.listeners('SIGUSR1')).toContain(added[0]);
  process.removeListener('SIGUSR1', added[0]!);
  process.kill(-start.seen.group!, 'SIGKILL');
  expect(await running).toEqual({ signal: 'SIGKILL' });
});

it('signals every running member of a group and skips the pid it is told to leave alone', async () => {
  const ready = join(dir, 'group-ready');
  const marks = join(dir, 'group-marks');
  // The leader stays alive; two children stay alive. Each member writes a byte on SIGUSR1, so the file is the census.
  const leader = spawn('/bin/sh', ['-c', `
trap 'echo leader >> ${marks}' USR1
sh -c "trap 'echo a >> ${marks}' USR1; while :; do sleep 0.05; done" &
sh -c "trap 'echo b >> ${marks}' USR1; while :; do sleep 0.05; done" &
echo ok > ${ready}
wait
`], { detached: true, stdio: 'ignore' });
  try {
    await waitFor(() => existsSync(ready));
    const signalled = signalProgramMembers(leader.pid!, 'SIGUSR1', leader.pid);
    expect(signalled.length).toBeGreaterThanOrEqual(2);
    expect(signalled).not.toContain(leader.pid);
    await waitFor(() => existsSync(marks) && readFileSync(marks, 'utf8').trim().split('\n').length >= 2);
    const lines = readFileSync(marks, 'utf8').trim().split('\n');
    expect(lines).not.toContain('leader');
    expect(lines.sort()).toEqual(['a', 'b']);
  } finally {
    try { process.kill(-leader.pid!, 'SIGKILL'); } catch { /* already gone */ }
  }
});
