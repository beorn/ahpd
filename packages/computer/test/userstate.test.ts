import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { devContainer } from '../src/devcontainer.js';
import {
  STATE_PATH,
  USER_STATE_FOLDERS,
  buildLinkCommand,
  devContainerId,
  parseLinkOutput,
  stateMount,
  stateMountTarget,
  stateVolumeLabels,
  stateVolumeName,
} from '../src/userstate.js';
import type { StateLinkProgress } from '../src/userstate.js';
import { closeAll, keepingPort } from './support/closing.js';
import type { ContainerSink, ContainerUserState } from '../../sdk/src/types/containers.js';
import { posix } from '../../../tools/posix.ts';
import { PROCESS_CASE_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';

// Each scripted CLI call is a process of its own: see `PROCESS_CASE_MS`.
vi.setConfig({ testTimeout: PROCESS_CASE_MS });

const CLI = fileURLToPath(new URL('./fixtures/devcontainer.mjs', import.meta.url));
const DOCKER = fileURLToPath(new URL('./fixtures/docker.mjs', import.meta.url));
const HOST = fileURLToPath(new URL('./fixtures/container-host.mjs', import.meta.url));

let root: string;
let state: string;
let dockerState: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ahpd-userstate-'));
  state = join(root, 'cli.json');
  dockerState = join(root, 'docker.json');
});
afterEach(async () => {
  await closeAll();
  clearFolder(root);
});

const LABELS = ['ahpd.computer=1', 'ahpd.devcontainer.folder=/home/me/Box'];

it('names the state volume as the Dev Container id does', () => {
  const name = stateVolumeName(LABELS);
  expect(name).toMatch(/^vscode-state-[0-9a-v]{12}$/);
  expect(name).toBe(`vscode-state-${devContainerId(LABELS).slice(-12)}`);
  // The same labels name the same volume on every connect.
  expect(stateVolumeName([...LABELS].reverse())).toBe(name);
  // Our id labels name no folder, so there is no folder part.
  expect(name).not.toContain('box');
});

it('labels the state volume with the id and each prefixed id label', () => {
  expect(stateVolumeLabels(LABELS)).toEqual([
    `vscode.dev-container-state.id=${devContainerId(LABELS)}`,
    'vscode.dev-container-state.label.ahpd.computer=1',
    'vscode.dev-container-state.label.ahpd.devcontainer.folder=/home/me/Box',
  ]);
  expect(stateVolumeLabels(LABELS, ['ahpd.environment.owner=person:one'])).toContain('ahpd.environment.owner=person:one');
});

it('mounts the state volume at /workspaces unless it may conflict', () => {
  expect(stateMountTarget({})).toBe('/workspaces');
  expect(stateMountTarget({ workspaceMount: 'type=bind,source=/work,target=/workspaces/Box' })).toBe('/workspaces');
  // Exactly /workspaces, Compose, or a mount that may resolve there.
  expect(stateMountTarget({ workspaceMount: 'type=volume,source=ubuntu,target=/workspaces' })).toBe('/.vscode-volume');
  expect(stateMountTarget({ dockerComposeFile: 'compose.yml' })).toBe('/.vscode-volume');
  expect(stateMountTarget({ runArgs: ['--mount', 'type=bind,source=${localWorkspaceFolder},target=/workspaces'] })).toBe('/.vscode-volume');
  // Both targets in play is refused.
  expect(() => stateMountTarget({
    dockerComposeFile: 'compose.yml',
    mounts: [{ type: 'volume', source: 'state', target: '/.vscode-volume' }],
  })).toThrow(/Both \/workspaces and \/\.vscode-volume/);
  expect(stateMount(LABELS, '/workspaces')).toContain(`source=${stateVolumeName(LABELS)},target=/workspaces,external=true`);
});

