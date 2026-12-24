/**
 * The shapes this package exports.
 *
 * The agent's options, the connection's, and the per-turn state a
 * `session/update` is mapped through. Nothing here imports a runtime value, so
 * the contract can be read without spawning anything.
 */

import type {
  AuthenticateRequest,
  AuthenticateResponse,
  CompleteElicitationNotification,
  ContentBlock,
  CreateElicitationRequest,
  CreateElicitationResponse,
  CreateTerminalRequest,
  CreateTerminalResponse,
  ForkSessionRequest,
  ForkSessionResponse,
  InitializeResponse,
  KillTerminalRequest,
  KillTerminalResponse,
  ListSessionsRequest,
  ListSessionsResponse,
  LoadSessionRequest,
  LoadSessionResponse,
  LogoutResponse,
  NewSessionRequest,
  NewSessionResponse,
  PromptResponse,
  ReadTextFileRequest,
  ReadTextFileResponse,
  ReleaseTerminalRequest,
  ReleaseTerminalResponse,
  RequestPermissionRequest,
  ResumeSessionRequest,
  ResumeSessionResponse,
  SessionUpdate,
  SetSessionConfigOptionRequest,
  SetSessionConfigOptionResponse,
  SetSessionModeRequest,
  SetSessionModeResponse,
  TerminalOutputRequest,
  TerminalOutputResponse,
  ToolCallStatus,
  WaitForTerminalExitRequest,
  WaitForTerminalExitResponse,
  WriteTextFileRequest,
  WriteTextFileResponse,
} from '@agentclientprotocol/sdk';
import type { Account, AgentLoginShape, AgentVerificationShape, Bag, Chosen, MessageAttachment, MessageFrom, QuotaSnapshots, SecretRef, Seed, ToolsChanged, TurnEndReason } from '@ahpd/sdk';
import type { LogLevel } from '@ahpd/sdk';
import type { AcpLoginFailure, AgentLogins } from './logins.js';

/**
 * What a machine needs for one agent to run in it, as the agent declares it.
 *
 * `env` is set in the machine and never in a spawn on this host: a value is the
 * variable's own, or `{ "$secret": "<name>" }`, which whatever makes the machine
 * reads for the machine's owner when it makes it. A plugin option written
 * `{ "fromEnv": "<VAR>" }` is the daemon's value of that variable by the time it
 * is here. `copy` is each host path copied in, `~` at its start being the host
 * user's home.
 */
export interface AcpMachine {
  /** Variables set inside the machine, by name. */
  env?: Record<string, string | SecretRef>;
  /** Host paths copied into the machine, each to an absolute path there. */
  copy?: { source: string; target: string }[];
  /** The part the agent's CLI comes from, by its id in the host's versions file. */
  part?: string;
  /** The directory inside the machine the agent keeps its configuration in, as a state volume. */
  state?: string;
  /** The host files and directories that state directory is seeded from; never a login file. */
  seed?: Seed[];
}

/** What an embedder, or a plugin's options, may set. */
/**
 * How a shipped row reads its program's models with no session: a command
 * that only lists them, one `<id>\t<name>` per line on stdout, and the
 * thinking levels the program puts in an id, which are folded off so each id
 * is one a session lists.
 */
export interface AcpModelsShape {
  /** The arguments of the command, such as `['models']`. */
  args: string[];
  /** The levels an id may end with as `-<level>`, and a name as ` (<level>)`. */
  levels?: string[];
}

/**
 * How a shipped row reads its program's usage windows: a command that only
 * reads them, and the function that turns what it writes on stdout into the
 * windows, or nothing for output it cannot read.
 *
 * The command runs as the daemon user for an agent's view, and with a
 * connector's environment for an `acp-login` connector that names the row.
 * `parse` never throws.
 */
export interface AcpUsageShape {
  /** The arguments of the command, such as `['usage', '--json']`. */
  args: string[];
  /** The windows the command's stdout names, or nothing. */
  parse: (stdout: string) => QuotaSnapshots | undefined;
}

/** One line of a program's own stats: a label, and the value it reported. */
export interface AcpStatLine {
  /** The label the program printed, such as `Total Cost`. */
  label: string;
  /** The value the program printed beside it, such as `$0.00`. */
  value: string;
}

/**
 * How a shipped row reads its program's local stats: a command that only
 * reads them, and the function that turns what it writes on stdout into the
 * lines, or nothing for output it cannot read.
 *
 * These are local counts, a cost and token totals, not a quota: a row's usage
 * read answers a plan's windows instead. The command runs as the daemon user
 * for an agent's view, with the same limit and environment as the usage read,
 * and `parse` never throws.
 */
export interface AcpStatsShape {
  /** The arguments of the command, such as `['stats']`. */
  args: string[];
  /** The lines the command's stdout names, or nothing. */
  parse: (stdout: string) => AcpStatLine[] | undefined;
}

