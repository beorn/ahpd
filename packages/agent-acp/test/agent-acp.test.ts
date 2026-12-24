import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import { uriOf } from '@ahpd/sdk';
import type { Agent, Bag, Emit, Session, Start, StartTerminals } from '@ahpd/sdk';
import { createHost } from '../../sdk/src/host.js';
import { acpAgent } from '../src/index.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * The ACP backend's identity, mostly without starting anything.
 *
 * `acpAgent` builds an `Agent` from an options object and spawns nothing, so
 * what most of this checks is the part a client reads before a session exists:
 * the provider it may name, the name it sees, the controls it may fill in, and
 * the values they start at. The two `resumable` cases at the end are the
 * exception, because whether a session can be handed back is the server's own
 * answer and only a real handshake has one - they run the scripted server in
 * `test/fixtures/acp-server.mjs`.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

/** Everything this file made, so each case leaves nothing behind. */
const made: string[] = [];
const started: Session[] = [];

afterEach(async () => {
  // The close awaited, and the removal too: on Windows a folder stays held
  // until the server in it is gone, and the release happens on the event loop
  // a sync retry blocks.
  for (const session of started.splice(0)) await session.close();
  for (const path of made.splice(0)) await clearFolderSoon(path);
});

/** A fresh directory under the system temp root, kept for cleanup. */
const scratch = (): string => {
  const path = mkdtempSync(join(tmpdir(), 'ahpd-acp-'));
  made.push(path);
  return path;
};

/** A backend on the scripted server, with the flags a case needs. */
const backend = (flags: string[]): Agent<Promise<Session>> => acpAgent({
  command: process.execPath,
  args: [FIXTURE, ...flags],
  provider: 'acp',
});

/** The start a session is handed, without the host that would normally build it. */
const opening = (id: string, over: Partial<Start> = {}): Start => ({
  uri: `ahp-session:/${id}`,
  chatUri: `ahp-chat:/${id}`,
  settings: {},
  schema: () => ({ type: 'object', properties: {} }),
  emit: () => {},
  clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
  // An ACP agent loads a project's own settings from the folder it runs in, so
  // the host starts one only in a folder it can vouch for. Nothing here is
  // about trust, and the folder is this test's own.
  trusted: () => true,
  ...over,
});

it('registers the acp provider and display name by default', () => {
  const agent = acpAgent({ command: 'node' });
  expect(agent.provider).toBe('acp');
  expect(agent.displayName).toBe('ACP');
  expect(agent.description).toBeUndefined();
});

it('carries an approvals control on the session, with the named model as the default', () => {
  const agent = acpAgent({ command: 'node', model: 'gpt-5' });
  const schema = agent.schema();
  const properties = schema.properties as Record<string, Record<string, unknown>>;
  expect(Object.keys(properties)).toEqual(['permissionMode', 'availableApprovalModes', 'sandboxEnabled']);
  expect(properties.permissionMode).toMatchObject({ type: 'string', sessionMutable: true });
  // The server's modes are unknown until a session asks it, so there is no
  // enum here; a session that has asked reports them as its own, read-only.
  expect(properties.permissionMode?.enum).toBeUndefined();
  expect(properties.availableApprovalModes).toEqual({
    type: 'array', title: 'Available Permissions', readOnly: true, items: { type: 'string', title: 'Permission Mode' },
  });
  /*
   * The model is not a control, because it belongs to the turn rather than to
   * the conversation - but the configured id is still the default a client is
   * offered, and sends back as the model the turn runs on.
   */
  expect(agent.defaults()).toEqual({ model: 'gpt-5' });
  // Nothing was named, so nothing is defaulted: a default invented for a model
  // nobody can reach is a session that fails at the first call.
  expect(acpAgent({ command: 'node' }).defaults()).toEqual({});
});

