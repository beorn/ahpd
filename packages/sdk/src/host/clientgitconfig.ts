import { constants } from 'node:fs';
import { access, appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { ClientGitConfig } from './forwarding.js';

/**
 * The Git configuration a client offers, written where the host's processes
 * look for it.
 *
 * This is a port of VS Code's `clientGitConfig.ts`. The host copies the
 * client's global configuration only where it has none of its own, or only
 * sections tools add, like Dev Containers does. It writes the client's
 * identity where it has none, and it removes the helper settings that name a
 * program this host cannot run.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/clientGitConfig.ts
 *
 * The client decides what it sends, and a host with any session sandboxed asks
 * for the identity alone.
 */

const WINDOWS = process.platform === 'win32';

/** Where the host's Git looks for its configuration, and how to run commands there. */
export interface IClientGitConfigTarget {
  /** The home folder of the host's processes. */
  readonly home: string;
  /** Where Git reads its XDG configuration, below `git/config`. */
  readonly xdgConfigHome: string;
  /** The environment whose `PATH` commands run from. */
  readonly environment: NodeJS.ProcessEnv;
  /** Runs a command in the home folder, without a shell; `undefined` when it is not installed. */
  run(command: string, args: readonly string[]): Promise<{ readonly stdout: string; readonly code: number } | undefined>;
}

/** What {@link applyClientGitConfig} did. */
export interface IClientGitConfigResult {
  /**
   * `copied`: the client's `.gitconfig`, possibly with its XDG configuration;
   * `xdgOnly`: only its XDG configuration; `ownConfig`: the host's own was
   * kept; `none`: the client has none; `notOffered`: the client does not
   * supply it.
   */
  readonly config: 'copied' | 'xdgOnly' | 'ownConfig' | 'none' | 'notOffered' | 'noGit';
  /** `set`: the client's user name or email was set; `existing`: Git's own was kept; `none`: the client has none; `failed`: Git could not set it. */
  readonly identity: 'set' | 'existing' | 'none' | 'noGit' | 'failed';
}

/** The line that marks a configuration this host copied, so it is never taken for the person's own. */
const COPIED_MARKER = '# Copied from the client by ahpd.';

/**
 * Like Dev Containers, a copy goes only into a configuration with sections
 * tools add, e.g., Git LFS or `safe.directory`, and into one with only an
 * identity. A configuration already copied is not copied again.
 */
export function canCopyGitConfig(existing: string | undefined): boolean {
  return existing === undefined || !existing.includes(COPIED_MARKER)
    && existing.split(/\r?\n/).map((line) => line.trimStart()).filter((line) => line.startsWith('['))
      .every((line) => /^\[(filter|safe|user)([ \t]+|\])/.test(line));
}

/** `true` when `path` is a file. */
const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

/** Writes `content` to `path` unless a file is already there. */
const writeNewFile = async (path: string, content: Uint8Array): Promise<boolean> => {
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(path, content, { flag: 'wx' });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  }
};

/** A Git setting's value, empty when it is not set. */
const getGitConfig = async (target: IClientGitConfigTarget, args: readonly string[]): Promise<string> => {
  const result = await target.run('git', ['config', ...args]);
  return result?.code === 0 ? result.stdout.replace(/\r?\n$/, '') : '';
};

/**
 * The program a configured command runs: its first word, which quotes or
 * backslash-escaped whitespace can extend, as the shell Git runs it reads it.
 */
export function getCommandName(command: string): string {
  let name = '';
  let quote: string | undefined;
  const value = command.trim();
  for (let i = 0; i < value.length; i++) {
    const char = value[i] ?? '';
    if (quote) {
      if (char === quote) quote = undefined;
      else name += char;
    } else if (char === '"' || char === '\'') {
      quote = char;
    } else if (char === '\\' && /\s/.test(value[i + 1] ?? '')) {
      name += value[++i] ?? '';
    } else if (/\s/.test(char)) {
      break;
    } else {
      name += char;
    }
  }
  return name;
}