it('links the nested host and each agent session folder', () => {
  const command = buildLinkCommand({ volumePath: '/workspaces', homeFolder: '/home/me', uid: '1000', gid: '1000' });
  for (const folder of USER_STATE_FOLDERS) {
    expect(command).toContain(`link_state '${folder}'`);
  }
  expect(command).toContain("home='/home/me'");
  expect(command).toContain("owner='1000:1000'");
  expect(command).toContain('keep_existing=');
  expect(() => buildLinkCommand({ volumePath: '/', homeFolder: '/home/me', uid: '1000', gid: '1000' })).toThrow(/Invalid/);
  expect(() => buildLinkCommand({ volumePath: '/workspaces', homeFolder: '/home/me', uid: 'me', gid: '1000' })).toThrow(/Invalid/);
  expect(() => buildLinkCommand({ volumePath: '/workspaces', homeFolder: '/home/me', uid: '1000', gid: '1000', folders: ['../escape'] })).toThrow(/Invalid/);
});

it('reads what the link script did', () => {
  const progress = parseLinkOutput([
    'vscode-state:step:folders',
    'vscode-state:uid:root',
    'vscode-state:capEff:000000000000000f',
    'vscode-state:stateOwner:root',
    'vscode-state:volumeOwner:user',
    'vscode-state:missing:CAP_CHOWN',
    'vscode-state:folder:restored',
    'vscode-state:folder:moved',
    'vscode-state:folder:created',
    'vscode-state:folder:created',
    'vscode-state:folder:existing',
    'vscode-state:skip:file',
    'vscode-state:skip:running',
    'vscode-state:skip:unknown',
  ].join('\n'));
  expect(progress).toEqual({
    step: 'folders',
    homeFound: true,
    scriptUser: 'root',
    capChown: true,
    capDacOverride: true,
    capDacReadSearch: true,
    capFowner: true,
    stateOwner: 'root',
    volumeOwner: 'user',
    missingCapabilities: ['CAP_CHOWN'],
    restoredFolders: 1,
    movedFolders: 1,
    createdFolders: 2,
    existingFolders: 1,
    skippedFolders: 3,
    skipReasons: 'file,running,unknown',
  });
  // Each reason the whole link can stop for is read in VS Code's name.
  for (const outcome of ['missingCapabilities', 'readOnlyRootfs', 'homeInaccessible', 'stateNotRootOwned', 'untrustedState']) {
    expect(parseLinkOutput(`vscode-state:skipped:${outcome}`).skipped).toBe(outcome);
  }
  const noHome = parseLinkOutput('vscode-state:noHome');
  expect(noHome.homeFound).toBe(false);
  expect(noHome.step).toBeUndefined();
  expect(noHome.skipped).toBeUndefined();
});

it.skipIf(!posix)('links a new volume in layout 2, one folder for each container user', () => {
  // The script itself is run: file modes and symbolic links have nothing to run against on Windows.
  const one = linkCase();
  const ran = one.run();
  expect(ran.status).toBe(0);
  expect(ran.progress).toMatchObject({
    homeFound: true,
    scriptUser: 'root',
    capChown: true,
    capDacOverride: true,
    stateOwner: 'root',
    volumeOwner: 'root',
    createdFolders: USER_STATE_FOLDERS.length,
    skippedFolders: 0,
  });
  // The state folder is root's, and other users may only pass through it.
  expect(modeOf(one.state)).toBe(0o711);
  expect(readFileSync(join(one.state, '.layout'), 'utf8')).toBe('2\n');
  // Each user has a folder of their own, root's and closed to other users.
  const userState = join(one.state, USER_UID);
  expect(modeOf(userState)).toBe(0o750);
  expect(one.ownerOf(userState)).toBe(`0:${USER_GID}`);
  // The marker a window leaves beside the state link.
  expect(existsSync(one.connected)).toBe(true);
  expect(readlinkSync(one.linkPath)).toBe(one.state);
  for (const folder of USER_STATE_FOLDERS) {
    expect(one.ownerOf(join(userState, folder))).toBe(`${USER_UID}:${USER_GID}`);
    expect(readlinkSync(join(one.home, folder))).toBe(`${one.linkPath}/${USER_UID}/${folder}`);
  }
});

