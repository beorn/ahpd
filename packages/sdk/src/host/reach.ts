import { AhpErrorCodes } from '@microsoft/agent-host-protocol';
import { normalize, sep } from 'node:path';
import { RpcError } from '../rpc.js';
import { allowed, uriOf } from '../resources/resources.js';
import { pathKey } from './common.js';
import type { Connection, HostOptions } from '../types/host.js';
import type { Principal } from '../types/users.js';
import type { Logger } from '../log.js';
import { accessLine, actorOfConnection } from './accesslines.js';

/**
 * A person's folders, and the parents of them a folder dialog walks through.
 *
 * The store serves whatever path it is handed. Bounding it is the host's
 * question, because only the host holds the connection's principal and the
 * `fileAccess` setting. This file is the whole of that answer, so one command
 * and the next compare a path the same way.
 */

/** A path as the comparisons read it: normalised, with case folded where the filesystem folds it. */
const compared = (path: string): string => pathKey(normalize(path));

/** Whether `path` is `folder` itself or under it. */
const inside = (path: string, folder: string): boolean => {
  const one = compared(path);
  const parent = compared(folder);
  // An empty folder names nothing, and would otherwise hold everything.
  if (parent === '') return false;
  return one === parent || one.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);
};

/**
 * Whether this connection is held to a person's folders.
 *
 * Exactly the four exemptions: a host with no users file trusts every
 * connection, root is the host itself, a plugin's own connection reaches the
 * whole disk, and `fileAccess: full` is the operator turning the question off.
 * `controlled` is the default, so an unset `fileAccess` is bounded.
 */
export const bounded = (
  options: Pick<HostOptions, 'users' | 'fileAccess'>,
  connection: Pick<Connection, 'root' | 'principal'>,
): boolean => options.users !== undefined && options.fileAccess !== 'full'
  && connection.root !== true && connection.principal?.plugin === undefined;

/**
 * Whether `who` reaches `path`.
 *
 * The path is expected to be resolved already, by `allowed` or `writable`:
 * this compares text, and a caller that skipped the filesystem would let a
 * link or a `..` pass as the name it was written as.
 *
 * A principal with no `folders` keeps the host's existing file rules.
 * An explicitly empty list prevents all file access under this check.
 */
export const reaches = (who: Principal | undefined, path: string): boolean => {
  const folders = who?.folders;
  if (folders === undefined) return true;
  return folders.some((folder) => inside(path, folder));
};

/**
 * Whether `folder` is above one of `who`'s folders, with that folder under it.
 *
 * What the window's folder dialog walks: it opens at a folder the person
 * reaches and walks up to `/`, resolving and listing each parent. A parent
 * that answers `false` here is one the person may see nothing of.
 */
export const wayDown = (who: Principal | undefined, folder: string): boolean => {
  const folders = who?.folders;
  if (folders === undefined) return false;
  return folders.some((one) => inside(one, folder) && compared(one) !== compared(folder));
};

/** The refusal for a path outside the folders, as every file command says it. */
export const outsideFolders = (path: string, who: Principal | undefined): RpcError =>
  new RpcError(AhpErrorCodes.PermissionDenied, `${path} is outside the folders of ${who?.id ?? 'this connection'}`);

/**
 * The check one path a client named gets, for the host that bounds it.
 *
 * The path is resolved through links first, so a folder reached by a link is
 * the folder itself and a link out of the folders is refused as what it
 * points at. A host that bounds nothing answers nothing, so a caller can ask
 * without deciding first whether it should.
 *
 * The named paths are the ones a person hands the host outside `resource*`:
 * a session's working folders, a terminal's `cwd`, an attachment, a worktree
 * whose disk usage was asked for.
 */
export const mustReach = (
  options: Pick<HostOptions, 'users' | 'fileAccess'>,
  connection: Pick<Connection, 'root' | 'principal'>,
  log?: Logger,
  /** Extra fields for the refusal's line, such as the tool whose input named the path. */
  said: Readonly<Record<string, string>> = {},
): (path: string) => Promise<void> => async (path) => {
  if (!bounded(options, connection)) return;
  const real = await allowed(uriOf(path));
  if (!reaches(connection.principal, real)) {
    accessLine(log, 'deny', actorOfConnection(connection), { action: 'folder', resource: real, rule: 'folders', reason: 'outside-folders', ...said });
    throw outsideFolders(real, connection.principal);
  }
};
