import { isAbsolute, normalize, resolve, sep } from 'node:path';
import { realPathOf } from '../access/commandautoapprover.js';
import { localPath } from '../resources/fileuri.js';

/*
 * The folder a session's writes are held to.
 *
 * An agent's `placeSession` may name one folder, `writesOnlyIn`, and every chat
 * of that session may write there and nowhere else, in every permission mode.
 * This is the one reading of it: the host's refusal before a person is asked,
 * the `Start.refusesWrite` hook each backend asks before its own mode, and the
 * check on a host tool's declared path all call it, so a path means the same
 * thing in each of them.
 */

/** Whether the platform's paths are blind to case, as `permissions.ts` reads them. */
const ignoreCase = (): boolean => process.platform === 'win32' || process.platform === 'darwin';

/** Whether a path is the folder or under it. */
const inside = (path: string, folder: string): boolean => {
  const spelled = (one: string): string => (ignoreCase() ? one.toLowerCase() : one);
  const at = spelled(normalize(path));
  const parent = spelled(normalize(folder));
  return at === parent || at.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);
};

/**
 * Whether a write to `path` lands outside `folder`.
 *
 * The path is read as a `file://` URI or a path, a relative one from the
 * folder, with every `..` resolved and every link on the way followed, as
 * `realPathOf` follows one for a file that is not there yet. Both sides are
 * resolved, so a link that leaves the folder is outside it. A path whose real
 * place cannot be read is outside: a check that cannot be made is not one that
 * passed.
 */
export const outsideFolder = (path: string, folder: string): boolean => {
  const root = resolve(localPath(folder));
  const named = localPath(path);
  const at = resolve(isAbsolute(named) ? named : resolve(root, named));
  const real = realPathOf(at);
  if (real === undefined) return true;
  return !inside(real, realPathOf(root) ?? root);
};

/** The sentence an agent is told when a write lands outside its session's folder. */
export const folderRefusal = (path: string, folder: string): string =>
  `This session writes only in ${resolve(localPath(folder))}, and ${localPath(path)} is outside it.`;

/** The refusal of a write to `path` under the limit `folder`, or nothing where the write may go. */
export const refusesWriteIn = (folder: string | undefined, path: string): string | undefined =>
  folder === undefined || !outsideFolder(path, folder) ? undefined : folderRefusal(path, folder);
