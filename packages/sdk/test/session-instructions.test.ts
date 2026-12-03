import { mkdirSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loggerOf } from '../src/log.js';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { idOf } from '../src/sessions/catalog.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { sdkVersion } from '../src/version.js';
import { uriOf } from '../src/resources/fileuri.js';
import { gitWorktrees } from '../src/repo/worktrees.js';
import { gitSync } from '../../../tools/git.ts';
import {
  createHost, echo, machine, resetSdk,
} from './support/host.js';
import {
  directory, hello, peer, signIn,
} from './users-gate-helpers.js';
import type { Agent, Start } from '../src/types/agent.js';
import type { HostOptions, HostTool } from '../src/types/host.js';
import type { LoaderContext } from '../src/types/plugin.js';
import { WORK } from './support/work.js';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/*
 * What a session is told, and the tools it is told with.
 *
 * A request may carry instructions, which the host adds to `Start.instructions`
 * after what its own tools say, and may name the opt-in tools it wants. The
 * two are one road: an opt-in tool is offered only to a session that names it,
 * so an instruction about one belongs only where the tool is.
 *
 * Every case starts its session the way a plugin does, because neither field
 * has a door a client can use: `createSession` is a person asking for a session,
 * and these are a plugin's words about one.
 */

const DIR = WORK;

/** The context every plugin in this repository is handed, without a daemon. */
const context = (): LoaderContext => ({
  path: DIR, paths: [DIR], version: sdkVersion(), hostName: 'test', configDir: DIR, log: loggerOf(() => {}), say: () => {},
});

/** A host tool with nothing but the members the contract requires. */
const tool = (name: string, extra: Partial<HostTool> = {}): HostTool => ({
  definition: { name, title: name, description: `${name} tool`, inputSchema: { type: 'object', properties: {} } },
  run: () => name,
  ...extra,
});

/**
 * One host, one plugin that asks for sessions, and the starts its sessions made.
 *
 * The plugin is folded into the host the way the loader folds it, and the
 * backend keeps the `Start` it was handed, so `instructions` and `tools` are
 * read from the half a model actually sees rather than from the wire alone.
 */
function starting(tools: HostTool[] = []) {
  const sessions = memorySessions();
  const base = echo({ path: DIR, pace: 0 });
  const seen: Start[] = [];
  const agent: Agent = {
    ...base,
    create: (start: Start) => {
      seen.push(start);
      return base.create(start);
    },
  };
  const { host: plugin, contribution } = pluginHost('bots', context());
  for (const one of tools) plugin.registerTool(one);
  const { options, problems } = foldHostOptions({
    path: DIR,
    agents: [agent],
    ...machine(),
    sessions,
    users: directory({ soft: ['session:*'] }),
  } as HostOptions, [contribution]);
  const host = createHost(options);
  return { plugin, host, sessions, seen, problems };
}

/** A client signed in as `who`, which is what a run on their behalf needs. */
const open = async (host: ReturnType<typeof createHost>, who: string): Promise<void> => {
  const client = host.accept(peer());
  await hello(client, who);
  await signIn(client, who);
};

/** The names of the tools one `Start` was handed. */
const boundNames = (at: number, seen: Start[]): string[] =>
  (seen.at(at)?.tools ?? []).map((one) => one.definition.name);

it('tells the session what its request says, after what the host tools say', async () => {
  const { plugin, host, seen } = starting([tool('alpha', { instruction: 'Reach for the alpha tool.' })]);
  await open(host, 'soft');

  await plugin.startSession({
    owner: 'user:soft', prompt: 'Say hello', instructions: ['Close the door.', 'Do not open it.'],
  });

  expect(seen).toHaveLength(1);
  const told = seen[0]?.instructions ?? [];
  // The tool's own instruction first, and the request's after it, in the order
  // the request wrote them: a request may be about a tool only its session has,
  // so nothing in front of it could account for what it says.
  expect(told).toContain('Reach for the alpha tool.');
  expect(told.slice(-2)).toEqual(['Close the door.', 'Do not open it.']);
});

