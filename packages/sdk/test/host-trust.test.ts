import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createHost, ROOT } from '../src/host.js';
import { ensureWorkspacelessScratchDir } from '../src/index.js';
import { uriOf } from '../src/resources/fileuri.js';
import { trusted } from '../src/host/trust.js';
import { fileSessions, memorySessions } from '../src/sessions/sessions.js';
import { idOf } from '../src/sessions/catalog.js';
import { memoryAutomations } from '../src/automations/automations.js';
import { echo } from '../../../examples/echo/agent.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import type { Agent, Start } from '../src/types/agent.js';
import type { RootConfigStore } from '../src/types/host.js';
import type { Peer } from '../src/types/rpc.js';
import type { SessionStore } from '../src/types/sessions.js';
import type { Users } from '../src/types/users.js';
import type { Worktrees } from '../src/types/worktrees.js';

/*
 * What a backend is told about the folders it is handed.
 *
 * A folder VS Code has not vouched for is a folder whose project files an
 * agent must not load, and the host is the only thing that knows which those
 * are: trust arrives from a window as one value for the whole host, which the
 * last push sets and every turn reads, whoever sent it. So the start carries
 * the answer, and this is what that answer is in each of the cases the spec
 * names.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostSessionPrewarmer.ts#L166-L169
 */

const DIR = mkdtempSync(join(tmpdir(), 'ahpd-trust-'));
const A = join(DIR, 'a');
const AB = join(A, 'b');
const B = join(DIR, 'b');
mkdirSync(AB, { recursive: true });
mkdirSync(B, { recursive: true });

/** The folders every start is asked about, one of them inside another. */
const FOLDERS = [A, AB, B];

const RESOURCE = 'ahpd://users';

/** Two people, each of whom may do anything, and neither of whom is the other. */
const directory = (): Users => ({
  resource: { resource: RESOURCE, resource_name: 'ahpd users', authorization_servers: [RESOURCE], required: false },
  verify: async (token) => (token === 'ana' || token === 'bo' ? { id: token, roles: [], can: () => true } : undefined),
  list: async () => [],
  grantsOfRoles: async () => [],
  grantsOfPerson: async () => undefined,
  add: async () => {},
  roles: async () => [],
  addRole: async () => {},
  removeRole: async () => false,
  teams: async () => [],
  projects: async () => [],
  addTeam: async () => {},
  addProject: async () => {},
  removeTeam: async () => false,
  removeProject: async () => false,
  remove: async () => false,
  mint: async () => 'ana',
});

const peer = (
  answer: (method: string, params: unknown) => unknown = () => ({}),
): Peer & { notes: { method: string; params: unknown }[] } => {
  const notes: { method: string; params: unknown }[] = [];
  return {
    notes,
    send: () => {},
    notify: (method, params) => notes.push({ method, params }),
    request: async (method, params) => answer(method, params),
    answered: () => {},
    close: () => {},
  };
};

const settle = async (times = 20): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setTimeout(r, 0); });
};

type Client = ReturnType<ReturnType<typeof createHost>['accept']>;

/** What one start was told about each of the folders. */
type Told = { folder: string; trusted: boolean | undefined }[];

/**
 * The example backend, keeping what the last start was told.
 *
 * `folders` is asked of every start and is the test's own list, so a case that
 * learns a folder's name while the session starts - a worktree the host makes -
 * adds it before the backend is asked.
 */
function backend(folders: string[], listed = false) {
  const base = echo({ path: DIR, pace: 0 });
  let told: Told = [];
  const agent: Agent = {
    ...base,
    provider: 'echo',
    displayName: 'Echo backend',
    // A backend a client may add a folder to, since a host refuses a
    // `session/workingDirectorySet` before it asks anybody about the folder.
    multipleDirectories: true,
    /*
     * The one row this backend knows, so a session the daemon before this one
     * wrote can be opened by a turn - which is the whole of how browsing
     * becomes continuing. Off for a host that is making the session rather
     * than finding it, where the row is the thing being created.
     */
    ...(listed ? {
      list: async () => [{
        id: 'bo-one',
        title: 'Bo one',
        createdAt: '2026-10-06T00:00:00.000Z',
        modifiedAt: '2026-10-06T09:00:00.000Z',
        workingDirectories: [uriOf(A)],
      }],
      transcript: async () => [],
    } : {}),
    create: (start: Start) => {
      // Asked of every start rather than of the session's own folder alone,
      // because the answer is what a backend gates its project files on and a
      // folder beside the session's is a place it may also look.
      told = folders.map((folder) => ({ folder, trusted: start.trusted?.(folder) }));
      return base.create(start);
    },
  };
  return { agent, told: (): Told => told };
}

/** What the last start was told about one folder. */
const about = (told: Told, folder: string): boolean | undefined =>
  told.find((one) => one.folder === folder)?.trusted;

/**
 * An ACP-shaped backend: a session given no folder works in a scratch folder
 * of its own under the home, made as agent-acp's session makes it, and is
 * asked whether that folder is trusted. `also` are other folders the same
 * start asks about, so a case can see that only the session's own is allowed.
 */
function scratchBackend({
  listed = false, also = () => [] as string[],
}: { listed?: boolean; also?: () => string[] } = {}) {
  const base = echo({ path: DIR, pace: 0 });
  let told: Told = [];
  const agent: Agent = {
    ...base,
    provider: 'echo',
    displayName: 'Echo backend',
    ...(listed ? {
      list: async () => [{
        id: 'bo-one',
        title: 'Bo one',
        createdAt: '2026-10-06T00:00:00.000Z',
        modifiedAt: '2026-10-06T09:00:00.000Z',
        workingDirectories: [],
      }],
      transcript: async () => [],
    } : {}),
    create: (start: Start) => {
      const cwd = start.workingDirectory ?? ensureWorkspacelessScratchDir(start.uri);
      told = [cwd, ...also()].map((folder) => ({ folder, trusted: start.trusted?.(folder) }));
      return base.create(start);
    },
  };
  return { agent, told: (): Told => told };
}

/**
 * A host, and the backend behind it.
 *
 * `people` is whether the host was given a people directory at all, which is
 * what `--users` decides: without one there is nobody a connection can be, and
 * the deployment is the single-person case. `answer` is what a client says
 * when the host asks it a question, which is where a trust question lands.
 */