export interface AcpOptions {
  /** Host-only forced native identity capability, not an ACP wire field. */
  sessionIdEnv?: string;
  /** Qualified bridge retains an inherited guard descriptor until OS exit. */
  spawnGuard?: 'inherited-fd-v1';
  /** Existing daemon identity/configuration authority, supplied at construction. */
  hostScope?: { configDir: string; hostId: string };
  /**
   * The host's vault, read once for each `{ "$secret": "<name>" }` a record's
   * `mcpServers` entry carries (#39059).
   *
   * ACP carries a server's headers and variables as strings, so a reference
   * that reached one would arrive at the agent as an object — refused outright
   * by an http server that tests for a bearer, and unusable by any server at
   * all. The value is read here, at the moment the session opens, through the
   * same reader a record's `env` uses; it is never logged and never written
   * back to disk.
   */
  secret?: (name: string) => Promise<string>;
  /** The program to spawn as the ACP server. */
  command: string;
  /** The arguments to give it. */
  args?: string[];
  /** Environment variables merged over the base for the child; the record's own, which win. */
  env?: Record<string, string>;
  /** The base the child's environment starts from, which a session takes from `Start.childEnv` and a read from the plugin host. */
  childEnv?: () => Readonly<Record<string, string>>;
  /** The directory the server runs in; the session's working directory when absent. */
  cwd?: string;
  /** The AHP provider id. Default `acp`. */
  provider?: string;
  /** What a client reads instead of the id. Default `ACP`. */
  displayName?: string;
  /** Whether this agent was registered from a preset, as `Agent.variant` says. */
  variant?: boolean;
  /** One line about what this backend is. */
  description?: string;
  /**
   * The model id a session that names none runs on. A server that does not offer it, or names no models at all,
   * fails the open naming what it does offer (#41590).
   */
  model?: string;
  /**
   * The session config options a session that names none starts on, by the id the server gives each option (agy's
   * `{ thought_level: "medium" }`), sent through `session/set_config_option` at the open. An option the server does
   * not name, or a value it does not offer, fails the open naming what it does; a client that set the key itself made
   * its own choice. The model and the mode have fields of their own (#41590, @cto dae43eef).
   */
  sessionConfig?: Readonly<Record<string, string | boolean>>;
  /**
   * The approval modes this agent's server is known to name.
   *
   * A preset carries the modes its agent's own source lists, and the agent's
   * schema draws them as a picker. The modes a session's server offers are
   * that session's own `availableApprovalModes`.
   */
  modes?: { id: string; name: string }[];
  /**
   * The sign-in to send after the handshake, for a server that refuses a
   * session until one has happened.
   *
   * `methodId` is the server's own id out of the `authMethods` its handshake
   * listed. The bridge never picks one itself: a wrong guess signs a person in
   * as whoever that guess was, and the sign-in that ran is not one anybody can
   * undo through this host.
   */
  authenticate?: { methodId: string; _meta?: Record<string, unknown> };
  /**
   * The sign-in to send instead for a session placed in a machine.
   *
   * A machine is given the preset's `machine.env` as well, so a shipped row
   * whose variable only the machine has signs in there and nowhere else.
   * Absent, a session in a machine sends `authenticate`.
   */
  authenticateInMachine?: AcpOptions['authenticate'];
  /**
   * Whether the host's own tools are offered to each session as an MCP server.
   *
   * On by default, which is the case the bridge exists for: an ACP agent
   * reaches the host's files, terminals and sessions through its client, and
   * the tools are the rest of what a session can see from outside itself. A
   * deployment whose ACP servers would rather not have them says `false`.
   */
  hostTools?: boolean;
  /**
   * The MCP servers this record is offered, by the name the host's `mcpServers` gives them.
   *
   * Absent, the record inherits every server the host offers, which is what
   * every record written before this field did. Present, it is handed exactly
   * these and no others: a name the host does not have fails the session that
   * asked for it, rather than a session that quietly runs short a server. This
   * is what keeps one deployment's server out of an agent that cannot take it
   * (a Claude bridge accepts one authenticated host HTTP server and no more).
   */
  mcpServers?: readonly string[];
  /**
   * Whether this agent asks before it loads a project's own configuration.
   *
   * ACP carries no trust field and this host reads none of a project's files
   * for an ACP agent, so a session in a folder the host did not vouch for is
   * refused rather than handed a folder nobody has read. `true` is a preset
   * saying its agent asks on its own, which is what makes the folder its
   * business rather than this host's.
   */
  honoursTrust?: boolean;
  /**
   * The host's MCP servers left out of what a session is handed, by name,
   * because the agent starts each of them on its own: a row's `ownServers`
   * less the ones the record's own `mcpServers` list names.
   */
  leavesOutServers?: string[];
  /**
   * How a session's agent hears that the tools it listed are not the ones there are.
   *
   * `notify` is the stream this host holds open and a
   * `notifications/tools/list_changed` down it, which is what an agent that
   * watches for one needs; `list` is nothing said, and the change left to the
   * agent's next `tools/list`. Both serve the current list either way, so
   * `notify` is the default: an agent that ignores the notification is no worse
   * off than one that was never told, and one that watches is saved a re-list
   * it would otherwise never make.
   */
  toolsChanged?: ToolsChanged;
  /**
   * How a turn the server stopped early ends: at `max_tokens`,
   * `max_turn_requests` or by a refusal.
   *
   * `error`, the default, ends it in `chat/error` typed by the reason, since
   * AHP has no field saying a completed turn was cut short (Softov 2026-10-02:
   * "non-answer stops are errors"); `complete` completes it, as VS Code's
   * agents complete a turn the model ended at a limit or by declining.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeMapSessionEvents.ts#L568-L576
   */
  cutTurns?: 'error' | 'complete';
  /**
   * Where the last of a failed server's stderr goes.
   *
   * `sentence`, the default, puts it under the failure's own words in the
   * error a client is shown, since a person on a client cannot read the
   * daemon's log (Softov's "stderr tail"); `log` leaves it to the log alone,
   * as VS Code's agents log a runtime's stderr. Each line goes to the log
   * either way.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L2716
   */
  stderrTail?: 'sentence' | 'log';
  /**
   * How a machine that could not start the server or a terminal is said.
   *
   * `spawn`, the default, says one short sentence with no host path, and the
   * port's own message goes to the daemon's log; `message` passes the port's
   * message on as it is, as VS Code's host shows a failed send's. The port's
   * message can name a socket path, a registry or an image. Claude's
   * `portFailures` takes the same two values.
   */
  portFailures?: 'spawn' | 'message';
  /**
   * Where the agent's modes come from: the record's `modes`.
   *
   * `refreshed`, the default, lists the preset's modes until a session hears
   * its server's, then the modes the last session's server named (Softov
   * 2026-10-30: "modes in each preset, refresh from the last session modes");
   * `preset` keeps the modes as the preset declares them, as VS Code's agents
   * declare theirs. Each session reports its server's modes as its own either
   * way.
   */
  modesFrom?: 'refreshed' | 'preset';
  /**
   * What a request for a client's tool that no reported call matched gets.
   *
   * `row`, the default, holds it under an id of this bridge's own, draws it on
   * the chat and asks its owner, since an ACP agent may call a client's tool
   * without reporting the call (Softov 2026-10-06: "Own row"); `error` answers
   * it with an error result, as VS Code's client tool server answers a request
   * it cannot name a call for.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/clientTools/claudeClientToolMcpServer.ts#L46-L55
   */
  unreportedClientCalls?: 'row' | 'error';
  /**
   * How long a listing answers later reads, in milliseconds.
   *
   * 30000, the default: a listing serves later reads of the same store and
   * folder. A direct lookup refreshes a miss. 0 joins only the listing in
   * flight, as VS Code's Codex shares a listing while it runs.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L7960-L7963
   */
  findFreshMs?: number;
  /**
   * How long the connection a listing opened stays after its last read, in
   * milliseconds.
   *
   * 0, the default: closed once the read is done, as VS Code's Codex disposes
   * of the connection it opens for an action when the action ends.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L2521-L2550
   */
  listingIdleMs?: number;
  /**
   * How many pages of `session/list` one listing reads at most.
   *
   * 50, the default, VS Code's Codex's stop for its own paged listing.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexThreadList.ts#L15-L16
   */
  sessionListMaxPages?: number;
  /**
   * How long a call that failed because the server's stream closed waits for
   * the server's exit, whose code is its sentence, in milliseconds; 1000 by
   * default, as upstream planned it.
   */
  exitGraceMs?: number;
  /**
   * How much of the server's stderr a failure carries, in bytes; 8192 by
   * default, as VS Code keeps the last 8192 of a helper's stderr.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/sshProxyCommand.ts#L80
   */
  stderrBytes?: number;
  /**
   * How long a spawned server may say nothing while the handshake, an
   * authentication, a session opening, listing or deletion, or a configuration
   * change is owed an answer, in milliseconds; 60000 by default.
   *
   * A server that greets and then goes quiet is not a slow one: the turn
   * waiting on it has been taken and can never begin, so nothing ends it and
   * every reader is told a turn runs that no process will finish (#38705).
   * The bound is on silence rather than on time - every message the server
   * sends restarts the clock - because a session read back from a long
   * conversation streams `session/update` for as long as the replay takes and
   * must not be cut short. 0 turns the bound off.
   */
  startAnswerMs?: number;
  /** Total elapsed milliseconds from a prompted turn's start. Zero disables the limit. */
  turnLimitMs?: number;
  /**
   * How long one open tool call may stay quiet before its turn is ended by name, in milliseconds; 900 s by default
   * (#38695). A test seam only: the behaviour under test is which call ends the turn and what the reason says, and no
   * suite can spend fifteen minutes watching a real one. 0 turns it off with the turn bounds it rides on.
   */
  toolCallSilenceMs?: number;
  /**
   * How long a call that owes an answer may make no progress at all before its turn is ended by name, in milliseconds;
   * 60 min by default (#38919). This is the one clock that is always armed: the opening bound, the turn bound and a
   * tool call's own bound are each conditional, and their conditions can all hold at once, which leaves a turn open with
   * no clock running at all. Progress is a chunk the server writes, an update it sends or a request this client owes
   * settling. 0 turns it off with the bounds it backs up.
   */
  lastResortMs?: number;
  /**
   * How long a request this client owes the server may stay unanswered before that request is answered with an error of
   * its own, in milliseconds; 15 min by default (#39045, @cto 2026-11-27). A wedged request is one tool's failure and the
   * agent continues from the error; ending the turn would throw its work away. 0 turns the bound off.
   */
  toolRequestBoundMs?: number;
  /**
   * Per-method bounds for the requests this client owes, keyed by protocol method (`session/request_permission`,
   * `terminal/wait_for_exit`, ...), each overriding `toolRequestBoundMs` for that method alone.
   */
  toolRequestBounds?: Record<string, number>;
  /**
   * How long the server's process group has between SIGTERM and SIGKILL, in
   * milliseconds; 5000 by default, VS Code's grace for ending a process tree.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/localModelBridge/shim/processRunner.ts#L344-L352
   */
  killGraceMs?: number;
  /**
   * How long a session's `session/close` is waited for, in milliseconds; 1000
   * by default, as upstream planned it.
   */
  closeGraceMs?: number;
  /**
   * Where a session says what it left out or had to invent.
   *
   * A server left out of its MCP list, and a `tools/call` the agent reported no
   * call for and this bridge therefore names itself.
   */
  log?: (line: string, level?: LogLevel) => void;
  /**
   * What a machine needs to run this agent, which `machine()` answers.
   *
   * Absent, the agent declares nothing and a machine for it carries only what
   * its profile does.
   */
  machine?: AcpMachine;
  /**
   * The options a record says now, rebuilt from its live view.
   *
   * A record is edited while its sessions run, so the session reads this at the
   * start of each turn and spawns another server when what it spawns with has
   * changed. The server on this host of a listing, a find, a stored read or a
   * delete is spawned from it too. Absent for a preset, which no running daemon
   * can edit: the values it was registered with are what it keeps.
   */
  presetOf?: () => AcpOptions;
  /**
   * Connector ids of `acp-login` logins this agent tries in order.
   *
   * Absent or empty, the agent runs on its own environment and sign-in.
   */
  logins?: string[];
  /** Shared open logins registry and owner callback supplied by the plugin engine. */
  agentLogins?: AgentLogins;
  /**
   * What a person is told installs `command` when this host cannot find it: an
   * install line or a page. Only shown, in the sentence a missing program is
   * said with; a record's own `install` is text its owner can edit, so nothing
   * here is ever run.
   */
  installHint?: string;
  /**
   * The vendor's own line that installs `command` on this system, from the
   * shipped row in `knownAgents`, set only when the record runs that row's own
   * command. The one line this agent's `installer` runs; a record's own
   * `install` is never put here.
   */
  installLine?: string;
  /**
   * The sign-in the shipped row names, set only when the record runs that
   * row's own command, as `installLine` is. The one login this agent's
   * `loginer` answers; a record's own text never reaches it.
   */
  login?: AgentLoginShape;
  /**
   * How the shipped row reads a verification the account waits on, set only
   * when the record runs that row's own command, as `login` is. A record's
   * own text never reaches it.
   */
  verify?: AgentVerificationShape;
  /**
   * How the shipped row reads its program's models with no session, set only
   * when the record runs that row's own command, as `login` is. Absent, the
   * models come from a session.
   */
  models?: AcpModelsShape;
  /**
   * How the shipped row reads its program's usage windows, set only when the
   * record runs that row's own command, as `login` is. Absent, no usage is
   * read.
   */
  usage?: AcpUsageShape;
  /**
   * How often, in minutes, to read account plan usage while a session of this
   * account is watched. 0 turns the timer off, which is the default.
   */
  usageReadMinutes?: number;
  /** Override for running the row's usage command, for tests. */
  readUsage?: (
    program: string,
    shape: AcpUsageShape,
    env: Readonly<Record<string, string>>,
    limitMs?: number,
  ) => Promise<import('@ahpd/sdk').QuotaSnapshots | undefined>;
  /**
   * How the shipped row reads its program's local stats, set only when the
   * record runs that row's own command, as `login` is. Absent, no stats are
   * read.
   */
  stats?: AcpStatsShape;
  /**
   * The shipped row's own arguments, set only when the record runs that
   * row's own command, as `login` is. The probe's `initialize` read runs the
   * program with these, never with the record's `args`. Absent, the probe
   * spawns no ACP server.
   */
  rowArgs?: string[];
  /** Shipped row's env-driven authenticate rule, consulted when an active login supplies that variable. */
  presetAuthenticate?: { methodId: string; fromEnv: string[] };
  /** Optional vendor-specific login failure classifier from the shipped row. */
  classifyLoginFailure?: (why: unknown) => AcpLoginFailure | undefined;
}