it.skipIf(!posix)('moves a volume of layout 1 into each user\'s own folder', () => {
  // The script itself is run: file modes and symbolic links have nothing to run against on Windows.
  const one = linkCase();
  mkdirSync(one.state);
  chmodSync(one.state, 0o750);
  one.own(one.state, `0:${USER_GID}`);
  writeFileSync(join(one.state, '.layout'), '1\n');
  for (const folder of USER_STATE_FOLDERS) earlierFolder(one, folder, `the ${folder} of layout 1`);

  const ran = one.run();
  expect(ran.status).toBe(0);
  expect(ran.progress.skippedFolders).toBe(0);
  expect(readFileSync(join(one.state, '.layout'), 'utf8')).toBe('2\n');
  expect(modeOf(one.state)).toBe(0o711);
  const userState = join(one.state, USER_UID);
  for (const folder of USER_STATE_FOLDERS) {
    // Each folder is where the user's folder is, no longer in the state folder itself.
    expect(existsSync(join(one.state, folder))).toBe(false);
    expect(readFileSync(join(userState, folder, 'state.txt'), 'utf8')).toBe(`the ${folder} of layout 1`);
    expect(modeOf(join(userState, folder))).toBe(0o700);
    expect(readlinkSync(join(one.home, folder))).toBe(`${one.linkPath}/${USER_UID}/${folder}`);
  }
  // The folders were already on the volume, so each is restored, not skipped.
  expect(ran.progress.restoredFolders).toBe(USER_STATE_FOLDERS.length);
  expect(ran.progress.existingFolders).toBe(0);
});

it.skipIf(!posix)('keeps a layout 1 folder beside the user\'s own copy of it', () => {
  // The script itself is run: file modes and symbolic links have nothing to run against on Windows.
  const one = linkCase();
  mkdirSync(one.state);
  chmodSync(one.state, 0o750);
  one.own(one.state, `0:${USER_GID}`);
  writeFileSync(join(one.state, '.layout'), '1\n');
  earlierFolder(one, '.claude', 'from layout 1');
  const userState = join(one.state, USER_UID);
  mkdirSync(join(userState, '.claude'), { recursive: true });
  chmodSync(userState, 0o750);
  chmodSync(join(userState, '.claude'), 0o700);
  one.own(userState, `0:${USER_GID}`);
  one.own(join(userState, '.claude'), `${USER_UID}:${USER_GID}`);
  writeFileSync(join(userState, '.claude', 'state.txt'), 'from layout 2');

  const ran = one.run();
  expect(ran.status).toBe(0);
  // The user's own folder stays as it is.
  expect(readFileSync(join(userState, '.claude', 'state.txt'), 'utf8')).toBe('from layout 2');
  // The earlier layout's folder is kept beside it, not moved over it.
  const deferred = readdirSync(userState).filter((entry) => entry.startsWith('.claude.deferred.'));
  expect(deferred).toHaveLength(1);
  expect(readFileSync(join(userState, deferred[0] ?? '', 'state.txt'), 'utf8')).toBe('from layout 1');
  expect(readFileSync(join(one.state, '.layout'), 'utf8')).toBe('2\n');
  expect(readlinkSync(join(one.home, '.claude'))).toBe(`${one.linkPath}/${USER_UID}/.claude`);
  expect(ran.progress.restoredFolders).toBe(1);
  expect(ran.progress.createdFolders).toBe(USER_STATE_FOLDERS.length - 1);
});

it.skipIf(!posix)('keeps a running container\'s folders that its processes may be using', () => {
  // The script itself is run: file modes and symbolic links have nothing to run against on Windows.
  const one = linkCase();
  expect(one.run().status).toBe(0);
  // The container replaced the links with folders its processes are writing.
  for (const folder of USER_STATE_FOLDERS) {
    unlinkSync(join(one.home, folder));
    mkdirSync(join(one.home, folder), { recursive: true });
    writeFileSync(join(one.home, folder, 'written.txt'), 'in the container');
  }

  const ran = one.run({ keepExistingFolders: true });
  expect(ran.status).toBe(0);
  expect(ran.progress.skippedFolders).toBe(USER_STATE_FOLDERS.length);
  expect(ran.progress.skipReasons).toBe('running');
  for (const folder of USER_STATE_FOLDERS) {
    // The folder's files stay where they are, linked on a later connect.
    expect(lstatSync(join(one.home, folder)).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(one.home, folder, 'written.txt'), 'utf8')).toBe('in the container');
    expect(existsSync(join(one.state, USER_UID, `${folder}.deferred`))).toBe(true);
  }
});