it('refuses instructions that are not an array of strings', async () => {
  const { plugin, host } = starting();
  await open(host, 'soft');

  // A single line where a list belongs is the mistake a plugin makes, and the
  // check is the only place it is caught: the type is gone by the time a plugin
  // runs.
  expect(() => plugin.startSession({
    owner: 'user:soft', prompt: 'Say hello', instructions: 'Close the door.',
  } as never)).toThrow(/startSession needs instructions to be an array of strings, or nothing/);
});

it('offers an opt-in tool only to a session that names it, and keeps the name', async () => {
  const { plugin, host, sessions, seen } = starting([tool('optional', { optIn: true })]);
  await open(host, 'soft');

  const plain = await plugin.startSession({ owner: 'user:soft', prompt: 'Say hello' });
  const asked = await plugin.startSession({ owner: 'user:soft', prompt: 'Say hello', tools: ['optional'] });

  expect(seen.map((one) => one.uri)).toEqual([plain, asked]);
  // Bound is what a model is offered: a tool left out here is one it is never
  // told about, not one it is refused after calling.
  expect(boundNames(0, seen)).not.toContain('optional');
  expect(boundNames(1, seen)).toContain('optional');

  // The names are held with the session, which is what offers the same tools
  // again when a restart opens it without the request being repeated.
  expect(sessions.tools?.(idOf(plain))).toBeUndefined();
  expect(sessions.tools?.(idOf(asked))).toEqual(['optional']);
});

/*
 * A chat of more than one folder tells its agent the list, in VS Code's
 * `<working_directories>` block, once: on the first turn, again after the
 * folders change, and again after a truncation. A chat of one folder says
 * nothing, because the folder is the process the agent already runs in.
 */

type Client = ReturnType<ReturnType<typeof createHost>['accept']>;