/** Whether `command`, a name on `PATH` or in `extraFolders`, or a path, names an executable. */
const hasCommand = async (target: IClientGitConfigTarget, command: string, extraFolders: readonly string[] = []): Promise<boolean> => {
  if (!command) return false;
  const variable = (name: string): string | undefined =>
    target.environment[Object.keys(target.environment).find((key) => key.toUpperCase() === name) ?? name];
  const extensions = WINDOWS ? ['', ...(variable('PATHEXT') || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)] : [''];
  const candidates = /[\\/]/.test(command)
    ? [resolve(target.home, command)]
    : [...extraFolders, ...(variable('PATH') ?? '').split(delimiter).filter(Boolean)].map((folder) => join(folder, command));
  for (const candidate of candidates) {
    for (const extension of extensions) {
      try {
        const path = `${candidate}${extension}`;
        if ((await stat(path)).isFile()) {
          if (!WINDOWS) await access(path, constants.X_OK);
          return true;
        }
      } catch {
        // Not this one.
      }
    }
  }
  return false;
};

/** Settings that run a program, which cannot work without it. */
const PROGRAM_KEYS = ['core.editor', 'core.sshCommand', 'gpg.program', 'gpg.openpgp.program', 'gpg.x509.program', 'gpg.ssh.program'];