/** A folder that is a dev container. */
function workspace(): string {
  const folder = mkdtempSync(join(root, 'work-'));
  mkdirSync(join(folder, '.devcontainer'), { recursive: true });
  writeFileSync(join(folder, '.devcontainer', 'devcontainer.json'), '{ "image": "base" }');
  return folder;
}

const USER_STATE_LINK_OUT = [
  'vscode-state:step:folders',
  ...USER_STATE_FOLDERS.map(() => 'vscode-state:folder:created'),
].join('\n');

const wrote = (extra: Record<string, unknown> = {}): void => {
  writeFileSync(state, JSON.stringify({ calls: [], commands: [], ...extra }));
  writeFileSync(dockerState, JSON.stringify({ machines: [], calls: [], ...extra }));
};
/** Change what the fake CLI answers next, without resetting what it has already done. */
const setLinkOut = (linkOut: string): void => {
  for (const file of [state, dockerState]) {
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>, linkOut }));
  }
};
const read = (): { calls: string[][]; commands: string[] } =>
  JSON.parse(readFileSync(state, 'utf8')) as { calls: string[][]; commands: string[] };
const ran = (): {
  calls: string[][];
  machines: { id?: string; name: string; labels?: Record<string, string>; state?: string }[];
  commands: { id: string; user?: string; workdir?: string; env: Record<string, string>; command: string[] }[];
} => (existsSync(dockerState)
  ? JSON.parse(readFileSync(dockerState, 'utf8'))
  : { calls: [], machines: [], commands: [] }) as never;

function sink(): ContainerSink & { userStates: ContainerUserState[]; closed: (string | undefined)[] } {
  const userStates: ContainerUserState[] = [];
  const closed: (string | undefined)[] = [];
  return {
    userStates,
    closed,
    message: () => { /* the fake host is not under test */ },
    output: () => { /* the CLI's output is not under test */ },
    userState: (notice) => { userStates.push(notice); },
    close: (why) => { closed.push(why); },
  };
}

/**
 * The owners of a state volume, as the script's own user sees them.
 *
 * The script runs as root in the container, and a test cannot chown to root.
 * The fakes below answer `stat` from a file the test seeds, and record what
 * `chown` asked for, while paths and modes are the real ones.
 */
const USER_UID = String(process.getuid?.() ?? 0);
const USER_GID = String(process.getgid?.() ?? 0);

const FAKE_STAT = [
  '#!/usr/bin/env node',
  'const fs = require("node:fs");',
  'const path = require("node:path");',
  'const args = process.argv.slice(2);',
  'if (args[0] !== "-c" || args[1] === undefined) {',
  '  process.stderr.write("stat: only -c FORMAT is supported\\n");',
  '  process.exit(1);',
  '}',
  'const format = args[1];',
  'const owners = JSON.parse(fs.readFileSync(process.env.FAKE_OWNER_MAP, "utf8"));',
  'const volume = process.env.FAKE_VOLUME;',
  'const modeOf = (stat, rootOwned) => {',
  '  const type = stat.isDirectory() ? "d" : stat.isSymbolicLink() ? "l" : "-";',
  '  // The test host may put its temp folders in a group-writable one; a root-owned folder in the container is not.',
  '  const mode = rootOwned ? stat.mode & ~0o022 : stat.mode;',
  '  const bit = (value, letter) => (mode & value) === 0 ? "-" : letter;',
  '  return type + bit(0o400, "r") + bit(0o200, "w") + bit(0o100, "x")',
  '    + bit(0o040, "r") + bit(0o020, "w") + bit(0o010, "x")',
  '    + bit(0o004, "r") + bit(0o002, "w") + bit(0o001, "x");',
  '};',
  'for (const operand of args.slice(2)) {',
  '  const absolute = path.resolve(operand);',
  '  let stat;',
  '  try { stat = fs.lstatSync(absolute); }',
  '  catch {',
  '    process.stderr.write("stat: cannot stat \'" + operand + "\'\\n");',
  '    process.exit(1);',
  '  }',
  '  const owner = owners[absolute] ?? (absolute === volume || absolute.startsWith(volume + path.sep) ? "0:0" : stat.uid + ":" + stat.gid);',
  '  const values = { u: owner.split(":")[0], g: owner.split(":")[1], A: modeOf(stat, owner.split(":")[0] === "0") };',
  '  process.stdout.write(format.replace(/%([ugA%])/g, (all, one) => one === "%" ? "%" : values[one]) + "\\n");',
  '}',
  '',
].join('\n');

