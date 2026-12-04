import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { fileSessions } from '../src/sessions/sessions.js';
import { mcpServerCustomization } from '../src/tools/mcpserver.js';
import { GITHUB_MCP_SERVER_NAME } from '../src/host/githubmcp.js';
import { echo } from '../../../examples/echo/agent.js';
import { call, directory, hello, host, root, signIn, watching } from './users-gate-helpers.js';
import type { Agent, Start } from '../src/types/agent.js';
import type { PullRequests } from '../src/types/github.js';
import type { Session } from '../src/types/session.js';

/*
 * Who may sign a session in to GitHub's MCP server.
 *
 * The server's token is a person's GitHub account, so it reaches a session's
 * server from that session's own person and from nobody else: not from another
 * person who watches the session, not from a token a client lent the host for
 * its own GitHub lookups, and never into a file or a log line. The backend
 * here plays any backend's half: it draws the server as needing a sign-in and
 * keeps each token the host hands it. The backends' own halves, the ACP
 * pass-through and Claude's `needs-auth`, are in their packages.
 */

/** The server's protected resource, as GitHub's metadata names it. */
const RESOURCE = 'https://api.githubcopilot.com/mcp/';
/** The host's own GitHub resource, the one a client lends a token for its lookups. */
const LOOKUPS = 'https://api.github.com/repos';

/** One token a session's backend was handed. */
interface Handed { session: string; resource: string; token: string; server?: string }

/** A pull request port that answers nothing, so the host names its GitHub resource. */
const lookups: PullRequests = {
  resource: { resource: LOOKUPS, required: false },
  forBranch: async () => [],
  create: async () => { throw new Error('not here'); },
};

/** The server's row on a session, as a backend publishes it. */
const rowOf = (uri: string, signed: boolean) => mcpServerCustomization(`base-internal:/mcp/${GITHUB_MCP_SERVER_NAME}`, GITHUB_MCP_SERVER_NAME, signed
  ? { kind: 'ready' }
  : { kind: 'authRequired', reason: 'required', resource: { resource: RESOURCE, authorization_servers: ['https://github.com/login/oauth'] } });

/**
 * The echo backend, drawing `github-mcp-server` as needing a sign-in when the
 * host hands it the server, and keeping every token it is handed.
 */
const backend = (): { agent: Agent; handed: Handed[]; starts: Start[] } => {
  const handed: Handed[] = [];
  const starts: Start[] = [];
  const base = echo({ path: root, pace: 0 });
  const agent: Agent = {
    ...base,
    provider: 'base',
    displayName: 'Base',
    create: (start: Start): Session => {
      starts.push(start);
      const session = base.create(start) as Session;
      const offered = start.mcpServers?.[GITHUB_MCP_SERVER_NAME] !== undefined;
      let signed = false;
      return {
        ...session,
        customizations: () => [...session.customizations(), ...(offered ? [rowOf(start.uri, signed)] : [])],
        awaiting: () => (offered && !signed ? [RESOURCE] : []),
        authenticated: async (resource, token, server) => {
          handed.push({ session: start.uri, resource, token, ...(server === undefined ? {} : { server }) });
          signed = true;
          return true;
        },
      };
    },
  };
  return { agent, handed, starts };
};

/** Every file under a folder, read whole. */
const filesUnder = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? filesUnder(path) : [readFileSync(path, 'utf8')];
});

/**
 * A host with two people, Ana and Bo, each able to work, and Bo also able to
 * open sessions that are not his; Ana's session, with the server; and every
 * line the host logged. Its sessions and its root config are kept in files.
 */
const twoPeople = async () => {
  const lines: string[] = [];
  const { agent, handed, starts } = backend();
  const kept = join(root, 'kept');
  mkdirSync(kept, { recursive: true });
  let rootConfig: Record<string, unknown> = {};
  const made = host({
    users: directory({
      ana: ['session:read', 'session:write'],
      bo: ['session:read', 'session:write', 'session:others'],
    }),
    agents: [agent],
    github: lookups,
    sessions: fileSessions({ dir: join(kept, 'sessions') }),
    rootConfigStore: { read: () => rootConfig, write: (values) => { rootConfig = values; } },
    onEvent: (line) => { lines.push(line); },
  });
  const person = async (token: string) => {
    const client = made.accept(watching());
    await hello(client, token);
    await signIn(client, token);
    return client;
  };
  const ana = await person('ana');
  const bo = await person('bo');
  const session = 'base:/ana';
  expect(await call(ana, 'createSession', { channel: session, provider: 'base' })).toHaveProperty('result');
  expect(await call(ana, 'subscribe', { channel: session })).toHaveProperty('result');
  // The row the backend publishes for the server, which a target names.
  const server = rowOf(session, false);
  return { ana, bo, session, server, handed, starts, lines, kept, rootConfig: () => rootConfig };
};

