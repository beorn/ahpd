import { WAIT_MS } from '../../../tools/wait.ts';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse, relative, sep } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { clearFolder } from '../../../tools/holders.ts';
import { echo } from '../../../examples/echo/agent.js';
import { fileUsers } from '../src/access/users.js';
import { createHost, ROOT } from '../src/host.js';
import { hostTools } from '../src/tools/index.js';
import { pathsOfCall } from '../src/host/toolpaths.js';
import { fileResources, uriOf } from '../src/resources/resources.js';
import { fileSessions } from '../src/sessions/sessions.js';
import type { Agent, BoundTool, Start } from '../src/types/agent.js';
import type { HostOptions } from '../src/types/host.js';
import type { Peer } from '../src/types/rpc.js';
import type { Terminal, TerminalStore } from '../src/types/terminals.js';
import type { Principal, Users } from '../src/types/users.js';

/*
 * A person reaches only their folders.
 *
 * The host is the one that knows who is asking: the store serves whatever
 * path it is handed, and every command here is a path. The fixture lays a
 * person's folder beside one they do not reach, so a refusal is the same
 * command against a sibling rather than a guess about the machine.
 */

const posix = process.platform !== 'win32';

let base: string;
let root: string;
let outside: string;
let users: Users;
let token: string;
const made: ReturnType<typeof createHost>[] = [];

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'ahpd-file-access-'));
  root = join(base, 'app');
  outside = join(base, 'elsewhere');
  mkdirSync(root);
  mkdirSync(outside);
  writeFileSync(join(root, 'a.txt'), 'inside');
  writeFileSync(join(outside, 'secret.txt'), 'outside');
  users = fileUsers({ path: join(base, 'users.json'), paths: [root] });
  await users.add('ana', ['member']);
  token = await users.mint('ana');
});

afterEach(async () => {
  for (const one of made.splice(0)) await one.close();
  clearFolder(base);
});

const peer = (): Peer => ({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} });

/** A host with a users file, the person's folder as its path, and every default left as it is. */
const hosting = (extra: Partial<HostOptions> = {}, withUsers = true) => {
  const one = createHost({
    path: root,
    agents: [{ ...echo({ path: root, pace: 0 }), provider: 'base', displayName: 'Base' }],
    resources: fileResources(),
    ...(withUsers ? { users } : {}),
    ...extra,
  });
  made.push(one);
  return one;
};

type Client = ReturnType<ReturnType<typeof hosting>['accept']>;

const hello = (client: Client, clientId = 'probe') => client.handle({
  method: 'initialize',
  params: { clientId, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] },
});

const signIn = (client: Client) => client.handle({
  method: 'authenticate',
  params: { channel: ROOT, resource: String(users.resource['resource'] ?? ''), token },
});

const signedIn = async (extra: Partial<HostOptions> = {}): Promise<Client> => {
  const client = hosting(extra).accept(peer());
  await hello(client);
  await signIn(client);
  return client;
};

/** A peer that keeps what the host tells it, for a refusal that is a notification rather than an answer. */
const watching = (): { peer: Peer; seen: { method: string; params: Record<string, unknown> }[] } => {
  const seen: { method: string; params: Record<string, unknown> }[] = [];
  return {
    seen,
    peer: {
      send: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
      notify: (method: string, params: unknown) => { seen.push({ method, params: params as Record<string, unknown> }); },
    },
  };
};

/** Wait for what the host says behind a notification, which has no answer to wait on. */
const until = async (ready: () => boolean, ms = 5000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!ready()) {
    if (Date.now() >= deadline) throw new Error(`still waiting after ${String(ms)} ms`);
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
};

/**
 * A shell store that records where each terminal was opened, and opens none.
 *
 * `createTerminal` hands the store a folder it has already checked, so what a
 * case reads here is the answer the host reached rather than the client's own
 * text.
 */
const shellStore = (): { store: TerminalStore; opened: string[] } => {
  const opened: string[] = [];
  const store: TerminalStore = {
    create: (options) => {
      opened.push(options.cwd);
      return {
        uri: options.uri,
        title: () => options.cwd,
        claim: () => options.claim,
        exitCode: () => undefined,
        lifecycle: () => ({ status: 'running' }),
        state: () => ({ isPty: false }),
        write: () => {},
        resize: () => {},
        clear: () => {},
        setTitle: () => {},
        setClaim: () => {},
        close: () => {},
        waitForExit: async () => ({}),
        isInAltBuffer: () => false,
        isBracketedPasteMode: () => false,
        hasShellIntegration: () => false,
        whenAltBuffer: async () => {},
        whenScreenSettled: async () => {},
      } as unknown as Terminal;
    },
  };
  return { store, opened };
};