/**
 * What a session answers a permission request with.
 *
 * The option the person chose, or `cancelled` when nobody could be asked or
 * when the server offered no option this bridge may select.
 */
export type PermissionAnswer = { optionId: string } | 'cancelled';

/**
 * One choice offered on a call awaiting confirmation, in the shape of the
 * protocol's `ConfirmationOption`.
 *
 * `id` is the server's own `optionId`, which is what a client sends back as
 * `selectedOptionId`; `group` is 1 for approvals and 2 for refusals.
 */
export interface ConfirmationOption {
  id: string;
  label: string;
  kind: 'approve' | 'deny';
  group: number;
}

/**
 * What a session answers for the server.
 *
 * `update` is the only one always wired. Everything else is optional and each
 * is present only when the session has what the request needs - a file read
 * needs the host's store, a terminal needs the host's factory - and what is
 * absent is left off the handshake, so a server is never told a client can do
 * something it cannot.
 */
export interface AcpHandlers {
  update(sessionId: string, update: SessionUpdate): void;
  /** Read a file the agent named, through the host's own store. */
  readTextFile?(request: ReadTextFileRequest): Promise<ReadTextFileResponse>;
  /** Write one. */
  writeTextFile?(request: WriteTextFileRequest): Promise<WriteTextFileResponse>;
  /** Open a shell the host owns and lists. */
  createTerminal?(request: CreateTerminalRequest): Promise<CreateTerminalResponse>;
  /** Everything it has printed so far. */
  terminalOutput?(request: TerminalOutputRequest): Promise<TerminalOutputResponse>;
  /** Wait for it to exit. */
  waitForTerminalExit?(request: WaitForTerminalExitRequest): Promise<WaitForTerminalExitResponse>;
  /** End it. */
  killTerminal?(request: KillTerminalRequest): Promise<KillTerminalResponse>;
  /** Let go of it. */
  releaseTerminal?(request: ReleaseTerminalRequest): Promise<ReleaseTerminalResponse>;
  /**
   * A permission the server is waiting on, put to a person.
   *
   * Absent means nobody is asked and every request is cancelled, which is the
   * honest answer rather than one that allows silently.
   *
   * `signal` aborts when this client stops waiting for the answer, at the request's `toolRequestBoundMs` (#39441): the
   * server already holds that bound's error, so the question is over and whatever this settles is not sent.
   */
  permission?(request: RequestPermissionRequest, signal?: AbortSignal): Promise<PermissionAnswer>;
  /**
   * A question the server is waiting on a person for.
   *
   * The same shape of request as a permission and answered the same way, so
   * the two capabilities are advertised together and a bridge that can do one
   * does the other. What it asks is a form to fill in or a URL to open.
   *
   * `signal` is the request's own, which the protocol aborts on a
   * `$/cancel_request` naming it: the server has withdrawn the question, and
   * what it is answered is the cancel the protocol asks for.
   */
  elicitation?(request: CreateElicitationRequest, signal?: AbortSignal): Promise<CreateElicitationResponse>;
  /**
   * The server saying a URL elicitation is done.
   *
   * A notification rather than a request, and the only thing that closes a URL
   * one: the person went to the page the server sent them to, and what happens
   * there is the server's business rather than this bridge's.
   */
  elicitationComplete?(notification: CompleteElicitationNotification): void;
  /**
   * The account the server says it is signed in as.
   *
   * A server that advertises `authStatus` in its handshake sends
   * `_auth/status_update` when it knows, which is how a harness signed in out
   * of band - Codex through its own CLI - says who is billed. Absent, the
   * update is read and dropped, because there is nowhere for an account to go.
   */
  account?(account: Account): void;
  /**
   * The account's quota windows the server reports.
   *
   * A server that advertises `quota` in its handshake answers `quota/status`
   * and sends `quota/status_update` when a window moves, each with the whole
   * snapshot - which is how Codex says what is left of its rate limits.
   * Absent, neither is asked for.
   */
  quota?(snapshots: QuotaSnapshots): void;
}

