/**
 * The agents this package ships a row for.
 *
 * A row is what running one known agent takes: the program, the arguments that
 * put it in ACP mode, the switch that stops it updating itself, and the sign-in
 * it needs once a key is there. A record takes a row by naming it as its own id
 * or as its `base`, and whatever the record writes itself wins over the row.
 *
 * The name and the command of each row come from `knownAgents` in `@ahpd/sdk`,
 * which the daemon also reads: a setup offers an agent it finds on PATH, and it
 * has to look up the same command this package spawns. What is left here is what
 * only the spawn needs - arguments, environment, sign-in and machine - because
 * the server never starts an agent itself.
 *
 * The rows are kept by hand rather than read from the ACP registry, which lists
 * a command and nothing else: the switch that stops an agent updating itself
 * and the variable that says it has been signed in are not in it. They were
 * checked against each agent's own command on 2026-10-03, and that date is what
 * a rename is noticed at. Versions are not here either: a machine pins them,
 * and one place does that.
 *
 * Only an agent that ships an ACP server is here. Crush has none.
 */

import { GITHUB_MCP_SERVER_NAME, knownAgents, type AgentLoginShape, type AgentTemplate, type AgentVerificationShape, type Seed } from '@ahpd/sdk';
import { antigravityUsageIn } from './antigravity.js';
import type { AcpLoginFailure } from './logins.js';
import { statsTableIn } from './stats.js';
import type { AcpMachine, AcpModelsShape, AcpStatsShape, AcpUsageShape } from './types.js';

/** One shipped agent: the fields `AcpOptions` takes, less the id and the sign-in. */
export interface AcpPreset {
  /** What a client reads instead of the id. */
  name: string;
  /** The program to spawn as the ACP server. */
  command: string;
  /** The arguments to give it. */
  args?: string[];
  /**
   * The variables it is spawned with, over the daemon's own.
   *
   * Each is a switch that has to be off for a host that does not want the
   * agent replacing itself under a session that is running.
   */
  env?: Record<string, string>;
  /**
   * The sign-in it needs, and the daemon variables that say it has one.
   *
   * A variable counts as set when the daemon's own environment has it or the
   * preset's `env` does, so a deployment that keeps its key out of the daemon
   * still says the preset is signed in. With none of them set the agent
   * registers with no sign-in at all, and a session the server refuses ends
   * with the sentence naming the methods its handshake offered.
   */
  authenticate?: { methodId: string; fromEnv: string[] };
  /**
   * The program's own sign-in, which a person runs from a client with the
   * `login` operation: the arguments that run it, the hosts its sign-in link
   * may be at, and whether it then reads a code.
   *
   * Set only for a row whose program's sign-in output was read, and the row
   * says when. It signs in the daemon's own user, which every record of the
   * row that runs on no `acp-login` connector reads.
   */
  login?: AgentLoginShape;
  /**
   * How the program says the account it signs in as waits on a verification:
   * a command that only reads, the hosts its page may be at, and the words
   * its output holds when the page is one.
   *
   * Set only for a row whose program's output was read, and the row says
   * when. The host shows a `verify` alert on the record while the program
   * says its account waits, and reads the page again for `verify`.
   */
  verify?: AgentVerificationShape;
  /**
   * How the program lists its models with no session: a command that only
   * lists them, and the levels it puts in an id. Read like `usage`, by the
   * agent's probe, at a start, after a sign-in or an install and at an edit.
   *
   * Set only for a row whose program's output was read, and the row says
   * when. A row with none has its models from a session.
   */
  models?: AcpModelsShape;
  /**
   * Whether this agent asks before it loads a project's own configuration.
   *
   * Set for a row whose agent has a trust of its own and puts the question to
   * whoever is there. Absent, a session of this agent in a folder the host did
   * not vouch for is refused rather than started: ACP carries no trust field,
   * so the folder is otherwise the agent's to read.
   */
  honoursTrust?: boolean;
  /** The MCP servers this row is offered by name; absent, every server the host offers. */
  mcpServers?: readonly string[];
  /**
   * The approval modes the agent's server names, as the server names them.
   *
   * Set only where the agent's own source or documentation lists them, and the
   * row says where. They are the agent's schema's list; the modes a session's
   * server offers are that session's own `availableApprovalModes`.
   */
  modes?: { id: string; name: string }[];
  /**
   * The host's MCP servers this agent starts on its own, by the name the host
   * gives each. A session is not handed them, so it does not run a second one,
   * unless the record's own `mcpServers` list names one.
   */
  ownServers?: string[];
  /**
   * What a machine needs to run it: the part its CLI comes from, the variables
   * that point its configuration at a state directory, and that directory with
   * the host files it is seeded from.
   *
   * Set only in a machine, never on a spawn on this host. A key is not here: a
   * person fills its variable in their own record's `machine.env`.
   */
  machine?: AcpMachine;
  /**
   * How the program reads its usage windows with no session: a command that
   * only reads them, and how its stdout is read. The agent's probe runs it as
   * the daemon user, sharing the run with `verify` when both name the same
   * arguments, and an `acp-login` connector that names this row runs it with
   * the connector's environment.
   *
   * Set only for a row whose program's output was read, and the row says
   * when. A row with none reads no usage.
   */
  usage?: AcpUsageShape;
  /**
   * How the program reads its local stats with no session: a command that
   * only reads them, and how its stdout is read. The agent's probe runs it as
   * the daemon user, with the usage read's limit and environment.
   *
   * Set only for a row whose program's output was read, and the row says
   * when. A row with none reads no stats.
   */
  stats?: AcpStatsShape;
  /**
   * Optional vendor-specific failure classifier for login failover, consulted
   * before the generic ACP/HTTP failure matcher.
   */
  classifyFailure?: (why: unknown) => AcpLoginFailure | undefined;
}