/** The refusal, or the result, whichever the host answered with. */
const call = async (client: Client, method: string, params: Record<string, unknown>): Promise<{ result?: unknown; code?: number; message?: string }> =>
  client.handle({ method, params }).then(
    (result) => ({ result }),
    (error: { code: number; message: string }) => error,
  );

const read = (client: Client, uri: string) => call(client, 'resourceRead', { channel: ROOT, uri });
const list = (client: Client, uri: string) => call(client, 'resourceList', { channel: ROOT, uri });
const resolve = (client: Client, uri: string) => call(client, 'resourceResolve', { channel: ROOT, uri });

it('reads a file under the person\'s folder, and refuses one beside it', async () => {
  const client = await signedIn();

  expect(await read(client, uriOf(join(root, 'a.txt')))).toMatchObject({ result: { data: 'inside' } });

  const refused = await read(client, uriOf(join(outside, 'secret.txt')));
  expect(refused).toMatchObject({ code: -32009 });
  expect(refused.message).toContain(join(outside, 'secret.txt'));
  expect(refused.message).toContain('outside the folders of ana');

  expect(await call(client, 'resourceWrite', {
    channel: ROOT, uri: uriOf(join(outside, 'written.txt')), data: 'x', encoding: 'utf-8',
  })).toMatchObject({ code: -32009 });
});

it('gives an SDK directory with no folder declarations an empty controlled reach', async () => {
  users = fileUsers({ path: join(base, 'sdk-users.json') });
  await users.add('ana', ['member']);
  token = await users.mint('ana');
  const uri = uriOf(join(root, 'a.txt'));

  expect(await read(await signedIn(), uri)).toMatchObject({
    code: -32009, message: expect.stringContaining('outside the folders of ana'),
  });
  expect(await read(await signedIn({ fileAccess: 'full' }), uri)).toMatchObject({ result: { data: 'inside' } });
});

it.skipIf(!posix)('refuses a link out of the folders, and reads a .. that lands back in them', async () => {
  mkdirSync(join(root, 'sub'));
  symlinkSync(outside, join(root, 'out'), 'dir');
  const client = await signedIn();

  // The link is a name inside the folder; what it points at is not.
  expect(await read(client, uriOf(join(root, 'out', 'secret.txt')))).toMatchObject({ code: -32009 });

  // A `..` is resolved before the comparison, so a path that climbs and lands
  // inside is served.
  expect(await read(client, `file://${join(root, 'sub')}/../a.txt`)).toMatchObject({ result: { data: 'inside' } });
  expect(await read(client, `file://${join(root, 'sub')}/../../elsewhere/secret.txt`))
    .toMatchObject({ code: -32009 });
});

it('lists a folder the person has, and only the way down to it from a parent', async () => {
  mkdirSync(join(root, 'sub'));
  const client = await signedIn();

  const all = await list(client, uriOf(root));
  expect((all.result as { entries: { name: string }[] }).entries.map((one) => one.name).sort())
    .toEqual(['a.txt', 'sub']);

  // `elsewhere` is a sibling of the person's folder, and is not on the way.
  const parent = await list(client, uriOf(base));
  expect((parent.result as { entries: { name: string }[] }).entries.map((one) => one.name)).toEqual(['app']);

  // The same answer at the root of the drive: the one entry that leads down.
  const at = parse(base).root;
  const top = relative(at, base).split(sep)[0] as string;
  const drive = await list(client, uriOf(at));
  expect((drive.result as { entries: { name: string }[] }).entries.map((one) => one.name)).toEqual([top]);

  expect(await list(client, uriOf(outside))).toMatchObject({ code: -32009 });
});

it.skipIf(!posix)('lists a parent by its entries\' own names, not by where a link among them points', async () => {
  // A second name for the person's folder, as Windows' `Documents and
  // Settings` junction is for `Users`: it leads nowhere new, and is not shown.
  symlinkSync(join(base, 'app'), join(base, 'alias'));
  const client = await signedIn();

  const parent = await list(client, uriOf(base));
  expect((parent.result as { entries: { name: string }[] }).entries.map((one) => one.name)).toEqual(['app']);
});

