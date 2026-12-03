import { constants, realpathSync, statSync, watch as watchPath } from 'node:fs';
import { cp, lstat, open, mkdir as makeDir, readdir, readFile, realpath, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { uriOf } from './fileuri.js';
import { INVALID_PARAMS, RpcError } from '../rpc.js';
import type { Entry, Metadata, Read, ReadRange, ResourceChange, ResourceStore, WatchOptions, Watcher, Write } from '../types/resources.js';

/**
 * A host's filesystem, optionally restricted to a deployment's declared roots.
 * The host also checks the connection's grants and folders before delegation.
 *
 * `node:fs/promises` and `node:path` are used here because all three
 * supported runtimes provide them.
 */

/** `-32008`, which the protocol has for a resource that is not there. */
const NOT_FOUND = -32008;
/** `-32009`, for one this client may not see. */
const REFUSED = -32009;
/** `-32010`, for a `createOnly` write onto something already there. */
const ALREADY = -32010;
/** `-32011`, for a write whose `ifMatch` no longer matches. */
const CONFLICT = -32011;

/** `file:///a/b` and `/a/b` both mean the same path here. */
export const pathOf = (uri: string): string => {
  if (!uri.startsWith('file:')) return uri;
  if (!uri.startsWith('file:/')) throw new RpcError(REFUSED, `${uri} is not an absolute path`);
  /*
   * A URI naming another machine is refused on every system. Node refuses one
   * on Linux, and on Windows reads `file://server/share` as a network path - a
   * read that makes this host connect to whatever server a client named, and
   * sign in to it as the person running the daemon.
   */
  let url: URL;
  try { url = new URL(uri); }
  catch { throw new RpcError(INVALID_PARAMS, `${uri} is not a local file URI`); }
  if (url.host !== '' && url.host !== 'localhost') throw new RpcError(INVALID_PARAMS, `${uri} is not a local file URI`);
  // A path with no drive, on Windows, by POSIX rules: Node's Windows reader
  // refuses `file:///etc/x` as not absolute, which is a path on this drive.
  const driveless = process.platform === 'win32' && !/^\/[A-Za-z]:/.test(url.pathname);
  try { return fileURLToPath(uri, driveless ? { windows: false } : undefined); }
  catch { throw new RpcError(INVALID_PARAMS, `${uri} is not a local file URI`); }
};

/**
 * A path, back as the URI a client sends and receives.
 *
 * The host's one writer, named here as well because this store and its callers
 * already read it from here.
 */
export { uriOf };

/**
 * Why this store cannot answer for a URI, in the terms of what it is.
 *
 * This one serves a filesystem, so a URI of any other scheme is told as one
 * another store was meant to answer, which is what it is, and a `file:` URI
 * it cannot read as a path is told as that.
 */
const why = (uri: string): string => notServedWords(uri) ?? `${uri} is not an absolute path`;

/**
 * The sentence a URI another scheme was meant to serve gets, or nothing for a
 * file URI.
 *
 * Exported because the routing step above this store answers the same case and
 * the two must say the same thing.
 */
export const notServedWords = (uri: string): string | undefined => {
  const scheme = /^([a-zA-Z][\w+.-]*):/.exec(uri)?.[1];
  return scheme !== undefined && scheme !== 'file'
    ? `${uri} is not this host's to read: nothing here serves ${scheme}:`
    : undefined;
};

/**
 * The refusal for a URI no store serves: NotFound, the code the reference
 * host answers a resource it has no provider operation for with, which its
 * client's filesystem reads as a missing file.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostResourceProviders.ts#L88-L95
 */
export const notServed = (uri: string): RpcError =>
  new RpcError(NOT_FOUND, notServedWords(uri) ?? `${uri} is not served here`);

/**
 * The path a URI names, as the filesystem knows it.
 *
 * Resolved through symlinks where it exists, so what is opened is what a
 * directory listing showed rather than the text that was sent; a path that
 * does not exist yet is taken as written, since there is nothing to resolve
 * and it is what will be created.
 */
export async function allowed(uri: string): Promise<string> {
  const asked = pathOf(uri);
  if (!isAbsolute(asked)) {
    throw new RpcError(REFUSED, why(uri));
  }
  try {
    return await realpath(asked);
  }
  catch { return asked; }
}

/**
 * The path to write.
 *
 * The *parent* is resolved rather than the path itself, because the thing
 * being written may not be there yet. A directory that is not there yet is
 * walked up until one is, because `mkdir -p` may be creating several at
 * once, and the path is rebuilt from the resolved ancestor down.
 */
export async function writable(uri: string): Promise<string> {
  const asked = pathOf(uri);
  if (!isAbsolute(asked)) throw new RpcError(REFUSED, why(uri));
  /** The nearest ancestor that exists, and how far up it was. */
  let up = dirname(asked);
  const climbed: string[] = [];
  for (;;) {
    const real = await realpath(up).catch(() => undefined);
    if (real !== undefined) {
      return join(real, ...climbed.reverse(), asked.slice(asked.lastIndexOf(sep) + 1));
    }
    const next = dirname(up);
    // `/` resolving to nothing means the filesystem is gone.
    if (next === up) throw new RpcError(NOT_FOUND, `Nothing to write ${asked} under.`);
    climbed.push(up.slice(up.lastIndexOf(sep) + 1));
    up = next;
  }
}

type PathMode = 'target' | 'write' | 'entry';
type FilePath = (uri: string, operation: string, mode?: PathMode) => Promise<string>;

const unrestrictedPath: FilePath = async (uri, _operation, mode) => {
  if (mode === 'write') return writable(uri);
  const target = await allowed(uri);
  return mode === 'entry' ? pathOf(uri) : target;
};

export class FileRootError extends RpcError {
  readonly reason: string;

  constructor(operation: string, reason: string) {
    super(REFUSED, `@gate/ahpd-file-root: ${operation}: ${reason}`);
    this.reason = reason;
  }
}

/** Resolve a missing path from its nearest existing ancestor without accepting dangling links. */
async function realOrMissing(path: string, operation: string): Promise<string> {
  try { return await realpath(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new FileRootError(operation, 'Cannot resolve the file target.');
    }
  }
  try {
    await lstat(path);
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new FileRootError(operation, 'Cannot resolve the file entry.');
    }
    const parent = dirname(path);
    if (parent !== path) return join(await realOrMissing(parent, operation), basename(path));
  }
  throw new FileRootError(operation, 'Cannot resolve the file target.');
}

