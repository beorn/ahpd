import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkMemory, type ComposeMachine } from '../src/compose.js';
import { memoryKillAlertText } from '../src/plugin.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * #39156 acceptance C, the memory half: a per-run cap with an alarm value and a kill value (host-backup: 3G/4G).
 * The fake process-compose answers a `mem` and a `pid` per process, so the test moves a service over the alarm, then
 * over the kill, and reads what the driver did — an alert is not enough, the kill must restart the process once.
 * #39511: the kill is a restart, never a stop. process-compose 1.124.0 does not restart a process stopped through its
 * API, even under `restart: always` (measured: PATCH /process/stop left it Completed with 0 restarts), so a stop turned a
 * runaway into a silent outage after one alert.
 */

let dir: string;
let local: string;
let base: string;
let server: Server;
let machine: ComposeMachine;
let seen: string[];
let mem: Map<string, number>;
let pid: Map<string, number>;
let restartStatus: number;
let restartKeepsPid: boolean;
let restartReply: 'answer' | 'disconnect' | 'hang';

const LOCAL_ONLY = { principal: 'local:bjorn', remote: false };
const changeLog = (): Array<Record<string, unknown>> =>
  readFileSync(machine.changeLog, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-memory-'));
  local = join(dir, 'local.yaml');
  base = join(dir, 'base.yaml');
  writeFileSync(base, 'version: "0.5"\nprocesses: {}\n');
  writeFileSync(join(dir, 'token'), 'a-token-of-twenty-chars-or-more\n');
  writeFileSync(local, [
    'version: "0.5"',
    'processes:',
    '  backup:',
    '    command: "node backup.js"',
    '    x-hh-memory: {alarm: 3G, kill: 4G}',
    '  api:',
    '    command: "node api.js"',
    '',
  ].join('\n'));
  seen = [];
  mem = new Map([['backup', 1024 * 1024], ['api', 16 * 1024 * 1024 * 1024]]);
  pid = new Map([['backup', 100], ['api', 200]]);
  restartStatus = 200;
  restartKeepsPid = false;
  restartReply = 'answer';
  server = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    if (req.method === 'GET' && req.url === '/processes') {
      const data = [...mem].map(([name, m]) => ({ name, pid: pid.get(name), mem: m, status: 'Running' }));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data }));
      return;
    }
    const restart = /^\/process\/restart\/(.+)$/.exec(req.method === 'POST' ? req.url ?? '' : '');
    if (restart !== null && restartStatus === 200) {
      // process-compose answers once the new process runs: a fresh pid, and memory back to its start.
      const name = decodeURIComponent(restart[1]!);
      if (!restartKeepsPid) pid.set(name, (pid.get(name) ?? 0) + 1);
      if (restartReply === 'hang') return;
      if (restartReply === 'disconnect') {
        req.socket.destroy();
        return;
      }
      mem.set(name, 1024 * 1024);
    }
    if (restart !== null && restartStatus !== 200) {
      res.writeHead(restartStatus, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'process is not running' }));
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

