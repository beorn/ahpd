import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkLandings, measureLandingRestarts, type ComposeMachine } from '../src/compose.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * #39156 acceptance A: a promoted landing restarts the resident, and the old and new pids are recorded.
 * The test is the acceptance, not a mock of it: the fake process-compose answers a pid per name and a different one
 * after the restart route is hit, so "restarted" is proved by the pid the driver reads afterwards.
 */

let dir: string;
let local: string;
let base: string;
let server: Server;
let machine: ComposeMachine;
let seen: string[];
/** pids by name, and what they become once /process/restart/<name> is hit. */
let pids: Map<string, number>;
let next: Map<string, number>;
/** names whose restart route answers 500 (#39588). */
let refuse: Set<string>;
/** names whose restart route never answers; the restart still happens unless also in hangNoSwap (#39588). */
let hang: Set<string>;
let hangNoSwap: Set<string>;

const LOCAL_ONLY = { principal: 'local:bjorn', remote: false };
const changeLog = (): Array<Record<string, unknown>> =>
  readFileSync(machine.changeLog, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-landing-'));
  local = join(dir, 'local.yaml');
  base = join(dir, 'base.yaml');
  writeFileSync(base, 'version: "0.5"\nprocesses: {}\n');
  writeFileSync(join(dir, 'token'), 'a-token-of-twenty-chars-or-more\n');
  mkdirSync(join(dir, 'releases', 'a'), { recursive: true });
  mkdirSync(join(dir, 'releases', 'b'), { recursive: true });
  symlinkSync(join(dir, 'releases', 'a'), join(dir, 'landing-web'));
  writeFileSync(local, [
    'version: "0.5"',
    'processes:',
    '  web:',
    '    command: "node server.js"',
    `    x-hh-landing: ${join(dir, 'landing-web')}`,
    '  api:',
    '    command: "node api.js"',
    '',
  ].join('\n'));
  seen = [];
  refuse = new Set();
  hang = new Set();
  hangNoSwap = new Set();
  pids = new Map([['web', 111], ['api', 222]]);
  next = new Map([['web', 333], ['api', 444]]);
  server = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    const restart = /^\/process\/restart\/(.+)$/u.exec(req.url ?? '');
    if (req.method === 'POST' && restart !== null) {
      const name = decodeURIComponent(restart[1]!);
      if (hang.has(name)) {
        // process-compose answers only after the old process stops; a slow stop outlasts the socket timeout.
        if (!hangNoSwap.has(name)) {
          const after = next.get(name);
          if (after !== undefined) pids.set(name, after);
        }
        return;
      }
      if (refuse.has(name)) {
        res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: `refused ${name}` }));
        return;
      }
      const after = next.get(name);
      if (after !== undefined) pids.set(name, after);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ name: 'ok' }));
      return;
    }
    if (req.method === 'GET' && req.url === '/processes') {
      const data = [...pids].map(([name, pid]) => ({ name, pid, status: 'Running' }));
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
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
  clearFolder(dir);
});

describe('a promoted landing (#39156 A)', () => {
  it('records the baseline first and restarts nothing', async () => {
    const answer = await checkLandings(machine, LOCAL_ONLY);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.restarted).toHaveLength(0);
    expect(seen.filter((one) => one.startsWith('POST /process/restart/'))).toHaveLength(0);
  });

  it('does not treat a legacy or a newly recreated baseline as proof of a restart (#39591)', async () => {
    const stateFile = join(dir, 'landings.json');
    const landing = join(dir, 'releases', 'a');
    expect(measureLandingRestarts(machine).get('web')).toMatchObject({ state: 'unknown', landing });
    writeFileSync(stateFile, JSON.stringify({ web: landing }));
    expect(measureLandingRestarts(machine).get('web')).toMatchObject({ state: 'unknown', landing });
    rmSync(stateFile);
    const first = await checkLandings(machine, LOCAL_ONLY);
    if (!first.ok) throw new Error(first.message);
    expect(first.restarted).toHaveLength(0);
    expect(measureLandingRestarts({ ...machine }).get('web')).toMatchObject({ state: 'unknown', landing });
    expect(seen.filter((one) => one.startsWith('POST /process/restart/'))).toHaveLength(0);
  });

  it('restarts the resident when the landing moves, and records both pids and the elapsed time', async () => {
    const first = await checkLandings(machine, LOCAL_ONLY);
    if (!first.ok) throw new Error(first.message);
    // The promotion: the landing symlink now points at release b.
    rmSync(join(dir, 'landing-web'));
    symlinkSync(join(dir, 'releases', 'b'), join(dir, 'landing-web'));
    const answer = await checkLandings(machine, LOCAL_ONLY);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.restarted).toHaveLength(1);
    expect(answer.restarted[0]).toMatchObject({ name: 'web', oldPid: 111, newPid: 333 });
    expect(typeof answer.restarted[0]!.elapsedMs).toBe('number');
    expect(seen.filter((one) => one === 'POST /process/restart/web')).toHaveLength(1);
    expect(seen.filter((one) => one === 'POST /process/restart/api')).toHaveLength(0);
    const line = changeLog().find((one) => one.op === 'landing-restart');
    expect(line).toMatchObject({ name: 'web', landing: { oldPid: 111, newPid: 333 } });
  });
});

