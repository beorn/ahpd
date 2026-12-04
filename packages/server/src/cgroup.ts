/**
 * The kernel memory cap a service row can carry (#39512).
 *
 * process-compose 1.124.0 has no cgroup or ulimit option: the services driver's `x-hh-memory` is a poll of the
 * row's main pid, and reaching its kill value restarts the service. Hab's own per-run cap is the kernel's:
 * `memory.max`, `memory.swap.max 0` and `memory.oom.group 1` on one leaf, which counts the whole process tree and
 * kills it together. Probed on a real host in an isolated leaf under the same parent the hab driver uses: a
 * 64 MiB cap counted a 32 MiB parent plus a 160 MiB grandchild as one tree, peaked at exactly the cap, and the
 * group died together; a control pair that stayed under lived.
 *
 * So a capped row's command is started through `ahpd cgroup exec`, which does the placement this file decides:
 * create the leaf, set the cap BEFORE anything moves in, move itself in, and only then start the program. Every
 * step is read back; a host that cannot give the cap refuses the start by name instead of starting uncapped.
 *
 * Where the leaf goes is not a choice this file invents per run: the nearest ancestor of the wrapper's OWN cgroup
 * that distributes the memory controller (`memory` in `cgroup.subtree_control`) and lets us make a child. On the
 * target host the services run under a `…/hab-controller-<id>.service/supervisor` leaf whose subtree_control is
 * empty, while the controller above it already distributes memory for hab's own service leaves, so that is where
 * the leaf lands. A wrapper that cannot find such an ancestor says so.
 *
 * The leaf's name carries a digest of the wrapper's own cgroup, so a restart of the same row in the same place
 * rejoins the same leaf, and two process-compose instances under different leaves never share one.
 *
 * What the cap counts, measured: membership is the whole tree (wrapper, shell, program, grandchildren), but a move
 * does not migrate charges already on the pages, so what the wrapper allocated BEFORE it moved stays charged to the
 * parent - the controller's own accounting, which hab caps. The leaf therefore counts what the program and the
 * wrapper allocate from placement on: a 96 MiB cap with a 400 MiB fill died at exactly the cap with the group killed,
 * and a 32 MiB cap with `echo hi` survived (the wrapper's post-move growth is small; it is a node process, so it is
 * not nothing, and a cap below the program's own needs is the program's own failure, not the wrapper's).
 *
 * Version 1 starts and stops only: an empty leaf is removed when the program ends. It does not page anyone; a capped
 * row's alarm still pages its owner from the driver's 15 s poll, and that row declares no poll kill - one cap wins
 * (@cto 2026-12-04), so the kernel's kill is the only one, and the leaf's own counter is what reports it.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The cgroup v2 mount on this host. */
export const CGROUP_ROOT = '/sys/fs/cgroup';

/** The prefix every leaf this launcher makes carries. */
export const LEAF_PREFIX = 'ahpd-svc-';

/** A size a row declared, as the bytes the kernel file takes. */
export interface CgroupCaps {
  /** `memory.max`: the hard cap. Required: a start never runs uncapped by default. */
  readonly maxBytes: number;
  /** `memory.swap.max`. Absent means `0`: swap would let a row pass its cap through the disk. */
  readonly swapMaxBytes?: number;
  /** `memory.oom.group`: whether the whole tree dies together. Absent means yes, as hab's cap does. */
  readonly oomGroup?: boolean;
}

/**
 * The filesystem this module acts on, by absolute path, named so a test can hold every read and write: the real
 * one is {@link systemCgroupFs}. `readFile` on a path that is not there throws the fs's own error, as the real one
 * does, rather than answering an empty string a refusal could mistake for a permission.
 */
export interface CgroupFs {
  readonly readFile: (path: string) => string;
  readonly writeFile: (path: string, text: string) => void;
  readonly mkdir: (path: string) => void;
  readonly rmdir: (path: string) => void;
  /** Whether the path is a directory, or is not there at all; any other answer throws. */
  readonly kind: (path: string) => 'dir' | 'missing';
}

