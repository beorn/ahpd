import { deleteSession, getSessionInfo, listSessions } from '@anthropic-ai/claude-agent-sdk';
import { createReadStream, existsSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import type { SDKSessionInfo, SessionStore, SessionStoreEntry } from '@anthropic-ai/claude-agent-sdk';
import { uriOf } from '@ahpd/sdk';
import type { Listed } from '@ahpd/sdk';
import { configDirOf } from './session/disk.js';

/**
 * Claude's own sessions, as rows a host can list.
 *
 * Renames the SDK's session listing into `Listed`. The SDK is the authority on
 * which sessions exist; this module only maps the fields - which is why it is
 * here and not beside the URI helpers in `@ahpd/sdk`: a host serving some
 * other harness has a different answer to the same question, and no reason to
 * load this one to find that out.
 */
/**
 * One SDK session as a row, titled by its custom title or else the SDK's
 * summary, in the folder the SDK says it ran in, as VS Code's Claude agent
 * projects a row; a session with neither title is listed untitled, and one
 * with no folder in none.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeSessionMetadataStore.ts#L191-L198
 */
const listed = (info: SDKSessionInfo): Listed => ({
  id: info.sessionId,
  title: info.customTitle ?? info.summary ?? '',
  createdAt: new Date(info.createdAt ?? info.lastModified).toISOString(),
  modifiedAt: new Date(info.lastModified).toISOString(),
  workingDirectories: info.cwd ? [uriOf(info.cwd)] : [],
});

/**
 * Every session the CLI's store holds, wherever it ran: the SDK's
 * `listSessions` with no directory, as VS Code's Claude agent lists them.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgentSdkService.ts#L171-L174
 */
export async function catalogue(): Promise<Listed[]> {
  return (await listSessions()).map(listed);
}

/**
 * One session's own row, as the SDK answers it by id without listing the rest.
 *
 * `getSessionInfo` reads one session file where `listSessions` reads every one
 * of them, which is what a client opening a row the host does not hold costs:
 * a link from another machine, a session written to disk after the last
 * listing. Asked with no directory, it searches every project, as VS Code's
 * Claude agent asks it, so a session is found wherever it ran. Same shape as
 * `catalogue`'s rows and the same mapping, so a row found this way is the row
 * a listing would have offered.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgent.ts#L2239
 */
export async function findSession(id: string, configDir?: string): Promise<Listed | undefined> {
  const sessionStore = storeFor(id, configDir);
  const info = await getSessionInfo(id, sessionStore === undefined ? undefined : { sessionStore }).catch(() => undefined);
  return info === undefined ? undefined : listed(info);
}

/**
 * `<config>/projects`: one login's store, `configDirOf`'s own - `~/.claude`, or
 * `CLAUDE_CONFIG_DIR` where it is set - unless `configDir` names the login an
 * agent record does, which is not this daemon's own.
 */
const projectsDir = (configDir?: string): string => join(configDir ?? configDirOf(), 'projects');

/** Whether an id can name a transcript file, which is all an id here is ever looked up as. */
const fileNamed = (id: string): boolean => /^[A-Za-z0-9-]+$/.test(id);

/** The transcript for `id` in `project`, where the CLI writes it. */
const transcriptIn = (project: string, id: string, configDir?: string): string => join(projectsDir(configDir), project, `${id}.jsonl`);

/** The longest name the CLI gives a project folder before it cuts the name and adds the path's hash. */
const NAME_MAX = 200;

/**
 * The name of the folder the CLI keeps a path's transcripts in: the path with
 * every character that is not a letter or a digit made a dash, and a name
 * longer than 200 characters cut there with the whole path's hash after it,
 * the CLI's 32-bit string hash in base 36, as CLI 2.1.301 names the folder.
 * https://code.claude.com/docs/en/sessions#where-transcripts-are-stored
 */
const projectFolderName = (path: string): string => {
  const name = path.replace(/[^A-Za-z0-9]/g, '-');
  if (name.length <= NAME_MAX) return name;
  let hash = 0;
  for (let at = 0; at < path.length; at++) hash = ((hash << 5) - hash + path.charCodeAt(at)) | 0;
  return `${name.slice(0, NAME_MAX)}-${Math.abs(hash).toString(36)}`;
};

/**
 * The project folder of `folder`, spelled the way the SDK spells it: from its
 * real path where it has one and as given where it does not.
 */
export const projectOf = (folder: string): string => {
  let real = folder;
  try { real = realpathSync(folder); }
  catch { /* a folder that is gone keeps its transcript under the name it had */ }
  return projectFolderName(real);
};

/**
 * Make way for a new conversation under `id` in `folder`.
 *
 * The CLI starts a conversation under a name only on a clean transcript: it
 * ends at startup with `Session ID <id> is already in use` when the project of
 * its folder holds a transcript for that id, whatever the transcript holds. So
 * a transcript there in which the SDK's `getSessionInfo` finds no session is
 * deleted first, through the SDK's `deleteSession`, as VS Code's Claude deletes
 * a transcript through the SDK before it starts a conversation over under the
 * same id; the caller has waited for the CLI that could write it to exit, as VS
 * Code shuts the live query down first. One the SDK holds a session in is kept.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgent.ts#L1148-L1160
 */
export async function clearFor(id: string, folder: string): Promise<void> {
  if (!fileNamed(id)) return;
  if (!existsSync(transcriptIn(projectOf(folder), id))) return;
  if (await getSessionInfo(id, { dir: folder }).catch(() => undefined) !== undefined) return;
  await deleteSession(id, { dir: folder });
}

/**
 * One listing the variants of one load of this plugin share, as VS Code's SDK
 * service shares one `listSessions` among the callers that overlap it.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgentSdkService.ts#L167-L181
 *
 * Every preset is registered as an agent of its own, and every one of them
 * reads the same projects directory for the same sessions - so three presets
 * is three passes over the same files for one answer, which is the single
 * largest cost in a `listSessions`. The host cannot see that two agents read
 * one store: `registerAgent` records no plugin and `Agent` has no key for a
 * store, so the sharing is here instead.
 *
 * Only the run is shared, never the answer. It is dropped the moment it
 * settles, because the host holds the catalogue (host 56, task 03) and a
 * listing kept here would be a second, older copy of the same rows.
 */
export function sharedCatalogue(): () => Promise<Listed[]> {
  let running: Promise<Listed[]> | undefined;
  return () => {
    running ??= catalogue().finally(() => { running = undefined; });
    return running;
  };
}

/**
 * The transcript on disk for one session, or nothing when it has none.
 *
 * `<config>/projects/<directory>/<id>.jsonl`, with the directory named as the
 * CLI names its project folder (`projectFolderName`), and `configDir` naming
 * the login whose store to read - the daemon's own `CLAUDE_CONFIG_DIR` when it
 * is left out, and the login an agent record names when it is not.
 *
 * A session resumed elsewhere may have been written under the directory it
 * *started* in, so the other projects are looked through before answering
 * that there is none. What a
 * session does not have is an id that is not a filename: a client may name
 * anything at all, and one id would otherwise be a path out of the store.
 */
export function transcriptOf(id: string, directory: string | undefined, configDir?: string): string | undefined {
  if (!/^[A-Za-z0-9-]+$/.test(id)) return undefined;
  const projects = projectsDir(configDir);
  if (directory !== undefined) {
    const own = join(projects, projectFolderName(directory), `${id}.jsonl`);
    if (existsSync(own)) return own;
  }
  let names: string[];
  try { names = readdirSync(projects); }
  catch { return undefined; }
  for (const name of names) {
    const file = join(projects, name, `${id}.jsonl`);
    if (existsSync(file)) return file;
  }
  return undefined;
}

/**
 * Delete a session the way the CLI does: the transcript, and the folder its
 * subagents wrote under the same id.
 *
 * `dir` is left out of the SDK call whatever the host knows, so the search
 * covers every project directory rather than the one the session is said to
 * have run in. A session resumed somewhere else keeps its transcript in the
 * project it started in - which is why `transcriptOf` looks through every
 * project before saying a session has none - and asking for one directory
 * would refuse to delete a transcript that is plainly there. `directory` is
 * still what the not-found below is checked against, because that is the one
 * place a directory narrows the answer rather than widening it.
 *
 * A session the store says it does not have is deleted. The SDK throws for
 * one, and which of its throws that is is not something its message says the
 * same way across versions, so the store is asked rather than the string: a
 * session deleted twice is deleted, and refusing the second delete would be a
 * host failing a request it had in fact carried out. Anything else is raised,
 * because a transcript that would not go is a delete that did not happen.
 *
 * `configDir` names the login the record does, and the SDK deletes only in the
 * daemon's own store - the one `CLAUDE_CONFIG_DIR` names when the call is made,
 * which an agent record on another login does not share (#41443). That store
 * is deleted here the way the SDK's own delete does it: the transcript file,
 * then the folder the subagents wrote under the same id.
 */
export async function forgetSession(id: string, directory: string | undefined, configDir?: string): Promise<void> {
  const store = configDir ?? configDirOf();
  if (resolve(store) !== resolve(configDirOf())) {
    const file = transcriptOf(id, directory, store);
    if (file === undefined) return;
    rmSync(file, { force: true });
    rmSync(join(dirname(file), id), { recursive: true, force: true });
    return;
  }
  try {
    await deleteSession(id, {});
  }
  catch (error) {
    if (transcriptOf(id, directory, store) === undefined) return;
    throw error;
  }
}

/**
 * The store the SDK's readers are pointed at for a record on another login (#41494).
 *
 * The SDK reads the daemon's own store - the one `CLAUDE_CONFIG_DIR` names
 * when a read is made - and one host carries agents on several logins, each
 * record's transcripts written under its own `CLAUDE_CONFIG_DIR`. So the
 * record's store is handed to the same readers through their `sessionStore`
 * option (@cto c8b519ed: one reader, pointed at the record's store, never a
 * second one beside it): the SDK still builds every message, and this only
 * says where the entries are. Keys map to files as the SDK's own
 * `importSessionToStore` maps them: no `subpath` is the session's
 * transcript, a `subpath` is a file under the folder of the session's id
 * without its `.jsonl`, and the `.meta.json` beside it is its last
 * `agent_metadata` entry.
 *
 * `undefined` for the daemon's own login, which the SDK reads as it always
 * did. The store only reads: a read never appends, and an append here would be
 * a write to another login, so it throws.
 */
export function storeFor(id: string, configDir: string | undefined): SessionStore | undefined {
  if (configDir === undefined || resolve(configDir) === resolve(configDirOf())) return undefined;
  const file = transcriptOf(id, undefined, configDir);
  const folder = file === undefined ? undefined : join(dirname(file), id);
  return {
    append: async () => {
      throw new Error(`ahpd: the store of the login ${configDir} is read here, never written (#41494)`);
    },
    load: async (key) => {
      if (key.sessionId !== id || file === undefined || folder === undefined) return null;
      if (key.subpath === undefined) return entriesOf(file);
      const part = join(folder, `${key.subpath}.jsonl`);
      if (relative(folder, part).startsWith('..')) return null;
      const entries = await entriesOf(part);
      if (entries === null) return null;
      const meta = metaOf(part.replace(/\.jsonl$/, '.meta.json'));
      return meta === undefined ? entries : [...entries, { type: 'agent_metadata', ...meta }];
    },
    listSubkeys: async (key) => (key.sessionId !== id || folder === undefined ? [] : subkeysIn(folder)),
  };
}

/**
 * A transcript file's entries, line by line because the file of a long session
 * can be longer than one string can be; `null` for a file that is not there.
 * A line that does not parse is skipped, as the SDK's own reader skips it.
 */
async function entriesOf(file: string): Promise<SessionStoreEntry[] | null> {
  if (!existsSync(file)) return null;
  const entries: SessionStoreEntry[] = [];
  const input = createReadStream(file);
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (line.trim() === '') continue;
      let entry: unknown;
      try { entry = JSON.parse(line); }
      catch { continue; }
      if (typeof entry === 'object' && entry !== null && typeof (entry as { type?: unknown }).type === 'string') {
        entries.push(entry as SessionStoreEntry);
      }
    }
  }
  finally {
    input.destroy();
  }
  return entries;
}