/*
 * #39588: one refused restart in a pass must not undo the others. Before the fix the check returned on the refusal
 * before saving landings.json, so every restart that worked was repeated on the next 5 s tick: on 2026-11-29 the
 * trial host restarted yrd-hightea about 25 times in four minutes, telegram five times and Wire once.
 */
describe('a refused landing restart (#39588)', () => {
  it('keeps the restarts that worked, names the refused one, and retries only it on the next pass', async () => {
    symlinkSync(join(dir, 'releases', 'a'), join(dir, 'landing-api'));
    writeFileSync(local, readFileSync(local, 'utf8').replace('    command: "node api.js"', `    command: "node api.js"\n    x-hh-landing: ${join(dir, 'landing-api')}`));
    const first = await checkLandings(machine, LOCAL_ONLY, { pidTimeoutMs: 200 });
    if (!first.ok) throw new Error(first.message);
    for (const name of ['web', 'api']) {
      rmSync(join(dir, `landing-${name}`));
      symlinkSync(join(dir, 'releases', 'b'), join(dir, `landing-${name}`));
    }
    refuse.add('web');
    const failed = await checkLandings(machine, LOCAL_ONLY, { pidTimeoutMs: 200 });
    expect(failed.ok).toBe(false);
    if (failed.ok) throw new Error('expected a refusal');
    expect(failed.message).toContain('web');
    expect(seen.filter((one) => one === 'POST /process/restart/api')).toHaveLength(1);

    refuse.clear();
    const retried = await checkLandings(machine, LOCAL_ONLY, { pidTimeoutMs: 200 });
    if (!retried.ok) throw new Error(retried.message);
    expect(retried.restarted.map((one) => one.name)).toEqual(['web']);
    // api restarted once, in the pass that refused web; the retry never touches it again.
    expect(seen.filter((one) => one === 'POST /process/restart/api')).toHaveLength(1);
    expect(seen.filter((one) => one === 'POST /process/restart/web')).toHaveLength(2);
  });

  it('backs off after three refusals for the same landing and retries after a minute (#39591)', async () => {
    const check = () => checkLandings(machine, LOCAL_ONLY, { pidTimeoutMs: 30 });
    const attempts = () => seen.filter((one) => one === 'POST /process/restart/web').length;
    const wallClock = Date.now;
    let elapsed = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => wallClock() + elapsed);
    try {
      await check();
      rmSync(join(dir, 'landing-web'));
      symlinkSync(join(dir, 'releases', 'b'), join(dir, 'landing-web'));
      refuse.add('web');
      const landing = join(dir, 'releases', 'b');
      expect(measureLandingRestarts(machine).get('web')).toEqual({ state: 'pending', landing });

      expect((await check()).incidents).toEqual([]);
      expect((await check()).incidents).toEqual([]);
      const incident = (await check()).incidents;
      expect(incident).toEqual([{ name: 'web', message: expect.stringContaining('refused web') }]);
      expect(attempts()).toBe(3);
      elapsed = 59_000;
      expect((await check()).incidents).toEqual(incident);
      expect(attempts()).toBe(3);

      elapsed = 61_000;
      expect((await check()).incidents).toEqual(incident);
      expect(attempts()).toBe(4);
      await check();
      expect(attempts()).toBe(4);

      const current = join(dir, 'releases', 'c');
      mkdirSync(current);
      rmSync(join(dir, 'landing-web'));
      symlinkSync(current, join(dir, 'landing-web'));
      expect((await check()).incidents).toEqual([{ name: 'web', message: expect.stringContaining(current) }]);
      expect(attempts()).toBe(5);
      refuse.delete('web');
      const recovered = await check();
      if (!recovered.ok) throw new Error(recovered.message);
      expect(recovered.restarted.map((one) => one.name)).toEqual(['web']);
      expect(recovered.incidents).toEqual([]);
      expect(attempts()).toBe(6);
      expect(measureLandingRestarts({ ...machine }).get('web')).toEqual({ state: 'applied', landing: current });
      expect(JSON.parse(readFileSync(join(dir, 'landings.json'), 'utf8')).web).toEqual({
        kind: 'restarted', identity: current, pid: 333, at: expect.any(String),
      });
      rmSync(join(dir, 'landing-web'));
      symlinkSync(landing, join(dir, 'landing-web'));
      expect(measureLandingRestarts(machine).get('web')).toEqual({ state: 'pending', landing });
      writeFileSync(join(dir, 'landings.json'), 'corrupt state');
      expect(measureLandingRestarts(machine).get('web')).toEqual({
        state: 'unknown', landing, reason: expect.stringContaining('landings.json'),
      });
      expect((await check()).ok).toBe(false);
      expect(readFileSync(join(dir, 'landings.json'), 'utf8')).toBe('corrupt state');
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps the landing pending when restart is acknowledged but the pid does not change', async () => {
    await checkLandings(machine, LOCAL_ONLY);
    const landing = join(dir, 'releases', 'b');
    rmSync(join(dir, 'landing-web'));
    symlinkSync(landing, join(dir, 'landing-web'));
    next.delete('web');
    const refused = await checkLandings(machine, LOCAL_ONLY, { pidTimeoutMs: 30 });
    expect(refused).toMatchObject({ ok: false, message: expect.stringContaining('without a replacement pid') });
    expect(measureLandingRestarts(machine).get('web')).toEqual({ state: 'pending', landing });
  });
});

