import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkSchedules, type ComposeMachine } from '../src/compose.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * #39156 acceptance C, the catch-up half: process-compose keeps no last-run time, so a cron slot that passed while
 * the driver was down has to be answered once from the entry's own schedule. The fake process-compose is started
 * and restarted by the driver; the test moves the persisted pass time behind a slot and reads whether one run
 * followed, and none on the next pass.
 */

let dir: string;
let machine: ComposeMachine;
let server: Server;
let seen: string[];
let status: string;
/** When process-compose says the job last started and ended; the plugin must read the start before calling a slot missed. */
let startedAt: string | undefined;
let endedAt: string | undefined;
let restartStatus: number;
/** When set, GET /processes answers this status instead of the row list. */
let processesStatus: number | undefined;

const LOCAL_ONLY = { principal: 'local:bjorn', remote: false };
const NOON_PST = new Date('2026-11-28T12:10:00Z');
/** 02:10 PST on Nov 28; the 02:00 PST slot that day is 10:00Z. */
const SLOT = '2026-11-28T10:00:00.000Z';
const changeLog = (): Array<Record<string, unknown>> =>
  readFileSync(machine.changeLog, 'utf8').trim().split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Record<string, unknown>);

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-schedule-'));
  writeFileSync(join(dir, 'base.yaml'), 'version: "0.5"\nprocesses: {}\n');
  writeFileSync(join(dir, 'token'), 'a-token-of-twenty-chars-or-more\n');
  writeFileSync(join(dir, 'local.yaml'), [
    'version: "0.5"',
    'processes:',
    '  nightly:',
    '    command: "node backup.js"',
    '    schedule: {cron: "0 2 * * *", timezone: America/Los_Angeles}',
    '  api:',
    '    command: "node api.js"',
    '',
  ].join('\n'));
  seen = [];
  status = 'Completed';
  startedAt = undefined;
  endedAt = undefined;
  restartStatus = 200;
  processesStatus = undefined;
  server = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    if (req.method === 'POST' && req.url === '/process/restart/nightly') {
      if (restartStatus !== 200) {
        res.writeHead(restartStatus, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'no such process' }));
        return;
      }
      status = 'Running';
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ name: 'nightly' }));
      return;
    }
    if (req.method === 'GET' && req.url === '/processes' && processesStatus !== undefined) {
      res.writeHead(processesStatus, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'process-compose is restarting' }));
      return;
    }
    if (req.method === 'GET' && req.url === '/processes') {
      const data = [
        {
          name: 'nightly', pid: 111, status,
          ...(startedAt === undefined ? {} : { process_start_time: startedAt }),
          ...(endedAt === undefined ? {} : { process_end_time: endedAt }),
        },
        { name: 'api', pid: 222, status: 'Running' },
      ];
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
    backend: { kind: 'process-compose', files: [join(dir, 'base.yaml'), join(dir, 'local.yaml')], pc: { socket, tokenFile: join(dir, 'token') } },
  };
});
afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  clearFolder(dir);
});

const state = (): void => {
  writeFileSync(join(dir, 'schedule.json'), JSON.stringify({
    checkedAt: '2026-11-28T09:00:00.000Z',
    runs: { nightly: '2026-11-27T10:00:00.000Z' },
  }));
};

