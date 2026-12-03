import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { testRunFlags } from './testrun.js';

/**
 * A dev container's user state: the volume it lives on, and the links into it.
 *
 * The state volume is a second volume beside the workspace's, mounted into the
 * container and named so that the Dev Container CLI's own `${devcontainerId}`
 * identifies it. The folders that hold the nested host's state and the agents'
 * sessions are moved onto it, or linked to what is already there, by a script
 * that runs as root before the host inside starts.
 *
 * Every name, label, target and progress token is VS Code's, so a volume made
 * here is the volume a window made for the same container. This is layout 2,
 * where each container user has a state folder of their own under
 * `.vscode-state`, read from VS Code at the commit below.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/devContainerState.ts
 */

/** The label that names the dev container a state volume belongs to. */
export const STATE_VOLUME_ID_LABEL = 'vscode.dev-container-state.id';

/** The prefix of an id label kept on the state volume. */
export const STATE_VOLUME_LABEL_PREFIX = 'vscode.dev-container-state.label.';

/** The stable path in the container that links to the state folder. */
export const STATE_PATH = '/vscode-state';

/** The preferred target of the state volume, which also holds sibling folders. */
export const STATE_WORKSPACES_TARGET = '/workspaces';

/** The target used when a mount at `/workspaces` may conflict. */
export const STATE_FALLBACK_TARGET = '/.vscode-volume';

/** The folder directly under the state volume that holds the linked state. */
const STATE_FOLDER = '.vscode-state';

/** Marks a container that was linked before. */
const STATE_CONNECTED_PATH = '/.vscode-state-connected';

/** The layout version written into the state folder. */
const STATE_LAYOUT_VERSION = '2';

/** How much of the computed dev container id names a state volume. */
const STATE_VOLUME_ID_LENGTH = 12;

/** The longest folder part of a state volume's name. */
const STATE_VOLUME_FOLDER_LENGTH = 32;

/** The pattern a state volume's name matches. */
const STATE_VOLUME_PATTERN = /^vscode-state-(?:[a-z0-9][a-z0-9_.-]*-)?[0-9a-v]{12}$/;

/** Id labels that name a dev container's folder or repository, in order of preference. */
const FOLDER_ID_LABELS = ['vsch.local.repository.folder', 'vsch.local.repository', 'devcontainer.local_folder', 'vsch.local.folder', 'vsch.local.volume'];

/** The progress prefix the link script writes on stdout. */
const LINK_PROGRESS_PREFIX = 'vscode-state:';

/** The steps the link script reports. */
const LINK_STEPS = ['capabilities', 'rootfs', 'volume', 'stateFolder', 'migrate', 'statePath', 'stateLink', 'home', 'mountinfo', 'folders'];

/** The reasons the link script gives for not linking a folder. */
const LINK_SKIP_REASONS = ['parent', 'mounted', 'symlink', 'file', 'state', 'notMoved', 'home', 'homeUntrusted', 'running', 'untrusted'];

/** The outcomes that stop the whole link, rather than one folder. */
const LINK_SKIPPED_OUTCOMES = ['missingCapabilities', 'readOnlyRootfs', 'homeInaccessible', 'stateNotRootOwned', 'untrustedState'] as const;

/** Capabilities root needs to manage another user's folders, by their bit in `CapEff`. */
const LINK_CAPABILITIES = { CAP_CHOWN: 0, CAP_DAC_OVERRIDE: 1, CAP_DAC_READ_SEARCH: 2, CAP_FOWNER: 3 } as const;

/** Who owns a folder the link script reads. */
const STATE_OWNERS = ['root', 'user', 'other'] as const;

/**
 * The home folders a container keeps on its state volume.
 *
 * The nested host's own configuration, and the home folder of each agent this
 * build ships: Claude Code's `.claude`, pi's `.pi`, and cofold's configuration
 * under `.config`.
 */
export const USER_STATE_FOLDERS: readonly string[] = ['.config/ahpd', '.claude', '.pi', '.config/cofold'];

/** One command, as it exited and what it said. */
export interface StateCommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** One program the state volume is made and read through. */
export type StateCommand = (argv: string[]) => Promise<StateCommandResult>;

/** What `docker inspect` reports for one mount. */
export interface ContainerMount {
  readonly Type: string;
  readonly Name?: string;
  readonly Destination: string;
}

/** The definition fields the state mount target is worked out from. */
export interface StateMountConfiguration {
  readonly dockerComposeFile?: unknown;
  readonly workspaceMount?: unknown;
  readonly mounts?: unknown;
  readonly runArgs?: unknown;
}

/** An outcome that stopped the link before any folder was linked. */
export type StateLinkSkippedOutcome = typeof LINK_SKIPPED_OUTCOMES[number];

/** Who owns a folder the link script read. */
export type StateLinkOwner = typeof STATE_OWNERS[number];

/** What the link script reported on stdout. */
export interface StateLinkProgress {
  /** The last step the script started, which is the failed step when it failed. */
  step?: string;
  homeFound: boolean;
  /** Why the script did not link any folder, if it skipped them all. */
  skipped?: StateLinkSkippedOutcome;
  /** The capabilities root needs and lacks, when it skipped linking because of them. */
  missingCapabilities?: readonly string[];
  /** Whether the script ran as root. */
  scriptUser?: 'root' | 'other';
  /** The script's effective capabilities, when it could read them. */
  capChown?: boolean;
  capDacOverride?: boolean;
  capDacReadSearch?: boolean;
  capFowner?: boolean;
  /** Who owns the state folder. */
  stateOwner?: StateLinkOwner;
  /** Who owns the volume's root folder, which can replace the state folder. */
  volumeOwner?: StateLinkOwner;
  /** Folders whose state from an earlier container replaced the container's own folder. */
  restoredFolders: number;
  /** Folders moved from the container to the state volume. */
  movedFolders: number;
  createdFolders: number;
  /** Folders that were already linked. */
  existingFolders: number;
  skippedFolders: number;
  /** The sorted, comma-separated reasons for not persisting folders. */
  skipReasons: string;
}