describe('a per-run memory cap (#39156 C)', () => {
  it('says nothing while a service is under its alarm', async () => {
    const answer = await checkMemory(machine, LOCAL_ONLY);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.alarmed).toHaveLength(0);
    expect(answer.killed).toHaveLength(0);
    expect(seen.filter((one) => one.startsWith('PATCH /process/stop/'))).toHaveLength(0);
  });

  it('alarms once above the alarm value and never for a service without a cap', async () => {
    mem.set('backup', 3.5 * 1024 ** 3);
    const first = await checkMemory(machine, LOCAL_ONLY);
    if (!first.ok) throw new Error(first.message);
    expect(first.alarmed).toEqual([{ name: 'backup', bytes: Math.round(3.5 * 1024 ** 3), alarmBytes: 3 * 1024 ** 3 }]);
    const second = await checkMemory(machine, LOCAL_ONLY);
    if (!second.ok) throw new Error(second.message);
    expect(second.alarmed).toHaveLength(0);
    expect(seen.filter((one) => one.startsWith('PATCH /process/stop/'))).toHaveLength(0);
  });

  it('holds an episode it could not measure and clears it only on a measured pass below the alarm', async () => {
    mem.set('backup', 3.5 * 1024 ** 3);
    const first = await checkMemory(machine, LOCAL_ONLY);
    if (!first.ok) throw new Error(first.message);
    expect(first.active).toMatchObject([{ name: 'backup', condition: 'alarm', rssBytes: Math.round(3.5 * 1024 ** 3) }]);
    // The next pass answers the pid with no memory figure while the process still runs: the episode is unmeasured,
    // never dropped, or a running service would read as a measured recovery downstream (@cto f6128707).
    mem.delete('backup');
    const unreadable = await checkMemory(machine, LOCAL_ONLY);
    if (!unreadable.ok) throw new Error(unreadable.message);
    expect(unreadable.alarmed).toHaveLength(0);
    expect(unreadable.active).toEqual([
      { name: 'backup', condition: 'alarm', unmeasured: 'process-compose reported no memory for this pid' },
    ]);
    // Only a measured pass below the alarm deletes the episode, and the next crossing alarms once more.
    mem.set('backup', 1024 * 1024);
    const calm = await checkMemory(machine, LOCAL_ONLY);
    if (!calm.ok) throw new Error(calm.message);
    expect(calm.active).toHaveLength(0);
    mem.set('backup', 3.5 * 1024 ** 3);
    const again = await checkMemory(machine, LOCAL_ONLY);
    if (!again.ok) throw new Error(again.message);
    expect(again.alarmed).toMatchObject([{ name: 'backup', bytes: Math.round(3.5 * 1024 ** 3) }]);
  });

  // #43127: probe-c-mem, a test service removed from every file and from process-compose, stayed "kill" in
  // memory.json and paged as unmeasured for hours, because nothing could ever measure it again.
  it('forgets an episode whose service is neither declared nor listed, and says so once', async () => {
    writeFileSync(join(dir, 'memory.json'), `${JSON.stringify({ gone: 'kill' })}\n`);
    const answer = await checkMemory(machine, LOCAL_ONLY);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.active).toHaveLength(0);
    expect(JSON.parse(readFileSync(join(dir, 'memory.json'), 'utf8'))).toEqual({});
    expect(changeLog().filter((one) => one.op === 'memory-forgotten')).toEqual([
      expect.objectContaining({ name: 'gone', forgotten: { condition: 'kill' } }),
    ]);
  });

  it('keeps an undeclared episode while process-compose still lists the service', async () => {
    writeFileSync(join(dir, 'memory.json'), `${JSON.stringify({ api: 'alarm' })}\n`);
    // 'api' has no cap and no memory figure (NaN serializes as null), but process-compose still lists it by name.
    mem.set('api', Number.NaN);
    const answer = await checkMemory(machine, LOCAL_ONLY);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.active).toEqual([
      { name: 'api', condition: 'alarm', unmeasured: 'process-compose reported no memory for this pid' },
    ]);
  });

  it('restarts the process once above the kill value, never stops it, and records both pids', async () => {
    mem.set('backup', 4.5 * 1024 ** 3);
    const answer = await checkMemory(machine, LOCAL_ONLY);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.killed).toEqual([{ name: 'backup', bytes: Math.round(4.5 * 1024 ** 3), killBytes: 4 * 1024 ** 3, pidBefore: 100, pidAfter: 101 }]);
    expect(seen.filter((one) => one === 'POST /process/restart/backup')).toHaveLength(1);
    expect(seen.filter((one) => one.startsWith('PATCH /process/stop/'))).toHaveLength(0);
    const line = changeLog().find((one) => one.op === 'memory-kill');
    expect(line).toMatchObject({ name: 'backup', memory: { killBytes: 4 * 1024 ** 3, pidBefore: 100, pidAfter: 101 } });
    expect(line).not.toHaveProperty('refused');
  });

  it('kills again in a new episode after the restarted process came back under its alarm', async () => {
    mem.set('backup', 4.5 * 1024 ** 3);
    const first = await checkMemory(machine, LOCAL_ONLY);
    if (!first.ok) throw new Error(first.message);
    expect(first.killed).toHaveLength(1);
    const calm = await checkMemory(machine, LOCAL_ONLY);
    if (!calm.ok) throw new Error(calm.message);
    expect(calm.killed).toHaveLength(0);
    mem.set('backup', 4.5 * 1024 ** 3);
    const second = await checkMemory(machine, LOCAL_ONLY);
    if (!second.ok) throw new Error(second.message);
    expect(second.killed).toEqual([{ name: 'backup', bytes: Math.round(4.5 * 1024 ** 3), killBytes: 4 * 1024 ** 3, pidBefore: 101, pidAfter: 102 }]);
    expect(seen.filter((one) => one === 'POST /process/restart/backup')).toHaveLength(2);
  });

  it('never poll-kills a row the kernel caps: only its alarm fires, and the kernel is the killer (#39512)', async () => {
    // One cap wins (@cto 2026-12-04): the row declares alarm 3G and max 4G, and no poll kill at all.
    writeFileSync(local, [
      'version: "0.5"',
      'processes:',
      '  backup:',
      '    command: "node backup.js"',
      '    x-hh-memory: {alarm: 3G, max: 4G}',
      '',
    ].join('\n'));
    mem.set('backup', 4.5 * 1024 ** 3);
    const answer = await checkMemory(machine, LOCAL_ONLY);
    if (!answer.ok) throw new Error(answer.message);
    // Above the kernel cap the poll still only pages: the kernel's own counter is what reports the kill.
    expect(answer.killed).toHaveLength(0);
    expect(answer.alarmed).toEqual([{ name: 'backup', bytes: Math.round(4.5 * 1024 ** 3), alarmBytes: 3 * 1024 ** 3 }]);
    expect(seen.filter((one) => one === 'POST /process/restart/backup')).toHaveLength(0);
    expect(answer.active).toMatchObject([{ name: 'backup', condition: 'alarm', limitBytes: 3 * 1024 ** 3, alarmBytes: 3 * 1024 ** 3 }]);
    expect(answer.active[0]).not.toHaveProperty('killBytes');
  });

  it('records a replacement PID when the restart connection closes before the response', async () => {
    restartReply = 'disconnect';
    mem.set('backup', 4.5 * 1024 ** 3);
    const answer = await checkMemory(machine, LOCAL_ONLY);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.killed).toMatchObject([{ name: 'backup', pidBefore: 100, pidAfter: 101, callFailed: expect.stringContaining('socket hang up') }]);
    expect(answer.killed[0]).not.toHaveProperty('refused');
    const again = await checkMemory(machine, LOCAL_ONLY);
    if (!again.ok) throw new Error(again.message);
    expect(again.killed).toHaveLength(0);
    expect(seen.filter((one) => one === 'POST /process/restart/backup')).toHaveLength(1);
    expect(changeLog()).toMatchObject([{ op: 'memory-kill', name: 'backup', memory: { pidBefore: 100, pidAfter: 101 } }]);
  });

  it('records the timeout and confirmation window when no replacement PID appears', async () => {
    restartReply = 'hang';
    restartKeepsPid = true;
    machine = { ...machine, backend: { ...machine.backend, pc: { ...machine.backend.pc, timeoutMs: 250 } } };
    mem.set('backup', 4.5 * 1024 ** 3);
    const answer = await checkMemory(machine, LOCAL_ONLY);
    if (!answer.ok) throw new Error(answer.message);
    const killed = answer.killed[0];
    expect(killed?.refused).toMatch(/no answer within 250 ms; no replacement pid observed within 2000 ms/);
    expect(killed).not.toHaveProperty('pidAfter');
    const again = await checkMemory(machine, LOCAL_ONLY);
    if (!again.ok) throw new Error(again.message);
    expect(again.killed).toHaveLength(0);
    expect(seen.filter((one) => one === 'POST /process/restart/backup')).toHaveLength(1);
    expect(changeLog()).toMatchObject([{ op: 'memory-kill', name: 'backup', refused: { code: 'PC_REFUSED' } }]);
  });

  it('records a refused restart loudly and does not repeat it while the process stays over its kill value', async () => {
    restartStatus = 400;
    mem.set('backup', 4.5 * 1024 ** 3);
    const answer = await checkMemory(machine, LOCAL_ONLY);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.killed).toEqual([{ name: 'backup', bytes: Math.round(4.5 * 1024 ** 3), killBytes: 4 * 1024 ** 3, pidBefore: 100, refused: 'process-compose answered 400: process is not running; no replacement pid observed within 2000 ms' }]);
    const line = changeLog().find((one) => one.op === 'memory-kill');
    expect(line).toMatchObject({ name: 'backup', refused: { code: 'PC_REFUSED' } });
    const again = await checkMemory(machine, LOCAL_ONLY);
    if (!again.ok) throw new Error(again.message);
    expect(again.killed).toHaveLength(0);
    expect(seen.filter((one) => one === 'POST /process/restart/backup')).toHaveLength(1);
    const text = memoryKillAlertText(answer.killed[0]!);
    expect(text).toContain('restart REFUSED by process-compose');
    expect(text).toContain('the service may still be running over its cap');
    expect(text).not.toContain('was restarted');
  });

  it('calls a restart unconfirmed when process-compose still reports the old pid', async () => {
    restartKeepsPid = true;
    mem.set('backup', 4.5 * 1024 ** 3);
    const answer = await checkMemory(machine, LOCAL_ONLY);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.killed).toEqual([{ name: 'backup', bytes: Math.round(4.5 * 1024 ** 3), killBytes: 4 * 1024 ** 3, pidBefore: 100 }]);
    const text = memoryKillAlertText(answer.killed[0]!);
    expect(text).toContain('not confirmed');
    expect(text).not.toContain('100 -> 100');
    expect(text).not.toContain('was restarted');
  });

  it('names both pids in the alert of a confirmed restart', async () => {
    mem.set('backup', 4.5 * 1024 ** 3);
    const answer = await checkMemory(machine, LOCAL_ONLY);
    if (!answer.ok) throw new Error(answer.message);
    expect(memoryKillAlertText(answer.killed[0]!)).toBe('backup passed its 4.00 GiB kill value at 4.50 GiB and was restarted (pid 100 -> 101)');
  });
});

