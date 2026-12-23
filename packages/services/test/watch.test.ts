import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listServices, type ComposeMachine } from '../src/compose.js';
import { driftFacts } from '../src/drift.js';
import { DRIFT_EVERY_MS, showDrift } from '../src/plugin.js';
import { CUT_COMMAND_REF, GAVE_UP_REF, NOT_READY_REF, RESTART_LOOP, RESTART_LOOP_REF, SCHEDULED_FAILED_REF, captureProbe, healthAlerts, readOutcomes, watchAlerts, writeOutcomes } from '../src/watch.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * @cto 8f8fafce, the #38120 supervisor ruling: process-compose stays the format,
 * and two of its silences become alerts the services driver owns.
 * (2) A program it stopped restarting after max_restarts is `Completed` with a
 *     non-zero exit, and nothing above process-compose sees it.
 * (5) An unquoted command holding " #" is cut by YAML at the "#", and runs less
 *     than it says; the trial's tick program lost its redirect this way.
 * The last block runs the real process-compose through the trial's crash shape.
 */

let dir: string;
afterEach(() => { if (dir !== undefined) clearFolder(dir); });

const machineFor = (text: string, socket = 'unused.sock'): ComposeMachine => {
  dir = mkdtempSync(join(tmpdir(), 'pcw-'));
  const file = join(dir, 'pc.yaml');
  writeFileSync(file, text);
  return { name: 'test-machine', configDir: dir, changeLog: join(dir, 'changes.jsonl'), backend: { kind: 'process-compose', files: [file], pc: { socket: join(dir, socket) } } };
};

const CRASHER = `processes:
  crasher:
    command: "sh -c 'exit 3'"
    availability:
      restart: on_failure
      backoff_seconds: 1
      max_restarts: 2
    x-hh-source:
      kind: program
      id: crash-test
  keeper:
    command: "sleep 120"
`;

describe('a command YAML cut at " #" (condition 5)', () => {
  it('makes the entry read-only, says what runs, and raises one alert per entry', () => {
    const machine = machineFor(`processes:
  noted:
    command: run --flag # starts it
  hashed:
    command: echo a #b
  quoted:
    command: "echo x # kept"
  quotedNote:
    command: "echo y" # a note after a quoted command cuts nothing
  folded:
    command: >
      echo z # kept in a block scalar
  above:
    # a comment on its own line cuts nothing
    command: echo ok
`);
    const listing = listServices(machine);
    if (!listing.ok) throw new Error(listing.message);
    expect(listing.services.map((one) => one.name).sort()).toEqual(['above', 'folded', 'quoted', 'quotedNote']);
    expect(listing.readOnly.map((one) => one.name).sort()).toEqual(['hashed', 'noted']);
    const reason = listing.readOnly.find((one) => one.name === 'hashed')!.reason;
    expect(reason).toContain('process-compose runs only "echo a"');
    expect(reason).toContain('quote the whole command');
    const alerts = watchAlerts('test-machine', listing, []);
    expect(alerts.map((one) => one.ref)).toEqual([`${CUT_COMMAND_REF}hashed`, `${CUT_COMMAND_REF}noted`]);
    expect(alerts.every((one) => one.level === 'error')).toBe(true);
    expect(alerts[1]!.text).toContain('process-compose runs only "run --flag"');
  });
});

