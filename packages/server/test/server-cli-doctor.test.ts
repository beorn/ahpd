/*
 * `ahpd doctor`, at the command line: one line for each check, the count of the
 * three results, and the code the run leaves.
 *
 * A case is a machine of its own: the temporary configuration home `cli.ts`
 * gives it, an empty `PATH` so no agent command is found, and, where the check
 * needs one, a daemon answering on a socket this file holds. Doctor never starts
 * a daemon, so none is started here: the check reads the record and opens the
 * address in it.
 *
 * The cases are Linux only, because the Service check prints the systemd unit
 * under the case's own home. The launchd agent is read from the real home of the
 * user, which is no machine a case may make.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { realFacts, terminalCheck, type Check } from '../src/doctor.js';
import { cli, freePort, home, type Said } from './cli.js';

/** The token the record carries to the daemon it names, and which no line may hold. */
const TOKEN = 'doctor-token-4f1c';

/** A folder with nothing in it, which is the whole of the `PATH` a run is given. */
const bin = (): string => join(home, 'bin');
/** The record a detached daemon writes, as doctor reads it. */
const daemonFile = (): string => join(home, 'ahpd', 'daemon.json');
/** The file a person edits, at the path doctor reads it from. */
const configFile = (): string => join(home, 'ahpd', 'config.json');
/** Where a systemd user unit goes, under the configuration home of this case. */
const unitFile = (): string => join(home, 'systemd', 'user', 'ahpd.service');

let server: WebSocketServer | undefined;

beforeEach(() => {
  mkdirSync(bin(), { recursive: true });
  mkdirSync(join(home, 'systemd', 'user'), { recursive: true });
  writeFileSync(unitFile(), '[Unit]\nDescription=ahpd\n');
});

afterEach(async () => {
  const held = server;
  server = undefined;
  if (held === undefined) return;
  await new Promise<void>((done) => { held.close(() => { done(); }); });
});

/** A daemon that answers, and the address it answers at. */
const answering = async (): Promise<string> => {
  const port = await freePort();
  const held = new WebSocketServer({ port, host: '127.0.0.1' });
  server = held;
  await new Promise<void>((done, fail) => {
    held.once('listening', () => { done(); });
    held.once('error', fail);
  });
  return `127.0.0.1:${String(port)}`;
};

/** The record `running` reads: this process, so its pid is one that is there, and the token the socket wants. */
const recordAt = (at: string): void => {
  writeFileSync(daemonFile(), JSON.stringify({
    pid: process.pid,
    url: `http://${at}`,
    connectUrl: `ws://${at}/?token=${TOKEN}`,
    paths: [],
    startedAt: new Date().toISOString(),
  }));
};

/** A machine with a daemon that answers, so the run has only the state a case asks for. */
const up = async (): Promise<string> => {
  const at = await answering();
  recordAt(at);
  return at;
};

/** The configuration a person edits, at the default path. */
const configure = (value: unknown): void => {
  writeFileSync(configFile(), `${JSON.stringify(value)}\n`);
};

/** Doctor on this case's machine, with a `PATH` holding no agent command. */
const ran = (args: readonly string[] = []): Promise<Said> =>
  cli(['doctor', ...args], { env: { PATH: bin() }, unset: ['AHPD_CONFIG'] });

/**
 * The Terminals check as this machine answers it: whether a shell gets a
 * pseudoterminal depends on whether `node-pty` built here, so the cases take
 * the answer from the same probe the command runs rather than assume one.
 */
let terminals: Check;
beforeAll(async () => { terminals = await terminalCheck(realFacts()); });
/** The Terminals check as the report prints it: its line, and its fix when it has one. */
const terminalLines = (): string[] => [`${terminals.result} Terminals: ${terminals.line}`, ...(terminals.fix === undefined ? [] : [`  fix: ${terminals.fix}`])];
/** The count line, with the Terminals check counted in. */
const counted = (ok: number, warn: number, fail: number): string =>
  `${String(ok + (terminals.result === 'ok' ? 1 : 0))} ok, ${String(warn + (terminals.result === 'warn' ? 1 : 0))} warn, ${String(fail)} fail`;

/** The Ripgrep check as every case here prints it: the `PATH` is an empty folder, so `rg` is never found, and a warn leaves the exit code 0. */
const RIPGREP_WARN = { name: 'Ripgrep', result: 'warn', line: 'rg is not on PATH, so @ lists files only in git folders', fix: 'sudo apt install ripgrep, brew install ripgrep, or winget install BurntSushi.ripgrep.MSVC; or set ripgrepPath to the rg program' };
const ripgrepLines = [`warn Ripgrep: ${RIPGREP_WARN.line}`, `  fix: ${RIPGREP_WARN.fix}`];

/** Every check but the daemon's, which a case states for itself. */
const OTHERS = (): unknown[] => [
  { name: 'Runtime', result: 'ok', line: `Node ${process.version} runs ahpd` },
  terminals,
  { name: 'Config', result: 'ok', line: 'no file is there, so the defaults are used' },
  { name: 'Service', result: 'ok', line: `the systemd file is at ${unitFile()}` },
  { name: 'Plugins', result: 'ok', line: 'no plugin is configured' },
  { name: 'Agents', result: 'ok', line: 'no agent command was found on PATH' },
  RIPGREP_WARN,
  { name: 'Update', result: 'ok', line: 'no newer @ahpd/server is on record' },
];