/**
 * A subagent's `.meta.json`, or `undefined` where there is none. One that is
 * there and does not read as an object is skipped as the SDK's own import
 * skips it, and said on stderr with its path, so a worker restored with no
 * link to its call is never silent.
 */
function metaOf(file: string): Record<string, unknown> | undefined {
  if (!existsSync(file)) return undefined;
  let meta: unknown;
  try { meta = JSON.parse(readFileSync(file, 'utf8')); }
  catch (error) {
    process.stderr.write(`ahpd agent-claude: skipping the unreadable subagent metadata ${file}: ${error instanceof Error ? error.message : String(error)}\n`);
    return undefined;
  }
  if (typeof meta === 'object' && meta !== null && !Array.isArray(meta)) return meta as Record<string, unknown>;
  process.stderr.write(`ahpd agent-claude: skipping the subagent metadata ${file}: it is not a JSON object\n`);
  return undefined;
}

/** Every `.jsonl` under a session's folder, as the `subpath` the SDK's import gives it. */
function subkeysIn(folder: string): string[] {
  let names: string[];
  try { names = readdirSync(folder, { recursive: true }) as string[]; }
  catch { return []; }
  return names.filter((name) => name.endsWith('.jsonl')).map((name) => name.slice(0, -'.jsonl'.length).split(sep).join('/'));
}