const FAKE_CHOWN = [
  '#!/usr/bin/env node',
  'const fs = require("node:fs");',
  'const path = require("node:path");',
  'const args = process.argv.slice(2);',
  'let recursive = false;',
  'const rest = [];',
  'for (const arg of args) {',
  '  if (arg === "-R" || arg === "--recursive") recursive = true;',
  '  else if (arg === "-h" || arg === "--no-dereference") continue;',
  '  else rest.push(arg);',
  '}',
  'const owner = rest[0];',
  'const owners = JSON.parse(fs.readFileSync(process.env.FAKE_OWNER_MAP, "utf8"));',
  'const set = (one) => { owners[path.resolve(one)] = owner; };',
  'const walk = (one) => {',
  '  set(one);',
  '  let entries;',
  '  try { entries = fs.readdirSync(one, { withFileTypes: true }); }',
  '  catch { return; }',
  '  for (const entry of entries) walk(path.join(one, entry.name));',
  '};',
  'for (const one of rest.slice(1)) {',
  '  if (recursive) walk(one); else set(one);',
  '}',
  'fs.writeFileSync(process.env.FAKE_OWNER_MAP, JSON.stringify(owners));',
  '',
].join('\n');

const CONNECTED_PATH = '/.vscode-state-connected';

interface LinkCase {
  volume: string;
  home: string;
  linkPath: string;
  connected: string;
  state: string;
  own(path: string, owner: string): void;
  ownerOf(path: string): string | undefined;
  run(options?: { keepExistingFolders?: boolean }): { status: number | null; stdout: string; stderr: string; progress: StateLinkProgress };
}

/**
 * One state volume, one home folder and the script that links them.
 *
 * Absolute paths the script fixes in the container are moved under the test's
 * temp folder: the two `/proc` files it reads, `/vscode-state` and the
 * connected marker.
 */
function linkCase(): LinkCase {
  const folder = mkdtempSync(join(root, 'link-'));
  const volume = join(folder, 'volume');
  const home = join(folder, 'home');
  const linkPath = join(folder, 'vscode-state');
  const connected = join(folder, 'connected');
  const status = join(folder, 'status');
  const mountinfo = join(folder, 'mountinfo');
  const ownersFile = join(folder, 'owners.json');
  const bin = join(folder, 'bin');
  const state = join(volume, '.vscode-state');
  for (const made of [volume, home, bin]) mkdirSync(made);
  writeFileSync(status, ['Name:\tsh', 'Uid:\t0\t0\t0\t0', 'CapEff:\t00000000000000ff', ''].join('\n'));
  writeFileSync(mountinfo, '1 0 0:1 / / rw,relatime - rootfs rootfs rw\n');
  writeFileSync(join(bin, 'stat'), FAKE_STAT, { mode: 0o755 });
  writeFileSync(join(bin, 'chown'), FAKE_CHOWN, { mode: 0o755 });
  const owners: Record<string, string> = { '/': '0:0', [folder]: '0:0', [volume]: '0:0', [home]: `${USER_UID}:${USER_GID}` };
  for (let at = dirname(folder); at !== '/'; at = dirname(at)) owners[at] = '0:0';
  writeFileSync(ownersFile, JSON.stringify(owners));
  const readOwners = (): Record<string, string> => JSON.parse(readFileSync(ownersFile, 'utf8')) as Record<string, string>;
  return {
    volume,
    home,
    linkPath,
    connected,
    state,
    own(path, owner) {
      writeFileSync(ownersFile, JSON.stringify({ ...readOwners(), [path]: owner }));
    },
    ownerOf(path) {
      const known = readOwners()[path];
      if (known !== undefined) return known;
      return path === volume || path.startsWith(`${volume}/`) ? '0:0' : undefined;
    },
    run(options = {}) {
      const command = buildLinkCommand({
        volumePath: volume,
        homeFolder: home,
        uid: USER_UID,
        gid: USER_GID,
        ...(options.keepExistingFolders === undefined ? {} : { keepExistingFolders: options.keepExistingFolders }),
      })
        .replaceAll('/proc/self/status', status)
        .replaceAll('/proc/self/mountinfo', mountinfo)
        .replaceAll(`'${STATE_PATH}'`, `'${linkPath}'`)
        .replaceAll(`'${CONNECTED_PATH}'`, `'${connected}'`);
      const ran = spawnSync('/bin/sh', ['-c', command], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, FAKE_OWNER_MAP: ownersFile, FAKE_VOLUME: volume },
      });
      return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr, progress: parseLinkOutput(ran.stdout) };
    },
  };
}