describe.skipIf(process.platform !== 'linux')('ahpd doctor', () => {
  it('prints every check as ok, and exits 0', async () => {
    const at = await up();
    const did = await ran();
    expect(did).toEqual({
      code: 0,
      stdout: [
        `ok Runtime: Node ${process.version} runs ahpd`,
        ...terminalLines(),
        'ok Config: no file is there, so the defaults are used',
        `ok Daemon: a daemon answers at http://${at}`,
        `ok Service: the systemd file is at ${unitFile()}`,
        'ok Plugins: no plugin is configured',
        'ok Agents: no agent command was found on PATH',
        ...ripgrepLines,
        'ok Update: no newer @ahpd/server is on record',
        counted(7, 1, 0),
        '',
      ].join('\n'),
      stderr: '',
    });
  });

  it('prints a warn with its fix, and still exits 0', async () => {
    const did = await ran();
    expect(did).toEqual({
      code: 0,
      stdout: [
        `ok Runtime: Node ${process.version} runs ahpd`,
        ...terminalLines(),
        'ok Config: no file is there, so the defaults are used',
        'warn Daemon: no daemon is running',
        '  fix: ahpd start',
        `ok Service: the systemd file is at ${unitFile()}`,
        'ok Plugins: no plugin is configured',
        'ok Agents: no agent command was found on PATH',
        ...ripgrepLines,
        'ok Update: no newer @ahpd/server is on record',
        counted(6, 2, 0),
        '',
      ].join('\n'),
      stderr: '',
    });
  });

  it('gives the warn to --json as the same array', async () => {
    const did = await ran(['--json']);
    expect({ code: did.code, stderr: did.stderr }).toEqual({ code: 0, stderr: '' });
    const [runtime, terminal, config, ...rest] = OTHERS();
    expect(JSON.parse(did.stdout)).toEqual([
      runtime,
      terminal,
      config,
      { name: 'Daemon', result: 'warn', line: 'no daemon is running', fix: 'ahpd start' },
      ...rest,
    ]);
  });

  it('prints a fail with its fix, and exits 1', async () => {
    const at = await up();
    configure({ plugins: ['@ahpd/not-here'] });
    const did = await ran();
    expect({ code: did.code, stderr: did.stderr }).toEqual({ code: 1, stderr: 'ahpd: 1 check failed.\n' });
    const lines = did.stdout.split('\n');
    const shift = terminalLines().length;
    expect(lines.slice(0, 4 + shift)).toEqual([
      `ok Runtime: Node ${process.version} runs ahpd`,
      ...terminalLines(),
      `ok Config: read ${configFile()}`,
      `ok Daemon: a daemon answers at http://${at}`,
      `ok Service: the systemd file is at ${unitFile()}`,
    ]);
    expect(lines[4 + shift]).toMatch(/^fail Plugins: @ahpd\/not-here: .+$/u);
    expect(lines[5 + shift]).toBe('  fix: install the plugin the line names, or remove it from the configuration');
    expect(lines.slice(6 + shift)).toEqual([
      'ok Agents: no agent command was found on PATH',
      ...ripgrepLines,
      'ok Update: no newer @ahpd/server is on record',
      counted(6, 1, 1),
      '',
    ]);
  });

  it('keeps the failing report on stdout when --json asked for it, and still exits 1', async () => {
    await up();
    configure({ plugins: ['@ahpd/not-here'] });
    const did = await ran(['--json']);
    expect(did.code).toBe(1);
    expect(JSON.parse(did.stderr)).toEqual({ message: '1 check failed.', kind: 'conflict', exitCode: 1 });
    const checks = JSON.parse(did.stdout) as { name: string; result: string; line: string; fix?: string }[];
    expect(checks.map((check) => `${check.name} ${check.result}`)).toEqual([
      'Runtime ok', `Terminals ${terminals.result}`, 'Config ok', 'Daemon ok', 'Service ok', 'Plugins fail', 'Agents ok', 'Ripgrep warn', 'Update ok',
    ]);
    expect(checks[5]?.line).toMatch(/^@ahpd\/not-here: .+$/u);
    expect(checks[5]?.fix).toBe('install the plugin the line names, or remove it from the configuration');
  });

  it('holds no token in what --json prints, with a daemon running', async () => {
    const at = await up();
    const did = await ran(['--json']);
    expect(did.code).toBe(0);
    const [runtime, terminal, config, ...rest] = OTHERS();
    expect(JSON.parse(did.stdout)).toEqual([
      runtime,
      terminal,
      config,
      { name: 'Daemon', result: 'ok', line: `a daemon answers at http://${at}` },
      ...rest,
    ]);
    for (const printed of [did.stdout, did.stderr]) {
      expect(printed).not.toContain(TOKEN);
      expect(printed).not.toContain('token=');
      expect(printed).not.toContain('connectUrl');
    }
  });
});

describe('ahpd status', () => {
  it('prints each plugin the last start skipped, and gives them to --json', async () => {
    const at = await up();
    writeFileSync(join(home, 'ahpd', 'plugin-failures.json'), `${JSON.stringify({
      at: '2026-12-02T01:42:00.000Z',
      failures: [
        { plugin: 'broken', line: 'plugin broken failed: no port' },
        { plugin: 'other', line: 'plugin other failed: no name' },
      ],
    })}\n`);

    const did = await cli(['status', '--no-update-check']);
    expect(did.code).toBe(0);
    expect(did.stdout).toContain(`ahpd on http://${at}`);
    expect(did.stdout).toContain('skipped: broken: plugin broken failed: no port\n');
    expect(did.stdout).toContain('skipped: other: plugin other failed: no name\n');

    const json = await cli(['status', '--json', '--no-update-check']);
    expect(json.code).toBe(0);
    expect(JSON.parse(json.stdout)).toMatchObject({
      url: `http://${at}`,
      skipped: ['broken: plugin broken failed: no port', 'other: plugin other failed: no name'],
    });
  });
});