/** How a connection spawns a server and where its updates go. */
export interface AcpConnectionOptions {
  command: string;
  /** Explicit descriptors inherited by this child after stdin/stdout/stderr. */
  extraStdio?: readonly number[];
  /** Internal opening owner learns the real child before transport setup can throw. */
  spawned?(child: import('node:child_process').ChildProcess): void;
  args?: string[];
  env?: Record<string, string>;
  /** What the child's environment starts from, under `env`; the default list of names when absent. */
  base?: Readonly<Record<string, string>>;
  cwd?: string;
  /**
   * What installs `command`, said in the sentence for a command this host
   * cannot find. Given only to a spawn on this host: in a machine the command
   * is the machine's runtime, which this line does not install.
   */
  installHint?: string;
  handlers: AcpHandlers;
  /** Where each line the server writes on stderr goes. */
  log?: (line: string, level?: LogLevel) => void;
  /** The record's `exitGraceMs`, `stderrBytes`, `startAnswerMs`, `toolRequestBoundMs`, `toolRequestBounds`, `lastResortMs`
   * and `killGraceMs`. */
  exitGraceMs?: number;
  stderrBytes?: number;
  startAnswerMs?: number;
  /** Total elapsed milliseconds allowed for a prompted turn. Unset or zero means no limit. */
  turnLimitMs?: number;
  /** How long one open tool call may stay quiet before its turn is ended by name (#38695, 900 s by default). */
  toolCallSilenceMs?: number;
  /** How long a call may make no progress before its turn is ended by name (#38919, 60 min by default). */
  lastResortMs?: number;
  /** How long a request this client owes the server may stay unanswered before it is answered with an error (#39045, 15 min by default). */
  toolRequestBoundMs?: number;
  /** Per-method bounds for the requests this client owes, each overriding `toolRequestBoundMs` for that method alone. */
  toolRequestBounds?: Record<string, number>;
  killGraceMs?: number;
}

