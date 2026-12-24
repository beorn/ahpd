import { fileURLToPath } from 'node:url';
import type { Bag } from '@ahpd/sdk';
import { bag, list, str } from './common.js';
import type { SessionContext } from './context.js';
import { isClaudeAccountSetUp } from '../logins.js';
import { protectedResource, unsignedRefusal, urlOf } from '../mcp.js';
import { flagSettingsOf } from '../options.js';
import { SDK_DEFAULT_MODEL_VALUE, thinkingFor } from './config.js';
import { isHostInjectedMcpServerName } from './clienttools.js';
import { customizationsOf, pluginIdOf, pluginRootOf } from './customizations.js';
import { configDirOf, diskBoundsOf, diskOf, managedDirOf } from './disk.js';
import { createClaudeCustomizationWatcher } from './watch.js';
import { createMcpSkills } from './mcpskills.js';
import type { McpSkills } from './mcpskills.js';
import { sdkVersion, withMcpServerLogs } from '@ahpd/sdk';
import type { Published } from './customizations.js';
import type { Disk, DiskKind } from './disk.js';

/** How long a connecting server is given before its status is read again, doubled each time up to the most. */
const CONNECTING_MS = 250;
const CONNECTING_MOST_MS = 5_000;

/** The servers the CLI reports, less this session's own in-process two. */
const reportedServers = (answer: unknown): unknown[] => (Array.isArray(answer) ? answer : [])
  .filter((raw) => !isHostInjectedMcpServerName(str(bag(raw).name) ?? ''));

/** What this area offers the rest of the session. */
export interface Servers {
  /** What the CLI said of each server it is using, by name. */
  onServer: Map<string, { server: string; turnId: string; blocked: boolean }>;
  /** The MCP servers this session declares, which the CLI is told about: the SDK's `mcpServers`. */
  mcpServers: Record<string, Bag>;
  /** Ask the CLI what its MCP servers are, and keep the answer. */
  refreshMcp: () => Promise<void>;
  /** Ask the CLI this session reads what it has, until a CLI has answered. */
  describe: () => Promise<void>;
  /**
   * Ask the CLI for its agents, commands, skills and plugins again, and say the
   * list: VS Code's pipeline's `reloadPlugins`, the SDK's own reload.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeSdkPipeline.ts#L91-L94
   */
  reloadPlugins: () => Promise<void>;
  /** What this session lists until a CLI has answered: the agent's own with the disk scan. */
  provisionalCustomizations: () => Bag[];
  /**
   * Bring the servers the CLI runs to the session's switches before a turn's
   * prompt goes out: VS Code's session's MCP enablement reconcile at the send.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L1084
   */
  reconcileMcpServerEnablement: () => Promise<void>;
  /**
   * What the host tells the model about servers that hold no token on this turn: one `[host] tools unavailable` line
   * each, or nothing. Asked after the send's reconcile (hh #42655).
   */
  toolsUnavailable: () => string | undefined;
  /** The plugins this session switched, by `enabledPlugins` id, as the CLI's `enabledPlugins` setting takes them. */
  enabledPlugins: () => Record<string, boolean>;
  /** Stop the watch of the Claude folders, and let go of the served skills' folder. */
  unwatch: () => void;
  /** The skills this session's MCP servers serve. */
  skills: McpSkills;
  methods: {
    setCustomizationEnabled: (id: string, enabled: boolean) => Promise<boolean>;
    startMcpServer: (id: string) => Promise<boolean>;
    authenticated: (resource: string, token: string, server?: string) => Promise<boolean>;
    expired: (resource: string, server: string) => Promise<boolean>;
    awaiting: () => string[];
    stopMcpServer: (id: string) => Promise<boolean>;
  };
}

/** The most of a server's name a `[host] tools unavailable` line carries (hh #42655). */
export const SHOWN_SERVER_NAME_MAX = 64;

/**
 * A server's configured name as the host's line shows it: kept as written, control characters replaced so it stays on
 * its line, and cut to {@link SHOWN_SERVER_NAME_MAX} characters with an ellipsis (hh #42655).
 */
export const shownServerName = (name: string): string => {
  // eslint-disable-next-line no-control-regex
  const chars = [...name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu, '\uFFFD')];
  return chars.length <= SHOWN_SERVER_NAME_MAX ? chars.join('') : `${chars.slice(0, SHOWN_SERVER_NAME_MAX - 1).join('')}…`;
};