/**
 * The name and command of one row, from the list the daemon also reads.
 *
 * The row is written by hand in `knownAgents`, so a key here that names none is
 * a mistake in this file rather than something a person typed; failing where it
 * is read says which key instead of spawning `undefined` later.
 */
const rowOf = (id: string): Pick<AcpPreset, 'name' | 'command'> => {
  const agent = knownAgents[id];
  if (agent === undefined) throw new Error(`knownAgents has no ${id}`);
  return { name: agent.name, command: agent.command };
};

/** A state directory at `/ahpd/<id>`, seeded from the given host paths. */
const stateOf = (id: string, seed: Seed[]): Pick<AcpMachine, 'state' | 'seed'> => ({ state: `/ahpd/${id}`, seed });

/**
 * The machine of an agent that reads its configuration from
 * `$XDG_CONFIG_HOME/<dir>` and its data from `$XDG_DATA_HOME`, both moved under
 * its state directory and seeded from `~/.config/<dir>`. `<dir>` is the part's
 * id unless the agent names its folder otherwise, as copapo reads `cofold`.
 *
 * The variables are the whole machine's, so a nested `ahpd` in the same
 * machine keeps its own folder in that state directory too, which is writable.
 * An `env` given is added to that environment, for a variable the agent reads
 * beside its XDG ones.
 */
const xdgOf = (id: string, files: string[], env: Record<string, string> = {}, dir: string = id): AcpMachine => ({
  part: id,
  env: { XDG_CONFIG_HOME: `/ahpd/${id}/config`, XDG_DATA_HOME: `/ahpd/${id}/data`, ...env },
  ...stateOf(id, files.map((file) => ({ source: `~/.config/${dir}/${file}`, target: `config/${dir}/${file}` }))),
});

