import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { putService, type ComposeMachine } from '../src/compose.js';
import { checkCgroupCap } from '../src/cgroup-cap.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * #39512: a kernel cap is asked for BEFORE the row is written. The driver runs the launcher's own `--check` - the
 * same placement code a start uses, which makes the leaf and reads every cap back, and starts nothing - so a host
 * that cannot give the cap refuses the row instead of failing it on every start.
 */

const run = (answer: Partial<ReturnType<typeof spawnSync>>) =>
  (() => answer as ReturnType<typeof spawnSync>) as unknown as typeof spawnSync;

describe('asking this host for a cap (#39512)', () => {
  it('answers the leaf the launcher placed', () => {
    expect(checkCgroupCap('api', 1024, run({ status: 0, stdout: '/sys/fs/cgroup/x/ahpd-svc-api-1\n', stderr: '' }))).toEqual({ leaf: '/sys/fs/cgroup/x/ahpd-svc-api-1' });
  });

  it('keeps the launcher\'s own sentence when the host cannot give the cap', () => {
    expect(checkCgroupCap('api', 1024, run({ status: 69, stdout: '', stderr: 'ahpd cgroup exec api: cgroup: no ancestor of /x distributes the memory controller\n' })))
      .toEqual({ refused: 'ahpd cgroup exec api: cgroup: no ancestor of /x distributes the memory controller' });
  });

  it('says so when the launcher cannot be run at all', () => {
    const answer = checkCgroupCap('api', 1024, run({ error: Object.assign(new Error('spawn ahpd ENOENT'), { name: 'Error' }) }));
    expect(answer).toMatchObject({ refused: expect.stringContaining('could not be run (spawn ahpd ENOENT)') });
  });

  it('refuses an exit with no reason and a check that answers no leaf', () => {
    expect(checkCgroupCap('api', 1024, run({ status: 2, stdout: '', stderr: '' }))).toMatchObject({ refused: expect.stringContaining('exited 2 without a reason') });
    expect(checkCgroupCap('api', 1024, run({ status: 0, stdout: '', stderr: '' }))).toMatchObject({ refused: expect.stringContaining('answered no leaf') });
  });
});

let dir: string;
let local: string;
let base: string;
let server: Server;
let machine: ComposeMachine;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-cap-put-'));
  local = join(dir, 'local.yaml');
  base = join(dir, 'base.yaml');
  writeFileSync(base, 'version: "0.5"\nprocesses: {}\n');
  writeFileSync(local, ['version: "0.5"', 'processes:', '  api:', '    command: node api.js', ''].join('\n'));
  writeFileSync(join(dir, 'token'), 'a-token-of-twenty-chars-or-more\n');
  writeFileSync(join(dir, 'changes.jsonl'), '');
  server = createServer((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }).end('{}'); });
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

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

describe('a put that declares a kernel cap (#39512)', () => {
  it('refuses the row, and writes nothing, when the host cannot enforce the cap', async () => {
    machine = { ...machine, probeCap: () => ({ refused: 'cgroup: no ancestor of /x distributes the memory controller' }) };
    const before = readFileSync(local, "utf8");
    const answer = await putService(machine, { principal: 'local:bjorn', remote: false }, {
      service: { name: 'api', memory: { alarm: '1G', kill: '2G', max: '1G' } }, ifVersion: 'anything',
    });
    expect(answer).toMatchObject({ ok: false, code: 'NOT_SUPPORTED', message: expect.stringContaining('its kernel cap cannot be enforced on this host') });
    expect(readFileSync(local, "utf8")).toBe(before);
  });

  it('writes the row when the host answers a leaf', async () => {
    const asked: Array<[string, number]> = [];
    machine = { ...machine, probeCap: (service, maxBytes) => { asked.push([service, maxBytes]); return { leaf: '/sys/fs/cgroup/x/ahpd-svc-api-1' }; } };
    const text = readFileSync(local, 'utf8');
    const answer = await putService(machine, { principal: 'local:bjorn', remote: false }, {
      service: { name: 'api', memory: { alarm: '1G', kill: '2G', max: '1G' } }, ifVersion: sha(text),
    });
    // The cap is asked for, in bytes, before anything is written; the stub pc is not what this test measures.
    expect(asked).toEqual([['api', 1024 ** 3]]);
    expect(answer.ok || answer.code === 'RELOAD_FAILED').toBe(true);
    expect(readFileSync(local, 'utf8')).toContain('cgroup exec api --max 1073741824');
  });
});