/** A folder the earlier layout kept in the state folder itself. */
function earlierFolder(one: LinkCase, folder: string, content: string): string {
  const at = join(one.state, folder);
  mkdirSync(at, { recursive: true });
  writeFileSync(join(at, 'state.txt'), content);
  chmodSync(at, 0o700);
  one.own(at, `${USER_UID}:${USER_GID}`);
  return at;
}

const modeOf = (path: string): number => statSync(path).mode & 0o777;

const launcher = () => {
  const port = devContainer({
    command: process.execPath,
    args: [CLI],
    docker: { command: process.execPath, args: [DOCKER], env: { DOCKER_FAKE_STATE: dockerState } },
    env: { DEVCONTAINER_FAKE_STATE: state, DOCKER_FAKE_STATE: dockerState },
    host: [process.execPath, HOST],
    plugins: ['@ahpd/agent-cofold'],
  });
  keepingPort(port);
  return port;
};

it('reports the four stages, makes the volume and links it', async () => {
  wrote({ linkOut: USER_STATE_LINK_OUT });
  const folder = workspace();
  const where = sink();
  await launcher().connect({ connectionId: 'a', workspaceFolder: folder, name: 'Box', persistUserState: true }, where);

  // The four stages, in VS Code's order.
  expect(where.userStates.map((notice) => [notice.stage, notice.outcome])).toEqual([
    ['mount', 'added'],
    ['up', 'succeeded'],
    ['link', 'linked'],
    ['userCommands', 'succeeded'],
  ]);
  expect(where.userStates[0]).toMatchObject({ target: 'workspaces' });
  expect(where.userStates[2]).toMatchObject({
    target: 'workspaces',
    createdFolders: USER_STATE_FOLDERS.length,
    skippedFolders: 0,
  });

  const name = stateVolumeName([`ahpd.computer=1`, `ahpd.devcontainer.folder=${folder}`]);
  // The volume is made with the state labels.
  const created = ran().calls.find((call) => call[0] === 'volume' && call[1] === 'create');
  expect(created).toEqual(expect.arrayContaining([
    '--label', `vscode.dev-container-state.id=${devContainerId([`ahpd.computer=1`, `ahpd.devcontainer.folder=${folder}`])}`,
    '--label', 'vscode.dev-container-state.label.ahpd.computer=1',
    '--label', `vscode.dev-container-state.label.ahpd.devcontainer.folder=${folder}`,
    name,
  ]));
  // It is mounted at the preferred target, and lifecycle commands wait.
  const up = read().calls.find((call) => call[0] === 'up') ?? [];
  expect(up).toEqual(expect.arrayContaining(['--mount', `type=volume,source=${name},target=/workspaces,external=true`, '--skip-post-create']));
  // The link runs as root, with the home folder the container user has.
  const link = ran().commands.find((one) => one.command.join(' ').includes('vscode-state:'));
  expect(link?.user).toBe('root');
  expect(link?.command.join(' ')).toContain("home='/root'");
  // And the lifecycle commands run afterwards, by container id.
  expect(read().calls).toContainEqual(['run-user-commands', '--log-level', 'debug', '--container-id', 'abc123']);
});

