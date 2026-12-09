import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listServices, type ComposeMachine } from '../src/compose.js';
import { checkPatch } from '../src/record.js';
import { healthAlerts, watchAlerts } from '../src/watch.js';

/*
 * #38276 Arc B slice 1 (@cto f5b5ee2b, 60968658): a deploy-only row is a deploy declaration with no process. It lives
 * in the file's top-level `x-hh-deploys:` map, which process-compose ignores, so it is never a process; the listing
 * answers it under `deploys`, so the passes that walk `services` (drift, health, the landing watch) never see it.
 */

const SHA = 'a'.repeat(40);
const deployOnly = `
x-hh-deploys:
  dev:
    x-hh-owner: "@dev/16"
    x-hh-source: { kind: agent, id: "@dev/29" }
    x-hh-deploy:
      repo: /hh/dev
      ref: main
      migrations: expand-only
      releases: /hh/dev-rev
      build: { command: bun, args: [tools/shared-main-updater.ts, build-release], cwd: /hh/dev }
      check: { command: bun, args: [tools/shared-main-updater.ts, hand-off], cwd: /hh/dev }
      keep: { command: bun, args: [tools/shared-main-updater.ts, in-use], cwd: /hh/dev, timeoutMs: 60000 }
`;

function machineWith(text: string): ComposeMachine {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-only-'));
  const file = join(dir, 'services.yaml');
  writeFileSync(file, text);
  return {
    name: 'test-machine',
    configDir: dir,
    changeLog: join(dir, 'changes.jsonl'),
    backend: { kind: 'process-compose', files: [file], pc: { socket: join(dir, 'pc.sock'), tokenFile: join(dir, 'token') } },
  } as ComposeMachine;
}

describe('a deploy-only row (#38276 Arc B slice 1)', () => {
  it('is read from x-hh-deploys: into deploys with deployOnly and no command, never into services', () => {
    const listing = listServices(machineWith(`processes:\n  web:\n    command: sleep 100\n${deployOnly}`));
    if (!listing.ok) throw new Error(listing.message);
    expect(listing.services.map((one) => one.name)).toEqual(['web']);
    expect(listing.deploys).toEqual([
      expect.objectContaining({ name: 'dev', deployOnly: true, owner: '@dev/16', source: { kind: 'agent', id: '@dev/29' } }),
    ]);
    const [dev] = listing.deploys;
    expect(dev).not.toHaveProperty('command');
    expect(dev?.deploy).toMatchObject({ releases: '/hh/dev-rev', keep: { command: 'bun', timeoutMs: 60000 } });
  });

  it('raises no health, readiness or restart-loop alert, even when process-compose lists a name it does not know', () => {
    const listing = listServices(machineWith(`processes:\n  web:\n    command: sleep 100\n${deployOnly}`));
    // A process list that (wrongly) carried a "dev" row Not Ready with restarts: nothing walks deploys, so no alert.
    const running = [
      { name: 'web', status: 'Running', restarts: 0, ready: 'Ready' },
      { name: 'dev', status: 'Running', restarts: 9, ready: 'Not Ready' },
    ];
    const history = new Map();
    expect(healthAlerts('test-machine', listing, running, history).filter((alert) => alert.ref.endsWith(':dev'))).toEqual([]);
    expect(watchAlerts('test-machine', listing, running).filter((alert) => alert.ref.endsWith(':dev'))).toEqual([]);
  });

  it('refuses a name declared both as a process and as a deploy-only row, naming both places, and edits neither', () => {
    const machine = machineWith(`processes:\n  dev:\n    command: sleep 100\n${deployOnly}`);
    const listing = listServices(machine);
    if (!listing.ok) throw new Error(listing.message);
    expect(listing.services.map((one) => one.name)).toEqual([]);
    expect(listing.deploys).toEqual([]);
    const [refused] = listing.readOnly;
    expect(refused?.name).toBe('dev');
    expect(refused?.reason).toContain('processes:');
    expect(refused?.reason).toContain('x-hh-deploys:');
  });

  it('refuses a deploy-only row that carries a command, and releases without a keep command', () => {
    const withCommand = listServices(machineWith(`processes: {}\nx-hh-deploys:\n  dev:\n    command: sleep 1\n    x-hh-deploy: { repo: /hh/dev, ref: main }\n`));
    if (!withCommand.ok) throw new Error(withCommand.message);
    expect(withCommand.readOnly[0]?.reason).toContain('a row with a command is a process');
    const numericKeep = checkPatch({ name: 'web', deploy: { repo: '/hh/dev', ref: 'main', releases: '/hh/dev-rev', keep: 3 } });
    expect(numericKeep?.message).toContain('releases needs keep as a command');
    const relative = checkPatch({ name: 'web', deploy: { repo: '/hh/dev', ref: 'main', releases: 'dev-rev', keep: { command: 'true' } } });
    expect(relative?.message).toContain('releases is an absolute directory');
  });

  const pc = '/nix/store/sv37ivzzn54mrdangkz5l8fy6ghhxiyr-process-compose-1.124.0/bin/process-compose';
  it.skipIf(!existsSync(pc))('is no process to process-compose: the file validates with only the processes: entries', () => {
    const machine = machineWith(`version: "0.5"\nprocesses:\n  web:\n    command: sleep 100\n${deployOnly}`);
    const ran = spawnSync(pc, ['-f', machine.backend.files[0] as string, '--dry-run', '-t=false'], { cwd: machine.configDir, encoding: 'utf8' });
    expect(`${ran.stdout}${ran.stderr}`).toMatch(/Validated 1 configured processes/u);
    expect(SHA).toHaveLength(40);
  });
});