it('names two providers from two options objects', () => {
  const first = acpAgent({ command: 'copilot', args: ['--acp'], provider: 'copilot' });
  const second = acpAgent({ command: 'codex-acp', provider: 'codex-acp', displayName: 'Codex' });
  expect([first.provider, second.provider]).toEqual(['copilot', 'codex-acp']);
  expect(second.displayName).toBe('Codex');
  expect(first.description).toBeUndefined();
});

it('will not take two backends that call themselves the same thing', () => {
  expect(() => createHost({
    path: process.cwd(),
    agents: [acpAgent({ command: 'node' }), acpAgent({ command: 'node' })],
  })).toThrow(/acp/);
});

it('works in a scratch folder of its own when the client gave it none', async () => {
  // The home the folder is made under is this case's own, so nothing is made
  // in the person's.
  const home = scratch();
  // `os.homedir()` reads `HOME` on POSIX and `USERPROFILE` on Windows.
  const was = process.env.HOME;
  const wasProfile = process.env.USERPROFILE;
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  try {
    const session = await backend([]).create(opening('scratched'));
    started.push(session);
    const folder = join(home, '.copilot', 'chats', 'scratched');
    expect(session.workingDirectories()).toEqual([uriOf(folder)]);
    expect(existsSync(folder)).toBe(true);
  }
  finally {
    if (was === undefined) delete process.env.HOME;
    else process.env.HOME = was;
    if (wasProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = wasProfile;
  }
});

/** A session as it is answered, which is once its server has opened it. */
const spoken = async (agent: Agent<Promise<Session>>, id: string): Promise<Session> => {
  const session = await agent.create(opening(id));
  started.push(session);
  return session;
};

/*
 * Whether the server could be handed this conversation again, which the host
 * asks before it offers a chat as movable: a move starts the backend once more
 * with the id the conversation was kept under, so a server that would open a
 * new one instead is a chat that must stay where it is.
 *
 * The answer is the handshake's, and the session is answered with it, before
 * any turn has run.
 */
it('says a conversation can be taken back when the server advertised loadSession', async () => {
  const session = await spoken(backend([]), 'movable');

  expect(session.agentId()).toBeDefined();
  expect(session.resumable?.()).toBe(true);
});

it('says it cannot when the server advertised neither loadSession nor a resume', async () => {
  // The id is still there, since this bridge can name what it is running, so
  // the answer comes from the handshake and never from whether there is a name.
  const session = await spoken(backend(['--no-load', '--no-resume']), 'fixed');

  expect(session.agentId()).toBeDefined();
  expect(session.resumable?.()).toBe(false);
});

it('is busy while an acp terminal runs', async () => {
  // A shell the test ends by hand, so the turn is caught while the server waits on it.
  let exit: (() => void) | undefined;
  const opened: string[] = [];
  const terminals: StartTerminals = {
    open: () => {
      const uri = `ahp-terminal:/t${String(opened.length)}`;
      opened.push(uri);
      const done = new Promise<{ exitCode?: number }>((resolve) => { exit = () => { resolve({ exitCode: 0 }); }; });
      return {
        uri,
        output: () => ({ output: 'hello from the shell\n', exitCode: 0 }),
        waitForExit: () => done,
        write: () => {},
        resize: () => {},
        kill: () => {},
        release: () => {},
      };
    },
  };
  const session = await backend([]).create({ ...opening('busy'), workingDirectory: scratch(), terminals });
  started.push(session);
  await session.setConfig?.('permissionMode', 'code');
  expect(session.busy?.()).toBe(false);

  session.sendMessage('t1', 'term');
  for (let i = 0; i < 400 && opened.length === 0; i++) await new Promise((r) => { setTimeout(r, 5); });
  expect(opened).toHaveLength(1);
  expect(session.busy?.()).toBe(true);

  exit?.();
  for (let i = 0; i < 400 && session.busy?.() === true; i++) await new Promise((r) => { setTimeout(r, 5); });
  expect(session.busy?.()).toBe(false);
});

type Watcher = {
  emit: Emit;
  actions: { channel: string; action: Bag }[];
  endings(): string[];
};

/** A session's emitted actions, which is how a case knows a turn has settled. */
const watcher = (): Watcher => {
  const actions: { channel: string; action: Bag }[] = [];
  const types = (): string[] => actions.map((one) => String(one.action.type));
  return {
    actions,
    emit: (channel, action) => { actions.push({ channel, action }); },
    endings: () => types().filter((type) => type === 'chat/turnComplete' || type === 'chat/turnCancelled' || type === 'chat/error'),
  };
};

/** Wait for `check` by the clock, which the fixture never makes long. */
const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 1); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