it('resolves a parent of the person\'s folder, and refuses one beside it', async () => {
  const client = await signedIn();

  expect(await resolve(client, uriOf(base))).toMatchObject({ result: { type: 'directory' } });
  expect(await resolve(client, uriOf(parse(base).root))).toMatchObject({ result: { type: 'directory' } });
  expect(await resolve(client, uriOf(outside))).toMatchObject({ code: -32009 });
});

it.skipIf(!posix)('refuses a write through a link at the final entry', async () => {
  writeFileSync(join(outside, 'target.txt'), 'keep');
  symlinkSync(join(outside, 'target.txt'), join(root, 'link.txt'));
  const client = await signedIn();

  expect(await call(client, 'resourceWrite', {
    channel: ROOT, uri: uriOf(join(root, 'link.txt')), data: 'gone', encoding: 'utf-8',
  })).toMatchObject({ code: -32009 });
  expect(readFileSync(join(outside, 'target.txt'), 'utf8')).toBe('keep');
});

it('lets root, a plugin, full and a host with no users file read the whole disk', async () => {
  // Root is the host itself.
  const door = hosting().accept(peer(), undefined, true);
  await hello(door, 'root');
  expect(await read(door, uriOf(join(outside, 'secret.txt')))).toMatchObject({ result: { data: 'outside' } });

  // A plugin's own connection.
  const plugin: Principal = { id: 'plugin:probe', roles: [], can: () => true, plugin: 'probe' };
  const bot = hosting().accept(peer(), plugin);
  await hello(bot, 'plugin');
  expect(await read(bot, uriOf(join(outside, 'secret.txt')))).toMatchObject({ result: { data: 'outside' } });

  // The operator turned the question off.
  const open = await signedIn({ fileAccess: 'full' });
  expect(await read(open, uriOf(join(outside, 'secret.txt')))).toMatchObject({ result: { data: 'outside' } });

  // And a host with no users file trusts every connection.
  const bare = hosting({}, false).accept(peer());
  await hello(bare, 'bare');
  expect(await read(bare, uriOf(join(outside, 'secret.txt')))).toMatchObject({ result: { data: 'outside' } });
});

it('replays the folder dialog\'s walk up from the person\'s folder', async () => {
  const client = await signedIn();
  // What VS Code's new-session folder dialog sent, in order: the folder it
  // opened at twice, its listing, its parent, and the root's listing.
  expect(await resolve(client, uriOf(root))).toMatchObject({ result: { type: 'directory' } });
  expect(await resolve(client, uriOf(root))).toMatchObject({ result: { type: 'directory' } });
  expect(await list(client, uriOf(root))).toHaveProperty('result');
  expect(await resolve(client, uriOf(base))).toMatchObject({ result: { type: 'directory' } });

  const at = parse(base).root;
  const top = relative(at, base).split(sep)[0] as string;
  const rootList = await list(client, uriOf(at));
  expect((rootList.result as { entries: { name: string }[] }).entries.map((one) => one.name)).toEqual([top]);
});

it('opens a member\'s folder dialog in their first folder, and the daemon\'s for a member with none or for root', async () => {
  // A directory whose people are not handed the daemon's path, so a member's
  // own folder is the only one they have.
  const people = fileUsers({ path: join(base, 'people.json'), paths: [] });
  await people.add('bea', ['member'], { folders: [outside] });
  const bea = await people.verify(await people.mint('bea'));

  const mine = hosting({ users: people }).accept(peer(), bea);
  expect(await hello(mine, 'bea')).toMatchObject({ defaultDirectory: uriOf(realpathSync(outside)) });

  // A person with no folder reaches none, and the dialog opens where the
  // daemon's does rather than nowhere.
  await people.add('caio', ['member']);
  const caio = await people.verify(await people.mint('caio'));
  const theirs = hosting({ users: people }).accept(peer(), caio);
  expect(await hello(theirs, 'caio')).toMatchObject({ defaultDirectory: uriOf(root) });

  // Root is the host itself, and starts where the daemon does.
  const door = hosting({ users: people }).accept(peer(), undefined, true);
  expect(await hello(door, 'root')).toMatchObject({ defaultDirectory: uriOf(root) });
});

it('refuses a session in the root of the drive, and starts one in the person\'s folder', async () => {
  const client = await signedIn();

  const refused = await call(client, 'createSession', {
    channel: 'ahp-session:/outside', provider: 'base', workingDirectories: [uriOf(parse(base).root)],
  });
  expect(refused).toMatchObject({ code: -32009 });
  expect(refused.message).toContain('outside the folders of ana');

  // The folder the person does reach is where the session is made.
  expect(await call(client, 'createSession', {
    channel: 'ahp-session:/inside', provider: 'base', workingDirectories: [uriOf(root)],
  })).toHaveProperty('result');
});