function restrictedPath(roots: readonly string[]): FilePath {
  const canonical = roots.map((root) => {
    try {
      const path = realpathSync(root);
      if (statSync(path).isDirectory()) return path;
    }
    catch { /* name the configured directory without filesystem error details */ }
    throw new FileRootError('startup', `Cannot resolve declared directory ${JSON.stringify(root)}.`);
  });
  const check = (path: string, operation: string): string => {
    if (canonical.some((root) => {
      const child = relative(root, path);
      return child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child);
    })) return path;
    throw new FileRootError(operation, 'The file target is outside the declared folders.');
  };
  return async (uri, operation, mode = 'target') => {
    if (canonical.length === 0) throw new FileRootError(operation, 'No file folders are declared.');
    const asked = pathOf(uri);
    if (!isAbsolute(asked) || (process.platform === 'win32' && asked.startsWith('\\\\'))) {
      throw new FileRootError(operation, 'The file target must be a local absolute path.');
    }
    const target = check(await realOrMissing(asked, operation), operation);
    if (mode === 'target' || dirname(asked) === asked) return target;
    // Mutations and no-follow metadata act on the final directory entry.
    // Check that entry as well as what it resolves to before returning it.
    const parent = await realOrMissing(dirname(asked), operation);
    return check(join(parent, basename(asked)), operation);
  };
}

/** The validator `resourceWrite`'s `ifMatch` compares against. */
const tagOf = (size: number, mtimeMs: number): string => `W/"${size.toString(16)}-${Math.trunc(mtimeMs).toString(16)}"`;