describe('a program process-compose gave up on (condition 2)', () => {
  const listing = (): ReturnType<typeof listServices> => {
    const answer = listServices(machineFor(CRASHER));
    if (!answer.ok) throw new Error(answer.message);
    return answer;
  };

  it('raises one named alert, with its owner, at Completed + non-zero exit + restarts == max_restarts', () => {
    const alerts = watchAlerts('test-machine', listing(), [
      { name: 'crasher', status: 'Completed', exitCode: 3, restarts: 2 },
      { name: 'keeper', status: 'Running', exitCode: 0, restarts: 0 },
    ]);
    expect(alerts).toEqual([{
      level: 'error',
      ref: `${GAVE_UP_REF}crasher`,
      text: 'process-compose on test-machine gave up on crasher: it exited 3 after 2 restarts (max_restarts 2) and will not be '
        + 'started again until someone starts it; its owner is program crash-test (x-hh-source)',
    }]);
  });

  it('stays quiet while it is still restarting, when it exited 0, and when the state is unknown', () => {
    const answer = listing();
    expect(watchAlerts('test-machine', answer, [{ name: 'crasher', status: 'Restarting', exitCode: 3, restarts: 1 }])).toEqual([]);
    expect(watchAlerts('test-machine', answer, [{ name: 'crasher', status: 'Completed', exitCode: 3, restarts: 1 }])).toEqual([]);
    expect(watchAlerts('test-machine', answer, [{ name: 'crasher', status: 'Completed', exitCode: 0, restarts: 2 }])).toEqual([]);
    expect(watchAlerts('test-machine', answer, [{ name: 'crasher', status: 'Completed', restarts: 2 }])).toEqual([]);
    expect(watchAlerts('test-machine', answer, 'cannot reach process-compose')).toEqual([]);
    expect(watchAlerts('test-machine', answer, undefined)).toEqual([]);
  });

  it('never judges max_restarts 0 (unlimited) or a policy that does not restart', () => {
    for (const availability of ['restart: on_failure\n      max_restarts: 0', 'restart: "no"\n      max_restarts: 2']) {
      const answer = listServices(machineFor(`processes:\n  crasher:\n    command: "false"\n    availability:\n      ${availability}\n`));
      if (!answer.ok) throw new Error(answer.message);
      expect(watchAlerts('test-machine', answer, [{ name: 'crasher', status: 'Completed', exitCode: 1, restarts: 2 }])).toEqual([]);
    }
  });

  it('says no owner is recorded when the entry has no x-hh-source', () => {
    const answer = listServices(machineFor('processes:\n  crasher:\n    command: "false"\n    availability:\n      restart: always\n      max_restarts: 1\n'));
    if (!answer.ok) throw new Error(answer.message);
    const [alert] = watchAlerts('test-machine', answer, [{ name: 'crasher', status: 'Completed', exitCode: 1, restarts: 1 }]);
    expect(alert!.text).toContain('no x-hh-source names who put it here');
  });
});

/** process-compose as the test's own proof: the real binary, if this machine can name it. */
const processCompose = (): string | undefined => {
  const fromPath = spawnSync('sh', ['-c', 'command -v process-compose'], { encoding: 'utf8' });
  if (fromPath.status === 0 && fromPath.stdout.trim() !== '') return fromPath.stdout.trim();
  if (process.env['PROCESS_COMPOSE_BIN'] !== undefined) return process.env['PROCESS_COMPOSE_BIN'];
  const store = '/nix/store';
  if (!existsSync(store)) return undefined;
  const found = readdirSync(store).filter((name) => /-process-compose-\d/u.test(name));
  return found.map((name) => join(store, name, 'bin', 'process-compose')).find((path) => existsSync(path));
};

describe('the real process-compose, through the crash shape', () => {
  let pc: ChildProcess | undefined;
  afterEach(() => { pc?.kill('SIGKILL'); pc = undefined; });

  it('reports a given-up program as Completed with its exit code and restarts, and the driver alerts on it', async () => {
    const binary = processCompose();
    if (binary === undefined) {
      throw new Error('process-compose was not found: set PROCESS_COMPOSE_BIN or put it on PATH. This test is what proves the give-up alert matches what process-compose really reports.');
    }
    const machine = machineFor(CRASHER, 'pc.sock');
    pc = spawn(binary, ['-f', machine.backend.files[0]!, '--unix-socket', machine.backend.pc.socket, '--use-uds', '-t=false', '-L', join(dir, 'pc.log'), 'up'],
      { stdio: 'ignore', env: { ...process.env, PC_DISABLE_TUI: 'true' } });
    const listing = listServices(machine);
    let alerts: ReturnType<typeof watchAlerts> = [];
    let last: unknown;
    const until = Date.now() + 25_000;
    while (Date.now() < until) {
      const facts = await driftFacts(machine, join(dir, 'drift.json'));
      last = facts.running;
      alerts = watchAlerts('test-machine', listing, facts.running);
      if (alerts.length > 0) break;
      await new Promise((done) => setTimeout(done, 250));
    }
    expect(alerts.map((one) => one.ref), `last process list: ${JSON.stringify(last)}`).toEqual([`${GAVE_UP_REF}crasher`]);
    expect(alerts[0]!.text).toContain('it exited 3 after 2 restarts (max_restarts 2)');
    expect((last as Array<{ name: string; status: string }>).find((one) => one.name === 'keeper')!.status).toBe('Running');
  }, 40_000);
});