/*
 * #39617: the steward reads a service's memory condition from the snapshot, never from the alert's prose. So the check
 * has to answer the LIVE episode on every pass — a repeated sample of one alarm must not read as a recovery — and the
 * kill's action with the pids around it. `active` is that answer; the alert list stays the once-per-episode transition.
 */
describe('the live memory episode the snapshot carries (#39617)', () => {
  const gib = 1024 ** 3;

  it('keeps one alarm episode in `active` across repeated samples and drops it after the measured fall', async () => {
    mem.set('backup', 3.5 * gib);
    const first = await checkMemory(machine, LOCAL_ONLY);
    if (!first.ok) throw new Error(first.message);
    expect(first.active).toEqual([{
      name: 'backup', condition: 'alarm', rssBytes: Math.round(3.5 * gib),
      limitBytes: 3 * gib, alarmBytes: 3 * gib, killBytes: 4 * gib,
    }]);
    const repeated = await checkMemory(machine, LOCAL_ONLY);
    if (!repeated.ok) throw new Error(repeated.message);
    expect(repeated.alarmed).toHaveLength(0);
    expect(repeated.active).toMatchObject([{ name: 'backup', condition: 'alarm' }]);
    mem.set('backup', 1 * 1024 * 1024);
    const calm = await checkMemory(machine, LOCAL_ONLY);
    if (!calm.ok) throw new Error(calm.message);
    expect(calm.active).toEqual([]);
  });

  it('carries the kill action and both pids while that episode is live', async () => {
    mem.set('backup', 4.5 * gib);
    const answer = await checkMemory(machine, LOCAL_ONLY);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.active).toEqual([{
      name: 'backup', condition: 'kill', rssBytes: Math.round(4.5 * gib),
      limitBytes: 4 * gib, alarmBytes: 3 * gib, killBytes: 4 * gib, pidBefore: 100, pidAfter: 101,
    }]);
    // The fake restarted process comes back under its alarm, so the next pass is the measured recovery.
    const after = await checkMemory(machine, LOCAL_ONLY);
    if (!after.ok) throw new Error(after.message);
    expect(after.active).toEqual([]);
  });

  it('keeps a refused restart live, with the refusal beside it', async () => {
    restartStatus = 400;
    mem.set('backup', 4.5 * gib);
    const answer = await checkMemory(machine, LOCAL_ONLY);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.active).toMatchObject([{ name: 'backup', condition: 'kill', pidBefore: 100, restartRefused: expect.stringContaining('400') }]);
    expect(answer.active[0]).not.toHaveProperty('pidAfter');
    const repeated = await checkMemory(machine, LOCAL_ONLY);
    if (!repeated.ok) throw new Error(repeated.message);
    expect(repeated.killed).toHaveLength(0);
    expect(repeated.active).toMatchObject([{ name: 'backup', condition: 'kill' }]);
  });
});