/** The fields a link report carries. */
export interface StateLinkCounts {
  restoredFolders: number;
  movedFolders: number;
  createdFolders: number;
  existingFolders: number;
  skippedFolders: number;
  skipReasons: string;
  scriptUser?: 'root' | 'other';
  capChown?: boolean;
  capDacOverride?: boolean;
  capDacReadSearch?: boolean;
  capFowner?: boolean;
  stateOwner?: StateLinkOwner;
  volumeOwner?: StateLinkOwner;
}

/** The fields a link report adds to a notice, or nothing when it did not report. */
export const linkCounts = (progress: StateLinkProgress | undefined): Partial<StateLinkCounts> => progress === undefined ? {} : {
  restoredFolders: progress.restoredFolders,
  movedFolders: progress.movedFolders,
  createdFolders: progress.createdFolders,
  existingFolders: progress.existingFolders,
  skippedFolders: progress.skippedFolders,
  skipReasons: progress.skipReasons,
  ...(progress.scriptUser === undefined ? {} : { scriptUser: progress.scriptUser }),
  ...(progress.capChown === undefined ? {} : { capChown: progress.capChown }),
  ...(progress.capDacOverride === undefined ? {} : { capDacOverride: progress.capDacOverride }),
  ...(progress.capDacReadSearch === undefined ? {} : { capDacReadSearch: progress.capDacReadSearch }),
  ...(progress.capFowner === undefined ? {} : { capFowner: progress.capFowner }),
  ...(progress.stateOwner === undefined ? {} : { stateOwner: progress.stateOwner }),
  ...(progress.volumeOwner === undefined ? {} : { volumeOwner: progress.volumeOwner }),
};

/** What the link script is given. */
export interface StateLinkOptions {
  /** Where the state volume is mounted in the container. */
  volumePath: string;
  /** The home folder whose state folders are linked. */
  homeFolder: string;
  uid: string;
  gid: string;
  /** The folders, relative to the home folder, to keep on the volume. */
  folders?: readonly string[];
  /**
   * Whether to keep folders that already exist rather than moving them.
   *
   * Set when the container was running before `up`, because a process may still
   * be using them.
   */
  keepExistingFolders?: boolean;
}

/** One JSON object from a command's output, or nothing. */
const record = (text: string): Record<string, unknown> | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined;
  }
  catch { return undefined; }
};

/** A command that did not exit zero, with what it said. */
const checked = (answer: StateCommandResult, what: string): StateCommandResult => {
  if (answer.code === 0) return answer;
  const said = answer.stderr.trim() || answer.stdout.trim();
  throw new Error(`${what} failed: ${said === '' ? `exit ${String(answer.code)}` : said}`);
};

/** One word for `/bin/sh`, quoted as one. */
const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

/** Whether a path part is one a home folder may be named by. */
const isFolderName = (value: string): boolean => /^[A-Za-z0-9._-]+$/.test(value) && value !== '.' && value !== '..';

/** The labels of an id-label list, as a map. */
const parseIdLabels = (idLabels: readonly string[]): Record<string, string> => {
  const labels: Record<string, string> = {};
  for (const pair of idLabels) {
    const at = pair.indexOf('=');
    if (at !== -1) labels[pair.slice(0, at)] = pair.slice(at + 1);
  }
  return labels;
};

/**
 * The Dev Container CLI's `${devcontainerId}` for a container's id labels.
 *
 * The CLI hashes the labels as a sorted JSON object and writes the number in
 * base 32.
 */
export const devContainerId = (idLabels: readonly string[]): string => {
  const labels = parseIdLabels(idLabels);
  const hash = createHash('sha256').update(JSON.stringify(labels, Object.keys(labels).sort()), 'utf8').digest('hex');
  return BigInt(`0x${hash}`).toString(32).padStart(52, '0');
};

/** The state volume's name for a container's id labels. */
export const stateVolumeName = (idLabels: readonly string[]): string => {
  const labels = parseIdLabels(idLabels);
  const value = FOLDER_ID_LABELS.map((key) => labels[key]).find((one) => one !== undefined && one !== '');
  const baseName = value?.replace(/[\\/]+$/, '').split(/[\\/]/).pop()?.replace(/\.git$/i, '');
  const folder = baseName
    ?.normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, '-')
    .substring(0, STATE_VOLUME_FOLDER_LENGTH)
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
  return `vscode-state-${folder ? `${folder}-` : ''}${devContainerId(idLabels).slice(-STATE_VOLUME_ID_LENGTH)}`;
};

/**
 * The labels a state volume carries.
 *
 * The id label is what identifies the volume's container, and every id label is
 * kept prefixed so a tool that finds containers or repository volumes by them
 * ignores this volume. Additional labels are written as given, for the owner an
 * environment records.
 */
export const stateVolumeLabels = (idLabels: readonly string[], extra: readonly string[] = []): string[] => [
  `${STATE_VOLUME_ID_LABEL}=${devContainerId(idLabels)}`,
  ...idLabels.filter((label) => label.includes('=')).map((label) => `${STATE_VOLUME_LABEL_PREFIX}${label}`),
  ...extra,
];

/** Whether a volume's labels say it is the state volume of this dev container. */
export const isStateVolumeFor = (labels: unknown, idLabels: readonly string[]): boolean =>
  typeof labels === 'object' && labels !== null
  && (labels as Record<string, unknown>)[STATE_VOLUME_ID_LABEL] === devContainerId(idLabels);