describe('a declared report-only exit code (#39156 C)', () => {
  const REPORTING = `processes:
  reporter:
    command: "sh -c 'exit 3'"
    availability:
      restart: on_failure
      max_restarts: 2
    x-hh-reports: [3]
`;
  it('takes no incident path for a code the entry declares, and one for a code it does not', () => {
    const answer = listServices(machineFor(REPORTING));
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.services.find((one) => one.name === 'reporter')?.reports).toEqual([3]);
    expect(watchAlerts('test-machine', answer, [{ name: 'reporter', status: 'Completed', exitCode: 3, restarts: 2 }])).toEqual([]);
    const undeclared = watchAlerts('test-machine', answer, [{ name: 'reporter', status: 'Completed', exitCode: 4, restarts: 2 }]);
    expect(undeclared.map((one) => one.ref)).toEqual([`${GAVE_UP_REF}reporter`]);
  });
});

/*
 * @dev/21's measured replay (#39156 C): process-compose answers a re-run in flight with `Running` and a zero exit_code,
 * so reading the alert from the current row alone cleared a gave-up program the moment it was started again. The
 * terminal failure is carried instead, and only a later terminal success clears it.
 */
describe('a gave-up program across a re-run (#39156 C, @dev/21)', () => {
  const listing = (): ReturnType<typeof listServices> => {
    const answer = listServices(machineFor(CRASHER));
    if (!answer.ok) throw new Error(answer.message);
    return answer;
  };

  it('keeps the failure while it runs again, and through an unreadable process list', () => {
    const answer = listing();
    const held: Record<string, { exit: number; restarts: number; at: string }> = {};
    const failed = watchAlerts('test-machine', answer, [{ name: 'crasher', status: 'Completed', exitCode: 3, restarts: 2 }], held);
    expect(failed).toHaveLength(1);
    expect(held['crasher']).toMatchObject({ exit: 3, restarts: 2 });
    // A re-run in flight: Running with a bare zero must not clear it.
    const running = watchAlerts('test-machine', answer, [{ name: 'crasher', status: 'Running', exitCode: 0, restarts: 0 }], held);
    expect(running.map((one) => one.ref)).toEqual([`${GAVE_UP_REF}crasher`]);
    // The process list cannot be read at all: silence is not success either.
    const unreadable = watchAlerts('test-machine', answer, 'cannot reach process-compose', held);
    expect(unreadable.map((one) => one.ref)).toEqual([`${GAVE_UP_REF}crasher`]);
  });

  it('clears only on a terminal success, and never on a non-terminal failure', () => {
    const answer = listing();
    const held: Record<string, { exit: number; restarts: number; at: string }> = { crasher: { exit: 3, restarts: 2, at: '2026-11-28T07:00:00.000Z' } };
    expect(watchAlerts('test-machine', answer, [{ name: 'crasher', status: 'Completed', exitCode: 3, restarts: 1 }], held))
      .toHaveLength(1);
    expect(held['crasher']).toBeDefined();
    expect(watchAlerts('test-machine', answer, [{ name: 'crasher', status: 'Completed', exitCode: 0, restarts: 0 }], held))
      .toEqual([]);
    expect(held['crasher']).toBeUndefined();
  });

  it('clears on a code the entry declares report-only', () => {
    const answer = listServices(machineFor(`processes:
  reporter:
    command: "false"
    availability:
      restart: on_failure
      max_restarts: 2
    x-hh-reports: [3]
`));
    if (!answer.ok) throw new Error(answer.message);
    const held: Record<string, { exit: number; restarts: number; at: string }> = { reporter: { exit: 5, restarts: 2, at: '2026-11-28T07:00:00.000Z' } };
    expect(watchAlerts('test-machine', answer, [{ name: 'reporter', status: 'Completed', exitCode: 3, restarts: 2 }], held)).toEqual([]);
    expect(held['reporter']).toBeUndefined();
  });

  it('drops a failure for a service the process list no longer holds', () => {
    const answer = listing();
    const held: Record<string, { exit: number; restarts: number; at: string }> = { crasher: { exit: 3, restarts: 2, at: '2026-11-28T07:00:00.000Z' } };
    expect(watchAlerts('test-machine', answer, [{ name: 'keeper', status: 'Running' }], held)).toEqual([]);
    expect(held['crasher']).toBeUndefined();
  });

  it('round-trips the held failures through the outcomes file', () => {
    const machine = machineFor(CRASHER);
    const file = join(machine.configDir, 'outcomes.json');
    const held = { crasher: { exit: 3, restarts: 2, at: '2026-11-28T07:00:00.000Z' } };
    writeOutcomes(file, held);
    expect(readOutcomes(file)).toEqual(held);
    writeFileSync(file, '{"crasher": {"exit": "three"}}');
    expect(readOutcomes(file)).toEqual({});
    rmSync(file);
    expect(readOutcomes(file)).toEqual({});
  });
});

