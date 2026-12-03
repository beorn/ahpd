import { realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import type { ResourceSelector } from '../types/users.js';

export type { ResourceSelector };

/**
 * A role's resource selector: the half of a grant that says what it applies to.
 *
 * A grant names an action (`file:get`) and nothing else, so every grant is
 * host-wide and `file:get` is the whole disk. A selector is written beside a
 * role's grants in the existing users file (#39713, ADR-0037), so there is no
 * new store and no new format: `folder:/hh/var/@dev8` covers what resolves under
 * that folder, and `file:/etc/hosts` covers exactly that file.
 *
 * Containment is by realpath, never by string prefix. A selector is resolved
 * once when the users file is read, and a rule whose folder does not resolve
 * refuses the start. A target is compared after `realpath` too, so a `..` or a
 * symlink that leaves a granted folder is refused by name instead of matching a
 * prefix it never really sits under.
 */
export type ResourceSelectorRead =
  | { readonly ok: true; readonly selector: ResourceSelector; readonly ask: boolean }
  | { readonly ok: false; readonly problem: string };

export type Resolved<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly problem: string };

const SELECTOR = /^(ask:)?(folder|file):(.+)$/u;

/**
 * Read one selector as the users file spells it: `<folder|file>:<absolute path>`,
 * or `ask:` before either to say an action under it must be asked about
 * (#39713). `ask` is the one bit this reader adds: it still allows, and it says
 * a person answers rather than the policy.
 *
 * Nothing is resolved here: this says the line is a selector and which kind of
 * thing it names, and `resolveSelector` is what asks the disk. Split so a
 * writer can be told the spelling is wrong without the file needing a folder
 * that exists yet, and so a test can name a selector without a disk.
 */
export const parseResourceSelector = (text: unknown): ResourceSelectorRead => {
  if (typeof text !== 'string') {
    return { ok: false, problem: `a resource selector is a string like folder:/abs/path, not ${typeof text}` };
  }
  const match = SELECTOR.exec(text);
  if (match === null) {
    return {
      ok: false,
      problem: `${JSON.stringify(text)} is not a resource selector; write folder:<absolute path>, file:<absolute path>, or ask: before either`,
    };
  }
  const kind = match[2] as 'folder' | 'file';
  const path = match[3] as string;
  if (!isAbsolute(path)) {
    return {
      ok: false,
      problem: `${JSON.stringify(text)} names a relative path; a selector is resolved, so write the absolute path`,
    };
  }
  if (path.split(sep).includes('..')) {
    return {
      ok: false,
      problem: `${JSON.stringify(text)} carries ..; a selector is the resolved path, so write what it resolves to`,
    };
  }
  return { ok: true, selector: { kind, realpath: resolve(path) }, ask: match[1] !== undefined };
};

/**
 * The selector with its path resolved, or why the rule cannot stand.
 *
 * A rule that names a folder nobody can resolve is an error rather than a rule
 * that matches nothing: an operator who mistyped a path would otherwise have a
 * folder that silently covers no file, and the next complaint would be that the
 * rules do nothing. A `folder:` that resolves to a file, or a `file:` that
 * resolves to a folder, is refused for the same reason - the kind is what the
 * operator meant to name.
 */
export const resolveSelector = (selector: ResourceSelector): Resolved<ResourceSelector> => {
  let realpath: string;
  let isDirectory: boolean;
  try {
    realpath = realpathSync(selector.realpath);
    isDirectory = statSync(realpath).isDirectory();
  }
  catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return { ok: false, problem: `${selector.kind}:${selector.realpath} does not resolve (${why}); a rule names a folder or file that exists` };
  }
  if (selector.kind === 'folder' && !isDirectory) {
    return { ok: false, problem: `folder:${selector.realpath} is a file; write file:${selector.realpath} to name it` };
  }
  if (selector.kind === 'file' && isDirectory) {
    return { ok: false, problem: `file:${selector.realpath} is a folder; write folder:${selector.realpath} to cover what is under it` };
  }
  return { ok: true, value: { kind: selector.kind, realpath } };
};