/**
 * Result of the ACP v1 pre-standard `_session/steering` extension.
 *
 * `injected` joined the running turn, `startedNewTurn` started a new turn on
 * the server when the previous one had already ended, `promptRequired` means
 * the server is idle and expects a normal `session/prompt`, and `failed`
 * means the server could not apply the steer.
 */
export interface SteerResponse {
  outcome?: 'injected' | 'startedNewTurn' | 'promptRequired' | 'failed' | (string & {});
}

/** One open ACP connection over a server's stdio. */
export interface AcpConnection {
  /**
   * The last of what the server wrote on stderr, for a failure to carry.
   *
   * Nothing surfaces it while the server runs: a healthy server's chatter is
   * the server's and the log's, and a client is told about it only when its
   * turn failed. Settles once a dead server's last words have been read off
   * the pipe.
   */
  stderrTail(): Promise<string>;
  /**
   * The handshake, which is where the server says what it can do.
   *
   * Asks once and answers the held reply on a second call, because a server is
   * told what a client can do at the start of a connection and never again.
   */
  initialize(): Promise<InitializeResponse>;
  /**
   * Sign in with one of the methods the handshake listed.
   *
   * Sent once per connection, between `initialize` and `session/new`, because
   * that is where a server that refuses a session until it is signed in takes
   * it.
   */
  authenticate(request: AuthenticateRequest): Promise<AuthenticateResponse>;
  /**
   * Sign the daemon user out of the server's own sign-in.
   *
   * Asked after `initialize` on a connection of its own, because the sign-in
   * is the daemon user's rather than any session's. Only a server whose
   * handshake advertised `agentCapabilities.auth.logout` takes it, which is
   * what the agent's kept facts say.
   */
  logout(): Promise<LogoutResponse>;
  /** Open one session on the server, which names it. */
  newSession(request: NewSessionRequest): Promise<NewSessionResponse>;
  /** Reopen a session the server already has, which replays its history. */
  loadSession(request: LoadSessionRequest): Promise<LoadSessionResponse>;
  /**
   * Take a session back without the server replaying it.
   *
   * What a client that already holds the conversation asks for: the server
   * keeps it and answers with what it is set to, and nothing of the earlier
   * turns comes back over the wire. Only a server whose handshake advertised
   * `sessionCapabilities.resume` can be asked, and the session decides that.
   */
  resumeSession(request: ResumeSessionRequest): Promise<ResumeSessionResponse>;
  /**
   * Copy a session into a new one, which the server names.
   *
   * UNSTABLE in ACP and offered only where the handshake advertised
   * `sessionCapabilities.fork`, which is why the session decides whether to
   * make this call. The request carries no cut: what is copied is the whole
   * conversation the server holds, so the caller only ever asks for it at a
   * turn boundary the server also has.
   */
  forkSession(request: ForkSessionRequest): Promise<ForkSessionResponse>;
  /** The sessions the server holds, when it advertises a catalogue. */
  listSessions(request: ListSessionsRequest): Promise<ListSessionsResponse>;
  /** Put the session into one of the server's modes. */
  setSessionMode(request: SetSessionModeRequest): Promise<SetSessionModeResponse>;
  /** Set one of the server's own session config options. */
  setSessionConfigOption(request: SetSessionConfigOptionRequest): Promise<SetSessionConfigOptionResponse>;
  /**
   * Point the session at a model by the call the protocol used before options.
   *
   * `session/set_model` is gone from the SDK, so it goes out as a method named
   * rather than as a typed one, and only a session talking to a server that
   * named no model option ever sends it.
   */
  setModel(request: { sessionId: string; modelId: string }): Promise<unknown>;
  /**
   * Send one prompt and wait for the turn to stop.
   *
   * The blocks are what the session decided the server can take, which is the
   * handshake's business rather than this connection's.
   */
  prompt(sessionId: string, prompt: ContentBlock[]): Promise<PromptResponse>;
  /**
   * Steer a running turn through the ACP v1 pre-standard `_session/steering`
   * extension.
   *
   * Sent only to a server whose `initialize` handshake advertised
   * `_meta.steering.supported === true`. Passes `idleBehavior: 'promptRequired'`
   * so servers that honor it hand back `promptRequired` instead of starting an
   * untracked turn if the active turn ended first.
   */
  steer(sessionId: string, prompt: ContentBlock[]): Promise<SteerResponse>;
  /** The ACP cancel notification, which asks the server to stop a running prompt. */
  cancel(sessionId: string): Promise<void>;
  /**
   * Ask the server to close a session and free whatever it holds for it.
   *
   * Only a server whose handshake advertised `session.close` can be asked; the
   * session decides that, not the connection.
   */
  closeSession(sessionId: string): Promise<void>;
  /**
   * Ask the server to delete a session and everything it holds of it.
   *
   * Only a server whose handshake advertised `sessionCapabilities.delete` can be
   * asked; the catalogue decides that, not the connection. It is a different
   * request from `closeSession`, which frees what the server has in memory and
   * leaves the conversation on disk.
   */
  deleteSession(sessionId: string): Promise<void>;
  /**
   * Settles with why the server process is gone: it never started, or it exited.
   *
   * Every call made on a connection whose server is gone rejects with the same
   * reason.
   */
  readonly ended: Promise<Error>;
  /**
   * How the server process ended, once it has: its code, or the signal that
   * ended it. Nothing while it runs, and nothing for a program that never
   * started.
   */
  exit(): { code: number | null; signal: NodeJS.Signals | null } | undefined;
  /** End the subprocess; settles once it has gone, and never rejects. */
  close(): Promise<void>;
}

