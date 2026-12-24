# @ahpd/agent-acp

[![npm](https://img.shields.io/npm/v/%40ahpd%2Fagent-acp)](https://www.npmjs.com/package/@ahpd/agent-acp)
[![CI](https://github.com/ahpio/ahpd/actions/workflows/ci.yml/badge.svg)](https://github.com/ahpio/ahpd/actions/workflows/ci.yml)
![license MIT](https://img.shields.io/badge/license-MIT-blue)
![node >=22](https://img.shields.io/badge/node-%3E%3D22-5fa04e)
![Agent Host Protocol 1.1.0](https://img.shields.io/badge/AHP-1.1.0-0b7285)

[ahpio.com](https://ahpio.com) · [Docs](https://ahpio.github.io/ahpd/)

An [Agent Client Protocol](https://agentclientprotocol.com) backend for [`@ahpd/sdk`](https://www.npmjs.com/package/@ahpd/sdk), and a plugin for the [`@ahpd/server`](https://www.npmjs.com/package/@ahpd/server) daemon.

The plugin registers the engine `acp`: every ACP server is a record on the agents channel, `x-ahpd-agents`, and one load serves all of them. A record's id is the provider a client names, and its `config` holds the program and what that one agent runs on.

Any program that speaks ACP over its stdio is one record, not a package of its own, so `copilot --acp`, `codex-acp`, `gemini --acp` and `@deepseek-ai/dsh-acp` all run through this one package.

Part of [ahpd](https://github.com/ahpio/ahpd). The source is in [`packages/agent-acp`](https://github.com/ahpio/ahpd/tree/main/packages/agent-acp).

## Install

```bash
ahpd plugin install @ahpd/agent-acp
ahpd restart
```

Update, remove and one-run flags such as `--plugin` are in [Plugins](https://github.com/ahpio/ahpd/blob/main/docs/server/PLUGINS.md).

### What it needs

- Each agent's own command on the daemon's `PATH`. A command that is missing fails that provider's turns with a message and leaves the daemon running.
- `codex-acp` for `codex`. The `codex` CLI has no ACP mode of its own; `codex-acp` comes from `npm i -g @agentclientprotocol/codex-acp`.
- `cursor-agent` for `cursor`, which runs `cursor-agent acp`, the name Cursor's installer puts on the host and its part ships.

## Options

The plugin's own options are its answers for every agent it serves:

```json
{
  "plugins": [
    {
      "name": "@ahpd/agent-acp",
      "options": { "hostTools": true, "toolsChanged": "notify" }
    }
  ]
}
```

`{ "plugins": ["@ahpd/agent-acp"] }` is enough when the defaults suit. Every option below is a key under `options` in the plugin's entry, and the daemon checks each value against the schema before `apply` runs. What one agent runs on is its record's `config`, below, and a record wins over the plugin for what it sets.

| Option | Default | What it does |
| --- | --- | --- |
| `hostTools` | `true` | Offer the host's own tools to each session as an MCP server. A record may set its own |
| `toolsChanged` | `notify` | How a session's agent hears that the tools it listed have moved: `notify` sends `notifications/tools/list_changed` down a stream the host holds open, `list` sends nothing. A record may set its own |

### A record of the engine

An agent is a record on `x-ahpd-agents`: `{ id, engine, owner, name, description?, icon?, model?, config }`. The channel owns `name`, `description`, `icon` and `model` on every engine, so a record of this engine declares only the fields below, and a new record starts from one of the engine's templates - one per shipped row, carrying that row's command, arguments, sign-in, trust, machine and key variables set empty.

The shipped rows are `codex`, `gemini`, `copilot`, `opencode`, `kilo`, `goose`, `pi`, `dsh`, `devin`, `cursor`, `amp`, `qwen`, `cline`, `omp` and `antigravity`. A record whose id names one of them takes that row's values, and wins over the row wherever it writes its own; a record that names none writes a `command` of its own, so a server nobody has heard of is an agent like any other.

| Field | Default | What it does |
| --- | --- | --- |
| `hostTools` | the plugin-wide `hostTools` | Whether this agent's sessions are offered the host's own tools |
| `toolsChanged` | the plugin-wide `toolsChanged` | How this agent hears that the tools it listed have moved |
| `base` | the row the id names | The shipped row this record takes, for a record id that is not itself one. **Host records only** |
| `command` | the row's | The program to spawn as the ACP server. Required for a record that names no row and no `base`. **Host records only** |
| `args` | the row's | The arguments to give it, replacing the row's own. **Host records only** |
| `install` | the row's | How to install this agent, by system, as the vendor's own docs give it. **Host records only** |
| `page` | the row's | The vendor's install page, for a system the install lines do not cover |
| `env` | none | Environment variables merged over the base the host gives an agent, by variable name: an allowlist of the daemon's names plus its `childEnvPass`, not its whole environment. A key the daemon holds reaches the server only as `{ "fromEnv": "NAME" }` here. A value written `{ "$secret": "host:<name>" }` is read from the vault |
| `cwd` | the session's working directory, else a scratch folder of the session's own | The directory the server runs in. **Host records only** |
| `authenticate` | the row's | `{ "methodId": "<id>", "fromEnv": ["<VARIABLE>"] }`, the sign-in to send after the handshake, for a server that refuses a session until one has happened. With `fromEnv`, it is sent only once `env`, or `machine.env` in a machine, sets one of those variables; a template writes its row's. Without it, the row's own method waits for the row's variables, and any other method is always sent |
| `logins` | none | The ACP logins this agent runs on, by the id of an `acp-login` connector, in the order a turn tries them. See [Several logins](#several-logins) |
| `usageReadMinutes` | `0` | How often, in minutes, to read account plan usage while a session of this account is watched; `0` turns the timer off |
| `honoursTrust` | the row's, else `false` | Whether this agent asks before it loads a project's own settings and hooks. Absent, a session in a folder the host did not vouch for is refused, because ACP carries no trust field |
| `sessionConfig` | none | The session config options a session starts on, by the id the server gives each (agy: `{ "thought_level": "medium" }`), sent through `session/set_config_option`. An option the server does not name, or a value it does not offer, fails the session naming what it does offer; so does a record `model` the server does not offer. An edit applies at the next turn, which reopens the conversation; an option removed from the record keeps the value the session last held. The mode is the session's `permissionMode` |
| `mcpServers` | every server the host offers | The MCP servers this record is offered, by their names in the host's `mcpServers`. A written list is handed exactly as written, on create, load and resume alike, and a name the host does not offer fails the session by name rather than leaving it short a server. This is what keeps one deployment's server out of an agent that cannot take it: a Claude bridge accepts one authenticated host HTTP MCP server and no more (#39079) |
| `machine` | the row's | What a machine needs to run this agent, laid over the row's by key. **Host records only** |
| `portFailures` | `spawn` | How a machine that could not start this agent or its terminal is said: `spawn` says `The agent could not start in computer://<id>.` and logs the machine's own message, which can name a socket path, a registry or an image; `message` passes that message on, as VS Code's host shows a failed send's |
| `cutTurns` | `error` | How a turn the server stopped at `max_tokens`, `max_turn_requests` or by a refusal ends: `error` ends it in `chat/error` typed by the reason, `complete` completes it, as VS Code's agents do |
| `stderrTail` | `sentence` | Where the last of a failed server's stderr goes: `sentence` puts it under the failure in the error a client is shown, `log` leaves it to the daemon's log, as VS Code's agents do; each line is logged either way. A server that could not open its session is named with the PATH it ran with under `sentence` only |
| `modes` | `refreshed` | Where this agent's modes come from: `refreshed` lists the row's until a session hears its server's, then the modes the last session's server named; `preset` keeps the row's as declared, as VS Code's agents do |
| `unreportedClientCalls` | `row` | What a request for a client's tool that no reported call matched gets: `row` holds it in a row of its own and asks its owner, `error` answers it with an error result, as VS Code's client tool server does |
| `findFreshMs` | `30000` | How long a folder listing stays fresh, in milliseconds. Background scans reuse it even when a session is missing. A direct lookup refreshes a miss immediately. Set `0` to share only reads in flight. |
| `listingIdleMs` | `0` | How long, in milliseconds, the server a listing spawned stays after its last read; `0` closes it once the read is done, as VS Code's Codex closes the connection it opens for an action |
| `sessionListMaxPages` | `50` | How many pages of `session/list` one listing reads at most, as VS Code's Codex stops its own paged listing |
| `exitGraceMs` | `1000` | How long, in milliseconds, a call that failed because the server closed its stream waits for the exit code that says why |
| `stderrBytes` | `8192` | How much of the server's stderr, in bytes, a failure carries, as VS Code keeps the last 8192 of a helper's stderr |
| `killGraceMs` | `5000` | How long, in milliseconds, the server's process group has between SIGTERM and SIGKILL, VS Code's grace for ending a process tree |
| `closeGraceMs` | `1000` | How long, in milliseconds, a session waits for the server to answer `session/close` before the connection goes |
| `openingQuietMs` | `60000` | How long, in milliseconds, the server may say nothing while it opens a session, and before a prompt's first output, before the turn fails by name. Every message from the server starts the wait again. `0` is no limit |
| `ownTurnQuietMs` | `30000` | How long, in milliseconds, a turn the agent started on its own, with an update no prompt asked for, runs on with no word from the server before it ends. A prompt sent meanwhile ends it first. `0` is no limit |
| `promptQuietMs` | `600000` | How long, in milliseconds, a prompt that has answered may then say nothing before the turn fails. `0` is no limit |
| `turnLimitMs` | `0` | Total time, in milliseconds, from sending a prompt to its answer. Progress does not extend this limit. `0` disables it |
| `stopGraceMs` | `10000` | How long, in milliseconds, a stopped prompt waits for the server to answer before the turn ends as cancelled here |
| `toolQuietMs` | `900000` | How long, in milliseconds, the server may say nothing while one of its tool calls is open. A permission or a question a person has to answer holds every bound. `0` is no limit |
| `toolRequestBoundMs` | `0` | How long, in milliseconds, a request the server sends ahpd, such as a permission, a question, a file or a terminal, may stay unanswered. At the bound the request is answered with an error that names the method and the wait, and the agent goes on from it. A permission or a question shown to a person is taken off the chat. `0` is no limit |
| `toolRequestBounds` | none | A bound in milliseconds per protocol method, such as `{ "session/request_permission": 600000 }`, each overriding `toolRequestBoundMs` for that method alone. `0` is no limit |

`base`, `command`, `args`, `cwd`, `machine` and `install` are host-only: a team's or a person's record that sets one is refused, because a command is where a program would come from. The engine's key variables are the vendors' own - `AMP_API_KEY`, `CLINE_API_KEY`, `CODEX_API_KEY`, `COPILOT_GITHUB_TOKEN`, `CURSOR_API_KEY`, `DEEPSEEK_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GOOSE_PROVIDER__API_KEY`, `KILO_API_KEY`, `OMP_AUTH_BROKER_TOKEN`, `OPENAI_API_KEY` and `WINDSURF_API_KEY` - so any owner may set them in `env`; every other `env` variable is the host's alone, because a free environment can run a program.

A record whose program this host cannot find is shown as `unavailable`, with a `program` alert that names it and what installs it: the record's own `install` line for this system, then its `page`, then its shipped row's line. For example, `agy is not installed: curl -fsSL https://antigravity.google/cli/install.sh | bash`. A session on it is refused at its start with the same sentence, unless its own `computer` setting places it in a machine, where the program comes from the machine. A record that runs its shipped row's own command offers `install`, which needs `config:change` and runs that row's line once on the host, never the record's `install` text. The line runs in a host terminal that only the person who asked may open, and the host sends them `root/progress` with the last line it wrote until it ends. See [`x-ahpd-agents`](https://github.com/ahpio/ahpd/blob/main/docs/plugins/PLUGINS.md#x-ahpd-agents).

A record that runs the `antigravity` row's command, and finds it, offers `login`, which runs `agy acp --login` on the host from a client. It needs `config:change`, because it signs in the daemon's own user, which every record of the program reads unless it runs on an `acp-login` connector. The sign-in runs in a host terminal that only the person who asked may open, with the echo off. The answer carries the sign-in link once `agy` prints it, and only a link at `accounts.google.com`. The person opens it in their own browser and sends the code the page shows with `loginCode`, which the host types into the sign-in and never shows. A row names its sign-in in `presets.ts` as `{ args, link?: { hosts }, code? }`; only `antigravity` names one. See [`x-ahpd-agents`](https://github.com/ahpio/ahpd/blob/main/docs/plugins/PLUGINS.md#x-ahpd-agents).

An Antigravity account Google has not verified signs in and still answers every turn with only "⚠ Verification Required". The `antigravity` row names its verification as `{ args: ['usage', '--json'], link: { hosts: ['accounts.google.com'] }, says: 'verify your account' }`: `agy usage --json` then exits 1 with the verification page on stderr, and exits 0 once the account is verified. A turn that meets it ends as `chat/error` with `errorType: 'authRequired'`, a sentence that says to open the verification page, and the page in the error's `_meta["x-ahpd.link"]`, never in the message. The record's row shows a `verify` alert, and its `verify` operation answers the page to a holder of `config:change`. The agent also reads it at its probe, and a completed turn clears it. Signed out, `agy usage --json` exits 1 and says "Please sign in to view account usage", so the row also names `signedOut: 'please sign in'`, and a read that holds those words says the agent needs a sign-in. The record's row says where its sign-in stands in `signIn`, `required`, `verify` or `ready`, shared by every record that runs the same `agy`: a sign-in, the verification read and a turn on no `acp-login` connector each move it, as [`x-ahpd-agents`](../../docs/plugins/PLUGINS.md#x-ahpd-agents) lists. A row names its verification in `presets.ts` as `{ args, link: { hosts }, says, signedOut? }`; only `antigravity` names one.

A record whose program advertises ACP `logout` in its initialize facts, and whose `signIn` is `ready` or `verify`, offers `logout`, labelled Sign out, for `config:change`, with a confirmation. It spawns the row's own program with the row's arguments, asks `initialize`, sends ACP `logout`, and closes it, within 20 seconds. It signs out the daemon user's own account, never an `acp-login` connector's profile, so every record of the program reads the new state. A sign-out that answers ok notes the sign-in `required` and checks the agent again, and a failure raises a `logout` alert with the host's short reason, `timed out`, `exited with code N`, `could not start` or `refused`, never the program's words. Only one sign-out of a record runs at a time. See [`x-ahpd-agents`](https://github.com/ahpio/ahpd/blob/main/docs/plugins/PLUGINS.md#x-ahpd-agents).

ACP names an agent's models only on `session/new`, so an agent's page shows none until a session opens it. A row whose program lists them with a command of its own names that command, and three rows do. The `antigravity` row names `models: { args: ['models'], levels: ['low', 'medium', 'high', 'xhigh'] }`: `agy models` prints one `<id>\t<name>` per line, such as `gemini-4-neon-high\tGemini 4 Neon (High)`. Each level is folded off the id and the name, which gives the ids a session's `model` option lists. The `opencode` and `kilo` rows name `models: { args: ['models'] }`: their commands print one `<provider>/<model>` per line, such as `opencode/big-pickle` or `kilo/~anthropic/claude-opus-latest`, with no name. A line with no tab is its own name. Those ids are the values a session's `model` option lists unchanged: 29 for `opencode` and 431 for `kilo` on 2026-12-08. The agent's probe runs the reader at a start, after a sign-in or an install, and at an edit. The read runs for at most 8 seconds, as the verification read does. A row names its reader in `presets.ts` as `{ args, levels? }`; a row with none takes its models from a session.

The agent's probe also asks the program what it is. A record that runs its shipped row's own command has the program spawned once with the row's own arguments, such as `agy acp --process-per-session`, asked ACP `initialize` and nothing else, and closed, within 20 seconds, unlike the verification, model and usage reads, which keep their 8 seconds. At most two initialize reads run at once, at a start and at any other probe. A read that misses writes one log line naming the agent and the reason, `timed out`, `exited with code N` or `could not start`, and never what the program wrote. It keeps the agent's name, title and version, the protocol version, what the agent can do (load, list, resume, fork, close and delete sessions, extra folders, images, audio and embedded files in a prompt, MCP over HTTP or SSE, sign-out), and each sign-in method's id, name, type and description. A terminal method's arguments and environment and every `_meta` are left out, and nothing the program writes is logged. Records that run the same program share one read and its answer, and a record on its own command spawns nothing for it.

A row names how it reads usage as `usage: { args, parse }`, beside `models`. The `antigravity` row names `{ args: ['usage', '--json'], parse }`, the command its verification runs. The probe runs `agy usage --json` once for both and keeps the windows of an exit 0; a read that finds none keeps the windows read before. A row also names its local stats as `stats: { args, parse }`: a command that reports counts, cost and tokens from a local store, not a plan's windows. The `opencode` and `kilo` rows name `{ args: ['stats'], parse }`, which reads a box table of sessions, cost and tokens on stdout and exits 0. Neither command needs the network or a sign-in, and neither read is kept in a log. An `acp-login` connector that names a row as its `preset` runs the row's usage declaration with the connector's environment. A row with no `usage` reads none, and a row with no `stats` reads none. A row with no `models` takes its models from a session.

A server that advertises `quota` in its handshake, as a current Codex does, is asked ACP `quota/status` when a session opens, and each `quota/status_update` it sends replaces the windows. The `codex` pool's five-hour and seven-day meters are the `session` and `weekly` windows, another pool's carry its name, and the `credits` pool's monthly spend cap is the extra usage. The windows go to the session's login, or to the program on the daemon user's own sign-in of a row. A server that advertises `auth.status` is asked `auth/status` the same way, and its report wins over the older `_auth/status_update`: an active account with an email is signed in, with its label as the plan.

An agent's `main` view shows what its program is, one line per fact known: Program, Version, Protocol, Sessions, Prompts, MCP servers, Sign-out, Sign-in, Account, Plan, Usage, Models and Stats. Usage, Models and Stats say how the row reads them, such as "Read with agy usage --json", "From a session" or "Read with opencode stats". A row that names no stats reader has no Stats line. Its sign-in methods, its usage windows, its local stats under a Stats title, and the logins its record names follow. Each stats line is a label and a value, as a list of `KeyValue` lines. A count or a cost is not a percentage of a quota. The account and plan are the last a session on the daemon user's own sign-in reported on this host, with the email masked. The view's data holds the same facts under `program`: `about`, `signIn`, `account`, `usage`, `stats` and `reads`. The reads run when the probe runs: at a start, at a check, after a sign-in or an install that ends well, after `verify` finds the account verified, at an edit, and when the sign-in state moves. Opening the page reads nothing. What a program says is shown as text, with no control character, a name cut to 200 characters and a description to 500.

A record whose `command` is missing, whose `base` names no shipped row, or whose `$secret` the vault cannot answer is written and shown as `invalid` with one line naming it, and no value. A record whose engine no plugin registers any more is kept and shown as `unavailable`.

### `machine`

| Field | Default | What it does |
| --- | --- | --- |
| `env` | the row's | Variables set only inside the machine: a string, `{ "fromEnv": "NAME" }` read when the record opens, or `{ "$secret": "<scope>:<name>" }` read when the machine is made. Laid over the row's by variable |
| `copy` | none | Host paths copied into the machine, each `{ "source", "target" }`, with `target` an absolute path |
| `part` | the row's | The part the CLI comes from |
| `state` | `/ahpd/<id>` for a record from a shipped row | The absolute directory the agent keeps its configuration in, as a state volume |
| `seed` | the agent's own host files | The host files `state` is seeded from, each `{ "source", "target", "keep", "drop" }` |

Each shipped row that names a part brings a `machine`. It holds the CLI's part and a state directory at `/ahpd/<id>`, seeded from the agent's own host files and never its login file. It also holds the variables that point the CLI there. So a record made from one runs from its part on any glibc image, and signs in with the key a person adds in `machine.env`. A vault-filled key reaches only this agent's commands in the machine. `cline`, `omp` and `antigravity` came with a row, a command and arguments but no part, so their templates carry no `machine`. See [ACP agents in a machine](https://github.com/ahpio/ahpd/blob/main/docs/plugins/COMPUTERS.md#acp-agents-in-a-machine).

A row whose sign-in depends on a variable sends it only when the record's `env` has the variable (a key in the daemon's environment needs `{ "fromEnv": "NAME" }` there), and for a session placed in a machine also when the record's `machine.env` sets it.

`ahpd vault set host:<name>` keeps the credential a record's `env` reads with `{ "$secret": "host:<name>" }`, from standard input. See [PLUGINS.md](https://github.com/ahpio/ahpd/blob/main/docs/plugins/PLUGINS.md#naming-a-secret-instead-of-holding-one) for a `$secret`.

### A record, written out

A record that names its own program:

```json
{
  "id": "my-agent",
  "engine": "acp",
  "owner": "host",
  "name": "My agent",
  "config": { "command": "my-agent", "args": ["--acp"] }
}
```

A record made from a shipped row is shorter still, because the row already names the command, the arguments and the sign-in:

```json
{
  "id": "gemini",
  "engine": "acp",
  "owner": "host",
  "name": "Gemini",
  "config": { "env": { "GEMINI_API_KEY": { "$secret": "host:gemini" } } }
}
```

A client puts the key's value, and the channel moves it to the vault under `host:agent/<id>/env.GEMINI_API_KEY` and keeps a `{ "$secret": "<name>" }` in its place, so no client is shown the value again. The record above names `host:gemini`, the form a record written by hand on disk uses.

A client makes either with `x-ahpd/agents/put`, and the daemon keeps it at `agents/<id>.json` in its configuration folder.

### Several logins

An ACP login is a connector of the adapter `acp-login`, which this plugin registers: either a vendor credential kept in the host's vault (`variable` and `value`), or, for host connectors only, non-secret environment variables (`env`, such as `HOME`, `CODEX_HOME` or `GEMINI_CLI_HOME`) pointing at an isolated account profile, optionally paired with an ACP `authenticateMethodId` and a shipped `preset` id for checks and plan usage views. Non-host connectors may only set vendor key variables listed under the engine's key variables.

An ACP agent record names its logins in `logins`, in the order a turn tries them. A turn runs on the first ready login owned by the record's owner or by the host; an explicit vendor key set on the record or pushed for the session takes precedence over `logins`. A rate limit (429 / quota exhausted), 5xx, overload or never-arrived connection failure (`ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`, `EHOSTUNREACH`, `ENETUNREACH`, `UND_ERR_CONNECT_TIMEOUT`) before any visible output or tool call moves to the next ready login, reopening the session, or opening a fresh conversation if the next login's profile store does not hold the prior session id. A failure that names a retry time rests that login until then; nothing else is kept between turns, so a login that failed with no retry time is tried again at the next turn. Ambiguous mid-flight drops (`ECONNRESET`, `ETIMEDOUT`) and credential refusals (401, 403 or ACP `auth_required`) never fail over. Each failure is logged with its secret redacted and noted on the connector through `x-ahpd/connectors/note`.

## In your own host

```bash
pnpm add @ahpd/agent-acp @ahpd/sdk
```

```ts
import { createHost, listen } from '@ahpd/sdk';
import { acpAgent } from '@ahpd/agent-acp';

const path = process.cwd();
const host = createHost({
  path,
  agents: [
    acpAgent({ provider: 'copilot', displayName: 'Copilot', command: 'copilot', args: ['--acp'] }),
  ],
});
await listen({ port: 9187 }, (peer) => host.accept(peer));
```

`createHost` takes a list of agents, so several ACP servers run beside each other and beside any other backend.

## What it does

It spawns the command, completes the ACP handshake over its stdio, and opens one session before the session is answered, so the first state a client reads carries the server's modes, options and models, as VS Code seeds a session's config before its first snapshot. It then turns each `session/update` into the `chat/*` action a client already knows. A turn ends as the server's own stop reason says: `chat/turnComplete` for `end_turn`, `chat/turnCancelled` for `cancelled`, and `chat/error` typed by the reason for `max_tokens`, `max_turn_requests` and `refusal`, which are a turn that stopped early, AHP having no field that says a completed turn was cut short. A prompt that fails is `chat/error` typed `sendFailed` with the failure's own words and the last of what the server wrote on stderr. `cancel` reaches the server as its notification, after everything it was still waiting on has been answered: `cancelled` for a permission, and `cancel` for a question, because nobody said no to one that stopped being asked.

The server's session config options are the session's. The values of its model option are the models a client is offered, said again where the server moves them, and the values of its mode option are the session's `availableApprovalModes`. Every other option is a control of the session's under `<provider>.<id>`, offering the values the server gave as the session opened, and a value the server moves is said with `session/configChanged`. A `thought_level` option holds the reasoning level of the model the server runs on, so each model a session has run on is listed with those levels as its `thinkingLevel`, in the property VS Code's Codex agent gives a model's effort, and the agent keeps them for its later sessions. A turn whose model selection names one of those levels runs at it, and any other turn runs at the session's own value of the control.

A `plan` update is also written into the session's plan. Each update carries the whole list, and the backend hands the host each entry's `content` as its text with its `status` and `priority`. So a `codex-acp` session fills the host task list the tasks plugin keeps - see [The task list](https://github.com/ahpio/ahpd/blob/main/docs/plugins/TASK-LIST.md). A plan update is no tool call the agent made, so the bridge draws no row of the chat for it, as VS Code draws nothing for a plan notification that is no tool call.

The host's own tools, and with them the tools a session's clients provide, are offered to the agent as one HTTP MCP server named `host`, the name VS Code gives the server carrying its host's tools, where `hostTools` is on, which it is by default. A call the agent makes to a client's tool is reported against the client that provides it, named by the tool as the client announced it, `openFile` where the agent called `mcp__host__<clientId>__openFile`, as [VS Code's host](https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeMapSessionEvents.ts#L626-L638) names a client's call. It waits for that client's answer, which reaches the agent as the tool result with everything the client sent, images and resources included. A client that arrives after the agent listed its tools is heard of as `toolsChanged` says: under `notify`, the default, the host holds a stream open and sends `notifications/tools/list_changed` down it, and under `list` nothing is sent. Both serve the current list either way, so an agent that ignores the notification and never lists again is one that misses every tool a client announced after it looked.

A configured HTTP MCP server reaches its agent through the host's pass-through, `/ahp-mcp/<id>` with a token of its own, because ACP hands a server its URL and headers once, when the session opens. The configured headers and the token a client aimed at the server stay with the host and go upstream on every request, so a renewal reaches the server on the agent's next request without a reconnect. The session publishes each configured server as an `mcpServer` customization with a name-derived id, `starting` until the open answers and `ready` after it, so a client's targeted token can name one; a 401 or a 403 from upstream drops the token and says `authRequired`, with the server's RFC 9728 metadata and the challenge's scopes. A machine that cannot reach the daemon gets the server direct, with a log line that a renewed token will not reach it. The host's own `host` server stays as it was: its token is the host's.

A session this process never watched is loaded when a client reads it, where the server advertised `loadSession`; the read and the turn after it each load it, and what the server replays becomes the session's earlier turns. A replayed turn the server sent no user message for is kept, with no user text on it.

When the server supplies a nonblank `messageId` on `agent_message_chunk`, the first such id in a prompted turn is reported once through `Start.onTurnRecorded`. Replay selects the same first assistant id, and the SDK's recorded-id transcript mode restores the caller's AHP turn id from its existing per-chat session records. Later chunks, tool calls and later assistant messages do not replace that anchor. This requires the server to retain the id across loads and the host to keep its session records; no content hash or turn-position matching is used. A turn with no usable assistant id keeps the existing process-local replay id and no cross-restart identity guarantee. Such unmatched turns stay separate, including in histories that also contain recorded turns.

A `session/request_permission` is a question the host decides, saying what the call asks to do by its ACP kind, its first location and its input, and offering none of the server's options save a mode switch's buttons. The server is answered once, its `allow_once` or `reject_once`, whatever the host keeps of the answer, and a mode switch's button the person picked as itself. A call the host refuses without asking anybody is ended by the failure the server reports for it.

An `elicitation/create` is a question, and it is asked on the chat as a `chat/inputRequested` with one question per field of its form, and the `session/inputNeededSet` entry a permission raises. The person's answer arrives as `chat/inputCompleted` and reaches the server as the elicitation's content, and the kind the client sent reaches it as itself: a decline as a decline and a cancel as a cancel. A page rather than a form carries its `url` on the request and is completed by the server saying so with `elicitation/complete`.

A server that advertises `_meta.antigravity` in its `initialize` capabilities (such as `agy acp --process-per-session`) gets three vendor extensions: when `systemPrompt.append` is advertised, session instructions are sent in `_meta.antigravity.systemPrompt.append` on opening requests rather than prepended to the first user prompt; when `tier` is advertised, an opening answer's `_meta.antigravity.tier` is reported as the signed-in account plan; and a turn that returns `end_turn` with no tool calls and a single inline `⚠ agent executor error:` chunk ends as `chat/error` (`authRequired` for invalid-key or permission errors, `sendFailed` otherwise). A single `⚠ Verification Required` chunk ends the same way, as the verification above says.

## Documentation

| | |
| --- | --- |
| [PLUGINS.md](https://github.com/ahpio/ahpd/blob/main/docs/plugins/PLUGINS.md) | The ACP options in the daemon, and what the server may ask the host for |
| [AGENT.md](https://github.com/ahpio/ahpd/blob/main/docs/sdk/AGENT.md) | The `Agent` and `Session` contracts this implements |
| [AHP.md](https://github.com/ahpio/ahpd/blob/main/docs/sdk/AHP.md) | Which actions are served, which are refused, and why |

## License

MIT © Softov