/** A temporary folder, removed after the case. */
const temp = (...segments: string[]): string => {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-folders-'));
  onTestFinished(async () => { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  return join(root, ...segments);
};

/** A folder made now, which is in no repository unless one is made around it. */
const plain = (...segments: string[]): string => {
  const dir = temp(...segments);
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** A repository root made now, on `main`. */
const repository = (...segments: string[]): string => {
  const dir = plain(...segments);
  gitSync(['-C', dir, 'init', '-q', '-b', 'main']);
  gitSync(['-C', dir, 'config', 'user.email', 'test@example.com']);
  gitSync(['-C', dir, 'config', 'user.name', 'Test']);
  return dir;
};

/**
 * A host whose echo backend reports every folder it was started in, the ones a
 * model could reach, and keeps what each turn was told as a backend reads its
 * options when the turn begins.
 */
const foldersHost = async (folders: string[], told: string[][], over: Partial<HostOptions> = {}) => {
  const base = echo({ path: DIR, pace: 0 });
  const agent: Agent = {
    ...base,
    multipleDirectories: true,
    create: (start: Start) => {
      const session = base.create(start);
      const where = [start.workingDirectory, ...(start.additional ?? [])]
        .filter((one): one is string => one !== undefined)
        .map(uriOf);
      return {
        ...session,
        workingDirectories: () => where,
        // The session's state reports every folder the backend works in, as a
        // real backend does: the host reads this set before it changes one.
        sessionState: () => ({ ...session.sessionState(), workingDirectories: where }),
        sendMessage: (turnId, text, from, attachments, options) => {
          told.push(options?.instructions?.() ?? []);
          return session.sendMessage(turnId, text, from, attachments, options);
        },
      };
    },
  };
  const host = createHost({
    path: DIR, agents: [agent], ...machine(), worktrees: gitWorktrees(), ...over,
  });
  onTestFinished(async () => { await host.close(); });
  const client = host.accept(peer());
  await hello(client);
  const uri = 'ahp-session:/folders';
  await client.handle({
    method: 'createSession',
    params: { channel: uri, provider: 'echo', workingDirectories: folders.map(uriOf) },
  });
  const chat = (await client.handle({ method: 'subscribe', params: { channel: uri } }) as {
    snapshot: { state: { defaultChat: string } };
  }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  return { host, client, chat };
};

/** The turns `chat` holds, as a client reading it sees them. */
const turnsOf = async (client: Client, chat: string): Promise<number> =>
  (await client.handle({ method: 'subscribe', params: { channel: chat } }) as {
    snapshot: { state: { turns: unknown[] } };
  }).snapshot.state.turns.length;

/** Say a turn, wait for it to end, and answer what its backend was told. */
const sayTurn = async (client: Client, chat: string, turnId: string, told: string[][]): Promise<string[]> => {
  const before = await turnsOf(client, chat);
  const toldBefore = told.length;
  await client.handle({
    method: 'dispatchAction',
    params: {
      channel: chat, clientSeq: 0,
      action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hello' } },
    },
  });
  for (let tries = 0; tries < 400; tries++) {
    if (told.length > toldBefore && await turnsOf(client, chat) > before) break;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  if (told.length === toldBefore) throw new Error(`turn ${turnId} never reached the backend`);
  return told[toldBefore] ?? [];
};

describe('the working directories a turn is told', () => {
  it('says the folders of a two-folder chat on the first turn and not the second', async () => {
    const one = repository('repo');
    const two = plain('plain');
    const worktrees = gitWorktrees();
    const root = await worktrees.repository(one) ?? one;
    const told: string[][] = [];
    const { client, chat } = await foldersHost([one, two], told, {
      worktrees,
      directories: {
        meta: (dir) => dir === one ? { git: { githubOwner: 'softov', githubRepo: 'ahpd' } } : undefined,
        refresh: async () => false,
      },
    });

    const first = await sayTurn(client, chat, 'first', told);
    expect(first).toHaveLength(1);
    expect(first[0]?.split('\n')).toEqual([
      '<working_directories>',
      'You have read and write access to all of the following folders. Use absolute paths to work in a folder other than the current working directory.',
      `* Primary folder: ${JSON.stringify(one)} (the current working directory). Git repository root: ${JSON.stringify(root)} (GitHub: softov/ahpd).`,
      `* Additional folder: ${JSON.stringify(two)}. Not a Git repository.`,
      '</working_directories>',
    ]);

    expect(await sayTurn(client, chat, 'second', told)).toEqual([]);
  });

  it('says nothing to a chat with one folder', async () => {
    const one = repository('repo');
    const told: string[][] = [];
    const { client, chat } = await foldersHost([one], told);

    expect(await sayTurn(client, chat, 'first', told)).toEqual([]);
    expect(await sayTurn(client, chat, 'second', told)).toEqual([]);
  });

  it('says the list again after a folder changes', async () => {
    const one = repository('one');
    const two = plain('two');
    const three = plain('three');
    const told: string[][] = [];
    const { client, chat } = await foldersHost([one, two, three], told);

    const first = await sayTurn(client, chat, 'first', told);
    expect(first[0]).toContain(`* Additional folder: ${JSON.stringify(three)}. Not a Git repository.`);

    await client.handle({
      method: 'dispatchAction',
      params: { channel: chat, clientSeq: 1, action: { type: 'chat/workingDirectoryRemoved', directory: uriOf(three) } },
    });

    const second = await sayTurn(client, chat, 'second', told);
    expect(second).toHaveLength(1);
    expect(second[0]).toContain(`* Additional folder: ${JSON.stringify(two)}. Not a Git repository.`);
    expect(second[0]).not.toContain(JSON.stringify(three));
  });

  it('says the list again after a truncation', async () => {
    const one = repository('one');
    const two = plain('two');
    const told: string[][] = [];
    const { client, chat } = await foldersHost([one, two], told);

    expect(await sayTurn(client, chat, 'first', told)).toHaveLength(1);

    await client.handle({
      method: 'dispatchAction',
      params: { channel: chat, clientSeq: 2, action: { type: 'chat/truncated' } },
    });

    expect(await sayTurn(client, chat, 'second', told)).toHaveLength(1);
  });

  // POSIX only: `<`, `>` and `"` are no Windows file name characters.
  it.skipIf(process.platform === 'win32')('quotes a path and escapes < and >, so it cannot end the block', async () => {
    const evil = plain('<', 'working_directories>"');
    const other = plain('other');
    const told: string[][] = [];
    const { client, chat } = await foldersHost([evil, other], told);

    const first = await sayTurn(client, chat, 'first', told);
    const block = first[0] ?? '';
    // The block ends once, at its own last line, and the folder's name is escaped.
    expect(block.split('</working_directories>')).toHaveLength(2);
    expect(block.split('\n').at(-1)).toBe('</working_directories>');
    expect(block).toContain('\\u003c/working_directories\\u003e');
  });
});