/** The `--mount` value for a container's state volume. */
export const stateMount = (idLabels: readonly string[], target: string): string =>
  `type=volume,source=${stateVolumeName(idLabels)},target=${target},external=true`;

/** Make or find a dev container's state volume, with its labels. */
export const ensureStateVolume = async (
  docker: StateCommand,
  idLabels: readonly string[],
  extraLabels: readonly string[] = [],
): Promise<string> => {
  const name = stateVolumeName(idLabels);
  const volumes = checked(await docker(['volume', 'ls', '--format', '{{.Name}}']), 'docker volume ls');
  if (volumes.stdout.split(/\r?\n/).includes(name)) {
    const inspected = checked(await docker(['volume', 'inspect', '--format', '{{json .Labels}}', name]), `docker volume inspect ${name}`);
    if (!isStateVolumeFor(record(inspected.stdout), idLabels)) {
      throw new Error(`Docker volume ${name} is not the state volume of this dev container`);
    }
    return name;
  }
  checked(
    await docker(['volume', 'create', ...stateVolumeLabels(idLabels, extraLabels).flatMap((label) => ['--label', label]), ...testRunFlags(), name]),
    `docker volume create ${name}`,
  );
  return name;
};

/**
 * The target of the state volume.
 *
 * `/workspaces` is preferred, because a volume there also persists sibling
 * folders such as agent worktrees. Compose, a `workspaceMount` that is not a
 * folder under `/workspaces`, or a mount that may resolve to it puts a volume
 * there in conflict, so the fallback is used. Both targets in play is refused.
 */
export const stateMountTarget = (
  configuration: StateMountConfiguration,
  additionalMounts: readonly unknown[] = [],
): string => {
  const usesPath = (value: unknown, path: string): boolean => typeof value === 'string'
    && value.split(/[=:,\s]/).some((part) => part.startsWith('/') && normalizeMountTarget(part) === path);
  const mayUseWorkspaces = (value: unknown): boolean => typeof value === 'string'
    && (value.includes('${') || usesPath(value, STATE_WORKSPACES_TARGET));
  const mountTargets = [
    ...Array.isArray(configuration.mounts) ? configuration.mounts : [],
    ...additionalMounts,
  ].map((mount) => typeof mount === 'string'
    ? getMountTarget(mount) ?? mount
    : typeof mount === 'object' && mount !== null
      ? (mount as { readonly target?: unknown }).target
      : mount);
  const runArgs: readonly unknown[] = Array.isArray(configuration.runArgs) ? configuration.runArgs : [];
  const workspaceMountTarget = typeof configuration.workspaceMount === 'string' ? getMountTarget(configuration.workspaceMount) : undefined;
  if (
    configuration.dockerComposeFile !== undefined
    || (configuration.workspaceMount !== undefined
      && (!workspaceMountTarget
        || !normalizeMountTarget(workspaceMountTarget).startsWith(`${STATE_WORKSPACES_TARGET}/`)
        || workspaceMountTarget.includes('${')))
    || runArgs.some(mayUseWorkspaces)
    || mountTargets.some(mayUseWorkspaces)
  ) {
    if ([workspaceMountTarget, ...runArgs, ...mountTargets].some((value) => usesPath(value, STATE_FALLBACK_TARGET))) {
      throw new Error(`Both ${STATE_WORKSPACES_TARGET} and ${STATE_FALLBACK_TARGET} may already be mounted`);
    }
    return STATE_FALLBACK_TARGET;
  }
  return STATE_WORKSPACES_TARGET;
};

/** The class a state volume's target is reported as. */
export const stateTargetKind = (target: string): 'workspaces' | 'volume' =>
  target === STATE_WORKSPACES_TARGET ? 'workspaces' : 'volume';

/** The target of one mount string, when it names one. */
const getMountTarget = (mount: string): string | undefined => {
  for (const option of mount.split(',')) {
    const at = option.indexOf('=');
    if (at !== -1 && ['target', 'dst', 'destination'].includes(option.substring(0, at).trim())) {
      return option.substring(at + 1).trim();
    }
  }
  return undefined;
};

/** A mount destination normalized as Docker reads it. */
const normalizeMountTarget = (target: string): string => {
  const normalized = posix.normalize(target);
  return normalized.length > 1 ? normalized.replace(/\/+$/, '') : normalized;
};

/** The state volume's mount in a container's mounts, when it has one. */
export const findStateMount = <T extends ContainerMount>(mounts: readonly T[]): T | undefined =>
  mounts.find((mount) => mount.Type === 'volume' && mount.Name !== undefined && mount.Name !== ''
    && STATE_VOLUME_PATTERN.test(mount.Name)
    && [STATE_WORKSPACES_TARGET, STATE_FALLBACK_TARGET].includes(normalizeMountTarget(mount.Destination)));

/** Whether a container state says its processes may be using its folders. */
export const isContainerRunning = (state: string): boolean =>
  ['running', 'paused', 'restarting'].includes(state.trim().toLowerCase());

/** The shell command that reads a container user's ids and home folder. */
export const STATE_USER_SCRIPT = 'id -u; id -g; printf "%s\\n" "$HOME"';

/** Whether a CLI stage's output carries a success result on its last result line. */
export const stageSucceeded = (stdout: string): boolean => {
  for (const line of stdout.trim().split('\n').reverse()) {
    let held: unknown;
    try { held = JSON.parse(line); }
    catch { continue; }
    if (typeof held !== 'object' || held === null || Array.isArray(held)) continue;
    if ((held as Record<string, unknown>).outcome === 'success') return true;
  }
  return false;
};

