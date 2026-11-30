import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, expect, it } from 'vitest';
import { apply, type ServicesHost } from '../src/plugin.js';
import { CHANNEL, type ServicesChannel, type ServicesState } from '../src/channel.js';
import type { DriftAlert } from '../src/drift.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * #39617 live proof, part A (PROOF_39617=1): the real process-compose and the real plugin, no fake pc. Two disposable
 * services declare `@dev/10`: one grows past its alarm and holds, one grows past its kill value. The snapshot the
 * steward reads must carry the declared owner and the measured episode, on the row, with the restart pids for the kill.
 * Part B (ag, ahp-service-incidents) pages Wire with what this writes to /tmp/39617-snapshot.json.
 */

const PC = '/nix/store/sv37ivzzn54mrdangkz5l8fy6ghhxiyr-process-compose-1.124.0/bin/process-compose';
const NODE = '/home/hh/.nix-profile/bin/node';
const OUT = '/tmp/39617-snapshot.json';
const MiB = 1024 ** 2;

let pc: ChildProcess | undefined;
let dir: string | undefined;
afterAll(() => {
  pc?.kill('SIGTERM');
  if (dir !== undefined) clearFolder(dir);
});

const until = async (what: string, check: () => boolean, ms = 120_000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((done) => setTimeout(done, 1000));
  }
  throw new Error(`not within ${ms} ms: ${what}`);
};

const host = (configDir: string) => {
  const alerts: DriftAlert[] = [];
  let channel: ServicesChannel | undefined;
  const served = {
    configDir,
    registerMethod: () => {},
    registerGrants: () => {},
    registerChannel: (_scheme: string, registered: ServicesChannel) => {
      channel = registered;
      return { publish: () => {}, subscribers: () => [{ client: 'proof' }] };
    },
    registerResourceProvider: () => {},
    registerClose: () => {},
    alert: (one: DriftAlert) => { alerts.push(one); },
    clearAlert: () => {},
  } as unknown as ServicesHost;
  return { served, alerts, snapshot: (): ServicesState => channel!.snapshot(CHANNEL) as ServicesState };
};

it.skipIf(process.env.PROOF_39617 !== '1')('a real disposable service pages its declared owner with measured numbers', async () => {
  dir = mkdtempSync(join(tmpdir(), '39617-live-'));
  const file = join(dir, 'services.yaml');
  writeFileSync(file, [
    'version: "0.5"',
    'processes:',
    // Grows to ~80 MiB in 10 s and holds: over the 64 MiB alarm, well under the 512 MiB kill.
    '  alarm-holder:',
    `    command: ${NODE} -e 'const held=[];const t=setInterval(()=>{held.push(Buffer.alloc(16*1024*1024,1));if(held.length>=5)clearInterval(t)},2000);setInterval(()=>{},1000)'`,
    `    working_dir: ${dir}`,
    '    x-hh-memory: {alarm: 64M, kill: 512M}',
    '    x-hh-owner: "@dev/10"',
    // Grows 32 MiB every 2 s until it is restarted at the kill value.
    '  killer:',
    `    command: ${NODE} -e 'const held=[];setInterval(()=>held.push(Buffer.alloc(32*1024*1024,1)),2000)'`,
    `    working_dir: ${dir}`,
    '    availability:',
    '      restart: always',
    '    x-hh-memory: {alarm: 64M, kill: 96M}',
    '    x-hh-owner: "@dev/10"',
    '  quiet:',
    `    command: ${NODE} -e 'setInterval(()=>{},1000)'`,
    `    working_dir: ${dir}`,
    '',
  ].join('\n'));
  const socket = join(dir, 'pc.sock');
  pc = spawn(PC, ['up', '-f', file, '-U', '-u', socket, '--tui=false', '--keep-project'], { cwd: dir, stdio: 'ignore' });
  await until('process-compose answers', () => {
    try {
      return require('node:fs').readFileSync('/proc/net/unix', 'utf8').includes(socket);
    } catch { return false; }
  }, 30_000);
  const made = host(dir);
  apply(made.served, { files: [file], socket, machine: 'proof-39617' });

  let ticks = 0;
  await until('the alarm episode reaches the snapshot', () => {
    ticks++;
    if (ticks % 5 === 0) {
      const rows = made.snapshot().rows.map((row) => ({ name: row.name, status: row.state.status, memory: row.memory, alerts: row.alerts.map((one) => one.ref) }));
      console.log('diag', JSON.stringify({ rows, machineAlerts: made.snapshot().alerts.map((one) => one.ref), alerts: made.alerts.map((one) => one.ref) }));
    }
    return made.snapshot().rows.some((row) => row.name === 'alarm-holder' && row.memory?.condition === 'alarm');
  });
  const alarmed = made.snapshot().rows.find((row) => row.name === 'alarm-holder')!;
  expect(alarmed.record?.owner).toBe('@dev/10');
  expect(alarmed.alerts.map((one) => one.ref)).toContain('services-drift:memory:alarm-holder');
  expect(alarmed.memory!.rssBytes).toBeGreaterThanOrEqual(64 * MiB);
  expect(alarmed.memory!.limitBytes).toBe(64 * MiB);
  expect(made.snapshot().alerts.map((one) => one.ref)).not.toContain('services-drift:memory:alarm-holder');

  await until('the kill episode reaches the snapshot', () =>
    made.snapshot().rows.some((row) => row.name === 'killer' && row.memory?.condition === 'kill'), 180_000);
  const killed = made.snapshot().rows.find((row) => row.name === 'killer')!;
  expect(killed.record?.owner).toBe('@dev/10');
  expect(killed.memory!.limitBytes).toBe(96 * MiB);
  expect(killed.memory!.pidBefore).toBeTypeOf('number');
  writeFileSync(OUT, JSON.stringify({
    machine: 'proof-39617',
    rows: [alarmed, killed],
    alerts: made.snapshot().alerts,
  }, null, 2));
  console.log(`part A wrote ${OUT}: alarm rss ${alarmed.memory!.rssBytes}, kill pid ${killed.memory!.pidBefore} -> ${killed.memory!.pidAfter ?? '(no replacement read)'}`);
}, 400_000);
