import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CGROUP_ROOT,
  cgroupLeafName,
  findLeafParent,
  ownCgroup,
  placeService,
  releaseService,
  type CgroupFs,
} from '../src/cgroup.js';
import { CONTROLLER, FakeCgroupFs, OWN, PID, hostHierarchy, leafName, leafOf } from './fixtures/cgroup-fs.js';

/*
 * #39512: the kernel half of a services row's memory cap. process-compose cannot hold a cgroup, so a capped row is
 * started through `ahpd cgroup exec`, which makes a leaf under the nearest ancestor that distributes memory, sets
 * memory.max / memory.swap.max / memory.oom.group and reads each back, then moves itself in - and only then does the
 * program start. These tests hold the whole filesystem, so the order and every readback are the assertions.
 */

describe('where a capped start gets its leaf (#39512)', () => {
  it('reads this process\'s own cgroup from /proc/self/cgroup', () => {
    expect(ownCgroup(hostHierarchy())).toBe(OWN);
  });

  it('answers nothing when the process is not in a cgroup v2 hierarchy', () => {
    const fs = new FakeCgroupFs();
    fs.files.set('/proc/self/cgroup', '12:memory:/docker/abc\n');
    expect(ownCgroup(fs)).toBeUndefined();
  });

  it('picks the nearest ancestor that distributes memory, never the wrapper\'s own leaf', () => {
    const fs = hostHierarchy();
    expect(findLeafParent(OWN, fs)).toEqual({ parent: CONTROLLER });
  });

  it('refuses by name when no ancestor distributes the memory controller', () => {
    const fs = hostHierarchy();
    fs.files.set(join(CGROUP_ROOT, CONTROLLER, 'cgroup.subtree_control'), 'cpu\n');
    const answer = findLeafParent(OWN, fs);
    expect(answer).toMatchObject({ refused: expect.stringContaining(OWN) });
    expect('refused' in answer ? answer.refused : '').toContain('cgroup.subtree_control');
  });

  it('names the leaf after the service and the place, so a restart rejoins it and two places never share one', () => {
    const own = CGROUP_ROOT;
    const digest = createHash('sha256').update(own).digest('hex').slice(0, 8);
    expect(cgroupLeafName('api', own)).toEqual({ name: `ahpd-svc-api-${digest}` });
    expect(cgroupLeafName('api', '/other/leaf')).not.toEqual(cgroupLeafName('api', own));
    expect(cgroupLeafName('bad/name', '/x')).toMatchObject({ refused: expect.stringContaining('bad/name') });
  });
});

describe('placing a start under the cap (#39512)', () => {
  it('sets every cap and reads it back before moving the process in', () => {
    const fs = hostHierarchy();
    const leaf = leafOf('api');
    const placed = placeService(OWN, 'api', { maxBytes: 3 * 1024 ** 3 }, PID, fs);
    expect(placed).toEqual({ leaf });
    expect(fs.dirs.has(leaf)).toBe(true);
    expect(fs.readFile(join(leaf, 'memory.max'))).toBe(String(3 * 1024 ** 3));
    expect(fs.readFile(join(leaf, 'memory.swap.max'))).toBe('0');
    expect(fs.readFile(join(leaf, 'memory.oom.group'))).toBe('1');
    expect(fs.readFile(join(leaf, 'cgroup.procs'))).toBe(String(PID));
    expect(fs.writes.map(([path]) => path)).toEqual([
      join(leaf, 'memory.max'),
      join(leaf, 'memory.swap.max'),
      join(leaf, 'memory.oom.group'),
      join(leaf, 'cgroup.procs'),
    ]);
    expect(ownCgroup(fs)).toBe(`${CONTROLLER}/${leafName('api')}`);
  });

  it('takes a declared swap cap and a group kill that is off', () => {
    const fs = hostHierarchy();
    const placed = placeService(OWN, 'api', { maxBytes: 4096, swapMaxBytes: 2048, oomGroup: false }, PID, fs);
    expect('leaf' in placed).toBe(true);
    const leaf = (placed as { leaf: string }).leaf;
    expect(fs.readFile(join(leaf, 'memory.swap.max'))).toBe('2048');
    expect(fs.readFile(join(leaf, 'memory.oom.group'))).toBe('0');
  });

  it('reuses a leaf a previous start left behind', () => {
    const fs = hostHierarchy();
    fs.dirs.add(leafOf('api'));
    expect(placeService(OWN, 'api', { maxBytes: 1024 }, PID, fs)).toEqual({ leaf: leafOf('api') });
  });

  it('refuses when the kernel did not take the cap, naming the readback', () => {
    const fs = hostHierarchy();
    fs.echo = (path, text) => (path.endsWith('memory.max') ? 'max' : text);
    const answer = placeService(OWN, 'api', { maxBytes: 1024 }, PID, fs);
    expect('refused' in answer ? answer.refused : '').toContain('did not take the cap');
    expect(fs.writes.some(([path]) => path.endsWith('cgroup.procs'))).toBe(false);
  });

  it('refuses when the move did not take, so no start runs outside the leaf', () => {
    const fs = hostHierarchy();
    // The kernel keeps the process where it was: /proc/self/cgroup never names the leaf.
    fs.writeFile = ((): CgroupFs['writeFile'] => {
      const before = fs.files.get('/proc/self/cgroup');
      return (path, text) => { fs.writes.push([path, text]); fs.files.set(path, text); fs.files.set('/proc/self/cgroup', before!); };
    })();
    const answer = placeService(OWN, 'api', { maxBytes: 1024 }, PID, fs);
    expect('refused' in answer ? answer.refused : '').toContain('does not cover it');
  });

  it('refuses a cap that is not a positive whole number of bytes', () => {
    const fs = hostHierarchy();
    expect(placeService(OWN, 'api', { maxBytes: 0 }, PID, fs)).toMatchObject({ refused: expect.stringContaining('not a positive whole number') });
    expect(placeService(OWN, 'api', { maxBytes: 1.5 }, PID, fs)).toMatchObject({ refused: expect.stringContaining('not a positive whole number') });
    expect(fs.dirs.has(leafOf('api'))).toBe(false);
  });
});

describe('giving the leaf back (#39512)', () => {
  it('moves this process home and removes the empty leaf', () => {
    const fs = hostHierarchy();
    const leaf = leafOf('api');
    placeService(OWN, 'api', { maxBytes: 1024 }, PID, fs);
    expect(releaseService(leaf, OWN, PID, fs)).toBeUndefined();
    expect(fs.dirs.has(leaf)).toBe(false);
    expect(ownCgroup(fs)).toBe(OWN);
  });

  it('answers a sentence when the leaf cannot be removed, and never throws', () => {
    const fs = hostHierarchy();
    fs.dirs.add(leafOf('api'));
    fs.rmdir = (): void => { throw Object.assign(new Error('EBUSY: directory not empty'), { code: 'EBUSY' }); };
    const answer = releaseService(leafOf('api'), OWN, PID, fs);
    expect(answer).toMatchObject({ refused: expect.stringContaining('could not be removed') });
  });

  it('answers nothing when the leaf is already gone', () => {
    const fs = hostHierarchy();
    expect(releaseService(join(CGROUP_ROOT, CONTROLLER, 'ahpd-svc-gone-00000000'), OWN, PID, fs)).toBeUndefined();
  });
});