/**
 * The script that links a container's user state to its state volume.
 *
 * It runs as root before the nested host or any lifecycle command starts. A
 * folder with a mount at, above or inside it is already persisted and is
 * skipped; so is a folder that is a symlink, a file, or one whose parent is
 * not a folder. A folder that exists while the container was already running
 * is kept, because its process may still be using it.
 */
export const buildLinkCommand = (options: StateLinkOptions): string => {
  const { uid, gid } = options;
  const folders = [...new Set(options.folders ?? USER_STATE_FOLDERS)];
  const volumePath = normalizeMountTarget(options.volumePath);
  const homeFolder = normalizeMountTarget(options.homeFolder);
  if (
    !posix.isAbsolute(volumePath)
    || volumePath === '/'
    || !posix.isAbsolute(homeFolder)
    || !/^\d+$/.test(uid)
    || !/^\d+$/.test(gid)
    || folders.length === 0
    || folders.some((folder) => folder.split('/').some((part) => !isFolderName(part)))
  ) {
    throw new Error('Invalid Dev Container state folder or user');
  }
  const withParents = (command: string, folder: string): string => {
    const segments = folder.split('/');
    const parents = segments.slice(1).map((_, at) => segments.slice(0, at + 1).join('/'));
    return `${command} ${[folder, ...parents].map(shellQuote).join(' ')}`;
  };
  const link = (folder: string) => withParents('link_state', folder);
  return [
    'set -eu',
    'umask 022',
    `volume=${shellQuote(volumePath)}`,
    `home=${shellQuote(homeFolder)}`,
    `owner=${shellQuote(`${uid}:${gid}`)}`,
    `user_uid=${shellQuote(uid)}`,
    `state_owner=${shellQuote(`0:${gid}`)}`,
    `keep_existing=${options.keepExistingFolders ? '1' : ''}`,
    `state="$volume/"${shellQuote(STATE_FOLDER)}`,
    `link_path=${shellQuote(STATE_PATH)}`,
    // Progress on stdout for the notice; messages go to stderr.
    `progress() { echo ${shellQuote(LINK_PROGRESS_PREFIX)}"$1"; }`,
    'progress step:capabilities',
    // Root needs capabilities to manage another user's folders, which cap_drop can remove.
    'script_uid=',
    'cap_eff=',
    'if [ -r /proc/self/status ]; then',
    '  while read -r key first second rest; do',
    '    case "$key" in',
    '      Uid:) script_uid=$second ;;',
    '      CapEff:) cap_eff=$first ;;',
    '    esac',
    '  done < /proc/self/status',
    'fi',
    'case "$script_uid" in "") ;; 0) progress uid:root ;; *) progress uid:other ;; esac',
    'case "$cap_eff" in ""|*[!0-9a-fA-F]*) cap_eff= ;; *) progress "capEff:$cap_eff"; cap_low=${cap_eff#"${cap_eff%?}"} ;; esac',
    // True if the capabilities are unknown.
    'has_cap() { [ -z "$cap_eff" ] || [ $((0x$cap_low >> $1 & 1)) = 1 ]; }',
    'missing=',
    'need_cap() {',
    '  if ! has_cap $1; then progress "missing:$2"; missing="$missing $2"; fi',
    '}',
    `case "$owner" in 0:0) ;; *) need_cap ${LINK_CAPABILITIES.CAP_CHOWN} CAP_CHOWN ;; esac`,
    `case "$owner" in 0:*) ;; *) need_cap ${LINK_CAPABILITIES.CAP_DAC_OVERRIDE} CAP_DAC_OVERRIDE ;; esac`,
    'if [ -n "$missing" ]; then progress skipped:missingCapabilities; echo "Not persisting user state: the container lacks$missing" >&2; exit 0; fi',
    'progress step:rootfs',
    // The state link is in the root folder.
    'if [ -r /proc/self/mountinfo ]; then',
    '  root_options=',
    '  while read -r mount_id parent_id device root mount_point mount_options rest; do',
    '    if [ "$mount_point" = / ]; then root_options=$mount_options; fi',
    '  done < /proc/self/mountinfo',
    '  case ",$root_options," in *,ro,*) progress skipped:readOnlyRootfs; echo "Not persisting user state: the root file system is read-only" >&2; exit 0 ;; esac',
    'fi',
    // Marked before anything can skip linking, see the restore below.
    `connected=${shellQuote(STATE_CONNECTED_PATH)}`,
    'connected_before=',
    'if [ -e "$connected" ] || [ -L "$connected" ]; then connected_before=1; else mkdir "$connected" 2>/dev/null || :; fi',
    'progress step:volume',
    'test ! -L "$volume"',
    'test -d "$volume"',
    'volume_real=$(cd -P "$volume" && pwd -P)',
    'progress step:stateFolder',
    'test ! -L "$state"',
    'test -d "$state" || mkdir "$state" || test -d "$state"',
    'cd -P "$state"',
    `state_real="$volume_real/"${shellQuote(STATE_FOLDER)}`,
    'if [ "$(pwd -P)" != "$state_real" ]; then echo "$state is not a folder on the volume" >&2; exit 1; fi',
    'owner_kind() { case "$1" in 0) echo root ;; "$user_uid") echo user ;; *) echo other ;; esac; }',
    'state_uid=$(stat -c %u .)',
    'progress "stateOwner:$(owner_kind "$state_uid")"',
    // The volume's root folder.
    'volume_uid=$(stat -c %u ..)',
    'progress "volumeOwner:$(owner_kind "$volume_uid")"',
    // Links of the earlier layout point to the state folder itself, see `migrate_state`.
    'is_state_link() { [ -L "$1" ] && case "$(readlink "$1")" in "$link_path/$user_uid/$2"|"$link_path/$2") true ;; *) false ;; esac; }',
    // Removes the container user's earlier links to state they cannot trust, so their folders start fresh.
    'unlink_folder() (',
    '  cd -P "$1/$(dirname "$2")" 2>/dev/null || exit 0',
    '  name=${2##*/}',
    '  if [ "$(stat -c %u .)" = "$user_uid" ] && is_state_link "$name" "$2"; then',
    '    rm -f "$name"',
    '    echo "No longer persisting ~/$2" >&2',
    '  fi',
    ')',
    'unlink_state() {',
    `  for rel in ${folders.map(shellQuote).join(' ')}; do unlink_folder "$home" "$rel"; done`,
    '}',
    'user_state="$state/$user_uid"',
    // A folder only root and the container user can change.
    'private_folder() { [ "$(owner_kind "$(stat -c %u "$1")")" != other ] && case "$(stat -c %A "$1")" in d????-??-?*) true ;; *) false ;; esac; }',
    'not_root_owned() {',
    '  progress skipped:stateNotRootOwned',
    '  echo "Not persisting user state: $1 is not owned by root. To keep it, give it and its contents back to root (chown -R root:root) if you trust them, or remove it to start fresh" >&2',
    '  if [ "$user_uid" = 0 ] || [ "$(owner_kind "$volume_uid")" = other ] || ! private_folder . || { { [ -e "./$user_uid" ] || [ -L "./$user_uid" ]; } && ! private_folder "./$user_uid"; }; then unlink_state; fi',
    '  exit 0',
    '}',
    'if [ "$state_uid" != 0 ]; then not_root_owned "$state"; fi',
    'is_other() { [ -L "$1" ] || { [ -e "$1" ] && [ ! -d "$1" ]; }; }',
    'user_state_other() {',
    '  progress skipped:untrustedState; echo "Not persisting user state: $user_state is not a folder" >&2; unlink_state; exit 0',
    '}',
    'check_user_state() {',
    '  if is_other "./$user_uid"; then user_state_other; fi',
    '  if [ -d "./$user_uid" ]; then',
    '    user_state_uid=$(stat -c %u "./$user_uid")',
    '    if [ "$user_state_uid" != 0 ]; then progress "stateOwner:$(owner_kind "$user_state_uid")"; not_root_owned "$user_state"; fi',
    '  fi',
    '}',
    'check_user_state',
    'root_only() { case "$(stat -c %u:%A "$1")" in 0:d????-??-?*) return 0 ;; *) return 1 ;; esac; }',
    // A root user's state must neither come from nor be replaceable by another user.
    'if [ "$user_uid" = 0 ]; then',
    '  if ! root_only . || ! root_only .. || { [ -d ./0 ] && ! root_only ./0; }; then',
    '    progress skipped:untrustedState; echo "Not persisting user state: a user other than root can write to $user_state, $state or $volume" >&2; unlink_state; exit 0',
    '  fi',
    'elif [ "$(owner_kind "$volume_uid")" = other ]; then',
    '  progress skipped:untrustedState; echo "Not persisting user state: another user owns $volume" >&2; unlink_state; exit 0',
    'fi',
    // Only root may change the state folder while moving the earlier layout's folders, see `migrate_state`.
    'chmod go-w .',
    // Serializes links, e.g., from two windows opening the container.
    'locked=',
    'if command -v flock >/dev/null 2>&1; then exec 9<.; flock 9; locked=1; fi',
    'check_user_state',
    'progress step:migrate',
    // The state folder of the user with the given uid and group.
    'user_folder() {',
    '  if is_other "./$1"; then return 1; fi',
    '  if [ ! -d "./$1" ]; then',
    '    mkdir "./$1" || return 1',
    '    if ! chown -h "0:$2" "./$1" || ! chmod 750 "./$1"; then rmdir "./$1"; return 1; fi',
    '  fi',
    '  root_only "./$1"',
    '}',
    // The earlier layout kept all users' folders in the state folder itself.
    'migrate_state() {',
    '  rel=$1',
    '  shift',
    '  for parent in "$@"; do',
    '    if [ -L "./$parent" ] || [ ! -d "./$parent" ]; then return 0; fi',
    '    if ! root_only "./$parent"; then echo "Not moving $state/$rel: a user other than root can change $state/$parent" >&2; return 0; fi',
    '  done',
    '  for entry in "./$rel" "./$rel".deferred.* "./$rel".moving.*; do',
    '    if [ -L "$entry" ] || [ ! -d "$entry" ]; then continue; fi',
    '    entry_uid=$(stat -c %u "$entry")',
    '    if [ "$entry_uid" = 0 ] && ! root_only "$entry"; then echo "Not moving $state/${entry#./}: a user other than root can change it" >&2; continue; fi',
    '    if [ -n "$keep_existing" ] && [ "$entry_uid" != "$user_uid" ]; then',
    '      echo "Not moving $state/${entry#./} while the container is running: another user may be using it" >&2',
    '      chmod go-rwx "$entry" || :',
    '      continue',
    '    fi',
    '    if ! user_folder "$entry_uid" "$(stat -c %g "$entry")"; then echo "Not moving $state/${entry#./}: $state/$entry_uid is not a folder only root can change" >&2; continue; fi',
    '    for parent in "$@"; do',
    '      if is_other "./$entry_uid/$parent" || { [ -d "./$entry_uid/$parent" ] && ! root_only "./$entry_uid/$parent"; }; then continue 2; fi',
    '      test -d "./$entry_uid/$parent" || mkdir "./$entry_uid/$parent"',
    '    done',
    '    to="./$entry_uid/${entry#./}"',
    '    if [ -e "$to" ] || [ -L "$to" ]; then to=$(mktemp -d "./$entry_uid/$rel.deferred.XXXXXX"); rmdir "$to"; fi',
    '    if ! mv "$entry" "$to"; then continue; fi',
    '    if [ "$entry" = "./$rel" ] && [ -f "./$rel.deferred" ] && [ ! -L "./$rel.deferred" ] && [ ! -e "./$entry_uid/$rel.deferred" ] && [ ! -L "./$entry_uid/$rel.deferred" ]; then mv "./$rel.deferred" "./$entry_uid/$rel.deferred"; fi',
    '    echo "Moved $state/${entry#./} to $state/${to#./}" >&2',
    '  done',
    '  if [ ! -e "./$rel" ] && [ ! -L "./$rel" ] && [ -f "./$rel.deferred" ] && [ ! -L "./$rel.deferred" ]; then rm -f "./$rel.deferred"; fi',
    '  parent=$rel',
    '  while [ "${parent%/*}" != "$parent" ]; do parent=${parent%/*}; rmdir "./$parent" 2>/dev/null || break; done',
    '}',
    'state_mounted() {',
    '  test -r /proc/self/mountinfo || return 0',
    '  case "$state_real" in *[[:space:]\\\\]*) return 0 ;; esac',
    '  while read -r mount_id parent_id device root mount_point rest; do',
    '    case "$mount_point" in "$state_real"|"$state_real"/*) return 0 ;; esac',
    '  done < /proc/self/mountinfo',
    '  return 1',
    '}',
    'if state_mounted; then',
    '  echo "Not moving the earlier layout\'s folders: a folder is mounted at or inside $state" >&2',
    'else',
    ...folders.map((folder) => `  ${withParents('migrate_state', folder)}`),
    'fi',
    // Anything other users can access in the state folder, other than users' state folders, symlinks, the layout file and markers.
    'legacy_left() {',
    '  for entry in ./* ./.[!.]* ./..?*; do',
    '    if [ -L "$entry" ] || [ ! -e "$entry" ] || { [ "$entry" = ./.layout ] && [ -f "$entry" ]; } || { [ -f "$entry" ] && [ ! -s "$entry" ]; }; then continue; fi',
    '    case "${entry#./}" in *[!0-9]*) ;; *) if [ -d "$entry" ]; then continue; fi ;; esac',
    '    case "$(stat -c %A "$entry" 2>/dev/null)" in ????------) ;; *) return 0 ;; esac',
    '  done',
    '  return 1',
    '}',
    'if legacy_left; then',
    '  echo "Not letting other users enter $state yet: some of the earlier layout\'s folders are still in it" >&2',
    '  chown -h "$state_owner" .',
    '  chmod 750 .',
    'else',
    '  chown -h 0:0 .',
    '  chmod 711 .',
    'fi',
    `if [ ! -L .layout ] && { [ ! -e .layout ] || [ -f .layout ]; } && [ "$(cat .layout 2>/dev/null)" != ${shellQuote(STATE_LAYOUT_VERSION)} ]; then printf '%s\\n' ${shellQuote(STATE_LAYOUT_VERSION)} > .layout; fi`,
    'test -d "./$user_uid" || mkdir "./$user_uid" || test -d "./$user_uid"',
    'chown -h "$state_owner" "./$user_uid"',
    'chmod 750 "./$user_uid"',
    'cd -P "./$user_uid"',
    'if [ "$(pwd -P)" != "$state_real/$user_uid" ]; then echo "$user_state is not a folder on the volume" >&2; exit 1; fi',
    'progress step:statePath',
    'if [ -e "$link_path" ] && [ ! -L "$link_path" ]; then echo "$link_path exists and is not a symlink" >&2; exit 1; fi',
    'progress step:stateLink',
    'ln -sfnT "$state" "$link_path"',
    'progress step:home',
    'set_home() {',
    '  home_prefix=${1%/}',
    '  home_found=',
    '  home_inaccessible=',
    '  home_untrusted=',
    '  if [ -d "$1" ]; then',
    '    if home_real=$(cd "$1" 2>/dev/null && pwd -P); then',
    '      home_real=${home_real%/}',
    '      home_found=1',
    '      if home_trusted; then home_prefix=$home_real; else home_untrusted=1; fi',
    '    else',
    '      home_inaccessible=1',
    '    fi',
    '  else',
    '    check_home_access "$1"',
    '  fi',
    '}',
    // A home folder another user can replace would make root move and link another user's folders.
    'home_trusted() {',
    '  [ "$(stat -c %u "${home_real:-/}")" = "$user_uid" ] || return 1',
    '  home_parent=$home_real',
    '  while [ -n "$home_parent" ]; do',
    '    home_parent=${home_parent%/*}',
    '    root_only "${home_parent:-/}" || return 1',
    '  done',
    '}',
    // The home folder or a symlink's target may exist below a folder that root cannot enter. Only reads, never writes.
    'check_home_access() {',
    '  home_path=$1',
    '  home_links=0',
    '  while [ $home_links -lt 40 ]; do',
    '    while [ "$home_path" != / ] && [ ! -e "$home_path" ] && [ ! -L "$home_path" ]; do home_path=$(dirname "$home_path"); done',
    '    if [ -e "$home_path" ] || [ ! -L "$home_path" ]; then break; fi',
    '    home_target=$(readlink "$home_path") || return 0',
    '    case "$home_target" in /*) home_path=$home_target ;; *) home_path=$(dirname "$home_path")/$home_target ;; esac',
    '    home_links=$((home_links + 1))',
    '  done',
    '  if [ -d "$home_path" ] && ! (cd "$home_path" 2>/dev/null); then home_inaccessible=1; fi',
    '}',
    'set_home "$home"',
    'if [ -n "$home_inaccessible" ]; then',
    `  if has_cap ${LINK_CAPABILITIES.CAP_DAC_OVERRIDE} || has_cap ${LINK_CAPABILITIES.CAP_DAC_READ_SEARCH}; then`,
    '    progress skipped:homeInaccessible; echo "Not persisting user state: home folder $home is not accessible" >&2',
    '  else',
    '    progress missing:CAP_DAC_OVERRIDE; progress missing:CAP_DAC_READ_SEARCH; progress skipped:missingCapabilities',
    '    echo "Not persisting user state: root cannot enter home folder $home without CAP_DAC_OVERRIDE or CAP_DAC_READ_SEARCH" >&2',
    '  fi',
    '  exit 0',
    'fi',
    'if [ -z "$home_found" ]; then progress noHome; echo "Not persisting user state: home folder $home not found" >&2; exit 0; fi',
    'progress step:mountinfo',
    'test -r /proc/self/mountinfo',
    `mounts=$(cut -d' ' -f5 /proc/self/mountinfo | sed 's/\\\\040/ /g')`,
    'has_mount() {',
    '  while IFS= read -r mount; do',
    '    case "$mount" in',
    '      ""|/) ;;',
    '      "$1"|"$1"/*) return 0 ;;',
    '      *) case "$1" in "$mount"/*) return 0 ;; esac ;;',
    '    esac',
    '  done <<EOF',
    '$mounts',
    'EOF',
    '  return 1',
    '}',
    'skip() { progress "skip:$1"; echo "Not persisting ~/$rel: $2" >&2; }',
    // Copying the user's files with their permissions changes files root does not own. Checked before replacing anything.
    'need_fowner() {',
    '  case "$owner" in 0:*) return 0 ;; esac',
    `  if ! has_cap ${LINK_CAPABILITIES.CAP_FOWNER}; then`,
    '    progress missing:CAP_FOWNER; progress skipped:missingCapabilities',
    '    echo "Not persisting ~/$rel and the remaining folders: the container lacks CAP_FOWNER" >&2; exit 0',
    '  fi',
    '}',
    // Restoring files another user wrote would let them plant hooks that run as this user.
    'untrusted_files() {',
    '  if [ "$user_uid" = 0 ]; then',
    '    set -- "$1" \\( ! -user 0 -o ! -type l \\( -perm -020 -o -perm -002 \\) \\)',
    '  else',
    '    set -- "$1" ! -user 0 ! -user "$user_uid"',
    '  fi',
    '  { find "$@" -print 2>&1 || echo failed; } | { read -r line; }',
    '}',
    'link_state() {',
    '  rel=$1',
    '  shift',
    '  src="$home_prefix/$rel"',
    // Relative to the user's state folder, see above.
    '  dst="./$rel"',
    '  target="$link_path/$user_uid/$rel"',
    '  if [ -z "$home_found" ]; then',
    '    if [ -n "$home_inaccessible" ]; then skip home "home folder $home_prefix is not accessible"; else skip home "home folder $home_prefix not found"; fi',
    '    return 0',
    '  fi',
    '  if [ -n "$home_untrusted" ]; then skip homeUntrusted "home folder $home_prefix is not owned by the container user, or a user other than root can replace it"; return 0; fi',
    '  for parent in "$@"; do',
    '    if is_other "$home_prefix/$parent" || is_other "./$parent"; then skip parent "~/$parent is not a folder"; return 0; fi',
    '    if [ -d "./$parent" ] && ! root_only "./$parent"; then',
    '      if is_state_link "$src" "$rel"; then rm -f "$src"; fi',
    '      skip untrusted "a user other than root can change $user_state/$parent"; return 0',
    '    fi',
    '  done',
    '  if has_mount "$home_real/$rel"; then skip mounted "it is already mounted"; return 0; fi',
    '  earlier_link=',
    '  if [ -L "$src" ]; then',
    '    case "$(readlink "$src")" in',
    '      "$target") ;;',
    '      "$link_path/$rel")',
    '        if [ -e "../$rel" ] || [ -L "../$rel" ]; then',
    '          rm -f "$src"',
    '          skip notMoved "$state/$rel was not moved to $user_state"; return 0',
    '        fi',
    '        earlier_link=1 ;;',
    '      *) skip symlink "it is a symlink"; return 0 ;;',
    '    esac',
    '  elif [ -e "$src" ] && [ ! -d "$src" ]; then',
    '    skip file "it is not a folder"; return 0',
    '  fi',
    '  if is_other "$dst"; then',
    '    if is_state_link "$src" "$rel"; then rm -f "$src"; fi',
    '    skip state "$user_state/$rel is not a folder"; return 0',
    '  fi',
    '  if [ -L "$dst.deferred" ] || { [ -e "$dst.deferred" ] && [ ! -f "$dst.deferred" ]; }; then skip state "$user_state/$rel.deferred is not a file"; return 0; fi',
    // Moving or replacing a folder that is in use would lose the changes made to it meanwhile.
    '  if [ -n "$keep_existing" ] && [ ! -L "$src" ] && [ -d "$src" ]; then',
    '    if [ -d "$dst" ]; then : > "$dst.deferred"; fi',
    '    skip running "it exists and the container was already running"; return 0',
    '  fi',
    '  if [ -d "$dst" ] && { [ -n "$earlier_link" ] || [ ! -L "$src" ] || [ "$(stat -c %u:%g "$dst")" != "$owner" ]; } && untrusted_files "$dst"; then',
    '    if [ -L "$src" ]; then rm -f "$src"; fi',
    '    : > "$dst.deferred"',
    '    skip untrusted "a user other than root or the container user owns or can change files in $user_state/$rel"; return 0',
    '  fi',
    '  for parent in "$@"; do',
    '    if [ ! -d "$home_prefix/$parent" ]; then',
    '      mkdir "$home_prefix/$parent" || test -d "$home_prefix/$parent"',
    '      chown -h "$owner" "$home_prefix/$parent"',
    '    fi',
    '    test -d "./$parent" || mkdir "./$parent" || test -d "./$parent"',
    '  done',
    '  result=existing',
    '  if [ ! -L "$src" ]; then',
    '    if [ -d "$dst" ]; then',
    '      result=restored',
    '      if [ -d "$src" ]; then',
    '        if [ -n "$connected_before" ] || [ -e "$dst.deferred" ]; then',
    '          need_fowner',
    '          copy=$(mktemp -d "$dst.deferred.XXXXXX")',
    '          cp -a "$src/." "$copy"',
    '          echo "Keeping the previous ~/$rel in $user_state/${copy#./}" >&2',
    '        fi',
    '        rm -rf "$src"',
    '      fi',
    '    elif [ -d "$src" ]; then',
    '      result=moved',
    '      need_fowner',
    '      if [ -n "$locked" ]; then rm -rf "$dst".moving.*; else rm -rf "$dst.moving.$$"; fi',
    '      cp -a "$src" "$dst.moving.$$"',
    '      mv "$dst.moving.$$" "$dst"',
    '      rm -rf "$src"',
    '    else',
    '      result=created',
    '    fi',
    '    rm -f "$dst.deferred"',
    '  fi',
    '  test -d "$dst" || mkdir "$dst" || test -d "$dst"',
    // The folder itself first, unlike GNU `chown -R`, so an interrupted change still shows in its owner.
    '  if [ "$(stat -c %u:%g "$dst")" != "$owner" ]; then chown -h "$owner" "$dst"; chown -R "$owner" "$dst"; fi',
    '  if [ -n "$earlier_link" ]; then rm -f "$src"; fi',
    '  if [ ! -L "$src" ]; then',
    '    ln -sT "$target" "$src" || test "$(readlink "$src")" = "$target"',
    '    echo "Persisting ~/$rel in $user_state/$rel" >&2',
    '  fi',
    '  progress "folder:$result"',
    '}',
    'progress step:folders',
    ...folders.map(link),
  ].join('\n');
};