/** {@link CgroupFs} on this host. */
export const systemCgroupFs: CgroupFs = {
  readFile: (path) => readFileSync(path, 'utf8'),
  writeFile: (path, text) => writeFileSync(path, text),
  mkdir: (path) => { mkdirSync(path); },
  rmdir: (path) => { rmdirSync(path); },
  kind: (path) => {
    try {
      return statSync(path).isDirectory() ? 'dir' : 'missing';
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
      throw error;
    }
  },
};

/** The mount path of a cgroup's own `/…` path. */
const mountPath = (cgroup: string): string => (cgroup === '/' ? CGROUP_ROOT : join(CGROUP_ROOT, cgroup));

/** `0::/hab.slice/…/supervisor`'s path, or undefined when this process is not in a cgroup v2 hierarchy. */
export function ownCgroup(fs: Pick<CgroupFs, 'readFile'>): string | undefined {
  let text: string;
  try {
    text = fs.readFile('/proc/self/cgroup');
  }
  catch {
    return undefined;
  }
  for (const line of text.split('\n')) {
    const match = /^0::(\/.+)$/u.exec(line.trim());
    if (match) return match[1];
  }
  return undefined;
}

const words = (text: string): readonly string[] => text.split(/\s+/u).filter((word) => word !== '');

const readOrMissing = (fs: Pick<CgroupFs, 'readFile'>, path: string): string | undefined => {
  try {
    return fs.readFile(path);
  }
  catch {
    return undefined;
  }
};

/** The leaf a service's start belongs in, named so the same row in the same place rejoins it. */
export function cgroupLeafName(service: string, own: string): { readonly name: string } | { readonly refused: string } {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/u.test(service)) {
    return { refused: `cgroup: "${service}" is not a service name a leaf can carry (letters, digits, "_", "." or "-", not leading with a separator)` };
  }
  const digest = createHash('sha256').update(own).digest('hex').slice(0, 8);
  return { name: `${LEAF_PREFIX}${service}-${digest}` };
}

/**
 * The nearest ancestor of `own` that distributes the memory controller, so a child made under it has the files a
 * cap needs. The process's OWN cgroup is never a candidate: a cgroup that distributes memory cannot hold the
 * process that distributes it (cgroup v2's "no internal processes"), so a leaf is always beside the wrapper.
 */
export function findLeafParent(own: string, fs: Pick<CgroupFs, 'readFile'>): { readonly parent: string } | { readonly refused: string } {
  let at = dirname(own);
  for (;;) {
    const dir = mountPath(at);
    const subtree = readOrMissing(fs, join(dir, 'cgroup.subtree_control'));
    const controllers = readOrMissing(fs, join(dir, 'cgroup.controllers'));
    if (subtree !== undefined && controllers !== undefined && words(subtree).includes('memory') && words(controllers).includes('memory')) {
      return { parent: at };
    }
    if (at === '/') break;
    const up = dirname(at);
    if (up === at) break;
    at = up;
  }
  return {
    refused: `cgroup: no ancestor of ${own} distributes the memory controller (no cgroup.subtree_control naming "memory" is readable above it), so this host cannot give the row a kernel memory cap`,
  };
}

/** One cap file, written and read back: the kernel's own answer is what the start goes on. */
const setCap = (fs: CgroupFs, leafDir: string, file: string, value: string, what: string): { readonly refused: string } | undefined => {
  const path = join(leafDir, file);
  try {
    fs.writeFile(path, value);
  }
  catch (error) {
    return { refused: `cgroup: ${what} could not be set: writing "${value}" to ${path} failed (${(error as Error).message}); the program was not started` };
  }
  let read: string;
  try {
    read = fs.readFile(path).trim();
  }
  catch (error) {
    return { refused: `cgroup: ${what} could not be read back after writing "${value}" to ${path} (${(error as Error).message}); the program was not started` };
  }
  if (read !== value) {
    return { refused: `cgroup: ${what} reads "${read}" after writing "${value}" to ${path}; the kernel did not take the cap, so the program was not started` };
  }
  return undefined;
};