// A compare-and-write has no filesystem primitive on the platforms this host
// supports.  Keep requests from this host in order for each opened path, so a
// second `ifMatch` sees the first request's completed write.
const writes = new Map<string, Promise<void>>();

/** One directory's entries, names only. */
export async function list(uri: string, filePath = unrestrictedPath, operation = 'list'): Promise<Entry[]> {
  const path = await filePath(uri, operation);
  const found = await readdir(path, { withFileTypes: true }).catch(() => {
    throw new RpcError(NOT_FOUND, `No directory at ${uri}`);
  });
  return found
    .map((entry) => ({ name: entry.name, type: entry.isDirectory() ? 'directory' as const : 'file' as const }))
    // Directories first, then by name: a listing sorted by the order the
    // filesystem happens to return is a listing nobody can scan.
    .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'directory' ? -1 : 1));
}

/**
 * What a path is, without opening it.
 *
 * `followSymlinks` decides which of the two questions is being asked - what
 * the link points at, or what the link is - and they have different answers
 * for size and type.
 */
export async function resolve(uri: string, followSymlinks = true, filePath = unrestrictedPath): Promise<Metadata> {
  const asked = await filePath(uri, 'resolve', followSymlinks ? 'target' : 'entry');
  // `stat` describes the destination.  A caller that explicitly declined to
  // follow links asked about the directory entry itself, for which `lstat` is
  // the corresponding operation.
  const found = await (followSymlinks ? stat : lstat)(asked, { bigint: false }).catch(() => {
    throw new RpcError(NOT_FOUND, `Nothing at ${uri}`);
  });
  return {
    uri: uriOf(asked),
    type: found.isDirectory() ? 'directory' : found.isSymbolicLink() ? 'symlink' : 'file',
    ...(found.isDirectory() ? {} : { size: found.size }),
    mtime: found.mtime.toISOString(),
    ctime: found.birthtime.toISOString(),
    // Only for a file. A directory has no bytes to have been changed under
    // somebody, which is the only thing this is compared for.
    ...(found.isDirectory() ? {} : { etag: tagOf(found.size, found.mtimeMs) }),
  };
}

/**
 * Whether bytes are text: valid UTF-8 with no zero byte.
 *
 * Judged by the content, not the name, because the name is not reliable in
 * either direction: `LICENSE`, `Makefile` and `deno.lock` are text with no
 * extension a list would know, and a zero byte is what almost every binary
 * format carries and no text file does.
 */
function textual(bytes: Buffer): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/**
 * One file's bytes, as text where that is meaningful.
 *
 * The encoding is *reported* rather than assumed by the caller: a client that
 * asked for utf-8 and got a PNG would render the replacement character four
 * hundred thousand times, so anything not recognisably textual comes back
 * base64 whatever was asked for - which the protocol allows for exactly this.
 */
export async function read(uri: string, wanted?: string, filePath = unrestrictedPath, noFollow = false): Promise<Read> {
  const path = await filePath(uri, 'read', noFollow ? 'entry' : 'target');
  const flags = noFollow || filePath !== unrestrictedPath ? constants.O_RDONLY | constants.O_NOFOLLOW : 'r';
  const bytes = await readFile(path, { flag: flags })
    .catch((error: NodeJS.ErrnoException) => {
      if (noFollow && error.code === 'ELOOP') throw new RpcError(REFUSED, `${uri} is a symbolic link`);
      throw new RpcError(NOT_FOUND, `No file at ${uri}`);
    });
  if (wanted === 'base64' || !textual(bytes)) {
    return { data: bytes.toString('base64'), encoding: 'base64' };
  }
  return { data: bytes.toString('utf8'), encoding: 'utf-8', contentType: 'text/plain' };
}

/**
 * Where `bytes` stops being whole UTF-8: the end of its last complete
 * character, so a ranged text read never ends inside one.
 */
function wholeUtf8(bytes: Buffer): Buffer {
  for (let back = 1; back <= Math.min(4, bytes.length); back++) {
    const lead = bytes[bytes.length - back] as number;
    if ((lead & 0xc0) === 0x80) continue;
    const need = lead < 0x80 ? 1 : lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
    return need > back ? bytes.subarray(0, bytes.length - back) : bytes;
  }
  return bytes;
}