it('refuses a terminal outside the folders, and opens one with no cwd in the person\'s first folder', async () => {
  const shells = shellStore();
  const client = await signedIn({ terminals: shells.store });

  const refused = await call(client, 'createTerminal', { channel: 'ahp-terminal:/outside', cwd: outside });
  expect(refused).toMatchObject({ code: -32009 });
  expect(refused.message).toContain('outside the folders of ana');
  expect(shells.opened).toEqual([]);

  // The daemon's home is not the person's, so a shell with no folder of its
  // own starts in the first one they have.
  const home = process.env.HOME;
  process.env.HOME = outside;
  try {
    expect(await call(client, 'createTerminal', { channel: 'ahp-terminal:/inside' })).toHaveProperty('result');
  } finally {
    if (home === undefined) delete process.env.HOME;
    else process.env.HOME = home;
  }
  expect(shells.opened).toEqual([realpathSync(root)]);
});

it('refuses a message that attaches a file outside the folders', async () => {
  // The file store is the one that settles an attachment: a memory store has
  // no folder to write one into, so it would leave the message as it arrived.
  mkdirSync(join(base, 'state'));
  const kept = watching();
  const client = hosting({ sessions: fileSessions({ dir: join(base, 'state') }) }).accept(kept.peer);
  await hello(client);
  await signIn(client);
  expect(await call(client, 'createSession', {
    channel: 'ahp-session:/attaching', provider: 'base', workingDirectories: [uriOf(root)],
  })).toHaveProperty('result');
  const session = await client.handle({ method: 'subscribe', params: { channel: 'ahp-session:/attaching' } }) as {
    snapshot: { state: { defaultChat: string } };
  };
  const chat = session.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });

  // A dispatch is a notification, so the refusal comes back as one: the send
  // is refused rather than applied with a file this person does not reach.
  await call(client, 'dispatchAction', {
    channel: chat,
    clientSeq: 1,
    action: {
      type: 'chat/turnStarted',
      turnId: 't1',
      startedAt: new Date().toISOString(),
      message: {
        origin: { kind: 'user' },
        text: 'what is this?',
        attachments: [{ type: 'resource', uri: uriOf(join(outside, 'secret.txt')), label: 'secret.txt' }],
      },
    },
  });
  await until(() => kept.seen.some((one) =>
    one.method === 'action' && typeof (one.params as { rejectionReason?: unknown }).rejectionReason === 'string'));
  const refusal = kept.seen.find((one) =>
    one.method === 'action' && typeof (one.params as { rejectionReason?: unknown }).rejectionReason === 'string');
  expect((refusal?.params as { rejectionReason?: string }).rejectionReason).toContain('outside the folders of ana');
});

/** A session of the signed-in person, and the host tools its agent was handed. */
const withTools = async (extra: Partial<HostOptions> = {}): Promise<{ client: Client; tool: (name: string) => BoundTool }> => {
  const base = echo({ path: root, pace: 0 });
  const seen: Start[] = [];
  const agent: Agent = { ...base, provider: 'base', displayName: 'Base', create: (start: Start) => { seen.push(start); return base.create(start); } };
  const client = await signedIn({ agents: [agent], tools: hostTools(), ...extra });
  await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/tooled', provider: 'base', workingDirectories: [uriOf(root)] } });
  return {
    client,
    tool: (name) => {
      const found = (seen.at(0)?.tools ?? []).find((one) => one.definition.name === name);
      if (found === undefined) throw new Error(`${name} was not handed to the session`);
      return found;
    },
  };
};

/** What running a tool came to: its answer, or the message it refused with. */
const ran = async (tool: BoundTool, input: Record<string, unknown>): Promise<{ said?: string | undefined; refused?: string }> =>
  Promise.resolve(tool.run?.(input)).then((said) => ({ said }), (error: Error) => ({ refused: error.message }));

it('refuses ahp_resource outside the folders of the session\'s owner, and reads inside them', async () => {
  const { tool } = await withTools();
  const outsideRead = await ran(tool('ahp_resource'), { uri: uriOf(join(outside, 'secret.txt')) });
  expect(outsideRead.refused).toContain('outside the folders of ana');
  expect(outsideRead.refused).toContain(join(outside, 'secret.txt'));
  // A bare path is the same place as its URI.
  expect((await ran(tool('ahp_resource'), { uri: join(outside, 'secret.txt') })).refused).toContain('outside the folders of ana');

  const inside = await ran(tool('ahp_resource'), { uri: uriOf(join(root, 'a.txt')) });
  expect(inside.refused ?? '').not.toContain('outside the folders');
});