/** What the link script reported on stdout. */
export const parseLinkOutput = (stdout: string): StateLinkProgress => {
  let step: string | undefined;
  let homeFound = true;
  let skipped: StateLinkSkippedOutcome | undefined;
  const missingCapabilities: string[] = [];
  let scriptUser: 'root' | 'other' | undefined;
  let capabilities: number | undefined;
  let stateOwner: StateLinkOwner | undefined;
  let volumeOwner: StateLinkOwner | undefined;
  const folders: Record<'restored' | 'moved' | 'created' | 'existing', number> = { restored: 0, moved: 0, created: 0, existing: 0 };
  let skippedFolders = 0;
  const skipReasons = new Set<string>();
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith(LINK_PROGRESS_PREFIX)) continue;
    const [kind, value = ''] = line.substring(LINK_PROGRESS_PREFIX.length).split(':');
    if (kind === 'step' && LINK_STEPS.includes(value)) {
      step = value;
    }
    else if (kind === 'noHome') {
      homeFound = false;
    }
    else if (kind === 'skip') {
      skippedFolders++;
      skipReasons.add(LINK_SKIP_REASONS.includes(value) ? value : 'unknown');
    }
    else if (kind === 'folder' && Object.prototype.hasOwnProperty.call(folders, value)) {
      folders[value as keyof typeof folders] += 1;
    }
    else if (kind === 'skipped') {
      skipped = LINK_SKIPPED_OUTCOMES.find((outcome) => outcome === value);
    }
    else if (kind === 'missing' && Object.prototype.hasOwnProperty.call(LINK_CAPABILITIES, value)) {
      missingCapabilities.push(value);
    }
    else if (kind === 'uid' && (value === 'root' || value === 'other')) {
      scriptUser = value;
    }
    else if (kind === 'capEff' && /^[0-9a-f]+$/i.test(value)) {
      // The capabilities used are in the last digit.
      capabilities = parseInt(value.slice(-1), 16);
    }
    else if (kind === 'stateOwner') {
      stateOwner = STATE_OWNERS.find((owner) => owner === value);
    }
    else if (kind === 'volumeOwner') {
      volumeOwner = STATE_OWNERS.find((owner) => owner === value);
    }
  }
  const hasCapability = (bit: number): boolean => capabilities !== undefined && (capabilities >> bit & 1) === 1;
  return {
    ...(step === undefined ? {} : { step }),
    homeFound,
    ...(skipped === undefined ? {} : { skipped }),
    ...(missingCapabilities.length === 0 ? {} : { missingCapabilities }),
    ...(scriptUser === undefined ? {} : { scriptUser }),
    ...(capabilities === undefined ? {} : {
      capChown: hasCapability(LINK_CAPABILITIES.CAP_CHOWN),
      capDacOverride: hasCapability(LINK_CAPABILITIES.CAP_DAC_OVERRIDE),
      capDacReadSearch: hasCapability(LINK_CAPABILITIES.CAP_DAC_READ_SEARCH),
      capFowner: hasCapability(LINK_CAPABILITIES.CAP_FOWNER),
    }),
    ...(stateOwner === undefined ? {} : { stateOwner }),
    ...(volumeOwner === undefined ? {} : { volumeOwner }),
    restoredFolders: folders.restored,
    movedFolders: folders.moved,
    createdFolders: folders.created,
    existingFolders: folders.existing,
    skippedFolders,
    skipReasons: [...skipReasons].sort().join(','),
  };
};