/**
 * A byte range of one file, and the file's size, as AHP 1.1.0's ranged
 * `resourceRead` asks it.
 *
 * Read through a handle, so a range of a large file reads only that range. A
 * text answer ends before a character the range would cut; one that starts
 * inside a character is not text, and comes back base64, as any read that is
 * not UTF-8 does.
 * https://github.com/microsoft/agent-host-protocol/blob/v1.1.0/types/common/commands.ts#L866-L920
 */
export async function readRange(uri: string, wanted: string | undefined, range: ReadRange, filePath = unrestrictedPath, noFollow = false): Promise<Read> {
  const path = await filePath(uri, 'readRange', noFollow ? 'entry' : 'target');
  const flags = noFollow || filePath !== unrestrictedPath ? constants.O_RDONLY | constants.O_NOFOLLOW : 'r';
  const handle = await open(path, flags).catch((error: NodeJS.ErrnoException) => {
    if (noFollow && error.code === 'ELOOP') throw new RpcError(REFUSED, `${uri} is a symbolic link`);
    throw new RpcError(NOT_FOUND, `No file at ${uri}`);
  });
  try {
    const { size } = await handle.stat();
    const position = Math.min(range.position ?? 0, size);
    const length = Math.min(range.length ?? size - position, size - position);
    const bytes = Buffer.alloc(length);
    const { bytesRead } = length === 0 ? { bytesRead: 0 } : await handle.read(bytes, 0, length, position);
    const got = bytes.subarray(0, bytesRead);
    if (wanted === 'base64') return { data: got.toString('base64'), encoding: 'base64', size };
    const text = wholeUtf8(got);
    if (!textual(text)) return { data: got.toString('base64'), encoding: 'base64', size };
    return { data: text.toString('utf8'), encoding: 'utf-8', contentType: 'text/plain', size };
  } finally {
    await handle.close();
  }
}

/**
 * Paths under `base` that start with what was typed.
 *
 * The typed text is a path fragment, so its last segment is the prefix and
 * everything before it is the directory to look in - which is what makes
 * `@src/ho` complete to `@src/host.ts` rather than looking for a file called
 * `src/ho`.
 */
export async function complete(typed: string, base: string, limit = 50, filePath = unrestrictedPath): Promise<string[]> {
  const cut = typed.lastIndexOf('/');
  const inside = cut === -1 ? '' : typed.slice(0, cut + 1);
  const prefix = cut === -1 ? typed : typed.slice(cut + 1);
  const where = join(base, inside);
  const found = await list(uriOf(where), filePath, 'complete').catch((error: unknown) => {
    if (error instanceof FileRootError) throw error;
    return [] as Entry[];
  });
  return found
    .filter((entry) => entry.name.toLowerCase().startsWith(prefix.toLowerCase()))
    // A directory keeps its slash, so the next keystroke goes into it rather
    // than starting again.
    .map((entry) => `${inside}${entry.name}${entry.type === 'directory' ? '/' : ''}`)
    .slice(0, limit);
}

/**
 * Write, create or splice one file.
 *
 * The three modes differ in where `position` is rooted, which the protocol is
 * explicit about and which is easy to get subtly wrong: `truncate` and
 * `insert` count from the start of the file and `append` counts *backwards
 * from EOF*, so `append` with `position: 0` is a POSIX append and with
 * `position: 5` splices five bytes before the end.
 *
 * Everything is done on a buffer and written once. A file is not a stream
 * here - the protocol has no chunked write - so reading it, splicing, and
 * putting it back is both the simplest form and the only one that can honour
 * `insert` at all.
 */