/** The path a `file:` URI names, decoded, or why this is not one. */
export const pathOfFileUri = (uri: string): Resolved<string> => {
  if (!uri.startsWith('file:')) {
    return { ok: false, problem: `${JSON.stringify(uri)} is not a file URI` };
  }
  const rest = uri.slice('file:'.length);
  // `file:///a/b` and `file:/a/b` both name `/a/b`; a host part is not ours to guess at.
  const slashed = rest.startsWith('//') ? rest.slice(2) : rest;
  const at = slashed.indexOf('/');
  if (at === -1) {
    return { ok: false, problem: `${JSON.stringify(uri)} names no path` };
  }
  let path: string;
  try {
    path = decodeURIComponent(slashed.slice(at));
  }
  catch {
    return { ok: false, problem: `${JSON.stringify(uri)} is not a percent-encoded path this host can read` };
  }
  if (!isAbsolute(path)) {
    return { ok: false, problem: `${JSON.stringify(uri)} does not name an absolute path` };
  }
  return { ok: true, value: path };
};

/**
 * The resolved path a request would touch, existing or not.
 *
 * A read names something that is there. A write, a `mkdir` and a `move`'s
 * destination need not be, so the deepest existing ancestor is resolved and the
 * rest is appended: a `..` that climbs out of a granted folder, or a symlink
 * that points outside it, is resolved by the disk here and compared there, and
 * a path whose ancestor cannot be resolved at all is refused rather than
 * guessed at.
 */
export const resolveTarget = (path: string): Resolved<string> => {
  const absolute = resolve(path);
  const missing: string[] = [];
  let at = absolute;
  for (;;) {
    try {
      const existing = realpathSync(at);
      return { ok: true, value: missing.length === 0 ? existing : resolve(existing, ...missing) };
    }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // Only "it is not there" may climb. A dangling symlink mid-path is a rule
      // question, and a permission error is not a path that does not exist.
      if (code !== 'ENOENT') {
        const why = error instanceof Error ? error.message : String(error);
        return { ok: false, problem: `${at} does not resolve (${why})` };
      }
      const parent = dirname(at);
      if (parent === at) {
        return { ok: false, problem: `${absolute} has no resolvable ancestor` };
      }
      missing.unshift(at.slice(parent === sep ? parent.length : parent.length + 1));
      at = parent;
    }
  }
};

/** Whether one selector covers a target that has already been resolved. */
export const selectorCovers = (selector: ResourceSelector, targetRealpath: string): boolean => {
  if (selector.kind === 'file') return targetRealpath === selector.realpath;
  if (targetRealpath === selector.realpath) return true;
  const prefix = selector.realpath === sep ? sep : `${selector.realpath}${sep}`;
  return targetRealpath.startsWith(prefix);
};

/** Which selector covers a resolved target, when one does. */
export const coveringSelector = (
  selectors: readonly ResourceSelector[] | undefined,
  targetRealpath: string,
): ResourceSelector | undefined => selectors?.find((selector) => selectorCovers(selector, targetRealpath));

/** Whether a configured ask rule covers a path, including a file still to be created. */
export const asksFor = (rules: readonly string[] | undefined, path: string): boolean => {
  if (rules === undefined || rules.length === 0) return false;
  const target = resolveTarget(path);
  if (!target.ok) return false;
  return rules.some((one) => {
    const parsed = parseResourceSelector(one);
    if (!parsed.ok) return false;
    const rule = resolveTarget(parsed.selector.realpath);
    return rule.ok && selectorCovers({ ...parsed.selector, realpath: rule.value }, target.value);
  });
};

/** Whether any of a role's selectors covers a resolved target; no selectors covers nothing. */
export const coversRealpath = (
  selectors: readonly ResourceSelector[] | undefined,
  targetRealpath: string,
): boolean => coveringSelector(selectors, targetRealpath) !== undefined;

/** How a rule is written in a refusal: the same words the users file holds. */
export const selectorText = (selector: ResourceSelector): string => `${selector.kind}:${selector.realpath}`;