it('sends each skip outcome and the script\'s facts in the notice', async () => {
  wrote({
    linkOut: [
      'vscode-state:step:folders',
      'vscode-state:uid:root',
      'vscode-state:capEff:000000000000000f',
      'vscode-state:stateOwner:root',
      'vscode-state:volumeOwner:user',
      'vscode-state:skipped:missingCapabilities',
    ].join('\n'),
  });
  const folder = workspace();
  const one = launcher();
  const first = sink();
  await one.connect({ connectionId: 'a', workspaceFolder: folder, name: 'Box', persistUserState: true }, first);

  // The notice names the skip and carries what the script read.
  expect(first.userStates.find((notice) => notice.stage === 'link')).toMatchObject({
    outcome: 'skipped',
    reason: 'missingCapabilities',
    target: 'workspaces',
    scriptUser: 'root',
    capChown: true,
    capDacOverride: true,
    capDacReadSearch: true,
    capFowner: true,
    stateOwner: 'root',
    volumeOwner: 'user',
    restoredFolders: 0,
    movedFolders: 0,
    createdFolders: 0,
    existingFolders: 0,
    skippedFolders: 0,
    skipReasons: '',
  });
  // The other outcomes keep their VS Code names.
  const others = ['readOnlyRootfs', 'homeInaccessible', 'stateNotRootOwned', 'untrustedState'];
  for (const [at, outcome] of others.entries()) {
    setLinkOut(`vscode-state:skipped:${outcome}`);
    const where = sink();
    await one.connect({ connectionId: `b${String(at)}`, workspaceFolder: folder, name: 'Box' }, where);
    expect(where.userStates).toContainEqual(expect.objectContaining({ stage: 'link', outcome: 'skipped', reason: outcome }));
  }
});

it('reports moved folders and their counts in the notice', async () => {
  wrote({
    linkOut: [
      'vscode-state:step:folders',
      'vscode-state:folder:moved',
      'vscode-state:folder:moved',
      'vscode-state:folder:existing',
    ].join('\n'),
  });
  const folder = workspace();
  const where = sink();
  await launcher().connect({ connectionId: 'a', workspaceFolder: folder, name: 'Box', persistUserState: true }, where);

  expect(where.userStates.find((notice) => notice.stage === 'link')).toMatchObject({
    outcome: 'linked',
    movedFolders: 2,
    existingFolders: 1,
    createdFolders: 0,
    restoredFolders: 0,
  });
});

it('links a container that already has a state volume with the setting off', async () => {
  wrote({ linkOut: USER_STATE_LINK_OUT });
  const folder = workspace();
  const one = launcher();
  await one.connect({ connectionId: 'a', workspaceFolder: folder, name: 'Box', persistUserState: true }, sink());

  const where = sink();
  await one.connect({ connectionId: 'b', workspaceFolder: folder, name: 'Box' }, where);

  // One stage only: the volume is there and is linked, but no new mount and no
  // lifecycle run are asked for with the setting off.
  expect(where.userStates.map((notice) => [notice.stage, notice.outcome])).toEqual([['link', 'linked']]);
  const up = read().calls.filter((call) => call[0] === 'up').at(-1) ?? [];
  expect(up).not.toContain('--skip-post-create');
  expect(up).not.toContain('--mount');
  expect(ran().calls.filter((call) => call[0] === 'volume' && call[1] === 'create')).toHaveLength(1);
  // A running container keeps the folders its processes may be using.
  const link = ran().commands.filter((one) => one.command.join(' ').includes('vscode-state:')).at(-1);
  expect(link?.command.join(' ')).toContain('keep_existing=1');
});