export async function write(uri: string, content: Write, filePath = unrestrictedPath): Promise<void> {
  /*
   * `ahpc` carries a second copy of everything below, in its `publish.ts`.
   *
   * `resourceWrite` is symmetrical - a host asks a client for one exactly as a
   * client asks a host - so both ends need the same flags, the same order of
   * preconditions and the same append and insert arithmetic. The client does
   * not depend on this package and is not going to, so the copy is deliberate.
   * What is not deliberate is fixing one and not the other: everything here
   * was wrong in both at once, and was corrected in both at once.
   */
  const path = await filePath(uri, 'write', 'write');
  const before = writes.get(path) ?? Promise.resolve();
  const operation = before.catch(() => {}).then(() => writeAt(path, uri, content));
  writes.set(path, operation);
  try { await operation; }
  finally {
    if (writes.get(path) === operation) writes.delete(path);
  }
}

async function writeAt(path: string, uri: string, content: Write): Promise<void> {
  const incoming = Buffer.from(content.data, content.encoding === 'base64' ? 'base64' : 'utf8');
  const mode = content.mode ?? 'truncate';
  const at = content.position ?? 0;

  // Keep the opened file through the read and write. A final link swapped in
  // after the checks must never redirect either operation outside the root.
  // `O_EXCL` makes createOnly an operation the filesystem decides, rather than
  // a check that can become stale before open.
  let flags = (mode === 'truncate' && at === 0 ? constants.O_WRONLY : constants.O_RDWR) | constants.O_NOFOLLOW;
  if (content.ifMatch === undefined) flags |= constants.O_CREAT;
  if (content.createOnly === true && content.ifMatch === undefined) flags |= constants.O_EXCL;
  const file = await open(path, flags).catch((error: NodeJS.ErrnoException) => {
    if (content.createOnly === true && error.code === 'EEXIST') {
      throw new RpcError(ALREADY, `${uri} already exists`);
    }
    if (content.ifMatch !== undefined && error.code === 'ENOENT') {
      throw new RpcError(CONFLICT, `${uri} has changed since ${content.ifMatch}`);
    }
    if (error.code === 'ENOENT')
      throw new RpcError(NOT_FOUND, `No directory at ${uriOf(dirname(path))} to write ${uri} into`);
    /*
     * The two refusals the flags above produce, said in the host's own words.
     *
     * `O_NOFOLLOW` answers a final symbolic link with `ELOOP`, and opening a
     * directory for writing answers `EISDIR`. Both are this host declining,
     * not the filesystem failing, so neither should reach a client as an
     * errno: the client asked to write something that cannot be written, and
     * the reason is the useful part.
     */
    if (error.code === 'ELOOP') throw new RpcError(REFUSED, `${uri} is a symbolic link`);
    if (error.code === 'EISDIR') throw new RpcError(REFUSED, `${uri} is a directory`);
    throw new RpcError(REFUSED, `Could not write ${uri}: ${error.message}`);
  });
  try {
    // `O_EXCL` above is the successful createOnly case. The only createOnly
    // request that reaches here without it also supplied ifMatch, so it opened
    // an existing file and cannot be a create.
    if (content.createOnly === true && content.ifMatch !== undefined) {
      throw new RpcError(ALREADY, `${uri} already exists`);
    }
    if (content.ifMatch !== undefined) {
      // Off the open descriptor, so what is compared is the file about to be
      // written rather than whatever the name pointed at a moment ago.
      const found = await file.stat();
      if (tagOf(found.size, found.mtimeMs) !== content.ifMatch) {
        throw new RpcError(CONFLICT, `${uri} has changed since ${content.ifMatch}`);
      }
    }
    // Only read the existing bytes where a mode actually keeps some. A truncate
    // from zero - the ordinary save - reads nothing.
    const held = mode === 'truncate' && at === 0
      ? Buffer.alloc(0)
      : await file.readFile();

    let out: Buffer;
    if (mode === 'append') {
      // Backwards from EOF, and clamped: a position past the start of the file
      // is a client asking to insert before the beginning.
      const cut = Math.max(0, held.length - Math.max(0, at));
      out = Buffer.concat([held.subarray(0, cut), incoming, held.subarray(cut)]);
    }
    else if (mode === 'insert') {
      const cut = Math.min(Math.max(0, at), held.length);
      out = Buffer.concat([held.subarray(0, cut), incoming, held.subarray(cut)]);
    }
    else {
      // Truncate: everything from `position` on is replaced, so what survives is
      // the head. A short file padded out to `position` would be inventing
      // bytes, so the head is however much of it there is.
      const cut = Math.min(Math.max(0, at), held.length);
      out = Buffer.concat([held.subarray(0, cut), incoming]);
    }
    let offset = 0;
    while (offset < out.length) {
      const { bytesWritten } = await file.write(out, offset, out.length - offset, offset);
      if (bytesWritten === 0) throw new RpcError(REFUSED, `Could not finish writing ${uri}`);
      offset += bytesWritten;
    }
    await file.truncate(out.length);
  } catch (error) {
    if (error instanceof RpcError) throw error;
    throw new RpcError(REFUSED, `Could not write ${uri}: ${String(error)}`);
  } finally { await file.close(); }
}