/** A client's tool, by the client that owns it and the name the client announced it with. */
export interface ClientTool {
  owner: string;
  name: string;
}

/** One tool call the server opened, as the mapping remembers it between updates. */
export interface AcpCall {
  /** The server's own id for the call, which every action names. */
  toolCallId: string;
  /**
   * The programmatic name, when the server gave one, and its title otherwise;
   * for a client's tool, the name the client announced it with.
   */
  toolName: string;
  /** What a client draws instead of the name. */
  displayName: string;
  /** Whether `chat/toolCallReady` has gone out for it. */
  readied: boolean;
  /**
   * Whether a person is being asked about this call.
   *
   * A question has its own ready, and a ready behind it carrying `not-needed`
   * would say the question is not there.
   */
  asked: boolean;
  /**
   * Whether a person refused it when asked, so the failure the server reports
   * for it is a denial, as VS Code's Codex agent keeps the calls its host
   * declined at the approval prompt.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexMapAppServerEvents.ts#L86-L92
   */
  declined?: boolean;
  /** The arguments the server has given it, as the JSON a client reads. */
  input?: string;
  /**
   * The last status the server gave it, of any.
   *
   * A call carries no status at all on some updates, and one carries `pending`
   * for as long as the agent has not started it, so this is what tells a call
   * the agent has begun from one it is only holding.
   */
  status?: ToolCallStatus;
  /**
   * When the first update about this call arrived, as epoch milliseconds.
   *
   * ACP carries no time of its own, so this is the receive time on this
   * plugin's clock. A call whose row a permission request opened has none until
   * its first update says anything about it.
   */
  startedAt?: number;
  /**
   * The client whose tool this call is for, by its id, when the agent reached
   * one: the spec's `contributor` of a client's call.
   *
   * Read off what the agent reported - see `AcpTurn.clientToolOf` - and set on
   * a call of a client's tool alone: the agent's own calls, the host's, and one
   * nobody's tool matches carry none.
   */
  contributor?: string;
  /**
   * The customization id of the MCP server whose pass-through request is held
   * for this call, once one is.
   *
   * Set where a `tools/call` the upstream refused names this call in its
   * `params._meta.callId`; every action about the call from then on carries it
   * as the protocol's MCP contributor, which is what lets the call be marked
   * `auth-required`.
   */
  mcp?: string;
  /** Whether the person allowed the call, which is what opened it for its client. */
  allowed?: boolean;
  /** Whether a `tools/call` has been found to be for this call. */
  taken?: boolean;
}