/** Removes settings of the copied files that cannot work here, e.g., ones running programs only the client has. */
const removeUnavailableGitConfig = async (target: IClientGitConfigTarget, files: readonly string[], log: (message: string) => void): Promise<void> => {
  const execPath = (await target.run('git', ['--exec-path']))?.stdout.trim();
  const isHelperAvailable = (helper: string): Promise<boolean> => {
    const command = getCommandName(helper.startsWith('!') ? helper.substring(1) : isAbsolute(helper) || helper.startsWith('/') ? helper : `git-credential-${helper}`);
    // Shell functions cannot be checked.
    return /[({]/.test(command) ? Promise.resolve(true) : hasCommand(target, command, execPath ? [execPath] : []);
  };
  for (const file of files) {
    const config = (...args: string[]): Promise<string> => getGitConfig(target, ['--file', file, ...args]);
    const unset = (...args: string[]): Promise<unknown> => target.run('git', ['config', '--file', file, ...args]);
    for (const key of PROGRAM_KEYS) {
      const value = await config('--get', key);
      if (value && !await hasCommand(target, getCommandName(value))) {
        await unset('--unset', key);
        log(`Git: Removing Git config key: ${key} = ${value}`);
      }
    }
    // Except Git for Windows, Git is built for a single TLS backend and fails when another one is configured.
    if (!WINDOWS && await config('--get', 'http.sslBackend')) {
      await unset('--unset', 'http.sslBackend');
      log('Git: Removing Git config key: http.sslBackend');
    }
    // Helpers of the client, e.g., a keychain, fail here. An empty value resets
    // the helpers, so a URL's helpers are removed together with its reset.
    const helperKeys = new Set((await config('--name-only', '--get-regexp', '^credential\\..*helper$')).split(/\r?\n/).filter(Boolean));
    for (const key of helperKeys) {
      const helpers = (await config('--get-all', key)).split(/\r?\n/).filter(Boolean);
      if (helpers.length && !(await Promise.all(helpers.map(isHelperAvailable))).some((available) => available)) {
        await unset('--unset-all', key);
        log(`Git: Removing Git config key: ${key}`);
      }
    }
  }
};

/**
 * Copies the client's Git configuration where the host has none of its own,
 * like Dev Containers, removes settings that cannot work here, and sets the
 * client's identity where the host has none or the copy lacks the client
 * folder's. Asks the client only when there is something to do.
 * @param offersConfig Whether the client supplies its configuration, e.g., not to a sandboxed session.
 */
export async function applyClientGitConfig(
  target: IClientGitConfigTarget,
  offersConfig: boolean,
  requestGitConfig: () => Promise<ClientGitConfig>,
  log: (message: string) => void,
): Promise<IClientGitConfigResult> {
  if (!await target.run('git', ['--version'])) {
    log('Git: Not installed, not configuring it.');
    return { config: 'noGit', identity: 'noGit' };
  }
  const getValue = (key: string): Promise<string> => getGitConfig(target, ['--get', key]);
  const configPath = join(target.home, '.gitconfig');
  const xdgConfigPath = join(target.xdgConfigHome, 'git', 'config');
  const existing = await readFile(configPath, 'utf8').catch(() => undefined);
  const copyConfig = offersConfig && canCopyGitConfig(existing);
  const copyXdgConfig = offersConfig && !await exists(xdgConfigPath);
  if (!copyConfig && !copyXdgConfig && await getValue('user.name') && await getValue('user.email')) {
    return { config: offersConfig ? 'ownConfig' : 'notOffered', identity: 'existing' };
  }

  const gitConfig = await requestGitConfig();
  const global = gitConfig.gitGlobalConfig;
  const copiedFiles: string[] = [];
  if (copyConfig && global?.config) {
    const content = Buffer.concat([Buffer.from(`${COPIED_MARKER}\n`), Buffer.from(global.config, 'base64')]);
    if (existing === undefined) {
      if (await writeNewFile(configPath, content)) copiedFiles.push(configPath);
    } else {
      // A file that does not end with a newline would join its last line with the first one written.
      await appendFile(configPath, existing && !existing.endsWith('\n') ? Buffer.concat([Buffer.from('\n'), content]) : content);
      copiedFiles.push(configPath);
    }
  }
  if (copyXdgConfig && global?.xdgConfig && await writeNewFile(xdgConfigPath, Buffer.from(global.xdgConfig, 'base64'))) {
    copiedFiles.push(xdgConfigPath);
  }
  const copied = copiedFiles.length > 0;
  if (copied) {
    log('Git: Copied the client\'s Git configuration.');
    // Only the copied files, as `--global` writes only to one of them.
    await removeUnavailableGitConfig(target, copiedFiles, log);
    for (const file of global?.files ?? []) {
      const path = getHomeRelativePath(target.home, file.path);
      if (path === undefined) continue;
      const absolute = join(target.home, path);
      await writeNewFile(absolute, Buffer.from(file.content, 'base64'));
      await target.run('git', ['config', '--global', file.key, absolute]);
    }
  }

  let identity: 'set' | 'failed' | undefined;
  for (const [key, value] of [['user.name', gitConfig.user.name], ['user.email', gitConfig.user.email]] as const) {
    const current = value && await getValue(key);
    // A copied configuration lacks the client folder's conditional includes,
    // e.g., for a work email, and may add a second value to an earlier
    // identity, which replacing all leaves as one.
    if (value && (!current || copied)) {
      if ((await target.run('git', ['config', '--global', '--replace-all', key, value]))?.code !== 0) {
        identity = 'failed';
      } else {
        identity ??= 'set';
        if (current !== value) log(`Git: Set ${key} to the client's.`);
      }
    }
  }
  return {
    config: !offersConfig ? 'notOffered'
      : copiedFiles.includes(configPath) ? 'copied'
        : copied ? 'xdgOnly'
          : (copyConfig || copyXdgConfig) && !global?.config && !global?.xdgConfig ? 'none'
            : 'ownConfig',
    identity: identity ?? (gitConfig.user.name || gitConfig.user.email ? 'existing' : 'none'),
  };
}

/** A path relative to `home` for `path`, or `undefined` when it is outside of `home`. */
function getHomeRelativePath(home: string, path: string): string | undefined {
  const relativePath = relative(home, resolve(home, /^~[/\\]/.test(path) ? join(home, path.substring(2)) : path));
  return relativePath && !relativePath.startsWith('..') && !isAbsolute(relativePath) ? relativePath : undefined;
}