/** Every shipped row, by the key a preset names. */
export const presets: Record<string, AcpPreset> = {
  codex: {
    ...rowOf('codex'),
    // The `codex` CLI has no ACP mode of its own; this is Codex behind an
    // adapter, installed with `npm i -g @agentclientprotocol/codex-acp`.
    // The modes are the adapter's own `AgentMode` class:
    // https://github.com/agentclientprotocol/codex-acp/blob/main/src/AgentMode.ts
    modes: [
      { id: 'read-only', name: 'Read-only' },
      { id: 'workspace-write', name: 'Workspace access' },
      { id: 'agent', name: 'Auto review' },
      { id: 'agent-full-access', name: 'Full access' },
    ],
    authenticate: { methodId: 'api-key', fromEnv: ['CODEX_API_KEY', 'OPENAI_API_KEY'] },
    machine: {
      part: 'codex',
      env: { CODEX_HOME: '/ahpd/codex' },
      ...stateOf('codex', [{ source: '~/.codex/config.toml' }, { source: '~/.codex/AGENTS.md' }, { source: '~/.codex/skills' }]),
    },
  },
  gemini: {
    ...rowOf('gemini'),
    args: ['--acp'],
    // `buildAvailableModes` names these, and adds `plan` only where the agent's
    // plan mode is enabled, so the list here is the one every session has:
    // https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/acp/acpUtils.ts
    modes: [
      { id: 'default', name: 'Default' },
      { id: 'autoEdit', name: 'Auto Edit' },
      { id: 'yolo', name: 'YOLO' },
    ],
    machine: {
      part: 'gemini',
      env: { GEMINI_CLI_HOME: '/ahpd/gemini' },
      // The sign-in Gemini keeps in its settings is dropped; a key reaches the
      // machine as a variable.
      ...stateOf('gemini', [
        { source: '~/.gemini/settings.json', target: '.gemini/settings.json', drop: ['security.auth'] },
        { source: '~/.gemini/GEMINI.md', target: '.gemini/GEMINI.md' },
      ]),
    },
  },
  copilot: {
    ...rowOf('copilot'),
    args: ['--acp'],
    env: { COPILOT_AUTO_UPDATE: 'false' },
    /*
     * Copilot's CLI starts GitHub's MCP server itself, under the same name, as
     * VS Code's Copilot agent counts it among its own servers, so the host's
     * would be a second one.
     * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/copilot/copilotAgent.ts#L11631-L11643
     */
    ownServers: [GITHUB_MCP_SERVER_NAME],
    machine: {
      part: 'copilot',
      env: { COPILOT_HOME: '/ahpd/copilot' },
      // Never `config.json`, which holds the sign-in.
      ...stateOf('copilot', ['settings.json', 'mcp-config.json', 'copilot-instructions.md', 'agents', 'skills']
        .map((one) => ({ source: `~/.copilot/${one}` }))),
    },
  },
  opencode: {
    ...rowOf('opencode'),
    args: ['acp'],
    env: { OPENCODE_DISABLE_AUTOUPDATE: '1' },
    // `opencode models` lists one `<provider>/<model>` per line, such as
    // `opencode/big-pickle`, and a session's `model` option lists the same
    // ids. Read from a run on 2026-12-08.
    models: { args: ['models'] },
    // `opencode stats` reads the local store and writes a box table of
    // sessions, cost and tokens, exiting 0. Read from a run on 2026-12-08.
    stats: { args: ['stats'], parse: statsTableIn },
    machine: xdgOf('opencode', ['opencode.json', 'agent', 'command']),
  },
  kilo: {
    ...rowOf('kilo'),
    args: ['acp'],
    // Kilo is an OpenCode fork and reads its own copy of the switch.
    env: { OPENCODE_DISABLE_AUTOUPDATE: '1' },
    // `kilo models` lists one `<provider>/<model>` per line, such as
    // `kilo/~anthropic/claude-opus-latest`, `~` and `:tee` ids included, and
    // a session's `model` option lists the same ids. Read on 2026-12-08.
    models: { args: ['models'] },
    // `kilo stats` writes the same local table as its fork, exiting 0. Read
    // from a run on 2026-12-08.
    stats: { args: ['stats'], parse: statsTableIn },
    machine: xdgOf('kilo', ['kilo.json', 'agent', 'command']),
  },
  goose: {
    ...rowOf('goose'),
    args: ['acp'],
    // A headless host has no keyring, and a session that cannot read one fails
    // its first turn rather than its start.
    env: { GOOSE_DISABLE_KEYRING: '1' },
    machine: {
      part: 'goose',
      env: { GOOSE_PATH_ROOT: '/ahpd/goose' },
      ...stateOf('goose', [{ source: '~/.config/goose/config.yaml', target: 'config/config.yaml' }]),
    },
  },
  pi: {
    ...rowOf('pi'),
    machine: {
      part: 'pi',
      env: { PI_CODING_AGENT_DIR: '/ahpd/pi' },
      // Never `auth.json`, which holds the sign-in.
      ...stateOf('pi', [{ source: '~/.pi/agent/settings.json' }, { source: '~/.pi/agent/models.json' }]),
    },
  },
  dsh: {
    ...rowOf('dsh'),
    args: ['--profile', 'acp'],
    machine: {
      part: 'dsh',
      env: { DSH_HOME: '/ahpd/dsh' },
      ...stateOf('dsh', [{ source: '~/.dsh/profiles/acp', target: 'profiles/acp' }]),
    },
  },
  copapo: {
    ...rowOf('copapo'),
    args: ['acp'],
    // copapo 0.2.0 and later takes the stdio and http `mcpServers` a client
    // sends with a session, and refuses an SSE one with a warning; 0.1.0 took
    // none, so a session on it runs without the host's MCP servers.
    // The part is copapo; its settings live under cofold's name, which copapo
    // 0.3.0 and later read, so the folder seeded is `~/.config/cofold`.
    machine: xdgOf('copapo', ['config.json'], { COFOLD_HOME: '/ahpd/copapo/home' }, 'cofold'),
  },
  devin: {
    ...rowOf('devin'),
    args: ['acp'],
    // `devin-browser` is the one method Devin advertises; with the key set it
    // is sent, so a session does not wait on a browser.
    authenticate: { methodId: 'devin-browser', fromEnv: ['WINDSURF_API_KEY'] },
    machine: xdgOf('devin', ['config.json', 'mcp_config.json']),
  },
  cursor: {
    ...rowOf('cursor'),
    args: ['acp'],
    // `cursor_login` is the one method Cursor advertises; with the key set it
    // signs in without a browser.
    authenticate: { methodId: 'cursor_login', fromEnv: ['CURSOR_API_KEY'] },
    machine: {
      part: 'cursor',
      env: { CURSOR_CONFIG_DIR: '/ahpd/cursor' },
      ...stateOf('cursor', [{ source: '~/.cursor/cli-config.json' }]),
    },
  },
  amp: {
    // The Amp CLI is the ACP server's own harness, so the binary that speaks
    // the protocol is this one rather than `amp` itself.
    ...rowOf('amp'),
    env: { AMP_SKIP_UPDATE_CHECK: '1' },
    // The part holds both `amp` and `amp-acp`, and the server is told which
    // `amp` to run. Amp has no variable that moves its settings, so it has no
    // state directory here.
    machine: { part: 'amp', env: { AMP_CLI_PATH: 'amp' } },
  },
  qwen: {
    ...rowOf('qwen'),
    args: ['--acp'],
    // `APPROVAL_MODE_INFO` in this package's bundle names these five, and its
    // own `docs/features/approval-mode.md` lists the same modes in this order:
    // https://www.npmjs.com/package/@qwen-code/qwen-code/v/0.26.4
    modes: [
      { id: 'plan', name: 'Plan' },
      { id: 'default', name: 'Default' },
      { id: 'auto-edit', name: 'Auto Edit' },
      { id: 'auto', name: 'Auto' },
      { id: 'yolo', name: 'YOLO' },
    ],
    machine: {
      part: 'qwen',
      env: { QWEN_HOME: '/ahpd/qwen' },
      ...stateOf('qwen', [{ source: '~/.qwen/settings.json' }]),
    },
  },
  cline: {
    ...rowOf('cline'),
    args: ['--acp'],
  },
  agy: {
    ...rowOf('agy'),
    // `agy acp` (Antigravity 1.5.25) serves ACP over stdio. It signs in with the
    // Google login under HOME, takes the session's MCP servers, and switches
    // model on `session/set_model` (`gemini-4-neon-medium` sets model
    // gemini-4-neon, thought_level medium): measured 2026-12-06 for #41547. It has
    // no machine part, so it runs on a host that has agy signed in.
    args: ['acp'],
  },
  omp: {
    ...rowOf('omp'),
    args: ['acp'],
  },
  antigravity: {
    ...rowOf('antigravity'),
    // `--process-per-session` runs each session in an isolated worker process
    // and advertises `mcpCapabilities.http: true`, which the host's tools and
    // HTTP MCP servers require.
    args: ['acp', '--process-per-session'],
    // The modes `agy acp` advertises on `session/new`.
    modes: [
      { id: 'default', name: 'Default' },
      { id: 'accept-edits', name: 'Accept edits' },
      { id: 'auto', name: 'Auto' },
      { id: 'plan', name: 'Plan' },
    ],
    authenticate: { methodId: 'gemini-api-key', fromEnv: ['GEMINI_API_KEY'] },
    /*
     * `agy acp --login` prints "Open this link in a browser to log in with
     * Google:", an `https://accounts.google.com/o/oauth2/auth?...` link whose
     * redirect is antigravity.google, so it opens in any browser, then reads
     * "the authorization code, or the full URL of the page you land on", and
     * exits. Read from a run on 2026-12-07.
     * https://antigravity.google/docs/ide/extensions/acp/
     */
    login: { args: ['acp', '--login'], link: { hosts: ['accounts.google.com'] }, code: true },
    /*
     * A signed-in account Google has not verified answers every ACP turn with
     * only "⚠ Verification Required". `agy usage --json` then exits 1 and
     * writes "Please verify your account in your browser to continue:" and an
     * `https://accounts.google.com/v3/signin/continue?plt=...` link on stderr,
     * and exits 0 once the account is verified. Read from a run on 2026-12-08.
     * Signed out, it exits 1 and writes "Error: Please sign in to view account
     * usage. Launch the CLI without arguments to sign in." on stderr, read on
     * 2026-12-08 with an empty HOME.
     */
    verify: { args: ['usage', '--json'], link: { hosts: ['accounts.google.com'] }, says: 'verify your account', signedOut: 'please sign in' },
    /*
     * `agy models` lists one `<id>\t<name>` per line, such as
     * `gemini-4-neon-high\tGemini 4 Neon (High)`, and exits 0. A session's
     * `model` option lists the same ids with the level taken off, and its
     * `thought_level` option these four levels. Read from a run on 2026-12-08.
     */
    models: { args: ['models'], levels: ['low', 'medium', 'high', 'xhigh'] },
    /*
     * `agy usage --json` writes `{ status: "SUCCESS", command: { name:
     * "usage", data: { groups: [{ name, buckets: [{ id, window,
     * remaining_fraction, reset_time }] }] } } }` on stdout and exits 0, read
     * on 2026-12-03. It is the command `verify` runs, so one run serves both.
     */
    usage: { args: ['usage', '--json'], parse: antigravityUsageIn },
  },
};