/**
 * Delete one: the protocol's `resourceDelete`.
 *
 * A directory needs `recursive`, and a directory without it is refused rather
 * than emptied: the protocol has the flag so that deleting a tree is
 * something a client asked for in as many words.
 */
export async function erase(uri: string, recursive = false, filePath = unrestrictedPath): Promise<void> {
  const path = await filePath(uri, 'delete', 'write');
  const found = await stat(path).catch(() => {
    throw new RpcError(NOT_FOUND, `Nothing at ${uri}`);
  });
  if (found.isDirectory() && !recursive) {
    throw new RpcError(REFUSED, `${uri} is a directory. Pass recursive to remove it.`);
  }
  await rm(path, { recursive, force: false }).catch((error: NodeJS.ErrnoException) => {
    throw new RpcError(REFUSED, `Could not remove ${uri}: ${error.message}`);
  });
}

/** Make a directory, and the parents it needs. */
export async function mkdir(uri: string, filePath = unrestrictedPath): Promise<void> {
  const path = await filePath(uri, 'mkdir', 'write');
  await makeDir(path, { recursive: true }).catch((error: NodeJS.ErrnoException) => {
    // `recursive` already tolerates an existing directory, so this is a *file*
    // in the way - which is a different thing to say.
    if (error.code === 'EEXIST' || error.code === 'ENOTDIR') {
      throw new RpcError(ALREADY, `${uri} is already a file`);
    }
    throw new RpcError(REFUSED, `Could not create ${uri}: ${error.message}`);
  });
}

/**
 * Both ends of a two-path operation, checked.
 *
 * The source has to exist and the destination has to have somewhere to go -
 * different questions, and neither implies the other. Neither end is
 * followed through a symbolic link at the destination, for the same reason a
 * write is not.
 */
async function pair(source: string, destination: string, failIfExists: boolean, filePath: FilePath, operation: string) {
  const from = await filePath(source, operation);
  const to = await filePath(destination, operation, 'write');
  await stat(from).catch(() => {
    throw new RpcError(NOT_FOUND, `Nothing at ${source}`);
  });
  if (await lstat(to).then((found) => found.isSymbolicLink(), () => false)) {
    throw new RpcError(REFUSED, `${destination} is a symbolic link`);
  }
  if (failIfExists && await stat(to).then(() => true, () => false)) {
    throw new RpcError(ALREADY, `${destination} already exists`);
  }
  return { from, to };
}

/** Rename. */
export async function move(source: string, destination: string, failIfExists = false, filePath = unrestrictedPath): Promise<void> {
  const { from, to } = await pair(source, destination, failIfExists, filePath, 'move');
  await rename(from, to).catch((error: NodeJS.ErrnoException) => {
    throw new RpcError(REFUSED, `Could not move ${source}: ${error.message}`);
  });
}

