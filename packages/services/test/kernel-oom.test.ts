import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkMemory, type ComposeMachine } from '../src/compose.js';
import { memoryKernelAlertText } from '../src/plugin.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * #39512, the loud half: a row started through `ahpd cgroup exec` is capped by the kernel, and a kill at that cap
 * never passes through the poll — process-compose restarts the row and its RSS drops. So the driver reads the leaf's
 * own `oom_kill` counter and reports the growth as a kill of the row, which is what pages the row's owner. A leaf seen
 * for the first time adopts its total (history is not a page), and a row whose pid is not in its leaf is named once.
 */

const LEAF = '/hab.slice/hab-controller-a1b2c3.service/ahpd-svc-api-f5585f27';
const LAUNCHER = '/nix/store/x/bin/ahpd cgroup exec api --max 3221225472 -- \'node api.js\'';

let dir: string;
let local: string;
let base: string;
let server: Server;
let machine: ComposeMachine;
let mem: Map<string, number>;
let pid: Map<string, number>;
let files: Map<string, string>;

const LOCAL_ONLY = { principal: 'local:bjorn', remote: false };
const changeLog = (): Array<Record<string, unknown>> =>
  readFileSync(machine.changeLog, 'utf8').trim().split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Record<string, unknown>);
const read = (path: string): string | undefined => files.get(path);

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-kernel-oom-'));
  local = join(dir, 'local.yaml');
  base = join(dir, 'base.yaml');
  writeFileSync(base, 'version: "0.5"\nprocesses: {}\n');
  writeFileSync(join(dir, 'token'), 'a-token-of-twenty-chars-or-more\n');
  writeFileSync(local, [
    'version: "0.5"',
    'processes:',
    '  api:',
    `    command: "${LAUNCHER.replace(/"/g, '\\"')}"`,
    '    x-hh-memory: {alarm: 2G, kill: 4G}',
    '',
  ].join('\n'));
  writeFileSync(join(dir, 'changes.jsonl'), '');
  mem = new Map([['api', 1024 * 1024]]);
  pid = new Map([['api', 501]]);
  files = new Map([
    ['/proc/501/cgroup', `0::${LEAF}\n`],
    [`/sys/fs/cgroup${LEAF}/memory.events`, 'low 0\nhigh 0\nmax 21\noom 1\noom_kill 3\noom_group_kill 1\n'],
    [`/sys/fs/cgroup${LEAF}/memory.peak`, '3221225472\n'],
    [`/sys/fs/cgroup${LEAF}/memory.max`, '3221225472\n'],
  ]);
  server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/processes') {
      const data = [...mem].map(([name, m]) => ({ name, pid: pid.get(name), mem: m, status: 'Running' }));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ name: 'ok' }));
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

describe('a kill the kernel made (#39512)', () => {
  it('adopts a leaf it has never seen instead of paging an old kill', async () => {
    const answer = await checkMemory(machine, LOCAL_ONLY, { read });
    expect(answer).toMatchObject({ ok: true, killed: [], active: [] });
    expect(changeLog()).toEqual([]);
    expect(JSON.parse(readFileSync(join(dir, 'kernel-oom.json'), 'utf8'))).toEqual({ api: { oomKills: 3, pid: 501 } });
  });

  it('reports the growth as a kill of the row, with the leaf cap and peak, and holds the episode', async () => {
    await checkMemory(machine, LOCAL_ONLY, { read });
    files.set(`/sys/fs/cgroup${LEAF}/memory.events`, 'low 0\nhigh 0\nmax 25\noom 2\noom_kill 5\noom_group_kill 2\n');
    const answer = await checkMemory(machine, LOCAL_ONLY, { read });
    expect(answer).toMatchObject({
      ok: true,
      killed: [{ name: 'api', bytes: 3221225472, killBytes: 3221225472, kernel: { leaf: `/sys/fs/cgroup${LEAF}`, oomKills: 5, newKills: 2, peakBytes: 3221225472, maxBytes: 3221225472 } }],
    });
    expect(answer.ok && answer.active).toMatchObject([{ name: 'api', condition: 'kill', kernel: { newKills: 2 } }]);
    expect(changeLog()).toMatchObject([{ op: 'memory-kill', name: 'api', memory: { kernel: { newKills: 2 } } }]);
    if (answer.ok) expect(memoryKernelAlertText(answer.active[0]!.kernel!)).toContain('killed by the kernel at its 3.00 GiB memory.max (2 OOM kills since the last pass; peak 3.00 GiB)');
  });

  it('reports a kill once, not on every pass', async () => {
    await checkMemory(machine, LOCAL_ONLY, { read });
    files.set(`/sys/fs/cgroup${LEAF}/memory.events`, 'low 0\nhigh 0\nmax 25\noom 2\noom_kill 5\noom_group_kill 2\n');
    await checkMemory(machine, LOCAL_ONLY, { read });
    const again = await checkMemory(machine, LOCAL_ONLY, { read });
    expect(again).toMatchObject({ ok: true, killed: [] });
  });

  it('names a row whose pid is not in its own leaf, once per pid, instead of watching nothing', async () => {
    files.set('/proc/501/cgroup', '0::/hab.slice/hab-controller-a1b2c3.service/supervisor\n');
    await checkMemory(machine, LOCAL_ONLY, { read });
    await checkMemory(machine, LOCAL_ONLY, { read });
    const unread = changeLog().filter((one) => one.op === 'memory-kernel-unread');
    expect(unread).toHaveLength(1);
    expect(unread[0]).toMatchObject({ name: 'api', refused: { code: 'DRIVER_FAILED', message: expect.stringContaining('not an ahpd-svc-api- leaf') } });
  });

  it('names a launcher row that declares no poll caps', async () => {
    writeFileSync(local, ['version: "0.5"', 'processes:', '  api:', `    command: "${LAUNCHER.replace(/"/g, '\\"')}"`, ''].join('\n'));
    await checkMemory(machine, LOCAL_ONLY, { read });
    const unread = changeLog().filter((one) => one.op === 'memory-kernel-unread');
    expect(unread).toHaveLength(1);
    expect(unread[0]).toMatchObject({ name: 'api', refused: { message: expect.stringContaining('declares no x-hh-memory caps') } });
  });

  it('does nothing at all when no row runs through the launcher', async () => {
    writeFileSync(local, ['version: "0.5"', 'processes:', '  api:', '    command: "node api.js"', '    x-hh-memory: {alarm: 2G, kill: 4G}', ''].join('\n'));
    const answer = await checkMemory(machine, LOCAL_ONLY, { read });
    expect(answer).toMatchObject({ ok: true, killed: [], active: [] });
    expect(changeLog()).toEqual([]);
  });
});