/**
 * The environment variables one row's vendor reads as keys.
 *
 * The variables `knownAgents` marks secret, plus the ones the row signs in
 * with: a variable its vendor documents as a credential and one its server
 * takes as the sign-in are the same thing to a record, which may hold either
 * in its own vault scope. Every other variable is the host's to set, which is
 * the channel's rule for an engine's `keyVariables`.
 */
export const keyVariablesOf = (id: string): string[] => {
  const known = knownAgents[id];
  const names = new Set<string>((known?.variables ?? []).filter((one) => one.secret).map((one) => one.name));
  for (const one of presets[id]?.authenticate?.fromEnv ?? []) names.add(one);
  return [...names];
};

/** Every key variable any shipped row reads, sorted, which is a record's `keyVariables`. */
export const KEY_VARIABLES: string[] = [...new Set(Object.keys(presets).flatMap(keyVariablesOf))].sort();

/**
 * The host mark each row shows, by the key a preset names.
 *
 * The mark is the vendor's, taken from Simple Icons, or from LobeHub Icons
 * (MIT) where Simple Icons has none, as for Antigravity, and the host resolves
 * it when the plugin loads. A row with no mark here shows the engine's own icon
 * instead, because no clear source and licence was found for one.
 */
const MARKS: Record<string, string> = {
  codex: 'openai',
  gemini: 'gemini',
  copilot: 'copilot',
  opencode: 'opencode',
  cursor: 'cursor',
  qwen: 'qwen',
  cline: 'cline',
  antigravity: 'antigravity',
};