export function createServers(ctx: SessionContext): Servers {
  /**
   * Tool calls running against an MCP server, by call id.
   *
   * Kept so a server that starts asking for a sign-in can say *which* calls
   * are stuck on it: the CLI reports a server's status and never a call's, so
   * the join is here or nowhere.
   */
  const onServer = new Map<string, { server: string; turnId: string; blocked: boolean }>();

  /**
   * The MCP servers the session starts with, by name, as it declares them:
   * what `ctx.mcpServers` holds until the client tools' declarations replace
   * it with the set the CLI has.
   *
   * Kept because re-declaring one means sending the whole set back: the SDK
   * replaces its dynamic servers with what it is given, so a set rebuilt from
   * one server would take the others away.
   */
  const mcpServers: Record<string, Bag> = { ...(ctx.options.mcpServers ?? {}) };

  /** What each server that needs signing in published about itself, by name. */
  const wanted = new Map<string, Published>();
  const declaredResource = (entry: Bag | undefined): string | undefined =>
    entry?.['requiresClientToken'] === true ? urlOf(entry) : undefined;

  // A marked declaration can need the client's token even when the CLI connects.
  for (const [name, entry] of Object.entries(mcpServers)) {
    if (isHostInjectedMcpServerName(name)) continue;
    const resource = declaredResource(entry);
    if (resource !== undefined) wanted.set(name, { resource, resource_name: name });
  }

  /** Add unreported declarations and project their pending sign-in in the client list. */
  const withDeclared = (rows: unknown[]): unknown[] => {
    const seen = new Set(rows.map((raw) => str(bag(raw).name)));
    const missing = Object.keys(ctx.mcpServers)
      .filter((name) => !seen.has(name) && !isHostInjectedMcpServerName(name))
      .map((name) => ({ name }));
    return [...rows, ...missing].map((raw) => {
      const row = bag(raw);
      const name = str(row.name);
      if (name === undefined || (row.status !== undefined && row.status !== 'connected')) return raw;
      const resource = declaredResource(ctx.mcpServers[name]);
      return resource !== undefined && wanted.get(name)?.resource === resource
        ? { ...row, status: 'needs-auth' }
        : raw;
    });
  };

  /**
   * What each server a client's token signed in published about itself, by
   * name: the servers a later token for the same resource renews.
   */
  const signedIn = new Map<string, Published>();

  /** The servers whose client's token ran out, by name, until a token signs each in again. */
  const lapsed = new Set<string>();

  /**
   * The servers whose token arrived while the session held no CLI to declare it
   * to, by name, until a send brings a CLI to them.
   *
   * The header is on the session's set at once, so a CLI started after it has
   * it. A CLI already being spawned read the set before, and the host hands a
   * token once, so without this its first call of the server would go out with
   * no `Authorization`.
   */
  const held = new Set<string>();

  /**
   * The servers a client's token was given to that are not using it, by name, until a token is applied or runs out:
   * the running CLI did not connect again with it, or the server asked for a sign-in again after it was applied. The
   * server still waits for a token, so the turn says why it has none (hh #42655).
   */
  const unapplied = new Set<string>();

  /**
   * The servers a client's stop switched off, by name.
   *
   * The CLI stops a server by its disabled flag, the same flag a switch sets,
   * and a stop leaves the customization's enabled intent where it was. So a
   * server in here reads enabled while the CLI reports it `disabled`, and a
   * start of it lifts the flag before it reconnects. A client's switch of the
   * server is a decision about the intent, and takes it out of here.
   */
  const stopRequested = new Set<string>();

  /**
   * The session's switch of each server a client switched, by name: VS Code's
   * desired MCP server enablement, which the CLI is brought to before each
   * turn's prompt, the first CLI's included.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L1590-L1600
   */
  const desired = new Map<string, boolean>();

  /**
   * What the CLI last said it has, kept so the list can be built again.
   *
   * A switch moves the plugins and nothing else, and the SDK asks for a whole
   * answer every time - so the halves that did not move are the ones already
   * read, rather than four calls to be answered again for a plugin a person
   * just switched. The MCP half is refreshed where a server is switched, so
   * what is kept here is what the CLI last said.
   */
  const reported: { init: Bag; mcp: unknown[]; skills: unknown[] } = { init: {}, mcp: [], skills: [] };

  /**
   * What this session has decided about each plugin, by its container's id,
   * with the plugin as the CLI described it.
   *
   * Two things are made of it. The ones it switched off are the rows the CLI
   * has stopped reporting and the session still lists - a switch here is an
   * `enabledPlugins` setting the CLI reads when it loads its plugins, so there
   * is nothing left in the CLI's answer to build the row from, and what the
   * plugin was is kept here instead.
   *
   * And every decision is sent again on the next switch, because `enabledPlugins`
   * is one key of the flag layer and `applyFlagSettings` merges at the top
   * level: a map holding only the plugin being moved would say this session has
   * no opinion about the ones it moved before, and the CLI would load them
   * again.
   */
  const switched = new Map<string, { plugin: Bag; enabled: boolean }>();

  /** The plugins the CLI reported last, as it described each. */
  let lastPlugins: Bag[] = [];

  /**
   * What the CLI last said of each server's status and error, by name.
   *
   * A status is read at the handshake and again where a server moves, so a
   * read that changed nothing would be written again on every one. Kept here
   * so a server's log holds what moved and not the reading.
   */
  const lastSaid = new Map<string, { status: string; error?: string }>();

  /**
   * Write what moved in the CLI's server statuses to each server's log.
   *
   * The CLI reports a server's status and its error, and nothing of its
   * traffic, so this is all there is to write. The first record says so, once
   * per server, so a client that opens the channel knows what it will not
   * find in it.
   */
  const logStatuses = (servers: unknown[]): void => {
    const write = ctx.options.mcpServerLog;
    if (write === undefined) return;
    for (const raw of servers) {
      const server = bag(raw);
      const name = str(server.name);
      if (name === undefined) continue;
      const status = str(server.status) ?? 'unknown';
      const error = str(server.error);
      const before = lastSaid.get(name);
      lastSaid.set(name, { status, ...(error === undefined ? {} : { error }) });
      if (before === undefined) {
        write(name, { level: 'info', message: 'traffic is not logged for this server yet: the Claude CLI runs it' });
        continue;
      }
      if (before.status === status && before.error === error) continue;
      if (error === undefined) write(name, { level: 'info', message: `status ${status}` });
      else write(name, { level: 'error', message: `status ${status}: ${error}` });
    }
  };

  /**
   * The disk as it is now, read again each time so a file written since is the
   * file listed. A session in a machine reads nothing here: its CLI reads its
   * own volume.
   */
  const diskNow = (): Disk | undefined => (ctx.options.spawn !== undefined ? undefined : diskOf({
    configDir: configDirOf(ctx.options.env),
    managedDir: managedDirOf(),
    ...(ctx.options.cwd !== undefined ? { cwd: ctx.options.cwd } : {}),
    ...diskBoundsOf(ctx.values),
  }, ctx.options.parseYaml));

  /** Each MCP server's customization with the channel its log is written to. */
  const withLogs = (entries: Bag[]): Bag[] => entries.map((entry) => {
    const name = str(entry.name);
    return str(entry.type) === 'mcpServer' && name !== undefined
      ? withMcpServerLogs(entry, ctx.options.uri, name)
      : entry;
  });

  /**
   * Lay the session's customizations out from a plugin list, and say them.
   *
   * The plugins are the half a switch moves, so every rebuild starts here -
   * the handshake's and a switch's alike. Said as the whole list because a
   * switch can take a row out of it as well as move one, and a client reading
   * one action has nothing to reconcile. Said whenever it moved, an emptied
   * list included: the action replaces the list a client holds, and a list
   * that moved with no action is one every client still holds as it was.
   * https://github.com/microsoft/agent-host-protocol/blob/5f16d81bb7045b66d7bc768d244feab75002d943/docs/guide/actions.md#L3
   */
  const laid = (plugins: unknown[]): void => {
    const handed = new Set((ctx.options.plugins ?? []).map((one) => one.path));
    const folder = Object.keys(ctx.mcpServers).length > 0 ? skills.folder() : undefined;
    if (folder !== undefined) handed.add(folder);
    lastPlugins = plugins.map((raw) => bag(raw));
    const off = [...switched.values()].filter((one) => !one.enabled).map((one) => one.plugin);
    const was = JSON.stringify(ctx.customizations);
    // A served skill is listed under its server, and not again as the CLI's own.
    const own = (given: unknown[]): unknown[] => given.filter((raw) => !skills.mine(str(bag(raw).name) ?? ''));
    ctx.customizations = withLogs(customizationsOf(
      { ...reported.init, ...(Array.isArray(reported.init.commands) ? { commands: own(reported.init.commands) } : {}) },
      withDeclared(reported.mcp), own(reported.skills), wanted, plugins, handed, off, diskNow(), stopRequested, lapsed,
    ));
    skills.lay(ctx.customizations);
    if (JSON.stringify(ctx.customizations) !== was) {
      ctx.emit('session', { type: 'session/customizationsChanged', customizations: ctx.customizations });
    }
  };

  /** The skills the servers serve, asked of each from this host. */
  const skills = createMcpSkills({
    session: ctx.options.uri,
    cwd: ctx.options.cwd,
    here: ctx.options.spawn === undefined,
    env: () => ctx.cliEnv ?? {},
    version: sdkVersion(),
    warn: (said) => { ctx.options.log?.(said, 'warn'); },
  });

  /**
   * Ask the servers that are connected for their skills, and lay them where
   * that moved anything. Nothing waits for it: a server is asked beside the
   * CLI, on a connection of this host's own, which closes once it has answered.
   *
   * A server the CLI reports connected is one the person let it start, so
   * nothing is started here that was not.
   */
  const refreshSkills = async (found: unknown[]): Promise<void> => {
    const connected = found.map(bag).filter((one) => str(one.status) === 'connected').map((one) => str(one.name) ?? '');
    if (!await skills.refresh(connected, ctx.mcpServers).catch(() => false) || ctx.disposed) return;
    await reload();
  };

  /** Lay the skills that are on, have the CLI load them, and say the list where it moved. */
  const reload = async (): Promise<void> => {
    const was = JSON.stringify(ctx.customizations);
    skills.lay(ctx.customizations);
    if (JSON.stringify(ctx.customizations) !== was)
      ctx.emit('session', { type: 'session/customizationsChanged', customizations: ctx.customizations });
    await reloadPlugins();
  };

  /**
   * The failure each remote server was last asked about unsigned, by name, so
   * a status read again with the same failure asks the server nothing more.
   */
  const probed = new Map<string, string>();

  /**
   * Ask each server that needs signing in where to sign in.
   *
   * Only the remote ones: a stdio server has no URL, so there is no protected
   * resource to describe and it stays an error. Cached by name, because the
   * status is re-read on every refresh and the metadata does not move: a
   * signed-in server that asks again waits under what it published before.
   *
   * A server the CLI reports `needs-auth` needs one. So does a remote server
   * it reports `failed` that refuses a request with no token: the CLI runs its
   * own OAuth on a 401, and an authorization server with no dynamic client
   * registration, GitHub's among them, fails it there, or a discovery that
   * outlasts the CLI's connect bound times it out. A sign-in from the client
   * puts an `Authorization` header on the server, and with one set the CLI
   * runs no OAuth of its own, so the header is what reaches the server.
   */
  const discover = async (servers: unknown[]): Promise<void> => {
    await Promise.all(servers.map(async (raw) => {
      const server = bag(raw);
      const name = str(server.name);
      const status = str(server.status);
      if (name === undefined || wanted.has(name)) return;
      if (status !== 'needs-auth' && status !== 'failed') {
        probed.delete(name);
        return;
      }
      const config = ctx.mcpServers[name] ?? server.config;
      const url = urlOf(config);
      let metadataUrl: string | undefined;
      if (status === 'failed') {
        if (url === undefined) return;
        const failure = str(server.error) ?? '';
        if (probed.get(name) === failure) return;
        probed.set(name, failure);
        const headers = bag(bag(config).headers);
        const refusal = await unsignedRefusal(url, headers);
        if (refusal === undefined) return;
        metadataUrl = refusal.metadataUrl;
      }
      const before = signedIn.get(name);
      if (before !== undefined) {
        // The server asked again for a sign-in after a token was applied: it did not take that token (hh #42655).
        signedIn.delete(name);
        wanted.set(name, before);
        unapplied.add(name);
        return;
      }
      if (url === undefined) return;
      wanted.set(name, await protectedResource(url, name, 15_000, metadataUrl).catch(() => ({ resource: url, resource_name: name })) as Published);
    }));
  };

  /**
   * Re-read the MCP servers and say what changed.
   *
   * Asked of the CLI after a switch, a start or a stop: a server told to start
   * can come back `ready`, still `authRequired`, or `error`, and only the CLI's
   * answer says which. What changed is measured against the entry this
   * session holds, which is what every client was last told of the server, a
   * client's start or stop included. A server is one name in the list, so the
   * entry held for it is the top-level one of that name.
   */
  const refreshMcp = async (): Promise<void> => {
    const to = ctx.query;
    if (to === undefined) return;
    const found = await to.mcpServerStatus().then(reportedServers).catch(() => undefined);
    // A CLI that does not answer, or was put away meanwhile, says nothing of its servers.
    if (found === undefined || ctx.disposed || ctx.query !== to) return;
    reported.mcp = found;
    logStatuses(found);
    await discover(found);
    const disk = diskNow();
    const visible = withDeclared(found);
    for (const raw of visible) {
      const server = bag(raw);
      const name = str(server.name);
      if (!name) continue;
      const held = ctx.customizations.find((entry) => str(entry.type) === 'mcpServer' && str(entry.name) === name);
      const fresh = bag(withLogs(customizationsOf({}, [server], [], wanted, [], undefined, [], disk, stopRequested, lapsed))
        .find((entry) => str(entry.type) === 'mcpServer'));
      if (!held) {
        ctx.customizations.push(fresh);
        ctx.emit('session', { type: 'session/customizationUpdated', customization: fresh });
        continue;
      }
      const moved = JSON.stringify(held.state) !== JSON.stringify(fresh.state);
      const switched = JSON.stringify(held.enablement) !== JSON.stringify(fresh.enablement);
      if (!moved && !switched)
        continue;
      /*
       * Which running tool calls this moved, before the row itself.
       *
       * The CLI reports a *server's* status and never a call's, so a call
       * blocked on a sign-in is only tellable by joining the two: every call
       * running against this server is blocked when it starts asking, and
       * unblocked when it is ready again. `chat/toolCallAuthRequired` is a
       * no-op in the reducer unless the call carries an MCP contributor,
       * which a call of a server this session lists carries from its start.
       */
      const asking = str(fresh.state === undefined ? undefined : bag(fresh.state).kind) === 'authRequired';
      for (const [callId, running] of ctx.onServer) {
        if (running.server !== name || running.blocked === asking) continue;
        running.blocked = asking;
        // The session entry's id, as VS Code's host names a tool's sign-in.
        // https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/sessionInputNeeded/sessionInputNeededContribution.ts#L220
        const entry = `toolAuthentication:${ctx.options.chatUri}:${running.turnId}:${callId}`;
        const at = ctx.parts.get(callId);
        const call = bag(at?.toolCall);
        if (asking) {
          const { kind: _kind, ...auth } = bag(fresh.state);
          call.status = 'auth-required';
          call.auth = auth;
          ctx.emit('chat', { type: 'chat/toolCallAuthRequired', turnId: running.turnId, toolCallId: callId, auth });
          // The same block at the session level, which is where a client
          // looking at a list rather than at a conversation sees it.
          ctx.inputNeededSet({
            id: entry,
            chat: ctx.options.chatUri,
            kind: 'toolAuthentication',
            turnId: running.turnId,
            toolCall: { ...call },
          });
        }
        else {
          call.status = 'running';
          delete call.auth;
          ctx.emit('chat', { type: 'chat/toolCallAuthResolved', turnId: running.turnId, toolCallId: callId });
          ctx.inputNeededRemoved(entry);
        }
      }
      held.state = fresh.state;
      held.enablement = fresh.enablement;
      // `mcpServerStateChanged` carries the state and nothing else, so a
      // server that came back on would arrive `ready` with the switch still
      // drawn off. The whole row when both moved, the narrow action when only
      // the state did.
      if (switched)
        ctx.emit('session', { type: 'session/customizationUpdated', customization: { ...held } });
      else
        ctx.emit('session', { type: 'session/mcpServerStateChanged', id: str(held.id) as string, state: fresh.state });
    }
    /*
     * And the ones that are no longer there.
     *
     * Drop a row once neither the declaration nor the CLI names its server.
     * Say it one at a time rather than by re-sending the list: the
     * removal is the change, and a list re-sent on every refresh is the row
     * redrawn whether or not anything moved.
     */
    const still = new Set(visible.map((raw) => str(bag(raw).name) ?? ''));
    for (const name of [...wanted.keys(), ...signedIn.keys()]) {
      if (still.has(name)) continue;
      wanted.delete(name);
      signedIn.delete(name);
      lapsed.delete(name);
      unapplied.delete(name);
    }
    for (const entry of [...ctx.customizations]) {
      if (str(entry.type) !== 'mcpServer' || still.has(str(entry.name) ?? '')) continue;
      ctx.customizations.splice(ctx.customizations.indexOf(entry), 1);
      ctx.emit('session', { type: 'session/customizationRemoved', id: str(entry.id) as string });
    }
    void refreshSkills(found);
    askAgainWhileConnecting(found);
  };

  /** The next read of a connecting server's status, and how long it waits. */
  let nextRead: ReturnType<typeof setTimeout> | undefined;
  let nextReadIn = CONNECTING_MS;

  /**
   * Read the status again while a server is connecting. The CLI answers the
   * handshake before its servers have connected, and says nothing when they
   * have, so a status read once is `pending` for as long as the session runs.
   */
  const askAgainWhileConnecting = (found: unknown[]): void => {
    clearTimeout(nextRead);
    nextRead = undefined;
    const to = ctx.query;
    if (ctx.disposed || to === undefined) return;
    if (!found.some((raw) => str(bag(raw).status) === 'pending')) {
      nextReadIn = CONNECTING_MS;
      return;
    }
    nextRead = setTimeout(() => { if (!ctx.disposed && ctx.query === to) void refreshMcp(); }, nextReadIn);
    nextRead.unref?.();
    nextReadIn = Math.min(nextReadIn * 2, CONNECTING_MOST_MS);
  };

  /**
   * Say a start or a stop of a server, and hold the server as the request
   * leaves it in every client.
   *
   * The protocol's reducer moves a server a start names to `starting`, and one
   * a stop names to `stopped`, with no `channel`; the entry this session holds
   * takes the same, so the refresh after the CLI's call says the state the CLI
   * reports whether or not it is the one the server was in.
   * https://github.com/microsoft/agent-host-protocol/blob/v1.0.0/types/channels-session/reducer.ts#L458-L479
   */
  const request = (id: string, type: 'session/mcpServerStartRequested' | 'session/mcpServerStopRequested'): void => {
    ctx.emit('session', { type, id });
    const held = ctx.customizations.find((entry) => str(entry.id) === id);
    if (held === undefined) return;
    held.state = { kind: type === 'session/mcpServerStartRequested' ? 'starting' : 'stopped' };
    delete held.channel;
  };

  /**
   * The server name behind an id that names one, if it is one.
   *
   * A server is named by the file that declares it with the server in a
   * fragment, `<file uri>#mcp=<name>`, a server no file declares by its
   * internal uri the same way, which is how a client reads it and so how a
   * client switches it off. The escaped name is the server's own, so it is
   * decoded before it is used.
   */
  const serverNamed = (id: string): string | undefined => {
    const at = id.indexOf('#mcp=');
    if (at === -1) return undefined;
    try {
      return decodeURIComponent(id.slice(at + '#mcp='.length));
    }
    catch {
      // An id that is not the escaping this host writes names no server.
      return undefined;
    }
  };

  /**
   * Switch a plugin this session offered.
   *
   * The CLI has no call for it. What it takes is an `enabledPlugins` setting,
   * named by the plugin's `enabledPlugins` id, `<name>@<marketplace>`, which the
   * plugin's row is named by, and it reads that when it loads its plugins, so
   * the switch is the setting and then a reload to make it now. The reload is
   * also the answer: a plugin gone from the list is one that stopped being
   * loaded, and one still in it is a switch the CLI did not take, which is what
   * a person is entitled to be told.
   *
   * The rest of the flag settings go with it rather than the one setting
   * alone: `applyFlagSettings` merges into the layer, and a set written from
   * nothing would say this host has an opinion about the style and the
   * `enabledPlugins` of every other plugin.
   *
   * A session with no CLI yet keeps the switch for its first, which starts
   * with every decision in its settings, and the row says it at once.
   */
  const switchPlugin = async (id: string, enabled: boolean): Promise<boolean> => {
    const held = ctx.customizations.find((entry) => str(entry.id) === id);
    const key = str(held?.name);
    if (held === undefined || str(held.type) !== 'plugin' || key === undefined || key === '')
      return false;
    /*
     * The plugin as the CLI described it, as this session kept it at an
     * earlier switch, or, for a row no CLI of this session has described, as
     * the row says it: its root, which the row is id'd by.
     */
    const plugin = lastPlugins.find((one) => pluginRootOf(one) === id) ?? switched.get(id)?.plugin ?? (id.startsWith('file:') ? {
      name: key,
      source: key,
      path: fileURLToPath(id),
      ...(str(held.version) !== undefined ? { version: str(held.version) } : {}),
    } : undefined);
    if (plugin === undefined)
      return false;
    const to = ctx.query;
    if (to === undefined) {
      switched.set(id, { plugin, enabled });
      if (enabled) delete held.enablement;
      else held.enablement = [{ kind: 'session', enabled: false }];
      ctx.emit('session', { type: 'session/customizationUpdated', customization: { ...held } });
      return true;
    }
    const decided = Object.fromEntries([
      ...[...switched.values()].map((one) => [pluginIdOf(one.plugin), one.enabled] as const),
      [key, enabled] as const,
    ]);
    try {
      await to.applyFlagSettings({ ...flagSettingsOf(ctx.values), enabledPlugins: decided });
    }
    catch {
      return false;
    }
    const plugins = await to.reloadPlugins()
      .then((answer) => list(bag(answer as unknown).plugins))
      .catch(() => undefined);
    if (plugins === undefined)
      return false;
    const loading = plugins.some((raw) => pluginIdOf(bag(raw)) === key);
    if (enabled ? !loading : loading)
      return false;
    switched.set(id, { plugin, enabled });
    laid(plugins);
    return true;
  };

  /** Whether a reload is running, and whether a change came during it. */
  let reloading = false;
  let again = false;

  /**
   * Ask the CLI again for what a file on disk can change: its agents and
   * commands, its skills and its plugins.
   *
   * `initializationResult()` is the answer of the first connect and stays as
   * it was, so the two reloads are what the CLI reads from disk again. Their
   * answers replace what `describe` kept, and the list is laid out again. A
   * reload that fails keeps the lists that were there, and says nothing.
   *
   * One at a time: a change during a reload is one more reload after it,
   * because the one that runs may have read the folder before that change.
   */
  const reloadPlugins = async (): Promise<void> => {
    if (reloading) {
      again = true;
      return;
    }
    reloading =true;
    try {
      do {
        again = false;
        const to = ctx.query;
        if (ctx.disposed || to === undefined) return;
        const answered = await Promise.all([
          to.reloadPlugins().then((r) => bag(r as unknown)),
          to.reloadSkills().then((r) => list(bag(r as unknown).skills)),
        ]).catch(() => undefined);
        if (answered === undefined || ctx.disposed) continue;
        const [plugins, skills] = answered;
        reported.init = { ...reported.init, agents: list(plugins.agents), commands: list(plugins.commands) };
        reported.skills = skills;
        laid(list(plugins.plugins));
      } while (again && !ctx.disposed);
    }
    finally {
      reloading =false;
    }
  };

  /**
   * What this session lists before a CLI has answered: VS Code's Claude
   * session before its first send, whose list is the agent's own with what
   * the disk scan finds.
   *
   * The agent's own is what the host seeded this session with, which a client
   * reads until the agent reports its own; the scan adds what the seeds do not
   * hold, the working directory's scope among it, each file under the name the
   * CLI knows it by and each server a settings file declares as stopped, as
   * VS Code's scan lists one before its session starts. The session adds its
   * own declared servers to the scan and applies each switch kept for the
   * first CLI to its row.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L1499-L1533
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/customizations/scan/claudeMcpScan.ts#L43-L51
   */
  const provisionalCustomizations = (): Bag[] => {
    const disk = diskNow();
    const named = (kind: DiskKind): Bag[] => [...new Set((disk?.files ?? []).filter((one) => one.kind === kind).map((one) => one.name))]
      .map((name) => ({ name }));
    const skills = named('skill');
    const handed = new Set((ctx.options.plugins ?? []).map((one) => one.path));
    const scanned = customizationsOf(
      { commands: skills, agents: named('agent') }, withDeclared(named('mcpServer')),
      skills, wanted, [], handed, [], disk, stopRequested, lapsed,
    );
    const own = (ctx.options.seedCustomizations ?? []).filter((one) => str(one.type) !== 'mcpServer');
    const held = new Set(own.map((one) => str(one.id)));
    return withLogs([...own, ...scanned.filter((one) => !held.has(str(one.id)))]).map((one) => {
      const plugin = str(one.type) === 'plugin' ? switched.get(str(one.id) ?? '') : undefined;
      const server = str(one.type) === 'mcpServer' ? desired.get(str(one.name) ?? '') : undefined;
      if (plugin !== undefined) {
        const { enablement: _kept, ...row } = one;
        return plugin.enabled ? row : { ...row, enablement: [{ kind: 'session', enabled: false }] };
      }
      return server === undefined ? { ...one } : { ...one, enablement: [{ kind: 'session', enabled: server }] };
    });
  };

  const publishProvisional = (): void => {
    if (ctx.disposed) return;
    const was = JSON.stringify(ctx.customizations);
    ctx.customizations = provisionalCustomizations();
    if (JSON.stringify(ctx.customizations) !== was) {
      ctx.emit('session', { type: 'session/customizationsChanged', customizations: ctx.customizations });
    }
  };

  /** Whether a CLI of this session has answered what it has. */
  let described = false;

  /**
   * Ask the CLI this session reads what it can do, without asking it to do
   * anything.
   *
   * Asked of each CLI the session starts until one answers, whose answer lays
   * the list out. Best effort: a CLI that does not answer leaves the lists as
   * they are and the next CLI is asked, as VS Code's session keeps its disk
   * set when its read of the SDK fails, and the answer of a CLI put away while
   * it answered is not the session's.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L1521-L1533
   */
  const describe = async (): Promise<void> => {
    const to = ctx.query;
    if (described || to === undefined) return;
    const [init, mcp, skills, plugins] = await Promise.all([
      to.initializationResult().then((r) => bag(r as unknown)).catch(() => undefined),
      to.mcpServerStatus().then(reportedServers).catch(() => [] as unknown[]),
      // The only way to know which commands are skills. It re-reads them from
      // disk, which at the start of a session is what one wants anyway.
      to.reloadSkills().then((r) => list(bag(r as unknown).skills)).catch(() => [] as unknown[]),
      /*
       * The plugins, which `initializationResult()` does not report.
       *
       * Its own reload, re-read from disk beside the skills, and only its
       * plugin list is used: it re-reads commands and agents too, and those
       * are already answered above.
       */
      to.reloadPlugins().then((r) => list(bag(r as unknown).plugins)).catch(() => [] as unknown[]),
    ]);
    if (init === undefined || described || ctx.disposed || ctx.query !== to) return;
    described = true;
    /*
     * The models, where the CLI is signed in to anything, as VS Code's Claude
     * agent offers none where no account is set up. The CLI runs on this
     * session's credential, so its account says whether the session has one.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgent.ts#L1002-L1021
     */
    const setUp = isClaudeAccountSetUp(init.account);
    ctx.models = (setUp ? list(init.models) : [])
      .map((raw) => {
        const model = bag(raw);
        // `value`, not `id`. Reading the wrong name costs every model there
        // is and leaves a picker that offers nothing. Each with the thinking
        // control it supports, as the probe reads it.
        return {
          id: str(model.value) ?? '',
          name: str(model.displayName) ?? str(model.value) ?? '',
          ...thinkingFor(list(model.supportedEffortLevels).filter((one): one is string => typeof one === 'string')),
        };
      })
      .filter((model) => model.id !== '' && model.id !== SDK_DEFAULT_MODEL_VALUE);
    if (setUp && ctx.options.offerModels) ctx.models = await ctx.options.offerModels(ctx.models);
    /*
     * The style the preset names, applied once the CLI is there to take it.
     *
     * It reaches the flag settings rather than the query, which the CLI only
     * reads at startup, and it is applied when it differs from what the CLI
     * already answers in - applying the style the CLI is running is a
     * round-trip that changes nothing.
     */
    const asked = str(ctx.values.outputStyle);
    if (asked !== undefined && asked !== str(init.output_style)) {
      await to.applyFlagSettings(flagSettingsOf(ctx.values)).catch(() => {});
    }
    reported.init = init;
    reported.mcp = mcp;
    logStatuses(mcp);
    reported.skills = skills;
    await discover(mcp);
    laid(plugins);
    ctx.options.onHandshake?.();
    void refreshSkills(mcp);
    askAgainWhileConnecting(mcp);
  };

  /**
   * The Claude folders, watched for the session's life so a file written into
   * one is listed without a restart, as VS Code's session watches its folders
   * from the moment it is made: the list is laid out again from the scan until
   * a CLI has answered, and the CLI is asked again after. Not for a session in
   * a machine, whose CLI reads its own config volume.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L500
   */
  let unwatch = ctx.options.spawn !== undefined ? undefined : createClaudeCustomizationWatcher({
    configDir: configDirOf(ctx.options.env),
    ...(ctx.options.cwd !== undefined ? { cwd: ctx.options.cwd } : {}),
    ...(typeof ctx.values['watchWaitMs'] === 'number' ? { waitMs: ctx.values['watchWaitMs'] } : {}),
  }, () => {
    if (described) {
      void reloadPlugins();
      return;
    }
    publishProvisional();
  });

  /**
   * The CLI's servers brought to the session's switches before a turn's
   * prompt, as VS Code's pipeline reconciles them: what the CLI runs is read,
   * and each server it reports whose switch differs is switched, one switched
   * on asked to connect again. A server a stop switched off stays off until a
   * start. A switch the CLI refuses fails the turn, as it fails VS Code's send.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeSdkPipeline.ts#L125-L155
   */
  const reconcileMcpServerEnablement = async (): Promise<void> => {
    const to = ctx.query;
    if (to === undefined) return;
    let moved = false;
    // A token that arrived with no CLI to declare it to: declared now, and its
    // server connected again, before the prompt can call it. A CLI that was
    // started after the token already has it, and connects once more.
    if (held.size > 0) {
      // A name leaves only once its server connected again, so a send that
      // fails here leaves it for the next.
      await to.setMcpServers(ctx.mcpServers as never);
      for (const server of [...held]) {
        await to.reconnectMcpServer(server);
        held.delete(server);
      }
      moved = true;
    }
    if (desired.size === 0) {
      if (moved) await refreshMcp();
      return;
    }
    const observed = new Map((await to.mcpServerStatus()).map((server) => [server.name, server.status !== 'disabled']));
    for (const [server, enabled] of desired) {
      const current = observed.get(server);
      if (current === undefined || current === enabled || stopRequested.has(server)) continue;
      await to.toggleMcpServer(server, enabled);
      if (enabled) await to.reconnectMcpServer(server);
      moved = true;
    }
    if (moved) await refreshMcp();
  };

  /**
   * The host's line for each server that waits for a client's token and holds none on this turn (hh #42655): one
   * declared with `requiresClientToken`, or one the CLI reported needing a sign-in, which a client's token also serves.
   *
   * Without it the model meets a server with no tools, or one that asks it to sign in, and guesses why. It is read
   * after the send's reconcile, so a token that arrived and was applied in time is not named. The reasons are the facts
   * this session holds, and nothing a client or the cloud sent: whether a token ever reached the server, whether it ran
   * out, or whether the server is not using one it was given. The CLI's own status is not read: a marked server can
   * report connected while it still needs the client's token. The line starts with `[host]`, so the model does not take
   * it for the person's words.
   *
   * The server's name is the host's own configuration (the key of the session's `mcpServers`), never a client's or the
   * cloud's text. It is kept as written, bounded to 64 characters, with control characters replaced, so a name cannot
   * end the line and start another. No token, header, URL or person is in it (ADR-005).
   */
  const toolsUnavailable = (): string | undefined => {
    const lines: string[] = [];
    for (const name of wanted.keys()) {
      if (ctx.mcpServers[name] === undefined || desired.get(name) === false || stopRequested.has(name)) continue;
      const why = unapplied.has(name)
        ? 'its token could not be applied'
        : lapsed.has(name)
          ? 'its token ran out'
          : 'no token was sent for this turn';
      lines.push(`[host] tools unavailable: ${shownServerName(name)} (${why})`);
    }
    return lines.length === 0 ? undefined : lines.join('\n');
  };

  const methods: Servers['methods'] = {
    /**
     * Turn one on or off.
     *
     * An MCP server the CLI has, and a plugin it loaded. The rest - a skill, a
     * prompt, a subagent - the CLI has no switch for at all, and those are
     * refused rather than accepted and dropped: a switch that reports success
     * and changes nothing is worse than one that says it cannot.
     *
     * A server's switch is kept as the session's, which each send brings the
     * CLI to; a session with no CLI yet says it on the row at once and its
     * first CLI is brought to it before the first prompt.
     */
    setCustomizationEnabled: async (id, enabled) => {
      if (skills.toggle(id, enabled)) {
        await reload();
        return true;
      }
      const server = serverNamed(id);
      if (!server)
        return switchPlugin(id, enabled);
      stopRequested.delete(server);
      desired.set(server, enabled);
      const held = ctx.customizations.find((entry) => str(entry.id) === id);
      const to = ctx.query;
      if (to === undefined) {
        if (held !== undefined) {
          held.enablement = [{ kind: 'session', enabled }];
          ctx.emit('session', { type: 'session/customizationUpdated', customization: { ...held } });
        }
        return true;
      }
      const was = str(bag(held?.state).kind);
      try {
        if (!enabled) {
          await to.toggleMcpServer(server, false);
        }
        /*
         * Switching on a server that is not ready is how somebody signs into
         * one.
         *
         * `toggleMcpServer` only lifts the disabled flag - a server that was
         * off *because* nobody had signed in comes straight back needing a
         * sign-in, which reads as a switch that flips itself off.
         * `reconnectMcpServer` is the one that makes the CLI run its own
         * sign-in.
         */
        else if (was === 'ready') {
          await to.toggleMcpServer(server, true);
        }
        else {
          await to.toggleMcpServer(server, true).catch(() => {});
          request(id, 'session/mcpServerStartRequested');
          await to.reconnectMcpServer(server);
        }
      }
      catch {
        // What it actually is now, which after a failed sign-in is still the
        // CLI's own `needs-auth` rather than anything this host invented.
        await refreshMcp();
        return true;
      }
      await refreshMcp();
      return true;
    },

    /**
     * Start one, which is also how a server that needs signing into is signed
     * into.
     *
     * `reconnectMcpServer` makes the CLI run its own sign-in, on the machine
     * the CLI is on. AHP's `authenticate` is the other model - the client
     * fetches a token and pushes it - and the SDK has nowhere to put one, so
     * this host serves the gesture and not the token. A server a stop switched
     * off has the CLI's disabled flag lifted first, in the order a switch on
     * takes.
     *
     * Once the request is said it is answered, and what follows it is the
     * state the CLI reports, a call that threw included: the guide has the
     * host follow a start with `session/mcpServerStateChanged`.
     * https://github.com/microsoft/agent-host-protocol/blob/v1.0.0/docs/guide/mcp.md#L50
     *
     * A session with no CLI yet runs no server to start, and refuses, as VS
     * Code's session refuses a start before its first send.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L1003-L1008
     */
    startMcpServer: async (id) => {
      const server = serverNamed(id);
      const to = ctx.query;
      if (!server || to === undefined)
        return false;
      request(id, 'session/mcpServerStartRequested');
      try {
        if (stopRequested.has(server)) {
          await to.toggleMcpServer(server, true);
          stopRequested.delete(server);
        }
        await to.reconnectMcpServer(server);
      }
      catch {
        // Said by the refresh below, which reads what the CLI made of it.
      }
      await refreshMcp();
      return true;
    },

    /*
     * A token a client signed in with, put where the server will use it.
     *
     * The server the client's target named, or the first that waits for the
     * resource when it named none. An explicit target can accept its first
     * token before the CLI starts or without an earlier sign-in challenge.
     * Once the server has a declared, published or signed-in resource, the
     * token must match it.
     *
     * The whole set is re-declared, not the one server: `setMcpServers`
     * replaces the SDK's dynamic servers with what it is given, so sending one
     * would take the others away. Then the server is asked to connect again,
     * which is when the CLI tries the header.
     */
    authenticated: async (resource, token, server) => {
      // A token no server takes is said, by its case and never its value: the
      // host hands it once, so one dropped in silence is a call that fails later
      // with nothing to say why.
      const refuse = (why: string): false => {
        ctx.options.log?.(`@ahpd/agent-claude: a client's token for ${resource} was not taken: ${why}`, 'warn');
        return false;
      };
      const named = server === undefined
        ? [...wanted.entries()].find(([, published]) => published.resource === resource)?.[0]
        : serverNamed(server);
      if (named === undefined) return refuse(server === undefined ? 'no server of this session waits for it' : `${server} names no MCP server`);
      if (isHostInjectedMcpServerName(named)) return refuse(`${named} is the session's own in-process server`);
      const to = ctx.query;
      const published = wanted.get(named) ?? signedIn.get(named);
      if (published !== undefined && published.resource !== resource) return refuse(`${named} waits under ${published.resource}, not ${resource}`);
      // The set the session holds now, its in-process servers among it: the
      // client tools' declarations replace the set the session started with.
      const config = ctx.mcpServers[named];
      if (config === undefined) return refuse(`${named} is not a server this session has`);
      if (urlOf(config) === undefined) return refuse(`${named} has no URL to send it to`);
      const headers = typeof config.headers === 'object' && config.headers !== null
        ? config.headers as Record<string, string>
        : {};
      ctx.mcpServers[named] = { ...config, headers: { ...headers, Authorization: `Bearer ${token}` } };
      if (to !== undefined) {
        try {
          await to.setMcpServers(ctx.mcpServers as never);
          await to.reconnectMcpServer(named);
        }
        catch (error) {
          ctx.options.log?.(`@ahpd/agent-claude: the MCP server ${named} did not reconnect with its token: ${error instanceof Error ? error.message : String(error)}`, 'warn');
          unapplied.add(named);
          return false;
        }
      }
      // With no CLI to tell, the next send brings whichever CLI it runs on to it.
      else held.add(named);
      // Retain the resource for renewals and expiry, including before launch.
      wanted.delete(named);
      lapsed.delete(named);
      unapplied.delete(named);
      signedIn.set(named, { ...published, resource });
      if (to === undefined) publishProvisional();
      else await refreshMcp();
      return true;
    },

    /*
     * A token a client aimed at one server has run out.
     *
     * The server's `Authorization` header goes, the whole set is re-declared
     * without it, and the server waits for a sign-in again under what it
     * published, drawn `authRequired` with reason `expired` until a token
     * arrives. Only a server of that resource that a token signed in, or one
     * already waiting for it again, takes the expiry.
     *
     * Before the CLI starts, publish the provisional customizations. The
     * first CLI starts with the updated server set.
     */
    expired: async (resource, server) => {
      const named = serverNamed(server);
      const to = ctx.query;
      const published = named === undefined ? undefined : signedIn.get(named) ?? wanted.get(named);
      const config = named === undefined ? undefined : ctx.mcpServers[named];
      if (named === undefined || published?.resource !== resource || config === undefined) return false;
      const headers = typeof config.headers === 'object' && config.headers !== null
        ? { ...config.headers as Record<string, string> }
        : {};
      delete headers.Authorization;
      const { headers: _held, ...rest } = config;
      ctx.mcpServers[named] = Object.keys(headers).length > 0 ? { ...rest, headers } : rest;
      signedIn.delete(named);
      held.delete(named);
      unapplied.delete(named);
      wanted.set(named, published);
      lapsed.add(named);
      if (to === undefined) {
        publishProvisional();
        return true;
      }
      try {
        await to.setMcpServers(ctx.mcpServers as never);
      }
      catch (error) {
        ctx.options.log?.(`@ahpd/agent-claude: the MCP server ${named} kept its expired token: ${error instanceof Error ? error.message : String(error)}`, 'warn');
      }
      await refreshMcp();
      return true;
    },

    awaiting: () => [...wanted.values()].map((published) => published.resource),

    /**
     * Stop one, by the CLI's disabled flag.
     *
     * The guide has a stop manage the server's process and leave the
     * customization's enabled intent as it was, so a server that was on when
     * it stopped is kept in `stopRequested` and reads on. It is kept from
     * before the CLI is asked, so a start that arrives while the CLI is still
     * stopping it lifts the flag, and given back when the CLI refuses the
     * stop. Once the request is said it is answered, and what follows it is
     * the state the CLI reports, a call that threw included.
     * https://github.com/microsoft/agent-host-protocol/blob/v1.0.0/docs/guide/mcp.md#L48-L51
     *
     * A session with no CLI yet runs no server to stop, and refuses, as VS
     * Code's session refuses a stop before its first send.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L1003-L1008
     */
    stopMcpServer: async (id) => {
      const server = serverNamed(id);
      const to = ctx.query;
      if (!server || to === undefined)
        return false;
      const on = bag(list(ctx.customizations.find((entry) => str(entry.id) === id)?.enablement)[0]).enabled !== false;
      request(id, 'session/mcpServerStopRequested');
      if (on) stopRequested.add(server);
      try {
        await to.toggleMcpServer(server, false);
      }
      catch {
        // Said by the refresh below, which reads what the CLI made of it.
        stopRequested.delete(server);
      }
      await refreshMcp();
      return true;
    },
  };

  return {
    onServer,
    mcpServers,
    refreshMcp,
    describe,
    reloadPlugins,
    provisionalCustomizations,
    reconcileMcpServerEnablement,
    toolsUnavailable,
    enabledPlugins: () => Object.fromEntries([...switched.values()].map((one) => [pluginIdOf(one.plugin), one.enabled])),
    unwatch: () => {
      unwatch?.();
      unwatch = undefined;
      clearTimeout(nextRead);
      skills.close();
    },
    skills,
    methods,
  };
}