/** Run one turn and wait for the action that ends it. */
const runTurn = async (session: Session, watch: Watcher, turnId: string, text: string): Promise<void> => {
  const before = watch.endings().length;
  session.sendMessage(turnId, text);
  await until(() => watch.endings().length > before);
};

/**
 * The turns a host holds when it asks for a conversation back.
 *
 * The wire turns a chat had, which is what `Start.seed` carries on a resume.
 */
const HELD: Bag[] = [{
  id: 'seed-1',
  startedAt: '2026-01-01T00:00:00.000Z',
  message: { text: 'where were we?', origin: { kind: 'user' } },
  responseParts: [{ kind: 'text', id: 'seed-1-p1', content: 'at the fast one' }],
  state: 'complete',
}];

/*
 * A record written before the backend named its own conversation holds the
 * host's session id, and the server answers that id with resource not found.
 * That id is a name this bridge derived rather than one a person chose, so the
 * session opens a new conversation instead of failing every turn; the host's
 * turns stay on screen.
 */
it('opens a new conversation when the host\'s id names none on the server', async () => {
  const watch = watcher();
  const session = await backend(['--load-missing']).create(opening('named-none', { resume: 'named-none', emit: watch.emit }));
  started.push(session);

  // A new conversation has an id of its own, and it is the one the session
  // answers: the host's turns are said into it from here on.
  const named = session.agentId();
  expect(named).toBeDefined();
  expect(named).not.toBe('named-none');

  await runTurn(session, watch, 't1', 'hi');
  expect(watch.endings()).toEqual(['chat/turnComplete']);
  expect(session.agentId()).toBe(named);
});

it('opens a new conversation when a resume of the host\'s id is the one that names none', async () => {
  // A host holding turns takes the conversation back rather than loading it,
  // so this is the resume branch answering the same way.
  const watch = watcher();
  const session = await backend(['--resume-missing']).create(opening('resumed-none', {
    resume: 'resumed-none',
    seed: HELD,
    emit: watch.emit,
  }));
  started.push(session);

  const named = session.agentId();
  expect(named).toBeDefined();
  expect(named).not.toBe('resumed-none');

  await runTurn(session, watch, 't1', 'hi');
  expect(watch.endings()).toEqual(['chat/turnComplete']);
  // The turns the host held are still there, and the one this process ran joins them.
  expect(session.allTurns().map((one) => (one.message as { text?: string }).text)).toEqual(['where were we?', 'hi']);
});

it('fails a resume of another missing id with the server\'s error', async () => {
  // An id that is not the host's own is a native conversation the server no
  // longer has, and a new one would hide its loss.
  const watch = watcher();
  const session = await backend(['--load-missing']).create(opening('keeping', { resume: 'acp-session-gone', emit: watch.emit }));
  started.push(session);

  await runTurn(session, watch, 't1', 'hi');
  expect(watch.endings()).toEqual(['chat/error']);
  const error = watch.actions.map((one) => one.action).find((one) => one.type === 'chat/error');
  // The server's own words, with what it ran appended the way a failed open is.
  expect((error?.part as { error?: { message?: string } } | undefined)?.error?.message).toContain('Resource not found');
  expect(session.agentId()).toBeUndefined();
});