/*
 * @cto 6ea4f263: a scheduled job that exited nonzero is a different fact from a service whose retries ran out.
 * process-compose answers it with the row back in `Scheduled` (or `Completed`), the run's exit code and a real
 * `process_end_time`; the classification is the driver's, the delivery (@dev/21's) relays the ref unchanged.
 */
describe('a scheduled run that failed (#39156 C, @cto 6ea4f263)', () => {
  const SCHEDULED = `processes:
  nightly:
    command: "sh -c 'exit 17'"
    schedule:
      cron: "0 3 * * *"
      timezone: America/Los_Angeles
    availability:
      restart: always
      max_restarts: 2
    x-hh-source:
      kind: program
      id: nightly-report
  reporting:
    command: "sh -c 'exit 3'"
    schedule:
      cron: "30 3 * * *"
    x-hh-reports: [3]
`;
  const listing = (): ReturnType<typeof listServices> => {
    const answer = listServices(machineFor(SCHEDULED));
    if (!answer.ok) throw new Error(answer.message);
    return answer;
  };

  it('raises scheduled-run-failed, not services-gave-up, naming the job, the exit and the run time', () => {
    const alerts = watchAlerts('test-machine', listing(), [
      { name: 'nightly', status: 'Scheduled', exitCode: 17, restarts: 0, endedAt: '2026-11-28T11:00:03-08:00' },
    ]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.ref).toBe(`${SCHEDULED_FAILED_REF}nightly`);
    expect(alerts[0]!.level).toBe('error');
    expect(alerts[0]!.text).toContain('scheduled job nightly on test-machine');
    expect(alerts[0]!.text).toContain('exited 17 at 2026-11-28T11:00:03-08:00');
    expect(alerts[0]!.text).toContain('not a service whose retries ran out');
    expect(alerts[0]!.text).toContain('at hh-service://nightly/logs');
    expect(alerts[0]!.text).toContain('its owner is program nightly-report (x-hh-source)');
    expect(alerts.some((one) => one.ref.startsWith(GAVE_UP_REF))).toBe(false);
  });

  it('keeps a code the entry declares report-only quiet, and says nothing before the first run', () => {
    const answer = listing();
    expect(watchAlerts('test-machine', answer, [
      { name: 'reporting', status: 'Scheduled', exitCode: 3, restarts: 0, endedAt: '2026-11-28T11:30:04-08:00' },
    ])).toEqual([]);
    // A job waiting for its first slot has no end time and no code: nothing was observed, so nothing is claimed.
    expect(watchAlerts('test-machine', answer, [{ name: 'nightly', status: 'Pending', restarts: 0 }])).toEqual([]);
    expect(watchAlerts('test-machine', answer, [{ name: 'nightly', status: 'Scheduled', restarts: 0 }])).toEqual([]);
  });

  it('does not let a report-only run clear a failure already held', () => {
    const answer = listing();
    const held: Record<string, { exit: number; restarts: number; at: string }> = { reporting: { exit: 9, restarts: 0, at: '2026-11-28T11:30:04-08:00' } };
    // The entry declares 3 report-only; a 3 neither raises nor counts as the success that clears the held 9.
    const alerts = watchAlerts('test-machine', answer, [{ name: 'reporting', status: 'Scheduled', exitCode: 3, restarts: 0, endedAt: '2026-11-29T11:30:04-08:00' }], held);
    expect(alerts.map((one) => one.ref)).toEqual([`${SCHEDULED_FAILED_REF}reporting`]);
    expect(alerts[0]!.text).toContain('exited 9 at 2026-11-28T11:30:04-08:00');
    expect(held['reporting']).toMatchObject({ exit: 9 });
    // An observed success is what clears it.
    expect(watchAlerts('test-machine', answer, [{ name: 'reporting', status: 'Scheduled', exitCode: 0, restarts: 0, endedAt: '2026-11-30T11:30:02-08:00' }], held)).toEqual([]);
    expect(held['reporting']).toBeUndefined();
  });

  it('keeps the failure while the job runs again, and clears only on an observed success', () => {
    const answer = listing();
    const held: Record<string, { exit: number; restarts: number; at: string }> = {};
    watchAlerts('test-machine', answer, [{ name: 'nightly', status: 'Scheduled', exitCode: 17, restarts: 0, endedAt: '2026-11-28T11:00:03-08:00' }], held);
    expect(held['nightly']).toMatchObject({ exit: 17, at: '2026-11-28T11:00:03-08:00' });
    // In flight: a bare zero while running is not a success.
    expect(watchAlerts('test-machine', answer, [{ name: 'nightly', status: 'Running', exitCode: 0, restarts: 0 }], held).map((one) => one.ref))
      .toEqual([`${SCHEDULED_FAILED_REF}nightly`]);
    // Unreadable list: silence is not success either.
    expect(watchAlerts('test-machine', answer, 'cannot reach process-compose', held).map((one) => one.ref))
      .toEqual([`${SCHEDULED_FAILED_REF}nightly`]);
    // The next slot succeeds: the same ref goes away.
    expect(watchAlerts('test-machine', answer, [{ name: 'nightly', status: 'Scheduled', exitCode: 0, restarts: 0, endedAt: '2026-11-29T11:00:02-08:00' }], held)).toEqual([]);
    expect(held['nightly']).toBeUndefined();
  });

  it('updates the same ref when the same job fails again, and drops it when the job is gone', () => {
    const answer = listing();
    const held: Record<string, { exit: number; restarts: number; at: string }> = {};
    const first = watchAlerts('test-machine', answer, [{ name: 'nightly', status: 'Scheduled', exitCode: 17, restarts: 0, endedAt: '2026-11-28T11:00:03-08:00' }], held);
    const second = watchAlerts('test-machine', answer, [{ name: 'nightly', status: 'Scheduled', exitCode: 21, restarts: 0, endedAt: '2026-11-29T11:00:05-08:00' }], held);
    expect(first.map((one) => one.ref)).toEqual(second.map((one) => one.ref));
    expect(second[0]!.text).toContain('exited 21 at 2026-11-29T11:00:05-08:00');
    expect(held['nightly']).toMatchObject({ exit: 21, at: '2026-11-29T11:00:05-08:00' });
    // No row for it in a readable list: the job is gone, and its failure is not carried against a name nobody holds.
    expect(watchAlerts('test-machine', answer, [{ name: 'reporting', status: 'Scheduled' }], held)).toEqual([]);
    expect(held['nightly']).toBeUndefined();
  });
});