/**
 * One template per shipped row: the values a record made from it starts with.
 *
 * A template carries the row's spawn fields whole - the command, the arguments
 * that put it in ACP mode, the environment switches and the machine - so a
 * record made from it runs that row whether or not it also names it. The
 * install line and the page travel with them, because they describe the command
 * the record now carries.
 *
 * The row's key variables are fields set empty, so a person sees which ones
 * their vendor wants. An empty secret is dropped when the record is written,
 * and one filled in is kept in the vault rather than in the record. A sign-in
 * is named where the row has one, with the variables it reads its key from,
 * so a record whose key is filled in signs in without the person naming the
 * method, and one whose key is empty sends no sign-in.
 *
 * `base`, `command`, `args`, `cwd`, `machine` and `install` are host-only: a
 * person's or a team's record cannot set them, and a client creating one from a
 * template leaves them out.
 */
export const templates = (): AgentTemplate[] => Object.entries(presets).map(([id, row]) => {
  const known = knownAgents[id];
  const mark = MARKS[id];
  const env: Record<string, string> = { ...row.env };
  for (const variable of keyVariablesOf(id)) env[variable] ??= '';
  return {
    name: row.name,
    description: `${row.name} over the Agent Client Protocol.`,
    ...(mark === undefined ? {} : { icon: { src: `mark:${mark}` } }),
    config: {
      command: row.command,
      ...(row.args === undefined ? {} : { args: [...row.args] }),
      ...(Object.keys(env).length === 0 ? {} : { env }),
      ...(row.authenticate === undefined ? {} : { authenticate: { methodId: row.authenticate.methodId, fromEnv: [...row.authenticate.fromEnv] } }),
      ...(row.honoursTrust === undefined ? {} : { honoursTrust: row.honoursTrust }),
      ...(row.mcpServers === undefined ? {} : { mcpServers: [...row.mcpServers] }),
      ...(row.machine === undefined ? {} : { machine: structuredClone(row.machine) }),
      ...(known?.install === undefined ? {} : { install: structuredClone(known.install) }),
      ...(known?.page === undefined ? {} : { page: known.page }),
    },
  };
});
