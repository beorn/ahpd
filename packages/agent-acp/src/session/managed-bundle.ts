import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, normalize, relative, sep } from 'node:path';

const PLUGINS = 'lib/ahpd-trial';
const CODEX_ADAPTER = `${PLUGINS}/node_modules/.bin/codex-acp`;
const PREPARED_ADAPTER = 'node_modules/@agentclientprotocol/codex-acp/dist/index.js';
const STORE_NAME = /^[0-9abcdfghijklmnpqrsvwxyz]{32}-(ahpd-trial|hh-ahpd-trial-node-modules)-(\d+\.\d+\.\d+(?:-[a-z0-9.]+)?-source\.[0-9a-f]{8})$/u;

interface BundlePath {
  root: string;
  role: 'ahpd-trial' | 'hh-ahpd-trial-node-modules';
  build: string;
  relativePath: string;
}

function bundlePath(path: string, store: string): BundlePath | undefined {
  if (!isAbsolute(path) || normalize(path) !== path) return undefined;
  const [name, ...tail] = relative(store, path).split(sep);
  if (name === undefined || tail.length === 0) return undefined;
  const match = STORE_NAME.exec(name);
  if (!match) return undefined;
  const [, role, build] = match;
  if ((role !== 'ahpd-trial' && role !== 'hh-ahpd-trial-node-modules') || build === undefined) return undefined;
  return { root: join(store, name), role, build, relativePath: tail.join(sep) };
}

function canonicalBundlePath(path: string, store: string): BundlePath | undefined {
  try {
    const target = realpathSync(path);
    const bundle = bundlePath(target, store);
    return bundle !== undefined && statSync(target).isFile() ? bundle : undefined;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    throw error;
  }
}

/** The wrapper's adapter links to a separate Nix output containing its dependencies. */
function preparedBundle(bundle: BundlePath, store: string): BundlePath | undefined {
  const prepared = canonicalBundlePath(join(bundle.root, CODEX_ADAPTER), store);
  return prepared?.role === 'hh-ahpd-trial-node-modules' && prepared.build === bundle.build
    && prepared.relativePath === PREPARED_ADAPTER ? prepared : undefined;
}

interface Launch { readonly command: string; readonly args?: readonly string[] | undefined }

/** Resolve only exact paths inside earlier trial outputs, using the daemon's installed plugin root. */
export function resolveManagedBundleSpawn(
  held: Launch,
  pluginRoot: string | undefined,
  replaced: (before: string, after: string) => void,
  store = '/nix/store',
): Launch {
  const current = pluginRoot === undefined ? undefined : bundlePath(pluginRoot, store);
  if (current?.role !== 'ahpd-trial' || current.relativePath !== PLUGINS) return held;

  let changed = false;
  const currentPrepared = preparedBundle(current, store);
  const resolve = (path: string): string => {
    const previous = bundlePath(path, store);
    if (previous === undefined) return path;
    const target = previous.role === 'ahpd-trial' ? current : currentPrepared;
    if (target === undefined || previous.root === target.root) return path;

    const next = join(target.root, previous.relativePath);
    const before = canonicalBundlePath(path, store);
    const after = canonicalBundlePath(next, store);
    if (before === undefined || after === undefined || before.role !== after.role
      || before.relativePath !== after.relativePath) return path;

    const previousCanonical = before.role === previous.role ? previous : preparedBundle(previous, store);
    const currentCanonical = after.role === current.role ? current : currentPrepared;
    if (before.root !== previousCanonical?.root || after.root !== currentCanonical?.root) return path;
    changed = true;
    replaced(path, next);
    return next;
  };

  const command = resolve(held.command);
  const args = held.args?.map(resolve);
  return changed ? { command, ...(args === undefined ? {} : { args }) } : held;
}