describe('the real process-compose, through a scheduled run that failed', () => {
  let pc: ChildProcess | undefined;
  afterEach(() => { pc?.kill('SIGKILL'); pc = undefined; });

  it('answers Scheduled with the exit code and a real end time, and the driver raises scheduled-run-failed', async () => {
    const binary = processCompose();
    if (binary === undefined) {
      throw new Error('process-compose was not found: set PROCESS_COMPOSE_BIN or put it on PATH. This test is what proves the scheduled-run classification matches what process-compose really reports.');
    }
    const machine = machineFor(`processes:
  nightly:
    command: "sh -c 'exit 17'"
    schedule:
      cron: "* * * * *"
      run_on_start: true
    x-hh-source:
      kind: program
      id: nightly-report
`, 'pc.sock');
    pc = spawn(binary, ['-f', machine.backend.files[0]!, '--unix-socket', machine.backend.pc.socket, '--use-uds', '-t=false', '-L', join(dir, 'pc.log'), 'up'],
      { stdio: 'ignore', env: { ...process.env, PC_DISABLE_TUI: 'true' } });
    const listing = listServices(machine);
    let alerts: ReturnType<typeof watchAlerts> = [];
    let last: unknown;
    const until = Date.now() + 25_000;
    while (Date.now() < until) {
      const facts = await driftFacts(machine, join(dir, 'drift.json'));
      last = facts.running;
      alerts = watchAlerts('test-machine', listing, facts.running);
      if (alerts.length > 0) break;
      await new Promise((done) => setTimeout(done, 250));
    }
    expect(alerts.map((one) => one.ref), `last process list: ${JSON.stringify(last)}`).toEqual([`${SCHEDULED_FAILED_REF}nightly`]);
    expect(alerts[0]!.text).toContain('exited 17 at ');
    const row = (last as Array<{ name: string; status: string; endedAt?: string }>).find((one) => one.name === 'nightly')!;
    expect(row.status).toBe('Scheduled');
    expect(typeof row.endedAt).toBe('string');
  }, 40_000);
});