function serving({
  store, automations = false, listed = false, people = true, worktrees, worktreesRoot, folders = [...FOLDERS], answer = () => ({}), unattended, rootConfigStore, workspacelessFolder, scratch,
}: {
  store?: SessionStore;
  rootConfigStore?: RootConfigStore;
  unattended?: boolean;
  automations?: boolean;
  listed?: boolean;
  people?: boolean;
  worktrees?: Worktrees;
  worktreesRoot?: string | undefined;
  folders?: string[];
  answer?: (method: string, params: unknown) => unknown;
  workspacelessFolder?: 'first' | 'scratch';
  scratch?: { agent: Agent; told: () => Told };
} = {}) {
  const { agent, told } = scratch ?? backend(folders, listed);
  const host = createHost({
    path: DIR,
    agents: [agent],
    ...(people ? { users: directory() } : {}),
    ...(store === undefined ? {} : { sessions: store }),
    ...(automations ? { automations: memoryAutomations() } : {}),
    ...(worktrees === undefined ? {} : { worktrees }),
    ...(worktreesRoot === undefined ? {} : { worktreesRoot }),
    ...(unattended === undefined ? {} : { unattendedAutoApprove: unattended }),
    ...(rootConfigStore === undefined ? {} : { rootConfigStore }),
    ...(workspacelessFolder === undefined ? {} : { workspacelessFolder }),
  });
  /** Everything the host put to a client, which is where a trust question lands. */
  const asked: { method: string; params: unknown }[] = [];
  /** One connection: signed in when the host has somebody to sign in as. */
  const join = async (token?: string): Promise<Client> => {
    const client = host.accept(peer((method, params) => {
      asked.push({ method, params });
      return answer(method, params);
    }));
    // A VS Code editor window, which is the client a session's folders are
    // changed from.
    await client.handle({
      method: 'initialize',
      params: {
        clientId: token ?? 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT],
        clientInfo: { name: 'vscode-editor-window', version: '1.0.0' },
        _meta: { 'vscode.ahpSessionUris': true, 'vscode.ahpChatUris': true },
      },
    });
    if (token !== undefined && people) {
      await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: RESOURCE, token } });
    }
    return client;
  };
  const signedIn = (token: string): Promise<Client> => join(token);
  const connect = (): Promise<Client> => join();
  /** The trust questions only, since a host asks its clients other things too. */
  const questions = (): { method: string; params: unknown }[] =>
    asked.filter((one) => one.method === 'vscode/requestWorkspaceTrust');
  return { host, signedIn, connect, told, questions };
}

/** The trust one window pushed, which is that window's own. */
const trusting = (client: Client, folders: string[]) => client.handle({
  method: 'dispatchAction',
  params: {
    channel: ROOT,
    action: { type: 'root/configChanged', config: { workspaceTrust: { enabled: true, trustedUris: folders.map(uriOf) } } },
  },
});

/** The root config a client reads back, which is what every window's state shows. */
const rootOf = async (client: Client): Promise<Record<string, unknown>> =>
  ((await client.handle({ method: 'subscribe', params: { channel: ROOT } })) as { snapshot: { state: { config: { values: Record<string, unknown> } } } }).snapshot.state.config.values;

/** A push of the root config, as a settings save sends it, with `replace` where the editor sends the whole state. */
const pushing = async (client: Client, config: Record<string, unknown>, replace = false): Promise<void> => {
  await client.handle({ method: 'dispatchAction', params: { channel: ROOT, action: { type: 'root/configChanged', config, ...(replace ? { replace: true } : {}) } } });
  await settle();
};

/**
 * A session somebody asked for, in one folder, watched by the client that made
 * it, from a multi-root workspace so a window may change its folders.
 */
const opening = async (client: Client, name: string, folder: string): Promise<void> => {
  const uri = `ahp-session:/${name}`;
  await client.handle({
    method: 'createSession',
    params: {
      channel: uri, provider: 'echo', workingDirectories: [uriOf(folder)],
      _meta: { multiRoot: { workspaceFile: uriOf(join(DIR, 'work.code-workspace')) } },
    },
  });
  await client.handle({ method: 'subscribe', params: { channel: uri } });
};