it('lets a URI of another scheme past the check, since it names no local path', async () => {
  const { tool } = await withTools();
  const answer = await ran(tool('ahp_resource'), { uri: 'vscode-agent-client://plugin/virtual/plugin/notes.md' });
  expect(answer.refused ?? '').not.toContain('outside the folders');
  expect(answer.refused ?? '').not.toContain('must be an absolute path');
});

it('refuses a relative path by the name of its input, and a workspace outside the folders', async () => {
  const { tool } = await withTools();
  // A relative workspace may be a project name, which the tool resolves and then holds: it is not refused before the tool runs.
  const relativeOne = await ran(tool('create_session'), { relationship: 'independent', workspace: 'relative', prompt: 'x' });
  expect(relativeOne.refused ?? '').not.toContain('must be an absolute path or a file URI');
  const elsewhere = await ran(tool('create_session'), { relationship: 'independent', workspace: outside, prompt: 'x' });
  expect(elsewhere.refused).toContain('outside the folders of ana');
  const moved = await ran(tool('set_workspace'), { workspaceFolder: outside, isolation: false });
  expect(moved.refused).toContain('outside the folders of ana');
});

it('holds a path the comment tools name to the same folders', async () => {
  const { tool } = await withTools();
  const listed = await ran(tool('listComments'), { resource: uriOf(join(outside, 'secret.txt')) });
  expect(listed.refused).toContain('outside the folders of ana');
});

it('does not bound the tools of a host with fileAccess full or no users file', async () => {
  const full = await withTools({ fileAccess: 'full' });
  expect((await ran(full.tool('ahp_resource'), { uri: uriOf(join(outside, 'secret.txt')) })).refused ?? '').not.toContain('outside the folders');
  expect((await ran(full.tool('create_session'), { relationship: 'independent', workspace: 'relative', prompt: 'x' })).refused ?? '').not.toContain('absolute path');
});

it('holds both declarations to the caller\'s folders in session and sessionless tools', async () => {
  const tools = [{
    definition: { name: 'reads_path', description: 'reads', inputSchema: { type: 'object' as const, properties: { where: { type: 'string' } } } },
    sessionless: true,
    paths: ['where', 'nested.folder'],
    resourceInputs: ['legacy', 'where'],
    run: () => 'read',
  }];
  const host = hosting({ tools });
  const principal = await users.verify(token);
  if (principal === undefined) throw new Error('ana did not sign in');
  const sessionless = host.sessionlessTools({ principal }).find((one) => one.definition.name === 'reads_path');
  if (sessionless === undefined) throw new Error('reads_path was not offered outside a session');
  const session = (await withTools({ tools })).tool('reads_path');
  for (const bound of [session, sessionless]) {
    expect(await ran(bound, { where: join(root, 'a.txt'), legacy: join(root, 'a.txt') })).toEqual({ said: 'read' });
    expect((await ran(bound, { where: join(outside, 'secret.txt') })).refused).toContain('outside the folders of ana');
    expect((await ran(bound, { nested: { folder: outside } })).refused).toContain('outside the folders of ana');
    expect(await ran(bound, { legacy: join(outside, 'secret.txt') }))
      .toMatchObject({ refused: expect.stringContaining('outside the folders of ana') });
    expect((await ran(bound, { where: 'a.txt' })).refused).toContain('where');
    expect(await ran(bound, { where: 3 })).toEqual({ said: 'read' });
    expect(bound.paths).toEqual(['where', 'nested.folder', 'legacy']);
    expect(bound.resourceInputs).toEqual(['where', 'nested.folder', 'legacy']);
  }
});

it('reads a declared input as a path, dotted into objects, and skips what names none', () => {
  const file = join(root, 'a.txt');
  expect(pathsOfCall(['a', 'b.c', 'd', 'e', 'f'], {
    a: uriOf(file), b: { c: file }, d: 'vscode-agent-client://x/y', e: 4,
  })).toEqual([{ name: 'a', path: file }, { name: 'b.c', path: file }]);
  expect(pathsOfCall(undefined, { a: file })).toEqual([]);
  // One letter before the colon is a drive, so it is a path.
  expect(pathsOfCall(['a'], { a: 'C:\\x' })).toEqual([{ name: 'a', path: 'C:\\x' }]);
});