/** Copy. */
export async function copy(source: string, destination: string, failIfExists = false, filePath = unrestrictedPath): Promise<void> {
  const { from, to } = await pair(source, destination, failIfExists, filePath, 'copy');
  const found = await stat(from);
  // Files use the same guarded open as resourceWrite; directories need a tree walk.
  const filter = filePath === unrestrictedPath ? undefined : async (source: string, destination: string) => {
    await filePath(source, 'copy');
    await filePath(destination, 'copy', 'write');
    return true;
  };
  const flags = filePath === unrestrictedPath ? 'r' : constants.O_RDONLY | constants.O_NOFOLLOW;
  const run = found.isDirectory()
    ? cp(from, to, { recursive: true, force: !failIfExists, errorOnExist: failIfExists, ...(filter === undefined ? {} : { filter }) })
    : readFile(from, { flag: flags }).then((bytes) => write(uriOf(to), { data: bytes.toString('base64'), encoding: 'base64' }, filePath));
  await run.catch((error: NodeJS.ErrnoException) => {
    if (error instanceof FileRootError) throw error;
    throw new RpcError(REFUSED, `Could not copy ${source}: ${error.message}`);
  });
}

/**
 * One glob, as a regular expression.
 *
 * Enough of the syntax to read what the protocol's own example sends -
 * `**\/.git/**`, `**\/node_modules/**` - and no more. `**` crosses
 * separators and `*` does not, which is the distinction the whole notation
 * exists for; everything else is escaped, so a pattern with a dot in it means
 * a dot.
 */
const globbed = (pattern: string): RegExp => {
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i] as string;
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        i += 1;
        // `**/` also matches nothing at all, so `**\/.git/**` finds `.git/config`
        // at the root and not only in a subdirectory.
        if (pattern[i + 1] === '/') { i += 1; out += '(?:.*/)?'; }
        else out += '.*';
      }
      else out += '[^/]*';
    }
    else if (c === '?') out += '[^/]';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
};

/** How long to gather events before saying anything. */
const COALESCE = 50;

/**
 * How far before a watch started a file may have been created and still count
 * as new.
 *
 * `Date.now()` and the filesystem's own clock are not the same clock: a file
 * written immediately after a watch begins stats with a `birthtime` a
 * millisecond or two *before* the moment the watch recorded. Without an
 * allowance the first file created under a fresh watch is reported as an edit.
 */
const SKEW = 50;

/**
 * Tell me when that changes.
 *
 * `node:fs.watch`, and the two things about it worth stating. It reports one
 * event per file, so a save that rewrites four files is four events and a
 * `git checkout` is hundreds - hence the window: events are gathered and sent
 * as one batch, which is what the protocol asks a server to do and what keeps
 * a client from redrawing per file.
 *
 * And its event names are not the protocol's, nor even the same across
 * runtimes: creating a file is `rename` on Node and `change` on Deno, which is
 * the sort of thing only running it on both ever tells you. So the name is
 * ignored and the file is *looked at*. Gone is `deleted`. There and created
 * since this watch started is `added`. Anything else is `updated`.
 *
 * `birthtime` rather than an inventory of the tree, because the tree may be a
 * hundred thousand files and the question is only ever asked about the handful
 * that moved. A path already reported as `added` is `updated` from then on, so
 * a file created and then written twice is one appearance and two edits rather
 * than three appearances.
 */
