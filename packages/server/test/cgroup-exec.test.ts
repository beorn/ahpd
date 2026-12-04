import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { CGROUP_ROOT } from '../src/cgroup.js';
import { describe, expect, it } from 'vitest';
import { readCgroupLine } from '../src/commands/cgroup.js';
import { EXIT_UNAVAILABLE, EXIT_USAGE, cgroupExec } from '../src/commands/cgroup.js';
import { CONTROLLER, OWN, PID, hostHierarchy, leafOf } from './fixtures/cgroup-fs.js';

/*
 * #39512: `ahpd cgroup exec`, the wrapper a capped services row is started through. The line carries bytes (the
 * driver parses the row's size once, in the services plugin), and nothing starts unless the cap is in place: these
 * tests pin the line's refusals and the order - cap set and read back, process moved in, then the program spawns.
 */

/** A spawn that answers the way a program ending does. */
const fakeSpawn = (answer: { code: number | null; signal: NodeJS.Signals | null }): typeof import('node:child_process').spawn =>
  ((): never => {
    const child = new EventEmitter() as EventEmitter & { kill: (signal: string) => boolean };
    child.kill = () => true;
    setImmediate(() => { child.emit('close', answer.code, answer.signal); });
    return child as never;
  }) as unknown as typeof import('node:child_process').spawn;

describe('the cgroup exec line (#39512)', () => {
  it('reads a full line, bytes and all, and keeps the command as one string', () => {
    expect(readCgroupLine(['api', '--max', '3221225472', '--swap-max', '0', '--oom-group', '1', '--', 'bun', 'run', 'start'])).toEqual({
      service: 'api',
      caps: { maxBytes: 3221225472, swapMaxBytes: 0, oomGroup: true },
      command: 'bun run start',
    });
  });

  it('refuses a line with no cap rather than start uncapped', () => {
    expect(readCgroupLine(['api', '--', 'bun', 'run'])).toBe('--max is required: a row wrapped for a cap never starts uncapped');
  });

  it('refuses a size a person wrote, because the driver parses it once', () => {
    expect(readCgroupLine(['api', '--max', '3G', '--', 'bun'])).toContain('not a whole number of bytes');
  });

  it('refuses an unknown word by name', () => {
    expect(readCgroupLine(['api', '--max', '1024', '--memory', '2048', '--', 'bun'])).toBe('"--memory" is not a word this takes (--max, --swap-max, --oom-group, --)');
  });

  it('refuses a line with no command after --', () => {
    expect(readCgroupLine(['api', '--max', '1024'])).toBe('the command follows "--" and none was given');
    expect(readCgroupLine(['api', '--max', '1024', '--'])).toBe('the command after "--" is empty');
  });

  it('refuses a service name a leaf cannot carry', () => {
    expect(readCgroupLine(['../escape', '--max', '1024', '--', 'bun'])).toContain('../escape');
  });
});

describe('starting a program under the cap (#39512)', () => {
  it('sets the caps and moves the process in before spawning, and gives the leaf back when the program ends', async () => {
    const fs = hostHierarchy();
    const leaf = leafOf('api');
    let sawCap: string | undefined;
    let sawInside: string | undefined;
    const spawn = ((..._args: unknown[]) => {
      sawCap = fs.files.get(join(leaf, 'memory.max'));
      sawInside = fs.files.get('/proc/self/cgroup');
      const child = new EventEmitter() as EventEmitter & { kill: () => boolean };
      child.kill = () => true;
      setImmediate(() => { child.emit('close', 0, null); });
      return child;
    }) as unknown as typeof import('node:child_process').spawn;
    const stderr: string[] = [];
    const end = await cgroupExec(['api', '--max', '2048', '--', 'bun', 'run'], { fs, own: OWN, pid: PID, spawn, stderr: (text) => { stderr.push(text); } });
    expect(end).toEqual({ code: 0 });
    expect(sawCap).toBe('2048');
    expect(sawInside).toBe(`0::${CONTROLLER}/${leaf.split('/').pop()}\n`);
    expect(stderr).toEqual([]);
    expect(fs.dirs.has(leaf)).toBe(false);
  });

  it('spawns nothing when the host cannot give the cap, and says which path it could not use', async () => {
    const fs = hostHierarchy();
    fs.files.set(join(CGROUP_ROOT, CONTROLLER, 'cgroup.subtree_control'), 'cpu\n');
    let spawned = 0;
    const spawn = (() => { spawned += 1; return new EventEmitter(); }) as unknown as typeof import('node:child_process').spawn;
    const stderr: string[] = [];
    const end = await cgroupExec(['api', '--max', '2048', '--', 'bun'], { fs, own: OWN, pid: PID, spawn, stderr: (text) => { stderr.push(text); } });
    expect(end).toEqual({ code: EXIT_UNAVAILABLE });
    expect(spawned).toBe(0);
    expect(stderr.join('')).toContain('no ancestor of');
  });

  it('spawns nothing when the line is wrong', async () => {
    const fs = hostHierarchy();
    let spawned = 0;
    const spawn = (() => { spawned += 1; return new EventEmitter(); }) as unknown as typeof import('node:child_process').spawn;
    const stderr: string[] = [];
    const end = await cgroupExec(['api', '--', 'bun'], { fs, own: OWN, pid: PID, spawn, stderr: (text) => { stderr.push(text); } });
    expect(end).toEqual({ code: EXIT_USAGE });
    expect(spawned).toBe(0);
    expect(stderr.join('')).toContain('--max is required');
  });

  it('refuses when this process is not in a cgroup v2 hierarchy', async () => {
    const fs = hostHierarchy();
    fs.files.set('/proc/self/cgroup', '12:memory:/docker/abc\n');
    const stderr: string[] = [];
    const end = await cgroupExec(['api', '--max', '2048', '--', 'bun'], { fs, pid: PID, stderr: (text) => { stderr.push(text); } });
    expect(end).toEqual({ code: EXIT_UNAVAILABLE });
    expect(stderr.join('')).toContain('not in a cgroup v2 hierarchy');
  });

  it('answers the signal that ended the program', async () => {
    const fs = hostHierarchy();
    const spawn = fakeSpawn({ code: null, signal: 'SIGKILL' });
    const end = await cgroupExec(['api', '--max', '2048', '--', 'bun'], { fs, own: OWN, pid: PID, spawn, stderr: () => {} });
    expect(end).toEqual({ signal: 'SIGKILL' });
  });
});
