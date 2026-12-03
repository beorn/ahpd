import { isAbsolute } from 'node:path';
import { localPath } from '../resources/fileuri.js';
import { bounded, mustReach } from './reach.js';
import type { BoundTool } from '../types/agent.js';
import type { Connection, HostOptions } from '../types/host.js';
import type { Logger } from '../log.js';
import { accessLine, actorOfConnection } from './accesslines.js';

/**
 * The inputs of a host tool call that name a place on this machine.
 *
 * Tools can declare path inputs in `paths` or `resourceInputs`. Both folder
 * scope and resource rules check every declared input.
 */

export const declaredToolPaths = ({ paths, resourceInputs }: Pick<BoundTool, 'paths' | 'resourceInputs'>): readonly string[] | undefined =>
  paths === undefined && resourceInputs === undefined ? undefined : Object.freeze([...new Set([...(paths ?? []), ...(resourceInputs ?? [])])]);

/** A scheme of two letters or more; one letter is a Windows drive. */
const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]+:/;

/** One input's value at a name, reading into objects at each dot: `scope.folder`. */
export const valueAt = (input: Record<string, unknown>, name: string): unknown => {
  let at: unknown = input;
  for (const key of name.split('.')) {
    if (typeof at !== 'object' || at === null || Array.isArray(at)) return undefined;
    if (!Object.hasOwn(at, key)) return undefined;
    at = (at as Record<string, unknown>)[key];
  }
  return at;
};

/**
 * The paths a call names, each with the input it came from.
 *
 * An input that is absent, not a string or empty is skipped, as is a URI of
 * another scheme than `file:`, since it names no local path. A `file:` URI is
 * read as the path it names.
 */
export const pathsOfCall = (names: readonly string[] | undefined, input: Record<string, unknown>): { name: string; path: string }[] =>
  (names ?? []).flatMap((name) => {
    const value = valueAt(input, name);
    if (typeof value !== 'string' || value === '') return [];
    if (value.startsWith('file:')) {
      const path = localPath(value);
      return path === '' ? [] : [{ name, path }];
    }
    return SCHEME.test(value) ? [] : [{ name, path: value }];
  });

/**
 * Hold one call to the folders of the person it acts for.
 *
 * Nothing is asked of a caller the host does not bound. For one it does, a
 * relative path is refused by the name of its input, since no folder holds it
 * until a working directory is guessed at, and an absolute one must be a
 * place the person reaches.
 */
export const holdCallToFolders = async (
  options: Pick<HostOptions, 'users' | 'fileAccess'>,
  who: Pick<Connection, 'root' | 'principal'>,
  tool: string,
  names: readonly string[] | undefined,
  input: Record<string, unknown>,
  log?: Logger,
  namesFolders?: readonly string[],
): Promise<void> => {
  if (names === undefined || !bounded(options, who)) return;
  const reach = mustReach(options, who, log, { tool });
  for (const { name, path } of pathsOfCall(names, input)) {
    // A name the tool resolves itself, such as a project name: the tool holds the folder it resolves.
    if (!isAbsolute(path) && namesFolders?.includes(name) === true) continue;
    if (!isAbsolute(path)) {
      accessLine(log, 'deny', actorOfConnection(who), { action: 'folder', tool, input: name, rule: 'folders', reason: 'relative-path' });
      throw new Error(`Invalid ${tool} input: ${name} must be an absolute path or a file URI.`);
    }
    await reach(path);
  }
};