/*
 * #39588, second half: on 2026-11-29 15:33-15:39 the fixed check still restarted yrd-hightea and telegram every tick
 * with no change-log row. process-compose answers a restart only after the old process stops, so the call timed out,
 * threw out of the pass, and nothing was saved, though the restart had happened.
 */
describe('a restart call that times out (#39588)', () => {
  const promote = (): void => {
    rmSync(join(dir, 'landing-web'));
    symlinkSync(join(dir, 'releases', 'b'), join(dir, 'landing-web'));
  };

  it('counts the restart as done when the new pid appears, and does not repeat it', async () => {
    const slow: ComposeMachine = { ...machine, backend: { ...machine.backend, pc: { ...machine.backend.pc, timeoutMs: 200 } } } as ComposeMachine;
    const first = await checkLandings(slow, LOCAL_ONLY, { pidTimeoutMs: 300 });
    if (!first.ok) throw new Error(first.message);
    promote();
    hang.add('web');
    const answer = await checkLandings(slow, LOCAL_ONLY, { pidTimeoutMs: 300 });
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.restarted).toHaveLength(1);
    expect(answer.restarted[0]).toMatchObject({ name: 'web', oldPid: 111, newPid: 333 });
    expect(answer.restarted[0]!.callFailed).toContain('no answer within 200 ms');
    const again = await checkLandings(slow, LOCAL_ONLY, { pidTimeoutMs: 300 });
    if (!again.ok) throw new Error(again.message);
    expect(again.restarted).toHaveLength(0);
    expect(seen.filter((one) => one === 'POST /process/restart/web')).toHaveLength(1);
  });

  it('is a named refusal when the call times out and no new pid appears', async () => {
    const slow: ComposeMachine = { ...machine, backend: { ...machine.backend, pc: { ...machine.backend.pc, timeoutMs: 200 } } } as ComposeMachine;
    const first = await checkLandings(slow, LOCAL_ONLY, { pidTimeoutMs: 300 });
    if (!first.ok) throw new Error(first.message);
    promote();
    hang.add('web');
    hangNoSwap.add('web');
    const answer = await checkLandings(slow, LOCAL_ONLY, { pidTimeoutMs: 300 });
    expect(answer.ok).toBe(false);
    if (answer.ok) throw new Error('expected a refusal');
    expect(answer.message).toContain('web: ');
    expect(answer.message).toContain('no answer within 200 ms');
  });
});