it('hands the backend the server, and gives the owner\'s targeted token to it', async () => {
  const { ana, session, server, handed, starts, lines } = await twoPeople();
  expect(starts[0]?.mcpServers?.[GITHUB_MCP_SERVER_NAME]).toMatchObject({ type: 'http', url: RESOURCE });

  const target = { kind: 'mcpServer', session, customizationId: server?.id };
  expect(await call(ana, 'authenticate', { channel: 'ahp-root://', resource: RESOURCE, token: 'gho_ana_secret', target })).toEqual({ result: {} });
  expect(handed).toEqual([{ session, resource: RESOURCE, token: 'gho_ana_secret', server: server?.id }]);
  // The log says who signed in where, and never with what.
  expect(lines.some((line) => line.includes('authenticated for'))).toBe(true);
  expect(lines.filter((line) => line.includes('gho_ana_secret'))).toEqual([]);
});

it('takes the owner\'s untargeted token for the server\'s resource, for a session the owner watches', async () => {
  const { ana, session, handed } = await twoPeople();
  expect(await call(ana, 'authenticate', { channel: 'ahp-root://', resource: RESOURCE, token: 'gho_ana_untargeted' })).toEqual({ result: {} });
  expect(handed).toEqual([{ session, resource: RESOURCE, token: 'gho_ana_untargeted' }]);
});

it('refuses another person\'s token for the server, targeted or not, even one who may open the session', async () => {
  const { ana, bo, session, server, handed } = await twoPeople();
  // Bo may open Ana's session, and does.
  expect(await call(bo, 'subscribe', { channel: session })).toHaveProperty('result');

  const target = { kind: 'mcpServer', session, customizationId: server?.id };
  const refused = await call(bo, 'authenticate', { channel: 'ahp-root://', resource: RESOURCE, token: 'gho_bo_secret', target }) as { code: number; message: string };
  // Answered as a session that is not there, so the refusal says nothing about Ana's.
  expect(refused).toMatchObject({ code: -32602, message: 'Authentication target must identify an MCP server in an existing session' });
  expect(refused.message).not.toContain('gho_bo_secret');

  // Untargeted, the token reaches none of Ana's chats, and the host says the
  // resource is not one it advertises to him.
  const untargeted = await call(bo, 'authenticate', { channel: 'ahp-root://', resource: RESOURCE, token: 'gho_bo_untargeted' }) as { code: number; message: string };
  expect(untargeted).toMatchObject({ code: -32602 });
  expect(untargeted.message).not.toContain('gho_bo_untargeted');
  expect(handed).toEqual([]);

  // The same target from Ana is taken: it was refused for whose it is.
  expect(await call(ana, 'authenticate', { channel: 'ahp-root://', resource: RESOURCE, token: 'gho_ana_secret', target })).toEqual({ result: {} });
  expect(handed.map((one) => one.token)).toEqual(['gho_ana_secret']);
});

it('never hands the server a token lent for the host\'s own GitHub lookups', async () => {
  const { ana, session, handed, starts } = await twoPeople();
  expect(await call(ana, 'authenticate', { channel: 'ahp-root://', resource: LOOKUPS, token: 'gho_lent_for_lookups' })).toEqual({ result: {} });
  // A session opened after the loan is handed the server with no Authorization.
  expect(await call(ana, 'createSession', { channel: 'base:/later', provider: 'base' })).toHaveProperty('result');
  for (const start of starts) {
    const entry = start.mcpServers?.[GITHUB_MCP_SERVER_NAME];
    expect(entry?.type === 'http' ? Object.keys(entry.headers ?? {}).map((one) => one.toLowerCase()) : ['none']).not.toContain('authorization');
    expect(JSON.stringify(start.mcpServers)).not.toContain('gho_lent_for_lookups');
  }
  // And no server was signed in with it.
  expect(handed.filter((one) => one.token === 'gho_lent_for_lookups')).toEqual([]);
  expect(handed.filter((one) => one.session === session)).toEqual([]);
});

it('writes the token to no file and no log line', async () => {
  const { ana, session, server, kept, lines, rootConfig } = await twoPeople();
  const target = { kind: 'mcpServer', session, customizationId: server?.id };
  await call(ana, 'authenticate', { channel: 'ahp-root://', resource: RESOURCE, token: 'gho_kept_nowhere', target });
  await call(ana, 'authenticate', { channel: 'ahp-root://', resource: RESOURCE, token: 'gho_kept_nowhere_either' });
  // The session's record, its catalogue and the root config are what the host keeps.
  const written = filesUnder(kept).join('\n');
  expect(written).not.toContain('gho_kept_nowhere');
  expect(JSON.stringify(rootConfig())).not.toContain('gho_kept_nowhere');
  expect(lines.filter((line) => line.includes('gho_kept_nowhere'))).toEqual([]);
});