/**
 * What the mapping needs from the session, which a replayed turn has none of.
 *
 * The transcript rebuilds a turn by running this same mapping over updates the
 * server sent once, with nothing behind it: no directories to judge a path
 * against and no changeset to record one in. Absent rather than a pair of
 * functions that record nothing, so a replay says so by having none.
 */
export interface AcpReach {
  /** Whether a path is one of the session's own directories. */
  within(path: string): boolean;
  /**
   * A file this turn changed, so the host can hold both sides of it.
   *
   * `before` is what the file held when the agent said it changed it, which no
   * `file://` URI can name afterwards. Absent, and the host reads what it can
   * reach - a file the agent created has no before to hold.
   */
  changed(path: string, before?: string): void;
  /**
   * An edit a call made, as the file edit a client draws: both sides held as
   * the call's own, from the texts the diff carries. Nothing where the host
   * holds no sides.
   */
  completed(toolCallId: string, path: string, before: string | undefined, after: string): Bag | undefined;
  /**
   * Whether a pseudoterminal runs a terminal this session opened for the
   * server, as its handle says. Nothing for one it did not open, or whose
   * handle says nothing.
   */
  isPty(uri: string): boolean | undefined;
  /**
   * What a terminal this session opened printed, with its exit code, once its
   * process has exited. Nothing while it runs, for one this session did not
   * open, or for one the server has released.
   */
  exited(uri: string): { output: string; exitCode?: number } | undefined;
}

/**
 * One turn's mapping state, mutated as updates arrive.
 *
 * A turn starts with no part. The mapping opens a markdown or reasoning part
 * at the first chunk of a run of that kind, so `parts` holds the turn's
 * response parts in the order the server wrote them, held for a snapshot.
 */
