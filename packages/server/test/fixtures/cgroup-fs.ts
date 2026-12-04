import { dirname, join } from 'node:path';
import { CGROUP_ROOT, type CgroupFs, cgroupLeafName } from '../../src/cgroup.js';

/** The wrapper's own place on a services host: a leaf beside the controller, as process-compose leaves it. */
export const OWN = '/hab.slice/hab-controller-a1b2c3.service/supervisor';

/** The hab controller above it, where the memory controller is distributed. */
export const CONTROLLER = '/hab.slice/hab-controller-a1b2c3.service';

/** The wrapper's pid in a test. */
export const PID = 4242;

/**
 * A cgroup mount and /proc/self/cgroup in one map, with the kernel's own answers: a `cgroup.procs` write moves the
 * pid (and /proc/self/cgroup follows it), a directory is removed only when no pid and no child directory is left,
 * and the virtual files vanish with the directory.
 */
export class FakeCgroupFs implements CgroupFs {
  readonly files = new Map<string, string>();
  readonly dirs = new Set<string>();
  readonly writes: Array<readonly [string, string]> = [];
  /** Which pids each cgroup holds: a cgroup can only be removed when none do, as the kernel's own rmdir. */
  readonly pids = new Map<string, Set<number>>();
  /** What the kernel writes back for one file instead of what it was given: a cap it refused to take. */
  echo: (path: string, text: string) => string = (_path, text) => text;

  constructor(home: string = OWN) {
    this.files.set('/proc/self/cgroup', `0::${home}\n`);
  }

  readFile = (path: string): string => {
    const text = this.files.get(path);
    if (text === undefined) throw Object.assign(new Error(`ENOENT: no such file or directory, open '${path}'`), { code: 'ENOENT' });
    return text;
  };

  writeFile = (path: string, text: string): void => {
    this.writes.push([path, text]);
    this.files.set(path, this.echo(path, text));
    if (path.endsWith('/cgroup.procs')) {
      const pid = Number(text);
      for (const held of this.pids.values()) held.delete(pid);
      const into = dirname(path);
      const held = this.pids.get(into) ?? new Set<number>();
      held.add(pid);
      this.pids.set(into, held);
      if (pid === PID) this.files.set('/proc/self/cgroup', `0::/${dirname(path.slice(CGROUP_ROOT.length + 1))}\n`);
    }
  };

  mkdir = (path: string): void => {
    if (this.dirs.has(path)) throw Object.assign(new Error(`EEXIST: file already exists, mkdir '${path}'`), { code: 'EEXIST' });
    this.dirs.add(path);
  };

  rmdir = (path: string): void => {
    if (!this.dirs.has(path)) throw Object.assign(new Error(`ENOENT: no such directory, rmdir '${path}'`), { code: 'ENOENT' });
    if ((this.pids.get(path)?.size ?? 0) > 0) throw Object.assign(new Error(`EBUSY: directory not empty, rmdir '${path}'`), { code: 'EBUSY' });
    if ([...this.dirs].some((dir) => dirname(dir) === path)) throw Object.assign(new Error(`EBUSY: directory not empty, rmdir '${path}'`), { code: 'EBUSY' });
    this.dirs.delete(path);
    for (const file of [...this.files.keys()]) if (dirname(file) === path) this.files.delete(file);
  };

  kind = (path: string): 'dir' | 'missing' => (this.dirs.has(path) ? 'dir' : 'missing');
}

/** The hierarchy a services host has: the controller distributes memory; the wrapper's own leaf does not. */
export const hostHierarchy = (): FakeCgroupFs => {
  const fs = new FakeCgroupFs();
  fs.dirs.add(join(CGROUP_ROOT, CONTROLLER));
  fs.dirs.add(join(CGROUP_ROOT, OWN));
  fs.files.set(join(CGROUP_ROOT, CONTROLLER, 'cgroup.controllers'), 'cpuset cpu io memory pids\n');
  fs.files.set(join(CGROUP_ROOT, CONTROLLER, 'cgroup.subtree_control'), 'memory\n');
  fs.files.set(join(CGROUP_ROOT, OWN, 'cgroup.controllers'), 'memory\n');
  fs.files.set(join(CGROUP_ROOT, OWN, 'cgroup.subtree_control'), '\n');
  return fs;
};

/** The leaf name a service's start takes in this fixture. */
export const leafName = (service: string): string => {
  const named = cgroupLeafName(service, OWN);
  if ('refused' in named) throw new Error(named.refused);
  return named.name;
};

/** The mounted leaf path a service's start takes in this fixture. */
export const leafOf = (service: string): string => join(CGROUP_ROOT, CONTROLLER, leafName(service));