describe('a cron slot missed while the driver was down (#39156 C)', () => {
  it('records a baseline on the first pass instead of running anything', async () => {
    const answer = await checkSchedules(machine, LOCAL_ONLY, NOON_PST);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.caughtUp).toHaveLength(0);
    expect(seen.filter((one) => one.includes('/restart/'))).toHaveLength(0);
    expect(JSON.parse(readFileSync(join(dir, 'schedule.json'), 'utf8'))).toEqual({
      checkedAt: NOON_PST.toISOString(),
      runs: { nightly: SLOT },
    });
  });

  it('runs a slot that passed after the last pass, once, and records it', async () => {
    state();
    const first = await checkSchedules(machine, LOCAL_ONLY, NOON_PST);
    if (!first.ok) throw new Error(first.message);
    expect(first.caughtUp).toEqual([{ name: 'nightly', slot: SLOT, lastSeen: '2026-11-28T09:00:00.000Z', ran: true }]);
    expect(seen.filter((one) => one.includes('/restart/'))).toEqual(['POST /process/restart/nightly']);
    const line = changeLog().find((one) => one['op'] === 'schedule-catchup');
    expect(line?.['missedRun']).toEqual({ name: 'nightly', slot: SLOT, lastSeen: '2026-11-28T09:00:00.000Z', ran: true });
    // The slot is accounted for: the next pass runs nothing, even though the process shows as running.
    const second = await checkSchedules(machine, LOCAL_ONLY, NOON_PST);
    if (!second.ok) throw new Error(second.message);
    expect(second.caughtUp).toHaveLength(0);
    expect(seen.filter((one) => one.includes('/restart/'))).toHaveLength(1);
  });

  it('does not run a slot it saw go by while watching', async () => {
    writeFileSync(join(dir, 'schedule.json'), JSON.stringify({
      checkedAt: '2026-11-28T10:01:00.000Z',
      runs: { nightly: '2026-11-27T10:00:00.000Z' },
    }));
    const answer = await checkSchedules(machine, LOCAL_ONLY, NOON_PST);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.caughtUp).toHaveLength(0);
    expect(JSON.parse(readFileSync(join(dir, 'schedule.json'), 'utf8'))).toEqual({
      checkedAt: NOON_PST.toISOString(),
      runs: { nightly: SLOT },
    });
  });

  it('takes no second run when the service is already running', async () => {
    state();
    status = 'Running';
    const answer = await checkSchedules(machine, LOCAL_ONLY, NOON_PST);
    if (!answer.ok) throw new Error(answer.message);
    // Already running is already the run: nothing is attempted, and the slot is accounted for so it is not retried.
    expect(answer.caughtUp).toHaveLength(0);
    expect(seen.filter((one) => one.includes('/restart/'))).toHaveLength(0);
    expect(JSON.parse(readFileSync(join(dir, 'schedule.json'), 'utf8'))).toMatchObject({ runs: { nightly: SLOT } });
  });

  it('records a refusal rather than retrying the same slot', async () => {
    state();
    restartStatus = 500;
    const first = await checkSchedules(machine, LOCAL_ONLY, NOON_PST);
    if (!first.ok) throw new Error(first.message);
    expect(first.caughtUp[0]).toMatchObject({ name: 'nightly', ran: false });
    expect(changeLog().find((one) => one['op'] === 'schedule-catchup')?.['refused']).toMatchObject({ code: 'PC_REFUSED' });
    seen = [];
    const second = await checkSchedules(machine, LOCAL_ONLY, NOON_PST);
    if (!second.ok) throw new Error(second.message);
    expect(second.caughtUp).toHaveLength(0);
    expect(seen.filter((one) => one.includes('/restart/'))).toHaveLength(0);
  });

  it('does not catch up a slot process-compose itself already ran (#39156 C, measured live)', async () => {
    // Live 2026-11-29: pc ran the :00 slot and the driver restarted the entry again at :22, so every slot of a
    // minute-or-two cron ran twice. The row carries process_start_time; a run that started at or after the slot
    // answers it.
    state();
    startedAt = '2026-11-28T10:00:05.000Z';
    endedAt = '2026-11-28T10:00:09.000Z';
    const answer = await checkSchedules(machine, LOCAL_ONLY, NOON_PST);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.caughtUp).toHaveLength(0);
    expect(seen.filter((one) => one.includes('/restart/'))).toHaveLength(0);
    expect(JSON.parse(readFileSync(join(dir, 'schedule.json'), 'utf8'))).toMatchObject({ runs: { nightly: SLOT } });
  });

  it('still catches up when the row shows the job last started before the slot', async () => {
    state();
    startedAt = '2026-11-28T09:00:00.000Z';
    endedAt = '2026-11-28T09:00:04.000Z';
    const answer = await checkSchedules(machine, LOCAL_ONLY, NOON_PST);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.caughtUp.map((one) => one.name)).toEqual(['nightly']);
  });

  it('catches up a slot whose own run never began, even when the previous run ended after it', async () => {
    // A job longer than its cron period: it started at 09:58 and ended at 10:01. The 10:00 slot's own run never
    // began, so only the START answers a slot; reading the end would wrongly mark 10:00 answered and skip it.
    state();
    startedAt = '2026-11-28T09:58:00.000Z';
    endedAt = '2026-11-28T10:01:00.000Z';
    const answer = await checkSchedules(machine, LOCAL_ONLY, NOON_PST);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.caughtUp.map((one) => one.name)).toEqual(['nightly']);
    expect(seen.filter((one) => one.includes('/restart/'))).toHaveLength(1);
  });

  it('refuses by name when process-compose cannot answer, and records nothing', async () => {
    // A caught-up slot must not be guessed: an unreadable /processes is a refusal, and the slot is left unrecorded so
    // the next pass can retry instead of silently treating the slot as answered or restarting blind.
    state();
    processesStatus = 503;
    const answer = await checkSchedules(machine, LOCAL_ONLY, NOON_PST);
    if (answer.ok) throw new Error('expected a refusal when /processes cannot be read');
    expect(answer.code).toBe('PC_REFUSED');
    expect(seen.filter((one) => one.includes('/restart/'))).toHaveLength(0);
    expect(JSON.parse(readFileSync(join(dir, 'schedule.json'), 'utf8'))).toEqual({
      checkedAt: '2026-11-28T09:00:00.000Z',
      runs: { nightly: '2026-11-27T10:00:00.000Z' },
    });
  });

  it('catches up when the row carries no start time at all', async () => {
    state();
    const answer = await checkSchedules(machine, LOCAL_ONLY, NOON_PST);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.caughtUp.map((one) => one.name)).toEqual(['nightly']);
  });

  it("reads process-compose's zero time as never run, not as a run at the epoch", async () => {
    // process-compose reports 0001-01-01T00:00:00Z for a process that never ran; Date.parse is negative, so it must
    // read as not answered and the slot must catch up.
    state();
    startedAt = '0001-01-01T00:00:00Z';
    const answer = await checkSchedules(machine, LOCAL_ONLY, NOON_PST);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.caughtUp.map((one) => one.name)).toEqual(['nightly']);
  });

  it('ignores a service with no schedule', async () => {
    state();
    const answer = await checkSchedules(machine, LOCAL_ONLY, NOON_PST);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.checked).toBe(1);
    expect(answer.caughtUp.map((one) => one.name)).toEqual(['nightly']);
  });
});