export interface AcpTurn {
  /** The turn the client began. */
  turnId: string;
  /** The first assistant-message id already reported for this prompted turn. */
  recordedMessageId?: string;
  /** Every response part this turn holds, shared with the session's snapshot. */
  parts: Bag[];
  /** Tool calls this turn opened, by the server's own id. */
  calls: Map<string, AcpCall>;
  /** The `messageId` the last chunk carried, which a chunk of another message opens a part after. */
  messageId?: string;
  /** The session behind this turn, absent on one the transcript replays. */
  reach?: AcpReach;
  /**
   * The session's cumulative cost when this turn opened, which what the turn
   * spent is the change from.
   *
   * ACP reports a cost for the whole session rather than for a turn, and no
   * cost at all before the first `usage_update`, so a turn with no baseline
   * counts from zero rather than from a number nobody gave it.
   */
  costAtStart?: number;
  /** The session's cumulative cost as of the last `usage_update` this turn read. */
  cost?: { amount: number; currency: string };
  /** Whether `session/prompt` has been sent; a cost reported before it is no turn's. */
  prompted?: boolean;
  /** What the last `usage_update` said, which is what this turn holds. */
  usage?: Bag;
  /**
   * Which client's tool a call the agent reported is for, if any: the client
   * that owns it, and the name the client announced it with.
   *
   * The agent reaches a client's tool through the host's own MCP server, so it
   * names the call the way that server spells the tool, or says it in the title
   * when it names nothing. A turn the transcript replays has no session behind
   * it and no lookup: a call with no owner is one nobody's tool matched.
   */
  clientToolOf?(name: string | undefined, title: string): ClientTool | undefined;
}

/**
 * One turn this process watched, as the catalogue reads it back.
 *
 * The updates are kept raw while the turn runs, because the transcript is a
 * second rendering of the same notifications: replaying them through the one
 * mapping is what stops a rebuilt conversation from disagreeing with the live
 * one. An ended turn keeps the parts they came to instead.
 */
export interface WatchedTurn {
  /** The turn the client began. */
  turnId: string;
  /** ISO 8601 timestamp, taken from the action the turn began with. */
  startedAt: string;
  /** What began the turn, as the transcript reports it, with what was attached to it and its model selection. */
  message: { text: string; origin?: MessageFrom['origin']; attachments?: MessageAttachment[]; model?: Chosen };
  /** How it ended, once it has. */
  state: 'complete' | 'cancelled' | 'error';
  /**
   * The last turn of a replay that ended while the turn's request still ran,
   * which reads back with VS Code's `executionInterrupted` error after its
   * parts.
   */
  interrupted?: boolean;
  /** A prompt failure is not an ACP update, so retain its retry evidence too. */
  error?: Extract<TurnEndReason, { kind: 'error' }>;
  /** How long it took, in milliseconds, once it has ended. */
  duration?: number;
  /**
   * What the turn last said it had spent, once it has ended.
   *
   * Kept rather than left to the updates: a cost is reported for the whole
   * session, so what a turn spent is the share it took from the total it
   * opened with - a number the updates carry only against a turn that was
   * there to be counted.
   */
  usage?: Bag;
  /**
   * The parts this turn's updates came to, once it has ended: the live turn's
   * own, so the text is held once. The updates they were mapped from are let
   * go, because a server that sends every few characters as an update of its
   * own left about forty times its text behind for the life of the process
   * (#45969).
   */
  parts?: Bag[];
  /**
   * Every update the server sent while this turn ran, each with the time it
   * was received, and none of them once `parts` holds what they came to.
   *
   * The time is absent on the updates a `session/load` replayed: they carry no
   * time of their own and the replay's own would be wrong.
   */
  updates: { update: SessionUpdate; at?: number }[];
}

/**
 * One ACP session this process watched.
 *
 * The ACP server owns the conversation and `loadSession` is how it is read
 * back, so this is not a second store: it is what a catalogue row needs to open
 * onto something, kept for the life of the process and dropped when the process
 * is.
 */
export interface WatchedSession {
  /** The provider id this bridge registered, which keys the catalogue. */
  provider: string;
  /** The server's own session id. */
  id: string;
  /** The directory it was opened in. */
  cwd: string;
  /** Directories beside it, as paths rather than URIs. */
  additional: string[];
  /**
   * The title the session reports, which is the first thing said until one is
   * set, and empty for a session read back by a load, which names none.
   */
  title: string;
  /** ISO 8601 timestamp of the first time this process watched it. */
  createdAt: string;
  /** ISO 8601 timestamp of the last update this process watched. */
  modifiedAt: string;
  /** Every turn this process watched, in the order they ran. */
  turns: WatchedTurn[];
  /**
   * The turns the host already held when this session was opened.
   *
   * A resume is answered without a replay, so there is nothing for this process
   * to watch and the conversation it was resumed for would otherwise be missing
   * from its own transcript. Kept whole and read ahead of `turns`, because what
   * the host holds is already the shape a client reads. Empty for every session
   * this process watched from its first turn, and for one whose server replayed
   * the conversation instead.
   */
  held: Bag[];
}