it('holds a restored session\'s tools to its owner\'s folders before the owner connects again', async () => {
  // ana's session outlives the host that opened it: after a restart, the
  // session runs for a root connection before ana signs in, and this process
  // has met nobody, so the owner is read from the users file.
  mkdirSync(join(base, 'state'));
  const sessions = () => fileSessions({ dir: join(base, 'state') });
  const first = hosting({ sessions: sessions(), tools: hostTools() }).accept(peer());
  await hello(first);
  await signIn(first);
  expect(await call(first, 'createSession', {
    channel: 'ahp-session:/kept', provider: 'base', workingDirectories: [uriOf(root)],
  })).toHaveProperty('result');
  // One turn, so the store keeps the session for the next host.
  const opened = await first.handle({ method: 'subscribe', params: { channel: 'ahp-session:/kept' } }) as { snapshot: { state: { defaultChat: string } } };
  await first.handle({ method: 'subscribe', params: { channel: opened.snapshot.state.defaultChat } });
  await call(first, 'dispatchAction', {
    channel: opened.snapshot.state.defaultChat, clientSeq: 1,
    action: { type: 'chat/turnStarted', turnId: 't0', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hi' } },
  });
  for (const end = Date.now() + WAIT_MS; Date.now() < end;) {
    const state = await first.handle({ method: 'subscribe', params: { channel: opened.snapshot.state.defaultChat } }) as { snapshot: { state: { turns?: unknown[] } } };
    if ((state.snapshot.state.turns ?? []).length > 0) break;
    await new Promise((done) => { setTimeout(done, 20); });
  }
  await made.splice(0).at(0)?.close();

  const seen: Start[] = [];
  const echoing = echo({ path: root, pace: 0 });
  const agent: Agent = {
    ...echoing, provider: 'base', displayName: 'Base',
    create: (start: Start) => { seen.push(start); return echoing.create(start); },
    // The conversation the backend still holds, as a backend replays it after a restart.
    transcript: async () => [{
      id: 't0', startedAt: new Date().toISOString(), message: { text: 'hi', origin: { kind: 'user' as const } },
      responseParts: [], usage: undefined, state: 'complete' as const,
    }],
  };
  const again = hosting({ sessions: sessions(), tools: hostTools(), agents: [agent] }).accept(peer(), undefined, true);
  await hello(again);
  const session = await again.handle({ method: 'subscribe', params: { channel: 'ahp-session:/kept' } }) as { snapshot: { state: { defaultChat: string } } };
  const chat = session.snapshot.state.defaultChat;
  await again.handle({ method: 'subscribe', params: { channel: chat } });
  await call(again, 'dispatchAction', {
    channel: chat, clientSeq: 1,
    action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hi' } },
  });
  for (const end = Date.now() + WAIT_MS; seen.length === 0 && Date.now() < end;) await new Promise((done) => { setTimeout(done, 20); });
  const reader = (seen.at(0)?.tools ?? []).find((one) => one.definition.name === 'ahp_resource');
  expect(reader).toBeDefined();
  expect((await ran(reader as BoundTool, { uri: uriOf(join(outside, 'secret.txt')) })).refused).toContain('outside the folders of ana');
});

it('lets a tool resolve a name to a folder itself, and holds the folder it resolved', async () => {
  // A name the tool resolves, as `create_session` resolves a project name: not
  // refused before the tool runs, and held once the tool knows its folder.
  const host = hosting({
    tools: [{
      definition: { name: 'opens_project', description: 'opens', inputSchema: { type: 'object' as const, properties: { where: { type: 'string' } } } },
      sessionless: true,
      paths: ['where'],
      namesFolders: ['where'],
      run: async (input, at) => {
        const where = String((input as { where?: unknown }).where);
        const folder = where === 'app' ? root : where === 'elsewhere' ? outside : where;
        await at.reach?.(folder);
        return `opened ${folder}`;
      },
    }],
  });
  const principal = await users.verify(token);
  const bound = host.sessionlessTools(principal === undefined ? {} : { principal }).find((one) => one.definition.name === 'opens_project') as BoundTool;
  expect(await ran(bound, { where: 'app' })).toEqual({ said: `opened ${root}` });
  expect((await ran(bound, { where: 'elsewhere' })).refused).toContain('outside the folders of ana');
  // An absolute path is still held before the tool runs.
  expect((await ran(bound, { where: outside })).refused).toContain('outside the folders of ana');
});