/*
 * #38276 B (@cto 63ef9fff): a failed readiness probe pages the row's owner, and so does a restart loop. process-compose
 * marks a probed row `Not Ready` and restarts it, but restarting alone pages no one, so a watcher that keeps going silent
 * would loop unseen. These are edges: the alert exists while the condition holds and clears when it ends, and the
 * steward turns that into one page and one close.
 */
describe('a readiness probe that fails, and a restart loop (#38276 B)', () => {
  const PROBED = `processes:
  watcher:
    command: "sleep 120"
    availability:
      restart: always
    readiness_probe:
      exec:
        command: "test -s /nonexistent"
    x-hh-owner: "@chief"
  plain:
    command: "sleep 120"
`;
  const listing = (): ReturnType<typeof listServices> => {
    const answer = listServices(machineFor(PROBED));
    if (!answer.ok) throw new Error(answer.message);
    return answer;
  };
  const at = (ms: number): Date => new Date(Date.UTC(2026, 11, 9, 10, 0, 0) + ms);

  it('only defers a probe failure during the first fifteen seconds of a known run (#45609)', () => {
    const answer = listing();
    const count = (startedAt: string) => healthAlerts('test-machine', answer, [
      { name: 'watcher', status: 'Running', ready: 'Not Ready', startedAt },
    ], new Map(), at(0)).length;
    expect(count(at(-14_999).toISOString())).toBe(0);
    expect(count(at(-15_000).toISOString())).toBe(1);
    expect(count(at(1).toISOString())).toBe(1);
    expect(count('invalid')).toBe(1);
  });

  it('ignores startup, raises a persistent failure once and clears it once on recovery (#45609)', () => {
    const answer = listing();
    const row = { name: 'watcher', status: 'Running', startedAt: at(0).toISOString(), restarts: 0 };
    const alertsRaised: string[] = [];
    const clears: string[] = [];
    let raised = new Map<string, string>();
    const sample = (ms: number, ready: string) => {
      const alerts = healthAlerts('test-machine', answer, [{ ...row, ready }], new Map(), at(ms));
      raised = showDrift({ alert: one => alertsRaised.push(one.text), clearAlert: ref => clears.push(ref) }, raised, alerts);
    };
    sample(8_000, 'Not Ready');
    expect(alertsRaised).toEqual([]);
    sample(8_000 + DRIFT_EVERY_MS, 'Not Ready');
    sample(8_000 + 2 * DRIFT_EVERY_MS, 'Not Ready');
    expect(alertsRaised).toEqual([expect.stringContaining('pages @chief')]);
    expect(clears).toEqual([]);
    sample(8_000 + 3 * DRIFT_EVERY_MS, 'Ready');
    sample(8_000 + 4 * DRIFT_EVERY_MS, 'Ready');
    expect(clears).toEqual([`${NOT_READY_REF}watcher`]);
  });

  it('raises one not-ready alert naming the probe, its output, the restarts and the owner', () => {
    const alerts = healthAlerts('test-machine', listing(), [
      { name: 'watcher', status: 'Running', ready: 'Not Ready', exitCode: 1, restarts: 2 },
      { name: 'plain', status: 'Running', ready: '-', exitCode: 0, restarts: 0 },
    ], new Map(), at(0), new Map([['watcher', 'stat: cannot statx']]));
    expect(alerts).toEqual([{
      level: 'error',
      ref: `${NOT_READY_REF}watcher`,
      text: 'watcher on test-machine fails its readiness probe (process-compose says Not Ready) after 2 restarts, last exit 1; '
        + 'probe `test -s /nonexistent` said, run again under ahpd\'s environment and the row\'s plain env: stat: cannot statx; pages @chief (x-hh-owner)',
    }]);
  });

  it('says the output was not captured rather than inventing one', () => {
    const [alert] = healthAlerts('test-machine', listing(), [{ name: 'watcher', status: 'Running', ready: 'Not Ready', restarts: 0 }], new Map(), at(0));
    expect(alert!.text).toContain('its output was not captured');
  });

  it('is quiet when ready, without a probe, not running, or when the process list is unreadable', () => {
    const answer = listing();
    expect(healthAlerts('test-machine', answer, [{ name: 'watcher', status: 'Running', ready: 'Ready', restarts: 0 }], new Map(), at(0))).toEqual([]);
    expect(healthAlerts('test-machine', answer, [{ name: 'plain', status: 'Running', ready: 'Not Ready', restarts: 0 }], new Map(), at(0))).toEqual([]);
    expect(healthAlerts('test-machine', answer, [{ name: 'watcher', status: 'Restarting', ready: 'Not Ready', restarts: 1 }], new Map(), at(0))).toEqual([]);
    expect(healthAlerts('test-machine', answer, 'cannot reach process-compose', new Map(), at(0))).toEqual([]);
    expect(healthAlerts('test-machine', answer, undefined, new Map(), at(0))).toEqual([]);
  });

  it(`raises a restart-loop alert at ${RESTART_LOOP.restarts} restarts inside ${RESTART_LOOP.windowMs / 60_000} minutes, and clears once the window holds fewer`, () => {
    const answer = listing();
    const history = new Map();
    const pass = (ms: number, restarts: number) =>
      healthAlerts('test-machine', answer, [{ name: 'plain', status: 'Running', ready: '-', restarts }], history, at(ms))
        .filter((alert) => alert.ref.startsWith(RESTART_LOOP_REF));
    expect(pass(0, 5)).toEqual([]);
    expect(pass(60_000, 6)).toEqual([]);
    expect(pass(120_000, 7)).toEqual([]);
    const [loop] = pass(180_000, 8);
    expect(loop).toEqual({
      level: 'error',
      ref: `${RESTART_LOOP_REF}plain`,
      text: `plain on test-machine had 3 restarts without a confirmed clean exit in the last ${RESTART_LOOP.windowMs / 60_000} minutes `
        + '(total restarts 5 -> 8); '
        + 'no x-hh-owner is declared, so it pages the steward\'s recipient',
    });
    // Quiet again once the window no longer holds the earlier counts.
    expect(pass(180_000 + RESTART_LOOP.windowMs + 1, 8)).toEqual([]);
  });

  it('starts the window over when the restart count goes down (process-compose itself restarted)', () => {
    const answer = listing();
    const history = new Map();
    const pass = (ms: number, restarts: number) =>
      healthAlerts('test-machine', answer, [{ name: 'plain', status: 'Running', ready: '-', restarts }], history, at(ms));
    pass(0, 40);
    pass(60_000, 0);
    expect(pass(120_000, 2)).toEqual([]);
  });

  it('keeps normal Yrd relaunches quiet and counts failures between them', () => {
    const answer = listServices(machineFor(`processes:
  yrd:
    command: "sleep 120"
    availability:
      restart: always
      backoff_seconds: 5
`));
    expect(answer.ok).toBe(true);
    const history = new Map();
    const pass = (restarts: number, exitCode: number) =>
      healthAlerts('trial', answer, [{ name: 'yrd', status: 'Running', restarts, exitCode }], history, at((restarts - 133) * 60_000));

    expect(pass(133, 0)).toEqual([]);
    expect(pass(134, 0)).toEqual([]);
    expect(pass(135, 0)).toEqual([]);
    expect(pass(136, 0)).toEqual([]);
    expect(pass(137, 2)).toEqual([]);
    expect(pass(138, 0)).toEqual([]);
    expect(pass(139, 2)).toEqual([]);
    expect(pass(140, 2).map((alert) => alert.ref)).toEqual([`${RESTART_LOOP_REF}yrd`]);
    expect(pass(141, 0).map((alert) => alert.ref)).toEqual([`${RESTART_LOOP_REF}yrd`]);
  });

  it('does not treat a jump in the counter as several confirmed clean exits', () => {
    const answer = listing();
    const history = new Map();
    expect(healthAlerts('trial', answer, [{ name: 'plain', status: 'Running', restarts: 5, exitCode: 0 }], history, at(0))).toEqual([]);
    expect(healthAlerts('trial', answer, [{ name: 'plain', status: 'Running', restarts: 8, exitCode: 0 }], history, at(60_000))).toEqual([]);
    expect(healthAlerts('trial', answer, [{ name: 'plain', status: 'Running', restarts: 9 }], history, at(120_000))
      .map((alert) => alert.ref)).toEqual([`${RESTART_LOOP_REF}plain`]);
  });
});

describe('the probe run at the edge (#38276 B condition 2)', () => {
  const record = (exec: string) => ({ name: 'watcher', command: 'sleep 1', health: { exec } });
  it('returns what a failing probe printed', async () => {
    expect(await captureProbe(record('echo stale since 200s >&2; exit 1'), tmpdir())).toBe('stale since 200s');
  });
  it('says a probe that passes when run again passed, and an empty failure by its exit code', async () => {
    expect(await captureProbe(record('echo fine'), tmpdir())).toBe('fine (it passed when run again)');
    expect(await captureProbe(record('exit 7'), tmpdir())).toBe('nothing, exit 7');
  });
  it("passes the row's plain env to the probe, as process-compose does", async () => {
    const withEnv = { ...record('echo "socket=$TRIBE_SOCKET"; exit 1'), env: { TRIBE_SOCKET: { plain: '/run/test.sock' } } };
    expect(await captureProbe(withEnv, tmpdir())).toBe('socket=/run/test.sock');
  });
  it('never runs anything for an http probe', async () => {
    expect(await captureProbe({ name: 'web', command: 'sleep 1', health: { http: { port: 1 } } }, tmpdir())).toContain('an http probe');
  });
});