export async function watch(
  uri: string,
  options: WatchOptions,
  onChange: (changes: ResourceChange[]) => void,
  filePath = unrestrictedPath,
): Promise<Watcher> {
  const path = await filePath(uri, 'watch');
  const target = await stat(path).catch(() => {
    throw new RpcError(NOT_FOUND, `Nothing at ${uri}`);
  });
  /*
   * A file is watched through its folder, for the one name it has there.
   *
   * `node:fs.watch` on the file itself names the file in each event, so the
   * path joined below would be one that is not there and the change would be
   * said as `deleted`. And a save that writes a new file and renames it over
   * the old one leaves that watch on the old inode, which hears nothing again.
   * The folder hears both, and goes on hearing.
   */
  const file = !target.isDirectory();
  const root = file ? dirname(path) : path;
  const only = file ? basename(path) : undefined;
  const excludes = (options.excludes ?? []).map(globbed);
  const includes = (options.includes ?? []).map(globbed);
  /** Whether a path relative to the root is one the caller asked about. */
  const wanted = (relative_: string): boolean => {
    if (excludes.some((one) => one.test(relative_))) return false;
    return includes.length === 0 || includes.some((one) => one.test(relative_));
  };

  /** Paths that have moved since the last batch went out. */
  const pending = new Set<string>();
  /** Paths already reported as having appeared, so they are edits from then on. */
  const announced = new Set<string>();
  const since = Date.now() - SKEW;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const flush = (): void => {
    timer = undefined;
    const held = [...pending];
    pending.clear();
    void (async () => {
      const items: ResourceChange[] = [];
      for (const full of held) {
        let target = full;
        if (filePath !== unrestrictedPath) {
          try { target = await filePath(full, 'watch'); }
          catch (error) {
            // An event is not a new file grant. Skip entries outside the store.
            if (error instanceof FileRootError) continue;
            throw error;
          }
        }
        const found = await stat(target).catch(() => undefined);
        if (found === undefined) {
          announced.delete(full);
          items.push({ uri: uriOf(full), type: 'deleted' });
          continue;
        }
        const fresh = found.birthtimeMs >= since && !announced.has(full);
        if (fresh) announced.add(full);
        items.push({ uri: uriOf(full), type: fresh ? 'added' : 'updated' });
      }
      // "An empty `changes.items` list MUST NOT be dispatched" - and the whole
      // batch can be empty once every event in it was filtered out.
      if (items.length > 0 && !closed) onChange(items);
    })().catch(() => {});
  };

  const held = watchPath(root, { recursive: !file && options.recursive === true }, (kind, name) => {
    // A watcher can fire with no filename - the platform knows something moved
    // and not what. Nothing useful can be said about that, and saying the
    // directory changed would send a client to re-read the wrong thing.
    if (name === null || name === undefined) return;
    const relative_ = String(name).split(sep).join('/');
    if (only !== undefined ? relative_ !== only : !wanted(relative_)) return;
    // `kind` is deliberately unread: see above.
    void kind;
    pending.add(join(root, String(name)));
    if (timer === undefined) timer = setTimeout(flush, COALESCE);
  });
  // Never the reason a daemon stays up: a watch is something a client asked
  // for, and the process should still exit when everything else is done.
  held.unref?.();
  held.on('error', () => { /* the directory went; the watch is simply over */ });

  return {
    close() {
      closed = true;
      if (timer !== undefined) clearTimeout(timer);
      held.close();
    },
  };
}

/**
 * The filesystem this process is on, as a host's `ResourceStore`.
 * An undefined `roots` is unrestricted. An empty `roots` array denies every
 * file operation. A nonempty array grants the canonical declared directories.
 *
 * Kept out of `createHost` so the protocol imports no runtime: this file is
 * the one that touches `node:fs`, and a host that never opens a file never
 * loads it.
 *
 * ```ts
 * createHost({ path, agents, resources: fileResources() });
 * ```
 */
export function fileResources({ roots }: { roots?: readonly string[] | undefined } = {}): ResourceStore {
  const filePath = roots === undefined ? unrestrictedPath : restrictedPath(roots);
  return {
    list: (uri) => list(uri, filePath),
    read: (uri, wanted) => read(uri, wanted, filePath),
    readNoFollow: (uri, wanted) => read(uri, wanted, filePath, true),
    readRange: (uri, wanted, range, noFollow) => readRange(uri, wanted, range, filePath, noFollow),
    resolve: (uri, followSymlinks) => resolve(uri, followSymlinks, filePath),
    complete: (typed, base, limit) => complete(typed, base, limit, filePath),
    write: (uri, content) => write(uri, content, filePath),
    delete: (uri, recursive) => erase(uri, recursive, filePath),
    mkdir: (uri) => mkdir(uri, filePath),
    move: (source, destination, failIfExists) => move(source, destination, failIfExists, filePath),
    copy: (source, destination, failIfExists) => copy(source, destination, failIfExists, filePath),
    watch: (uri, options, onChange) => watch(uri, options, onChange, filePath),
  };
}