/** The program a start ran as: the leaf it is capped by. */
export interface Placement {
  readonly leaf: string;
}

/**
 * Place this process (and therefore everything it starts) in a capped leaf. Order matters: the leaf is made and
 * the cap is set and read back before any process is inside it, so there is no moment where a start runs uncapped.
 * Nothing is undone here: a refusal leaves whatever was made behind for the next start to reuse, and no process
 * has moved.
 */
export function placeService(own: string, service: string, caps: CgroupCaps, pid: number, fs: CgroupFs, options: { readonly move?: boolean } = {}): Placement | { readonly refused: string } {
  if (!Number.isInteger(caps.maxBytes) || caps.maxBytes <= 0) {
    return { refused: `cgroup: ${service} declares a cap of ${String(caps.maxBytes)} bytes, which is not a positive whole number of bytes` };
  }
  if (!Number.isInteger(pid) || pid <= 0) return { refused: `cgroup: ${service} cannot be placed: ${String(pid)} is not a process id` };
  const name = cgroupLeafName(service, own);
  if ('refused' in name) return name;
  const parent = findLeafParent(own, fs);
  if ('refused' in parent) return parent;
  const leaf = join(mountPath(parent.parent), name.name);
  const made = fs.kind(leaf) === 'missing';
  if (made) {
    try {
      fs.mkdir(leaf);
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        return { refused: `cgroup: the leaf for ${service} could not be made at ${leaf} (${(error as Error).message}), so the program was not started` };
      }
    }
  }
  const capFiles: ReadonlyArray<readonly [string, string, string]> = [
    ['memory.max', String(caps.maxBytes), 'the memory cap'],
    ['memory.swap.max', String(caps.swapMaxBytes ?? 0), 'the swap cap'],
    ['memory.oom.group', caps.oomGroup === false ? '0' : '1', 'the group kill'],
  ];
  for (const [file, value, what] of capFiles) {
    const refused = setCap(fs, leaf, file, value, what);
    if (refused) return refused;
  }
  if (options.move === false) return { leaf };
  try {
    fs.writeFile(join(leaf, 'cgroup.procs'), String(pid));
  }
  catch (error) {
    return { refused: `cgroup: ${service} could not be moved into ${leaf} (${(error as Error).message}), so the program was not started` };
  }
  const inside = ownCgroup(fs);
  if (inside !== `${parent.parent === '/' ? '' : parent.parent}/${name.name}`) {
    return { refused: `cgroup: ${service} wrote pid ${String(pid)} into ${join(leaf, 'cgroup.procs')} but this process reads its cgroup as ${inside ?? 'nothing'}, so the cap does not cover it; the program was not started` };
  }
  return { leaf };
}

/**
 * Give the leaf back once the program ended: move this process home first (a cgroup with a process in it cannot be
 * removed), then remove the empty leaf. Best effort by design - a wrapper that has already answered the start must
 * not turn a leftover directory into a second failure - but never silent: a failure is one sentence the caller logs.
 */
export function releaseService(leaf: string, home: string, pid: number, fs: CgroupFs): { readonly refused: string } | undefined {
  try {
    fs.writeFile(join(mountPath(home), 'cgroup.procs'), String(pid));
  }
  catch (error) {
    return { refused: `cgroup: this process could not leave ${leaf} for ${home} (${(error as Error).message}); the empty leaf stays` };
  }
  try {
    fs.rmdir(leaf);
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    return { refused: `cgroup: ${leaf} could not be removed after the program ended (${(error as Error).message}); it stays empty for the next start` };
  }
  return undefined;
}