/** One turn in a session's default chat, which the echo backend answers and ends. */
const saying = async (client: Client, name: string, turnId: string): Promise<void> => {
  // The chat the host minted for the session, read off its state.
  const chat = ((await client.handle({ method: 'subscribe', params: { channel: `ahp-session:/${name}` } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  await client.handle({
    method: 'dispatchAction',
    params: {
      channel: chat,
      action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hi' } },
    },
  });
  await settle(60);
};

it('tells a backend the folders the last trust push names, whichever window pushed it', async () => {
  const { signedIn, told } = serving();
  const ana = await signedIn('ana');
  const bo = await signedIn('bo');
  await trusting(ana, [A]);
  await trusting(bo, []);
  await settle();

  // B's push is the host's trust now: one value, which the last push set, so
  // A's session in the folder she trusted is in a folder the host does not.
  await opening(ana, 'ana-one', A);
  await settle();
  expect(about(told(), A)).toBe(false);
  expect(about(told(), AB)).toBe(false);

  // A pushes it again, and the folder and the one inside it are trusted for a
  // session of B's as well.
  await trusting(ana, [A]);
  await settle();
  await opening(bo, 'bo-one', A);
  await settle();
  expect(about(told(), A)).toBe(true);
  expect(about(told(), AB)).toBe(true);
  // A sibling is not a child, however much of a path the two share.
  expect(about(told(), B)).toBe(false);
});

/*
 * On a host with users, a start reads the host's trust only when the session's
 * owner sent the turn behind it, as `trustedBy` answered at e388d12f5.
 */
it('tells a session nothing is trusted when somebody other than its owner sends its turn', async () => {
  const store = memorySessions();
  const first = serving({ store });
  const bo = await first.signedIn('bo');
  await trusting(bo, []);
  await opening(bo, 'bo-one', A);
  // The chat the host minted for the session, which its record keeps for the
  // next daemon too.
  const chat = ((await bo.handle({ method: 'subscribe', params: { channel: 'ahp-session:/bo-one' } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  // One turn, so the session is a transcript the next daemon can read rather
  // than a session it has never heard of.
  await bo.handle({
    method: 'dispatchAction',
    params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 't0', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hello' } } },
  });
  await settle(60);

  /*
   * The daemon again, holding what the first one wrote: B's session is now a
   * row rather than a process, and the turn that starts it again is the one
   * `chat/turnStarted` sends into a session this host is not running.
   */
  const second = serving({ store, listed: true });
  const ana = await second.signedIn('ana');
  await trusting(ana, [A]);
  await settle();
  await ana.handle({
    method: 'dispatchAction',
    params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'go' } } },
  });
  await settle(60);

  // A's push is the host's trust, and B's session started by A reads none of it.
  expect(about(second.told(), A)).toBe(false);
});

/*
 * A start no window sent reads the host's trust as `unattendedAutoApprove`
 * says: on unless the operator turned it off.
 */
const automationTrust = async (unattended?: boolean): Promise<boolean | undefined> => {
  const { signedIn, told } = serving({ automations: true, ...(unattended === undefined ? {} : { unattended }) });
  const ana = await signedIn('ana');
  await trusting(ana, [A]);
  await settle();
  await ana.handle({
    method: 'dispatchAction',
    params: {
      channel: 'ahp-automations://',
      action: {
        type: 'automation/createRequested',
        resource: 'ahp-automation:/nightly',
        definition: {
          title: 'Nightly',
          enabled: true,
          message: { text: 'go' },
          session: { provider: 'echo', workingDirectories: [uriOf(A)] },
          triggers: [],
        },
      },
    },
  });
  await ana.handle({
    method: 'runAutomation',
    params: { channel: 'ahp-automations://', automation: 'ahp-automation:/nightly', requestId: 'r' },
  });
  await settle(60);

  return about(told(), A);
};

it('tells an automation the folders the host trusts, though no window sent it', async () => {
  // The automation's session reads the trust ana pushed, as unattendedAutoApprove is on by default.
  expect(await automationTrust()).toBe(true);
});

it('tells an automation nothing is trusted when unattendedAutoApprove is off', async () => {
  expect(await automationTrust(false)).toBe(false);
});

/*
 * A host started without `--users` reads the same one value: every start reads
 * the host's trust, an automation's among them, as the reference host reads it
 * for every session it starts.
 */
it('reads a window\'s push on a host with no people directory', async () => {
  const { connect, told } = serving({ people: false });
  const window = await connect();
  await trusting(window, [A]);
  await settle();

  await opening(window, 'one', A);
  await settle();
  expect(about(told(), A)).toBe(true);
  expect(about(told(), AB)).toBe(true);
  expect(about(told(), B)).toBe(false);
});

it('tells an automation on a host with no people directory the folders the host trusts', async () => {
  const { connect, told } = serving({ people: false, automations: true });
  const window = await connect();
  await trusting(window, [A]);
  await settle();
  await window.handle({
    method: 'dispatchAction',
    params: {
      channel: 'ahp-automations://',
      action: {
        type: 'automation/createRequested',
        resource: 'ahp-automation:/nightly',
        definition: {
          title: 'Nightly',
          enabled: true,
          message: { text: 'go' },
          session: { provider: 'echo', workingDirectories: [uriOf(A)] },
          triggers: [],
        },
      },
    },
  });
  await window.handle({
    method: 'runAutomation',
    params: { channel: 'ahp-automations://', automation: 'ahp-automation:/nightly', requestId: 'r' },
  });
  await settle(60);

  // No connection sent it, and the host's trust is one value for every
  // session: the folder the window pushed is trusted, and a sibling is not.
  expect(about(told(), A)).toBe(true);
  expect(about(told(), B)).toBe(false);
});

/*
 * A worktree this host made in its repository's `<repo>.worktrees` reads its
 * repository's trust beside its own, and one under a configured root reads
 * its own alone, as VS Code's host grants a session's working directory its
 * trust.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotSessionLauncher.ts#L512-L520
 */

/**
 * A git port that makes nothing, watching the paths the host asks it for.
 *
 * `make` runs before the host hands the path on, so a test's folder list holds
 * the worktree's name by the time the start that runs in it asks.
 */
const worktreesMaking = (made: string[], make?: (path: string) => void): Worktrees => ({
  repository: async (dir) => dir,
  branches: async () => ['main'],
  create: async (one) => { made.push(one.path); make?.(one.path); },
  dirty: async () => false,
  remove: async () => {},
  gitDir: async () => undefined,
});

/** A session started in a worktree of `A`, under `worktreesRoot` where one is given, and what its backend was told. */
const inWorktree = async (vouching: string[], worktreesRoot?: string) => {
  const made: string[] = [];
  const folders = [...FOLDERS];
  const { signedIn, told } = serving({ folders, worktrees: worktreesMaking(made, (path) => folders.push(path)), worktreesRoot });
  const ana = await signedIn('ana');
  await trusting(ana, vouching);
  await settle();
  await ana.handle({
    method: 'createSession',
    params: {
      channel: 'ahp-session:/tree',
      provider: 'echo',
      config: { isolation: 'worktree' },
      workingDirectories: [uriOf(A)],
    },
  });
  // Its first message, at which a worktree session's tree is made, on the chat
  // the host minted for it.
  const tree = ((await ana.handle({ method: 'subscribe', params: { channel: 'ahp-session:/tree' } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  await ana.handle({
    method: 'dispatchAction',
    params: { channel: tree, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'hi', origin: { kind: 'user' } } } },
  });
  await settle(60);
  return { tree: made[0] as string, told };
};

it('trusts the worktree of a repository the window vouched for', async () => {
  const { tree, told } = await inWorktree([A]);
  expect(tree).toContain('.worktrees');
  // Beside A rather than under it, and trusted all the same: the repository
  // the worktree was cut from is what the window vouched for.
  expect(about(told(), tree)).toBe(true);
});

it('tells a session in a worktree nothing is trusted when the repository is not', async () => {
  const { tree, told } = await inWorktree([]);
  expect(about(told(), tree)).toBe(false);
});

it('tells a session in a worktree under a configured root that it is not trusted, its repository trusted or not', async () => {
  const { tree, told } = await inWorktree([A], join(DIR, 'trees'));
  expect(tree.startsWith(join(DIR, 'trees'))).toBe(true);
  expect(about(told(), tree)).toBe(false);
});

/*
 * The question goes to the window whose action needs it every time it is
 * required, nothing looked up first, as VS Code's host requires workspace
 * trust of the client that started a conversion: a window that trusts the
 * folder already answers at once.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/sessionWorkspaceConversion/sessionWorkspaceConversionService.ts#L862-L873
 */
it('asks the window about a folder its pushed trust names already', async () => {
  const { signedIn, questions } = serving({ answer: () => ({ trusted: true }) });
  const ana = await signedIn('ana');
  await trusting(ana, [A, B]);
  await opening(ana, 'ana-one', A);
  await saying(ana, 'ana-one', 't1');

  await ana.handle({
    method: 'dispatchAction',
    params: { channel: 'ahp-session:/ana-one', action: { type: 'session/workingDirectorySet', directory: uriOf(B) } },
  });
  await settle(60);

  expect(questions()).toEqual([{ method: 'vscode/requestWorkspaceTrust', params: { workspace: uriOf(B) } }]);
});

/*
 * A move that makes a worktree asks about it before it is made: with its
 * repository as the trusted parent a window trusts it by where it is in the
 * repository's `<repo>.worktrees`, and as itself under a configured root, as
 * VS Code's host asks the client that started a conversion.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/sessionWorkspaceConversion/sessionWorkspaceConversionService.ts#L975-L977
 */
describe('a move that makes a worktree', () => {
  /** A worktree session in A moved to B by its window, and the questions its window was put. */
  const moved = async (worktreesRoot?: string) => {
    const made: string[] = [];
    const folders = [...FOLDERS];
    const { signedIn, questions } = serving({
      folders, worktrees: worktreesMaking(made, (path) => folders.push(path)), worktreesRoot, answer: () => ({ trusted: true }),
    });
    const ana = await signedIn('ana');
    await trusting(ana, [A]);
    await ana.handle({
      method: 'createSession',
      params: { channel: 'ahp-session:/tree', provider: 'echo', config: { isolation: 'worktree' }, workingDirectories: [uriOf(A)] },
    });
    await saying(ana, 'tree', 't1');
    // The session works in the tree its first message made, which is the
    // folder its window moves.
    await ana.handle({
      method: 'dispatchAction',
      params: { channel: 'ahp-session:/tree', action: { type: 'session/workingDirectoryReplaced', directory: uriOf(made[0] as string), replacement: uriOf(B) } },
    });
    await settle(60);
    return { tree: made.at(-1) as string, questions: questions() };
  };

  it('asks about a worktree in its repository\'s <repo>.worktrees with the repository as its trusted parent', async () => {
    const { tree, questions } = await moved();
    expect(tree.startsWith(`${B}.worktrees`)).toBe(true);
    expect(questions).toEqual([
      { method: 'vscode/requestWorkspaceTrust', params: { workspace: uriOf(B) } },
      { method: 'vscode/requestWorkspaceTrust', params: { workspace: uriOf(tree), trustedParent: uriOf(B) } },
    ]);
  });

  it('asks about a worktree under a configured root as itself', async () => {
    const { tree, questions } = await moved(join(DIR, 'trees'));
    expect(tree.startsWith(join(DIR, 'trees'))).toBe(true);
    expect(questions).toEqual([
      { method: 'vscode/requestWorkspaceTrust', params: { workspace: uriOf(B) } },
      { method: 'vscode/requestWorkspaceTrust', params: { workspace: uriOf(tree) } },
    ]);
  });
});

/*
 * A window that says yes to a folder puts it into its own trust settings and
 * pushes them ahead of its answer, so the backend a move starts reads the
 * folder in the host's trust, as VS Code's window answers.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/browser/agentHostProtocolClient.ts#L3297-L3333
 */
it('tells the backend restarted in a folder the window pushed with its yes that it is trusted', async () => {
  let push: (() => Promise<unknown>) | undefined;
  const { signedIn, told, questions } = serving({
    answer: async () => {
      await push?.();
      return { trusted: true };
    },
  });
  const ana = await signedIn('ana');
  push = () => trusting(ana, [A, B]);
  await trusting(ana, [A]);
  await opening(ana, 'ana-one', A);
  await saying(ana, 'ana-one', 't1');
  expect(about(told(), B)).toBe(false);

  await ana.handle({
    method: 'dispatchAction',
    params: { channel: 'ahp-session:/ana-one', action: { type: 'session/workingDirectorySet', directory: uriOf(B) } },
  });
  await settle(60);

  // Asked, because B is not a folder this window pushed.
  expect(questions()).toEqual([{ method: 'vscode/requestWorkspaceTrust', params: { workspace: uriOf(B) } }]);
  // And the backend started again in B at the next turn reads B in the trust
  // the window pushed with its yes.
  await saying(ana, 'ana-one', 't2');
  expect(about(told(), B)).toBe(true);
});

/*
 * The host keeps no trust answer: a yes lets the move that asked go on and is
 * recorded nowhere, as VS Code's host uses a trust answer for the conversion
 * that asked.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/sessionWorkspaceConversion/sessionWorkspaceConversionService.ts#L862-L873
 */
it('tells the backend restarted in a folder the window said yes to and never pushed that it is not trusted', async () => {
  const { signedIn, told, questions } = serving({ answer: () => ({ trusted: true }) });
  const ana = await signedIn('ana');
  await trusting(ana, [A]);
  await opening(ana, 'ana-one', A);
  await saying(ana, 'ana-one', 't1');

  await ana.handle({
    method: 'dispatchAction',
    params: { channel: 'ahp-session:/ana-one', action: { type: 'session/workingDirectorySet', directory: uriOf(B) } },
  });
  await settle(60);

  // The yes moved the session: its next turn starts the backend in B.
  expect(questions()).toEqual([{ method: 'vscode/requestWorkspaceTrust', params: { workspace: uriOf(B) } }]);
  await saying(ana, 'ana-one', 't2');
  expect(about(told(), B)).toBe(false);
});

it('asks about a folder that only begins like one the window trusted', async () => {
  const { signedIn, questions } = serving({ answer: () => ({ trusted: false }) });
  const ana = await signedIn('ana');
  await trusting(ana, [A]);
  await opening(ana, 'ana-one', A);
  await saying(ana, 'ana-one', 't1');

  // Written by hand rather than with `join` or `uriOf`, which resolve `..`
  // themselves: this is a URI a client can send, and reading it as the folder
  // it names is the host's job.
  const outOfA = `file://${A}/../../etc`;
  await ana.handle({
    method: 'dispatchAction',
    params: { channel: 'ahp-session:/ana-one', action: { type: 'session/workingDirectorySet', directory: outOfA } },
  });
  await settle(60);

  // Not a folder under A, so it is asked about like any other folder nobody
  // vouched for - and asked about as the folder it lands in.
  expect(questions()).toEqual([
    { method: 'vscode/requestWorkspaceTrust', params: { workspace: uriOf(join(dirname(dirname(A)), 'etc')) } },
  ]);
});

/*
 * The folders a window vouched for are read as the folders they name, not as
 * the text they were written as - decision `a-folder-is-compared-by-its-target`.
 * Without that, `..` walks out of a trusted folder and a symlink inside one
 * opens whatever it points at.
 */
describe('the folders a window vouched for, read as the folders they name', () => {
  const ROOT = mkdtempSync(join(tmpdir(), 'ahpd-named-'));
  const inside = join(ROOT, 'inside');
  const below = join(inside, 'under');
  const outside = join(ROOT, 'outside');
  mkdirSync(below, { recursive: true });
  mkdirSync(outside, { recursive: true });
  // A junction on Windows, as the source makes one: a directory link there is
  // a reparse point, and one made without the type needs a privilege the
  // runner may not have.
  symlinkSync(outside, join(inside, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  /** What a window pushes when it trusts these folders and no others. */
  const vouching = (folders: string[]): unknown => ({ enabled: true, trustedUris: folders.map(uriOf) });

  it('reads a folder that walks out of a trusted one as the folder it lands in', () => {
    // Written as text, since `join` would resolve the `..` before it is read.
    expect(trusted(`${inside}/../outside`, vouching([inside]))).toBe(false);
    expect(trusted(`${inside}/../inside/under`, vouching([inside]))).toBe(true);
  });

  it('reads a folder under a symlink out of a trusted one as its target', () => {
    expect(trusted(join(inside, 'link'), vouching([inside]))).toBe(false);
    expect(trusted(join(inside, 'link', 'deeper'), vouching([inside]))).toBe(false);
  });

  it('trusts a folder in this system\'s own spelling, and not a sibling that shares its prefix', () => {
    // `C:\...` on Windows: a folder there was never absolute to a check that
    // read only `/`, so no window could vouch for one.
    expect(trusted(inside, vouching([inside]))).toBe(true);
    expect(trusted(below, vouching([inside]))).toBe(true);
    expect(trusted(`${inside}x`, vouching([inside]))).toBe(false);
  });

  // Windows and macOS read a folder's name without regard to case, so a
  // window's URI in another case still names the folder there, as VS Code
  // ignores a path's case on both.
  // https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostWorkspaceTrust.ts#L14-L33
  it.runIf(process.platform === 'win32' || process.platform === 'darwin')('trusts a folder vouched for in another case, on Windows and macOS', () => {
    expect(trusted(inside, { enabled: true, trustedUris: [uriOf(inside.toUpperCase())] })).toBe(true);
  });

  /*
   * VS Code compares a trusted URI's authority as part of the URI, so an entry
   * naming any authority, `localhost` among them, is not a folder here.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostWorkspaceTrust.ts#L14-L33
   */
  it('trusts nothing for an entry that names no folder on this machine, or names an authority', () => {
    expect(trusted(inside, { enabled: true, trustedUris: [''] })).toBe(false);
    expect(trusted(inside, { enabled: true, trustedUris: ['file://'] })).toBe(false);
    // Built from the URI rather than the path, so a Windows path's drive is
    // where a URI puts it.
    const named = (host: string): string => uriOf(inside).replace('file://', `file://${host}`);
    expect(trusted(inside, { enabled: true, trustedUris: [named('elsewhere')] })).toBe(false);
    expect(trusted(inside, { enabled: true, trustedUris: [named('localhost')] })).toBe(false);
    // And one bad entry beside a good one does not take the good one with it.
    expect(trusted(inside, { enabled: true, trustedUris: ['file://elsewhere/a', uriOf(inside)] })).toBe(true);
  });
});

/*
 * The person who runs this computer allows one folder in the host's own
 * config, and that folder is trusted with no window connected at all - which
 * is the Hightea case, where no client of ours can push `workspaceTrust`.
 * Exact folder only: what @cpo's words ask for is "only that folder, never the
 * whole computer", so a folder under it and one beside it are not it.
 */
it('trusts the folder the host owner allowed, as itself and no folder under it', async () => {
  const host = serving({ rootConfigStore: { read: () => ({ trustedFolders: [A] }), write: () => {} } });
  const bo = await host.signedIn('bo');
  await opening(bo, 'owner-one', A);
  await settle();
  expect(about(host.told(), A)).toBe(true);
  await opening(bo, 'owner-under', AB);
  await settle();
  expect(about(host.told(), AB)).toBe(false);
  await opening(bo, 'owner-beside', B);
  await settle();
  expect(about(host.told(), B)).toBe(false);
});

/*
 * @cto 9b781ff3 (hh #48756): their yes and their No count at the next start,
 * with no restart, and the list a client is shown says the same.
 */
it('reads the owner\'s folders again at every start, and shows the same list', async () => {
  let allowed: string[] | undefined;
  const host = serving({ rootConfigStore: { read: () => ({ refusedPlaces: [B] }), write: () => {}, trustedFolders: () => allowed } });
  const bo = await host.signedIn('bo');
  for (const [name, now, trusts] of [['none', undefined, false], ['yes', [A], true], ['no', [], false], ['place', [B], false]] as const) {
    allowed = now === undefined ? undefined : [...now];
    const folder = name === 'place' ? B : A;
    await opening(bo, `again-${name}`, folder);
    await settle();
    expect(about(host.told(), folder), name).toBe(trusts);
    expect((await rootOf(bo)).trustedFolders, name).toEqual(allowed);
  }
});

/** The red control for the case above: the same tree, the key taken out. */
it('is untrusted with the key taken out of the store', async () => {
  const host = serving({ rootConfigStore: { read: () => ({}), write: () => {} } });
  const bo = await host.signedIn('bo');
  await opening(bo, 'owner-one', A);
  await settle();
  expect(about(host.told(), A)).toBe(false);
});

/*
 * A folder inside the trusted one that is a link out of it is the folder
 * outside, because both sides are read as what they name, links followed.
 */
it('refuses a folder whose link leads out of the trusted one', async () => {
  const out = join(A, 'out');
  symlinkSync(B, out);
  const host = serving({ rootConfigStore: { read: () => ({ trustedFolders: [A] }), write: () => {} } });
  const bo = await host.signedIn('bo');
  await opening(bo, 'owner-link', out);
  await settle();
  // Read as the folder it names, the link is B, and B is not the folder the
  // owner allowed.
  expect(about(host.told(), B)).toBe(false);
});

/*
 * Whatever starts this host names the places no agent may work in - the
 * machine's secrets list is the launcher's to know, and this host must not keep
 * a copy of it. A folder the owner allowed that is one of those places, lies
 * inside one, or holds one is not trusted, whichever way it reached the list.
 */
it('refuses the owner\'s folder when it is a place the launcher refused', async () => {
  const host = serving({
    rootConfigStore: { read: () => ({ trustedFolders: [A, B], refusedPlaces: [A] }), write: () => {} },
  });
  const bo = await host.signedIn('bo');
  await opening(bo, 'owner-refused', A);
  await settle();
  expect(about(host.told(), A)).toBe(false);
  // A folder beside it, touching no place, is still the owner's to allow.
  await opening(bo, 'owner-kept', B);
  await settle();
  expect(about(host.told(), B)).toBe(true);
});

it('refuses the owner\'s folder when it lies inside a refused place, or holds one', async () => {
  const inside = serving({
    folders: [AB, A],
    rootConfigStore: { read: () => ({ trustedFolders: [AB], refusedPlaces: [A] }), write: () => {} },
  });
  const bo = await inside.signedIn('bo');
  await opening(bo, 'owner-inside', AB);
  await settle();
  expect(about(inside.told(), AB)).toBe(false);

  // The folder above a place would let an agent reach it, so it is refused too.
  const holding = serving({
    folders: [DIR, A],
    rootConfigStore: { read: () => ({ trustedFolders: [DIR], refusedPlaces: [A] }), write: () => {} },
  });
  const ana = await holding.signedIn('bo');
  await opening(ana, 'owner-holding', DIR);
  await settle();
  expect(about(holding.told(), DIR)).toBe(false);
});

/*
 * The places are the launcher's, not a client's: a push naming them is not
 * applied and the echo carries what the host holds, as the owner's folders do.
 */
it('does not take the refused places from a client push', async () => {
  const host = serving({ rootConfigStore: { read: () => ({ trustedFolders: [A], refusedPlaces: [] }), write: () => {} } });
  const bo = await host.signedIn('bo');
  await settle();
  await bo.handle({
    method: 'dispatchAction',
    params: { channel: ROOT, action: { type: 'root/configChanged', config: { refusedPlaces: [A] } } },
  });
  await settle();
  await opening(bo, 'owner-still', A);
  await settle();
  expect(about(host.told(), A)).toBe(true);
  const root = (await bo.handle({ method: 'subscribe', params: { channel: ROOT } })) as { snapshot: { state: { config: { values: Record<string, unknown> } } } };
  expect(root.snapshot.state.config.values.refusedPlaces).toEqual([]);
});

/*
 * A chat without a project works in a scratch folder this host made under its
 * own home, and a window trusts it by pushing it. On our hosts that home sits
 * inside a place the launcher refused, so this is the case @dev/15 found: the
 * list gates the owner's settings, and a window's push still trusts the folder.
 */
it('a window\'s push still reaches a scratch folder inside a refused place (the known gap, #48276)', async () => {
  const scratch = join(A, 'state', 'ahpd', 'ahpd-claude-stone', 'home', '.copilot', 'chats', 'c1');
  mkdirSync(scratch, { recursive: true });
  const host = serving({ folders: [scratch, A], rootConfigStore: { read: () => ({ trustedFolders: [A], refusedPlaces: [A] }), write: () => {} } });
  const ana = await host.signedIn('ana');
  await trusting(ana, [scratch]);
  await opening(ana, 'ana-scratch', scratch);
  await saying(ana, 'ana-scratch', 't1');
  // The push is the scratch folder's answer; the place it lies in is still not
  // the owner's to allow, and a folder beside it the push did not name is not.
  expect(about(host.told(), scratch)).toBe(true);
  expect(about(host.told(), A)).toBe(false);
});

/*
 * A grant kept with a session is the plugin's, not the owner's setting, so the
 * launcher's list is not asked of it: a session a plugin had trusted in a
 * folder that is a refused place starts trusted, as it did before this change.
 */
it('a grant a session kept still reaches a refused place (the known gap, #48276)', async () => {
  const store = memorySessions();
  const first = serving({ store });
  const bo = await first.signedIn('bo');
  await opening(bo, 'bo-one', A);
  const chat = ((await bo.handle({ method: 'subscribe', params: { channel: 'ahp-session:/bo-one' } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  await bo.handle({
    method: 'dispatchAction',
    params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 't0', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hello' } } },
  });
  await settle(60);
  // The grant a plugin's `session:trust` request keeps with the session.
  store.setTrustedFolder?.(idOf('ahp-session:/bo-one'), A);

  // The host that starts the session again reads the kept grant, and A refused
  // is not the owner's route.
  const refused = serving({ store, listed: true, rootConfigStore: { read: () => ({ refusedPlaces: [A] }), write: () => {} } });
  const refusedBo = await refused.signedIn('bo');
  await refusedBo.handle({
    method: 'dispatchAction',
    params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'go' } } },
  });
  await settle(60);
  expect(about(refused.told(), A)).toBe(true);
});

/*
 * A settings save may replace the whole root config, and the owner's keys are
 * not the pusher's to clear: @dev/32's review found a replace that took the
 * trusted folder out of the running host until a restart, while every client's
 * state still listed it.
 */
it('keeps the owner\'s folder through a push that replaces the whole root config', async () => {
  const host = serving({ rootConfigStore: { read: () => ({ trustedFolders: [A], refusedPlaces: ['/nowhere'] }), write: () => {} } });
  const bo = await host.signedIn('bo');
  await settle();
  await pushing(bo, { defaultShell: '/bin/dash' }, true);
  const said = (await rootOf(bo)).trustedFolders;
  await opening(bo, 'rv-one', A);
  await settle();
  expect({ said, trusted: about(host.told(), A) }).toEqual({ said: [A], trusted: true });
});

/** The control for the case above: the push's own keys land, and a push without `replace` changes no folder. */
it('applies a replacing push\'s own keys, and keeps the folder through one that replaces nothing', async () => {
  const replacing = serving({ rootConfigStore: { read: () => ({ trustedFolders: [A] }), write: () => {} } });
  const bo = await replacing.signedIn('bo');
  await settle();
  await pushing(bo, { defaultShell: '/bin/dash' }, true);
  expect((await rootOf(bo)).defaultShell).toBe('/bin/dash');

  const plain = serving({ rootConfigStore: { read: () => ({ trustedFolders: [A] }), write: () => {} } });
  const ana = await plain.signedIn('ana');
  await settle();
  await pushing(ana, { defaultShell: '/bin/dash' });
  await opening(ana, 'rv-zero', A);
  await settle();
  expect(about(plain.told(), A)).toBe(true);
});

/*
 * The echo of the owner's keys is the host's, never the push's: a host holding
 * none says none, so a window's state cannot show a folder that is not trusted.
 */
it('says back no owner\'s folder a host holds none of, when a push names one', async () => {
  const host = serving({ rootConfigStore: { read: () => ({}), write: () => {} } });
  const bo = await host.signedIn('bo');
  await settle();
  await pushing(bo, { trustedFolders: [B] });
  const said = (await rootOf(bo)).trustedFolders;
  await opening(bo, 'rv-two', B);
  await settle();
  expect({ said, trusted: about(host.told(), B) }).toEqual({ said: undefined, trusted: false });
});

/*
 * The folder is kept as the real path it was written as, and read as that path
 * at each start: a name later swapped for a link opens the folder it was
 * written as, not whatever it points at now.
 */
it('does not trust the target of a stored folder that was later swapped for a link', async () => {
  const was = join(DIR, 'was');
  const other = join(DIR, 'other');
  mkdirSync(other);
  symlinkSync(other, was);
  const host = serving({ folders: [other], rootConfigStore: { read: () => ({ trustedFolders: [was] }), write: () => {} } });
  const bo = await host.signedIn('bo');
  await opening(bo, 'rv-three', other);
  await settle();
  expect(about(host.told(), other)).toBe(false);
});

/*
 * Only the owner's terminal writes the key. A client's push naming it is not
 * applied, and the echo carries what the host holds, as a daemon key's echo
 * carries the port's answer - a settings editor re-pushes every property it
 * draws on a save, so this is said back rather than refused.
 */
it('does not take the owner\'s folders from a client push, and says back what the host holds', async () => {
  const host = serving({ rootConfigStore: { read: () => ({ trustedFolders: [A] }), write: () => {} } });
  const bo = await host.signedIn('bo');
  await settle();
  await bo.handle({
    method: 'dispatchAction',
    params: { channel: ROOT, action: { type: 'root/configChanged', config: { trustedFolders: [B] } } },
  });
  await settle();
  // The pushed folder is not trusted, and the owner's still is.
  await opening(bo, 'owner-pushed', B);
  await settle();
  expect(about(host.told(), B)).toBe(false);
  await opening(bo, 'owner-held', A);
  await settle();
  expect(about(host.told(), A)).toBe(true);
  // What the root says is what the host holds, not what the client sent.
  const root = (await bo.handle({ method: 'subscribe', params: { channel: ROOT } })) as { snapshot: { state: { config: { values: Record<string, unknown> } } } };
  expect(root.snapshot.state.config.values.trustedFolders).toEqual([A]);
});

/*
 * #48963: a chat with no project works in a folder the host made for it, which
 * did not exist before the session did, so nobody could have allowed it. The
 * ruling (d7df91c3) says that folder counts as allowed, under five limits:
 * exactly this session's path after following links; only a folder the host
 * made new or has kept for this session since; only this check; the host
 * knows it by itself, also after a restart; and an owner's no still wins.
 */
describe('a chat folder the host made itself (#48963)', () => {
  /** A home of the case's own, so the session's scratch folder lives in none else. */
  const homed = (): string => {
    const home = mkdtempSync(join(tmpdir(), 'ahpd-trust-home-'));
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    onTestFinished(async () => {
      vi.unstubAllEnvs();
      await clearFolderSoon(home);
    });
    return home;
  };
  /** The scratch folder a session id names under a home. */
  const scratchOf = (home: string, id: string): string => join(home, '.copilot', 'chats', id);
  /** The chat channel of a session, as its state names it. */
  const chatOf = async (client: Client, name: string): Promise<string> =>
    ((await client.handle({ method: 'subscribe', params: { channel: `ahp-session:/${name}` } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;
  /** A turn in that chat, which the echo backend answers and ends. */
  const turning = async (client: Client, chat: string, turnId: string): Promise<void> => {
    await client.handle({
      method: 'dispatchAction',
      params: { channel: chat, action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hi' } } },
    });
    await settle(60);
  };

  it('trusts the session\'s own scratch folder, and never its parent, a child, a sibling or a lookalike', async () => {
    const home = homed();
    const own = scratchOf(home, 'bo-one');
    const parent = join(home, '.copilot', 'chats');
    const child = join(own, 'inside');
    const sibling = scratchOf(home, 'someone-else');
    const lookalike = join(DIR, 'lookalike');
    const { agent, told } = scratchBackend({ also: () => [parent, child, sibling, lookalike] });
    const host = serving({ scratch: { agent, told } });
    const bo = await host.signedIn('bo');
    await bo.handle({ method: 'createSession', params: { channel: 'ahp-session:/bo-one', provider: 'echo' } });
    await settle();
    expect({
      own: about(told(), own),
      others: [parent, child, sibling, lookalike].map((one) => about(told(), one)),
    }).toEqual({ own: true, others: [false, false, false, false] });
  });

  it('trusts the scratch folder through a link in its path, as the folder it names', async () => {
    const real = mkdtempSync(join(tmpdir(), 'ahpd-trust-real-'));
    const linked = `${real}-link`;
    symlinkSync(real, linked);
    vi.stubEnv('HOME', linked);
    vi.stubEnv('USERPROFILE', linked);
    onTestFinished(async () => {
      vi.unstubAllEnvs();
      await clearFolderSoon(real);
      rmSync(linked, { force: true });
    });
    const spelled = scratchOf(real, 'bo-one');
    const { agent, told } = scratchBackend({ also: () => [spelled] });
    const host = serving({ scratch: { agent, told } });
    const bo = await host.signedIn('bo');
    await bo.handle({ method: 'createSession', params: { channel: 'ahp-session:/bo-one', provider: 'echo' } });
    await settle();
    expect({ asked: about(told(), scratchOf(linked, 'bo-one')), spelled: about(told(), spelled) })
      .toEqual({ asked: true, spelled: true });
  });

  it('refuses a scratch folder that was already there when the session started', async () => {
    const home = homed();
    const own = scratchOf(home, 'bo-one');
    mkdirSync(own, { recursive: true });
    const { agent, told } = scratchBackend();
    const host = serving({ scratch: { agent, told } });
    const bo = await host.signedIn('bo');
    await bo.handle({ method: 'createSession', params: { channel: 'ahp-session:/bo-one', provider: 'echo' } });
    await settle();
    expect(about(told(), own)).toBe(false);
  });

  it('trusts the host-made scratch folder under workspacelessFolder scratch, and refuses one already there', async () => {
    const home = homed();
    const fresh = scratchBackend();
    const made = serving({ scratch: fresh, workspacelessFolder: 'scratch' });
    const bo = await made.signedIn('bo');
    await bo.handle({ method: 'createSession', params: { channel: 'ahp-session:/bo-one', provider: 'echo' } });
    await settle();
    expect(about(fresh.told(), scratchOf(home, 'bo-one'))).toBe(true);

    mkdirSync(scratchOf(home, 'bo-two'), { recursive: true });
    const kept = scratchBackend();
    const host = serving({ scratch: kept, workspacelessFolder: 'scratch' });
    const ana = await host.signedIn('ana');
    await ana.handle({ method: 'createSession', params: { channel: 'ahp-session:/bo-two', provider: 'echo' } });
    await settle();
    expect(about(kept.told(), scratchOf(home, 'bo-two'))).toBe(false);
  });

  it('trusts the scratch folder after a restart only while the host\'s own record of making it is there', async () => {
    const home = homed();
    const own = scratchOf(home, 'bo-one');
    const store = memorySessions();
    const first = serving({ store, scratch: scratchBackend() });
    const bo = await first.signedIn('bo');
    await bo.handle({ method: 'createSession', params: { channel: 'ahp-session:/bo-one', provider: 'echo' } });
    const chat = await chatOf(bo, 'bo-one');
    await turning(bo, chat, 't0');
    expect(about(first.told(), own)).toBe(true);
    expect(store.ownScratchFolder?.('bo-one')).toBeDefined();

    const again = serving({ store, scratch: scratchBackend({ listed: true }) });
    const boAgain = await again.signedIn('bo');
    await turning(boAgain, chat, 't1');
    expect(about(again.told(), own)).toBe(true);

    for (const record of [undefined, join(DIR, 'elsewhere')]) {
      store.setOwnScratchFolder?.('bo-one', record);
      const refused = serving({ store, scratch: scratchBackend({ listed: true }) });
      const who = await refused.signedIn('bo');
      await turning(who, chat, record === undefined ? 't-none' : 't-other');
      expect({ record, trusted: about(refused.told(), own) }).toEqual({ record, trusted: false });
    }
  });

  it('refuses the scratch folder once it is swapped for a link to another folder', async () => {
    const home = homed();
    const own = scratchOf(home, 'bo-one');
    const store = memorySessions();
    const first = serving({ store, scratch: scratchBackend() });
    const bo = await first.signedIn('bo');
    await bo.handle({ method: 'createSession', params: { channel: 'ahp-session:/bo-one', provider: 'echo' } });
    const chat = await chatOf(bo, 'bo-one');
    await turning(bo, chat, 't0');
    expect(about(first.told(), own)).toBe(true);

    const elsewhere = join(DIR, 'elsewhere-home');
    mkdirSync(elsewhere, { recursive: true });
    rmSync(own, { recursive: true, force: true });
    symlinkSync(elsewhere, own);

    const again = serving({ store, scratch: scratchBackend({ listed: true }) });
    const who = await again.signedIn('bo');
    await turning(who, chat, 't1');
    expect(about(again.told(), own)).toBe(false);
  });

  it('leaves the host-made scratch folder refused when the owner refused it or a parent of it', async () => {
    const home = homed();
    const allowed = await (async () => {
      const { agent, told } = scratchBackend();
      const host = serving({ scratch: { agent, told }, rootConfigStore: { read: () => ({ refusedPlaces: [DIR] }), write: () => {} } });
      const bo = await host.signedIn('bo');
      await bo.handle({ method: 'createSession', params: { channel: 'ahp-session:/bo-one', provider: 'echo' } });
      await settle();
      return about(told(), scratchOf(home, 'bo-one'));
    })();
    expect(allowed).toBe(true);

    const cases: [string, string][] = [
      ['bo-two', scratchOf(home, 'bo-two')],
      ['bo-three', join(home, '.copilot', 'chats')],
      ['bo-four', home],
    ];
    for (const [name, refused] of cases) {
      const { agent, told } = scratchBackend();
      const host = serving({ scratch: { agent, told }, rootConfigStore: { read: () => ({ refusedPlaces: [refused] }), write: () => {} } });
      const bo = await host.signedIn('bo');
      await bo.handle({ method: 'createSession', params: { channel: `ahp-session:/${name}`, provider: 'echo' } });
      await settle();
      expect({ name, trusted: about(told(), scratchOf(home, name)) }).toEqual({ name, trusted: false });
    }
  });

  it('keeps the walls as they were: another person\'s turn gets the scratch folder trusted and nothing a window pushed', async () => {
    const home = homed();
    const own = scratchOf(home, 'bo-one');
    const store = memorySessions();
    const first = serving({ store, scratch: scratchBackend() });
    const bo = await first.signedIn('bo');
    await bo.handle({ method: 'createSession', params: { channel: 'ahp-session:/bo-one', provider: 'echo' } });
    const chat = await chatOf(bo, 'bo-one');
    await turning(bo, chat, 't0');
    expect(about(first.told(), own)).toBe(true);

    const second = serving({ store, scratch: scratchBackend({ listed: true, also: () => [A] }) });
    const ana = await second.signedIn('ana');
    await trusting(ana, [A]);
    await settle();
    await turning(ana, chat, 't1');
    expect({ scratch: about(second.told(), own), pushed: about(second.told(), A) }).toEqual({ scratch: true, pushed: false });
  });

  it('does not trust a folder a client names instead of the session\'s own scratch path', async () => {
    const home = homed();
    const own = scratchOf(home, 'bo-one');
    const { agent, told } = scratchBackend();
    const host = serving({ scratch: { agent, told } });
    const bo = await host.signedIn('bo');
    await bo.handle({ method: 'createSession', params: { channel: 'ahp-session:/bo-one', provider: 'echo' } });
    await settle();
    expect(about(told(), own)).toBe(true);
    // A second session whose client names the first session's scratch folder.
    await bo.handle({ method: 'createSession', params: { channel: 'ahp-session:/bo-two', provider: 'echo', workingDirectories: [uriOf(own)] } });
    await settle();
    expect(about(told(), own)).toBe(false);
  });

  it('keeps the host\'s record of the scratch folder it made in a file store across a restart', async () => {
    const home = homed();
    const dir = mkdtempSync(join(tmpdir(), 'ahpd-trust-store-'));
    onTestFinished(async () => { await clearFolderSoon(dir); });
    const store = fileSessions({ dir });
    onTestFinished(() => { store.close?.(); });
    const first = serving({ store, scratch: scratchBackend() });
    const bo = await first.signedIn('bo');
    await bo.handle({ method: 'createSession', params: { channel: 'ahp-session:/bo-one', provider: 'echo' } });
    const chat = await chatOf(bo, 'bo-one');
    await turning(bo, chat, 't0');
    expect(about(first.told(), scratchOf(home, 'bo-one'))).toBe(true);
    // The store writes on the tick after the change.
    await new Promise((tick) => { setTimeout(tick, 5); });
    store.close?.();

    const again = fileSessions({ dir });
    onTestFinished(() => { again.close?.(); });
    expect(again.ownScratchFolder?.('bo-one')).toBeDefined();
    const second = serving({ store: again, scratch: scratchBackend({ listed: true }) });
    const who = await second.signedIn('bo');
    await turning(who, chat, 't1');
    expect(about(second.told(), scratchOf(home, 'bo-one'))).toBe(true);
  });
});
