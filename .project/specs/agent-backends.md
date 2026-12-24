---
title: Agent backends
status: current
covers:
  - packages/agent-claude/src/**
  - packages/agent-pi/src/**
  - packages/agent-acp/src/**
  - packages/sdk/src/types/agent.ts
  - packages/sdk/src/types/terminals.ts
decisions:
  - decisions/claude-approvals-keeps-dont-ask.md
  - decisions/the-host-puts-each-tool-question-and-keeps-the-sessions-answer.md
  - decisions/pi-is-embedded-not-spawned.md
  - decisions/subagent-chats-are-restored-from-the-cli-meta-file.md
  - decisions/the-daemon-bundles-no-agent-and-starts-without-one.md
  - decisions/agent-package-only-when-it-brings-a-runtime.md
  - decisions/an-acp-agents-terminal-in-a-machine-runs-in-the-machine.md
refs:
  - "[code://packages/sdk/src/agents/channel.ts](../../packages/sdk/src/agents/channel.ts) - the agents channel asks `missingProgram`, raises the `program` alert, and offers `install`, `login`, `loginCode`, `verify` and `logout`"
  - "[code://packages/agent-acp/src/install.ts](../../packages/agent-acp/src/install.ts) - one run of a shipped install line"
  - "[code://packages/agent-claude/src/options.ts#L27-L36](../../packages/agent-claude/src/options.ts#L27-L36) - `Declaration`, one Claude option with its schema and its place"
  - "[code://packages/agent-claude/src/options.ts#L156](../../packages/agent-claude/src/options.ts#L156) - `DECLARED`, the options a session and a preset share"
  - "[code://packages/agent-claude/src/options.ts#L216-L232](../../packages/agent-claude/src/options.ts#L216-L232) - `presetSchema`, a preset held to the same declarations"
  - "[code://packages/agent-claude/src/catalog.ts#L33-L57](../../packages/agent-claude/src/catalog.ts#L33-L57) - `catalogue` and `findSession`, the SDK's store asked with no directory"
  - "[code://packages/agent-claude/src/catalog.ts#L170-L192](../../packages/agent-claude/src/catalog.ts#L170-L192) - `sharedCatalogue`, one listing run for all variants"
  - "[code://packages/agent-claude/src/plugin.ts#L173-L197](../../packages/agent-claude/src/plugin.ts#L173-L197) - the options every variant of one load shares"
  - "[code://packages/agent-claude/src/claude.ts#L246-L256](../../packages/agent-claude/src/claude.ts#L246-L256) - `permissionMode`, the six Claude modes"
  - "[code://packages/agent-claude/src/session/clienttools.ts#L492-L515](../../packages/agent-claude/src/session/clienttools.ts#L492-L515) - `setTools`, the `ahp` server removed and added again"
  - "[code://packages/agent-pi/src/agent.ts#L118-L131](../../packages/agent-pi/src/agent.ts#L118-L131) - `probe`, the models of the pi runtime"
  - "[code://packages/agent-pi/src/models.ts#L38-L75](../../packages/agent-pi/src/models.ts#L38-L75) - `idOf` and `modelFor`, a pi model as `<provider>/<id>`"
  - "[code://packages/agent-pi/src/replay.ts#L1-L36](../../packages/agent-pi/src/replay.ts#L1-L36) - a session from disk replayed through `mapEvent`"
  - "[code://packages/agent-acp/src/connection.ts#L168-L195](../../packages/agent-acp/src/connection.ts#L168-L195) - the client capabilities, taken from the handlers"
  - "[code://packages/agent-acp/src/catalog.ts#L302-L346](../../packages/agent-acp/src/catalog.ts#L302-L346) - `loadedSession`, a read on a connection of its own"
  - "[code://packages/agent-acp/src/session/opening.ts#L307-L317](../../packages/agent-acp/src/session/opening.ts#L307-L317) - the choice between `session/resume` and `session/load`"
  - "[code://packages/agent-acp/src/session/opening.ts#L465-L494](../../packages/agent-acp/src/session/opening.ts#L465-L494) - the resume or load request"
  - "[code://packages/sdk/src/types/agent.ts#L239-L283](../../packages/sdk/src/types/agent.ts#L239-L283) - `Start.resources`, `Start.terminals` and `Start.toolsServer`"
  - "[code://packages/sdk/src/types/terminals.ts#L256](../../packages/sdk/src/types/terminals.ts#L256) - `StartTerminals.open`"
  - "[code://packages/agent-acp/package.json#L66](../../packages/agent-acp/package.json#L66) - the `@agentclientprotocol/sdk` dependency"
  - "[code://packages/server/src/proxy/providers.ts#L173-L174](../../packages/server/src/proxy/providers.ts#L173-L174) - `MODEL_NAME`, the `<maker>/<name>` rule of the model gateway"
  - git://d9d4f950^ - the deleted decisions this spec was written from: a-live-tool-change-removes-the-ahp-server-then-adds-it-again, a-model-is-named-by-its-maker-and-runs-on-a-provider, a-pi-session-from-disk-is-replayed-through-the-live-mapping, acp-bridge-uses-the-protocol-sdk, acp-ports-come-through-start, an-acp-read-and-the-turn-after-it-load-twice, claude-options-are-declared-once-for-sessions-and-presets, claude-variants-share-one-listing-inside-the-plugin, pi-models-are-probed-from-pis-model-runtime
---

The daemon has no agent of its own, and each backend is a plugin package: `@ahpd/agent-claude`, `@ahpd/agent-pi` and `@ahpd/agent-acp`.
The Claude backend runs the Claude CLI through the Claude Agent SDK, one agent for each preset variant.
The pi backend embeds the pi `AgentSession` in the daemon process.
The ACP backend starts an ACP server as a child process and speaks to it with `@agentclientprotocol/sdk` at `^1.5.0`.
Each backend gets the host's files, shells and tools through `Start`, and offers its own approval modes.
The cofold backend is in [Cofold backend](cofold-backend.md), and the host tools are in [Host tools](host-tools.md).

## Scenarios

### A create names no agent

WHEN a session, an automation, a tool or a plugin's chat names no agent, and inherits none
THEN the host runs it on the agent that the root config key `defaultAgent` names
AND refuses it when that agent is off, paused, not served or not the caller's to use.
WHEN no default agent is set
THEN the host takes the first agent that is on, that the caller may use, and whose `missingProgram` answers nothing.
When every program is missing, the first agent that is on is taken, so its start says which program is missing.
A plugin's chat never runs on an agent of that plugin.

### A Claude option is declared once

WHEN the Claude backend takes an option, such as `sandbox`, `thinking`, `outputStyle`, `env` or `extraArgs`
THEN one declaration gives its schema, its fallback and where its value goes
AND the value goes into the `query()` options at start, or into the flag settings that `applyFlagSettings` sends to a running session.
The reason: the same option is a session config key and a preset key, and two schemas for one option drift.

### A preset is checked against the declarations

WHEN the Claude plugin loads a preset
THEN each key is held to the schema of its declaration, or to the variant keys
AND a key that is neither makes the preset fail with a message that names it.

### The Claude catalogue is the CLI's whole store

WHEN the Claude backend lists its sessions
THEN it lists every session the CLI's store holds, wherever each ran, as VS Code's Claude agent lists them
AND a row is in the folder the store names for the session, and in none when the store names none.
WHEN the host asks the Claude backend for one session, its transcript or its subagents
THEN the backend asks the store by the session's id alone, whatever folder the host recorded.

### Claude variants share one listing

WHEN the Claude plugin registers more than one variant
THEN all variants list the same store
AND they share one run over the projects folder when the sessions are listed
AND the shared run is dropped when it ends, because the host keeps the catalogue.

### Claude approval modes

WHEN a Claude session shows its approvals
THEN the `permissionMode` property offers `default`, `acceptEdits`, `plan`, `auto`, `bypassPermissions` and `dontAsk`
AND a new session starts on `default`.

### A Claude turn is written under its id

WHEN a Claude turn sends its prompt
THEN the prompt carries the turn's id as its `uuid` when the id is a UUID
AND it carries a new uuid otherwise, and the backend calls `onTurnRecorded` with the turn's id and that uuid.
WHEN a failed turn is sent again
THEN its prompt carries a new uuid, and the backend calls `onTurnRecorded` with the pair.
The reason: the CLI writes a prompt under the `uuid` it carries and sends no frame for it.
A read after a restart names the turn by that uuid.
See [`code://packages/agent-claude/src/session/turns.ts`](../../packages/agent-claude/src/session/turns.ts).

### A Claude conversation the SDK does not hold

WHEN the host starts a Claude session with `resume`
AND the SDK's `getSessionInfo`, asked as the session's first CLI starts, holds no session under that id
THEN the backend sends no `resume`, no fork point and no rewind point
AND it starts a new conversation under the chat's own id, or under that id when the chat has none.
WHEN the SDK holds the session, in the folder's own project or another one
THEN the backend resumes it.
WHEN the backend starts a new conversation under an id
AND the project folder of the session's folder holds a transcript of that id in which the SDK's `getSessionInfo` finds no session
THEN the backend waits until the CLI that could write that transcript has exited
AND it deletes the transcript through the SDK's `deleteSession` before the new CLI starts.
The reason: the CLI writes a conversation when its first message reaches it.
VS Code's Claude agent asks `getSessionInfo` as it starts a chat's CLI at its first send, and resumes what the SDK holds.
The CLI ends at startup when it is told to resume an id it holds no conversation under.
It also ends at startup when it is told to start a conversation under an id that its folder's project holds a transcript for.
See [`code://packages/agent-claude/src/catalog.ts`](../../packages/agent-claude/src/catalog.ts).

### A Claude agent runs on several logins

WHEN a Claude record's `logins` names open connectors of `claude-login` that the record's owner or the host owns
THEN a turn runs on the first of them in the record's order that is not resting
AND its CLI gets that login's token as `CLAUDE_CODE_OAUTH_TOKEN`, and no key and no cloud provider's switch.
WHEN the record names no login, or a client pushed a key
THEN the session runs on the agent's own credential, or on that key.
WHEN the record names logins and none of them is open
THEN the turn is refused, and the refusal names each one.
WHEN a request fails with `rate_limit`, `server_error`, `overloaded` or `billing_error` before the turn showed anything
THEN the turn runs again on the next login it has not tried, with its prompt sent once more
AND a new CLI resumes the conversation at the end of the turn before it
AND with no turn before it, the conversation starts over under its id.
WHEN such a request fails after the turn showed something, or the turn before it has no end in `ends`
THEN the turn ends with the failure, and nothing runs again.
WHEN the conversation of a turn that starts over cannot be deleted
THEN it comes back as it was on the next login, and the turn ends with the failure.
WHEN a request fails with `authentication_failed`, `oauth_org_not_allowed` or `verification_required`, a 401 or a 403
THEN the turn ends with `Claude refused login <id> (<kind>)`, and no other login is tried.
WHEN a `rejected` `rate_limit_event` names a reset before the failure
THEN the login rests for every session until then, and a put of the login ends the rest.
WHEN a `billing_error` names no reset
THEN the login rests for 15 minutes, since its credit will not come back within one turn.
WHEN no login is left to try
THEN the turn ends with the last failure and the first login back, with when
AND a turn that starts with every open login resting ends at once the same way.
WHEN a request fails with any other error, `account_on_hold` among them
THEN the turn ends as it did before.
WHEN a login fails
THEN the plugin logs the CLI's words and asks the host to check that connector.

The reason: the model gateway hands a call to its next entry on no connection, a 429 or a 5xx.
Once a byte has reached the caller, it runs nothing again.
It tells a key's refusal and tries no other entry, and its caller backs off by the `retry-after` it returns.
See [`code://packages/agent-claude/src/session/logins.ts`](../../packages/agent-claude/src/session/logins.ts) and [`code://docs/server/GATEWAY.md`](../../docs/server/GATEWAY.md).

### A prompt sent while a new Claude CLI starts

WHEN a turn starts on a new CLI, for an agent the message picked, an edited record or another login
THEN its prompt goes to the new CLI, however late the SDK starts reading that CLI's input
AND the reader of the CLI it replaced takes nothing more and ends.
The reason: the SDK reads a new CLI's input only after its initialize request is written.
That request waits on the manifests of the in-process MCP servers.
And the SDK drops what a closed CLI's reader is handed.
See [`code://packages/agent-claude/src/session/query.ts`](../../packages/agent-claude/src/session/query.ts).

### A Claude steering message answered after the turn's last answer

WHEN a steering message reaches a running Claude turn
THEN the backend sends it under the steering message's id when that id is a UUID
AND under a new uuid otherwise.
WHEN the CLI answers it after the result of the turn's last answer
THEN the turn stays open, and that answer is part of it
AND the turn ends at the result that names the steering message.
WHEN a message waits in the queue meanwhile
THEN it starts only after that result.
WHEN a result names no prompt, the command's own `status` frame or first message named none, and the CLI has named prompts before
THEN it is a command of the CLI's own, such as the answer to a background task's notification, and ends no turn
AND the turn's steering stays handed on.
WHEN any other result names no prompt
THEN it ends the turn.
WHEN a steering message is with the CLI and the CLI aborts the request in flight, which it does for a message sent at `priority: 'now'`
THEN a result that names the turn's prompt keeps the turn open, whether it is a `success` or an `error_during_execution` with `terminal_reason: aborted_streaming`
AND it shows nothing
AND the turn ends at the result that names the steering message.
WHEN any other error result names the turn's prompt
THEN the turn fails.
WHEN the turn is stopped while the CLI holds the steering message, which it has not taken into the turn
THEN a turn of its own opens at once, under the uuid the message was sent with, carrying the message
AND it names the message in `queuedMessageId`
AND the CLI's answer to the message is that turn's
AND the rest of the stopped turn's answer opens no turn and joins none.
WHEN the turn is stopped before the CLI was handed the steering message
THEN the message goes with the stop.
WHEN the record's `stopEnds` is `query` and the turn is stopped while the CLI holds the steering message
THEN the CLI closes, as VS Code's stop aborts its query, and the message goes with it
AND no turn opens for the message
AND the next turn goes to a CLI that resumes the conversation.
WHEN the closed CLI says anything after the stop
THEN it ends no turn and joins none.
WHEN the turn fails while the CLI holds the steering message
THEN no turn opens for the message, as VS Code's steering takes the turn it went into
AND the CLI's answer to the message goes nowhere
AND a turn sent after that answer goes out.
WHEN a client sends a turn while the turn of the steering message runs
THEN the backend runs it once that turn has ended.
WHEN that turn is stopped
THEN the message stops with it, and the CLI's answer to the message opens no turn and joins none.
WHEN a stopped turn's result comes while another turn runs
THEN it ends no turn.
WHEN the steered turn moves to another login
THEN the new CLI gets the turn's prompt again under a new uuid that `onTurnRecorded` tells the host
AND the turn's steering messages behind it, each under a new uuid, which the host reads back as a turn of its own
AND a turn opened for a steering message sends the message again as its prompt, under a new uuid that `onTurnRecorded` tells the host.
WHEN the turn ends with the refusal because its conversation could not start over
THEN the new CLI gets the steering messages the old one never took in
AND each is answered in a turn of its own.
WHEN the transcript is read back
THEN a message the SDK's reader marks `isQueuedCommand` joins the open turn
AND the CLI's stop text opens no turn and ends the open turn as cancelled
AND the host reads a steering message the CLI ran late back as a turn of its own
AND a steering message answered in a turn of its own reads back as that turn.
WHEN a session resumes a conversation whose turn the host read back as one turn run twice
THEN that turn ends where its later run ends, up to a rewind's point.
The reason: the CLI folds a steering message into a turn at its next tool call.
One that arrives after the last tool call runs as a turn of its own, which the CLI writes as a prompt.
VS Code's replay starts a turn at every prompt a transcript holds.
A prompt that reaches the CLI while such a message waits there runs with it, as one turn with one answer.
VS Code's stop aborts the query with every entry it holds, and its steering entry takes the turn of the send in flight.
So a stop or a failure takes a held steering message with it.
See https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeSdkPipeline.ts#L476-L496 and https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeSdkPipeline.ts#L438-L474.
*A turn is read back as it began* in the sessions spec says how the host reads such a turn back.
See [`code://packages/agent-claude/src/session/query.ts`](../../packages/agent-claude/src/session/query.ts) and [`code://packages/agent-claude/src/transcript.ts`](../../packages/agent-claude/src/transcript.ts).

### A live tool change in a Claude session

WHEN the tools a Claude session offers change while the session runs
THEN the backend sends `setMcpServers` without the `ahp` server
AND it sends `setMcpServers` again with the new `ahp` server, when the new list has tools
AND an unchanged list sends nothing
AND a session tool that is called between the two calls fails.
The reason: the SDK connects only a server name that it does not have, and `ahp` is registered when the session starts.
WHEN the SDK refuses one of the two calls
THEN the session keeps what the CLI has, and the next change tries again.
WHEN a change comes while another is still being taken
THEN it is sent once the CLI has answered the one before it.
WHEN a turn begins while a change is being taken
THEN its prompt goes to the CLI once the CLI has answered that change
AND a turn with no change in hand starts at once.
The reason: the protocol applies a session's actions in one order.
So a turn a client sends after announcing its tools is a turn of a session that has them.
The host hands the tools over without waiting for them to land.

### pi models come from the pi runtime

WHEN a client asks what pi offers before a session exists
THEN the backend lists the models of the pi model runtime
AND each model id is `<provider>/<id>`
AND a runtime that cannot be built gives no models, not an error.

### A bare pi model id

WHEN a client names a pi model without a provider
THEN the backend takes it only when exactly one model has that id, or when it is the session's current model.
This is so that a turn does not go to a provider that nobody chose.

### pi thinking and approvals

WHEN pi gives a model a thinking level
THEN its `configSchema` offers pi's levels under `thinkingLevel` in VS Code's property, a single level included
AND its default is the level pi starts a session on for that model, where offered.
WHEN a pi session shows its approvals
THEN it offers the pi `permissionMode` property.

### pi's customizations

WHEN pi has loaded skills, prompt templates and extensions for a session
THEN the session lists a directory for each folder pi loaded a kind from, holding that kind
AND an installed pi package as a plugin holding its kinds, each customization named by its URI.
WHEN a client switches one of them, or its folder or package
THEN pi is built again before the next turn and its loader leaves out what is off.

### A pi session from disk

WHEN a client opens a pi session that this process did not watch
THEN the backend reads the pi session file and raises its entries as the events that pi raises live
AND it maps them through the same `mapEvent` as a live turn
AND each turn keeps the id of the entry where it ended, so a rewind can cut at a turn from disk.

### A pi turn at close

WHEN a pi session closes while a turn runs
THEN the turn ends for every client with an error that is not resumable, and then its completion
AND nothing records an ending for it, so a read back finds it interrupted and resumable.
The reason: VS Code's agent ends a turn whose runtime goes in this way, and its reader finds a turn with no ending interrupted.

### A pi chat is forked

WHEN a client forks a pi chat at a turn
THEN the backend copies the conversation through that turn into a new pi session.

### ACP capabilities come from the handlers

WHEN the ACP backend shakes hands with a server
THEN it says it can read files, write files or open terminals only when it has a handler for each
AND the file and terminal handlers use `Start.resources` and `Start.terminals`.
The reason: a capability without a handler is a request that nobody answers.

### ACP steering uses `_session/steering` or queues

WHEN an ACP server's `initialize` response sets `_meta.steering.supported` to `true`
AND a steering message reaches a running turn
THEN the backend sends `_session/steering` with `idleBehavior: 'promptRequired'`
AND removes the pending steering message when the server answers `injected` or `startedNewTurn`
AND hands the message back to run as the next turn when the server answers `promptRequired`.
WHEN the server did not advertise steering support, or `_session/steering` fails
THEN the backend moves the steering message into the chat's queue so it runs after the active turn.
The reason: ACP v1 exposes steering only through the pre-standard `_session/steering` extension, and servers without it still accept queued follow-ups.

### An ACP server's options

WHEN an ACP server names its session config options
THEN the values of its model option are the agent's models, said again where they move
AND the values of its mode option are the session's `availableApprovalModes`
AND each other option is a session control under `<provider>.<id>`, with the values the server gave as the session opened
AND a value that the server moves is said with `session/configChanged`.
WHEN the server names a `thought_level` option for the model that it runs on
THEN that model's row has a `configSchema` with those levels as its `thinkingLevel`, in VS Code's property
AND the agent keeps those levels for its later sessions
AND a turn whose model selection names one of those levels runs at it and keeps that selection on its turn record
AND any other turn runs at the session's value of the control.
WHEN a session starts with `model` and another option, or with `thinkingLevel` or `effortLevel`
THEN `model` is sent before other options
AND `thinkingLevel` or `effortLevel` sets the server's `thought_level` option when the explicit `<provider>.<id>` key is absent.
The reason: no action changes a schema that a client was served.
VS Code's Codex agent takes the effort of a turn from its model selection, and then from the setting of its session.

### An ACP agent's program is missing

WHEN the host cannot find an ACP record's command on the PATH the agent runs with, or at the absolute path it names
THEN the record's row reads `unavailable`, with an `error` alert whose `ref` is `program`
AND the alert says `<program> is not installed: <line>`, with the record's own install line, then its page, then its shipped row's
AND the record stays in the root agent list
AND a session on this host is refused at its start with the same sentence.
WHEN a session's own `computer` setting places it in a machine
THEN the host's PATH is not asked, whatever the record's `machine` block says.
WHEN a row is sent, a check runs, an install ends, or 30 seconds pass while a program is missing
THEN the host asks again, and a program found reads `ready` without a restart.
The reason: a record that cannot start must say what it lacks, as plan [a missing command is not ready](../plans/acp/20261206-0346-a-missing-command-is-not-ready/plan.md) asks.

### An ACP agent installs its program on request

WHEN a record runs its shipped row's own command and that command is missing
THEN the row offers `install`, which needs `config:change`
AND the operation runs the row's line from `knownAgents` for this system once, never the record's `install` text
AND the run has the daemon's child environment allowlist and a limit of 10 minutes, which ends its process group
AND the line runs in a host terminal the caller owns
AND only the owner, the root connection and a holder of `*:*` may list, open, type into or dispose it
AND the terminal stays once the line exits, until the next install of the record, its removal, a dispose or a restart
AND the row carries `operation: { id: 'install', status: 'running' }` while the line runs
AND the caller is sent `root/progress` under a token of the run's own, the title first
AND each next frame says the last line written, with each secret replaced
AND a last frame with `total` closes the token on success and on failure
AND each frame names the terminal in `_meta`
AND the answer carries the exit code, the last 8000 characters of output with each credential value replaced, the terminal and the token
AND the record is checked again.
WHEN the host has no terminal store
THEN the line runs once with no terminal and no stdin, and the first and the last frame are still sent.
WHEN a record runs a command of its own
THEN it offers no install.
The reason: the line is a vendor's script from the internet, and a record's text is its owner's to edit.
The terminal shows what the script writes, as plan [an install shows its progress and its terminal](../plans/acp/20261207-0752-an-install-shows-its-progress-and-terminal/plan.md) asks.

### An ACP agent signs in from a client

WHEN a record is on, runs its shipped row's own command, finds it, and the row names a sign-in
AND the host has a terminal store
THEN the row offers `login`, which needs `config:change` and asks a confirmation
AND the operation runs the program with the row's arguments, never the record's text
AND the run has the record's environment over the child environment allowlist, and a limit of 10 minutes that ends its process group
AND the program runs in a host terminal the caller owns, with the echo off on POSIX
AND the answer comes once a link is read, the program exits, or 30 seconds pass
AND it names the terminal, the token, and the first `https:` link whose host the row names, with no user name, password or port
AND the frames are an install's, with the link and `x-ahpd.code` in `_meta`
AND the row carries `operation: { id: 'login', status: 'running' }` while it runs
AND a second sign-in of the record while one runs is refused.
WHEN the row says the sign-in reads a code
THEN the row offers `loginCode` while it runs, with a `code` input marked `secret` and `writeOnly`
AND only the caller who started the sign-in may send it, and anybody else is refused `-32009`
AND a code that is not one line of at most 8192 characters is refused
AND the terminal writes `<secret>` for the code in what it keeps and sends, before the code and Enter are typed
AND the code is in no log line, answer, alert, frame or `--wire` capture.
WHEN the program exits 0
THEN the `login` alert is dropped and the agent is checked again.
WHEN it fails or runs past its limit
THEN a `login` alert says the last line, every secret and the code replaced.
The reason: a person signs an agent in with no shell on the host, as plan [an agent signs in with a link](../plans/acp/20261207-1713-an-agent-signs-in-with-a-link/plan.md) asks.

### A login reads the agent again

WHEN a `login` exits 0, or an `install` ends well
THEN the host probes the agent it serves for the record again
AND sends `root/agentsChanged` with what the probe answers.
The reason: the check a login runs builds a backend of its own, and a client's page would show the old models and account until a session opened the agent, as plan [a login reads the agent again](../plans/acp/20261208-0015-a-login-refreshes-and-verification-links/plan.md) asks.

### An ACP agent's account waits on a verification

WHEN a record runs its shipped row's own command, finds it, and the row names a verification
AND a turn's only answer is the program's word that the account waits, or a probe reads it
THEN the row's command is run once, for at most 8 seconds, and a link is read from its output only when the output holds the row's words
AND the link is the first `https:` link whose host the row names, with no user name, password or port
AND the row carries a `verify` alert with `operation: 'verify'` and no link, while a link was read
AND the row offers `verify`, which needs `config:change`, reads the command again and answers the link to its caller alone
AND the turn ends `authRequired`, with a sentence and the link in the error's `_meta["x-ahpd.link"]`, never in the message
AND the link is in no log line, alert or problem line, and the `--wire` capture writes its query as `<redacted>`.
WHEN a turn completes, or the command exits 0
THEN the `verify` alert is dropped
AND a `verify` that reads it verified has the host probe the agent again.
WHEN the turn runs on an `acp-login` connector
THEN it fails over as an executor error does, and reads no verification.
The reason: a person reads "⚠ Verification Required" in a chat and nothing else, as plan [a login reads the agent again](../plans/acp/20261208-0015-a-login-refreshes-and-verification-links/plan.md) asks.

### An agent's row says its sign-in state

WHEN a record's shipped row names a sign-in and its program is found
THEN its row carries `signIn`, `required`, `verify` or `ready`, once anything is known, and none before
AND every record that runs the same program carries the same state
AND `login` stays in its `operations` as it was offered before
AND `verify` is in its `operations` only while `signIn` is `verify`
AND `logout` is in its `operations` only while `signIn` is `ready` or `verify` and the initialize facts say the program takes ACP `logout`.
WHEN a `login` exits 0, the verification read exits 0 or finds neither a failure nor a page, or a turn on no `acp-login` connector completes
THEN `signIn` is `ready`.
WHEN a `login` fails, the verification read holds the row's `signedOut` words, or a turn on no `acp-login` connector ends `authRequired`, meets a refused `authenticate` or fails saying "Authentication required"
THEN `signIn` is `required`.
WHEN the verification read finds a page
THEN `signIn` is `verify`.
WHEN a `logout` answers ok
THEN `signIn` is `required`, and the check it runs reads the account again.
The reason: a client offers one main action by the agent's sign-in state, and a person signs in again from the row's menu, as plan [an agent says its sign-in state](../plans/acp/20261208-0321-an-agent-says-its-sign-in-state/plan.md) asks.

### An ACP agent signs its program out

WHEN a record is on, runs its shipped row's own command, finds it, and its initialize facts say the program takes ACP `logout`
AND its `signIn` is `ready` or `verify`
THEN the row offers `logout`, labelled Sign out, which needs `config:change` and asks a confirmation
AND the operation runs the program with the row's arguments and environment, never the record's text
AND it asks `initialize`, sends ACP `logout`, and closes the process with everything it started, within 20 seconds
AND it signs out the daemon user's own account, never an `acp-login` connector's profile
AND a second sign-out of the record while one runs is refused.
WHEN the sign-out answers ok
THEN the `verify` and `logout` alerts are dropped, `signIn` is `required`, and the host probes the agent again.
WHEN it fails or runs past its limit
THEN a `logout` alert says the host's short reason, `timed out`, `exited with code N`, `could not start` or `refused`, and never what the program wrote
AND `signIn` stays as it was.
The reason: a person signs its program out from the row, and the sign-in is the daemon's, as plan [a start reads two agents at once, and a row signs out](../plans/acp/20261208-0929-a-start-reads-two-and-a-row-signs-out/plan.md) asks.

### An ACP agent's row reads its models

WHEN a record runs its shipped row's own command, finds it, and the row names a model reader
THEN the agent's probe runs the reader's command once, for at most 8 seconds, and answers the models it lists
AND each level the row names is folded off an id and a name, so the ids are the ones a session's `model` option lists
AND folded levels are kept as that model's `thinkingLevel` `configSchema` and seed the agent until a live session reports that model's own levels
AND a line with no name is its own name, so `opencode models` and `kilo models` answer the session's ids unchanged
AND an exit other than 0 answers no models, and the host keeps what it had.
WHEN the row names no model reader
THEN the probe answers no models, and the models come from a session.
The reason: ACP names models only on `session/new`, and a page showed "Models 0" after a sign-in until a session opened the agent.

### An ACP agent's row reads its local stats

WHEN a record runs its shipped row's own command, finds it, and the row names a stats reader
THEN the agent's probe runs the reader's command once, with the usage read's limit and environment, and keeps its lines per program
AND each line is a label and a value
AND an exit other than 0, output with no line, or a parse that throws keeps the lines read before.
WHEN the row names no stats reader
THEN the probe runs no stats command, and the view draws no Stats line.
WHEN the agent's page draws a program with lines
THEN it draws them as a list of label and value lines under a Stats title, and no gauge.
The reason: `opencode stats` and `kilo stats` report local counts, cost and tokens, not a plan's windows, so a Progress gauge has no maximum to draw.

### An ACP agent's view says what its program is

WHEN a record runs its shipped row's own command, finds it, and its probe runs
THEN the probe spawns the program once with the row's own arguments, asks `initialize` and nothing else, and closes it within 20 seconds
AND the verification, model and usage reads keep their 8 seconds
AND at most two initialize reads run at once, at a start and at any other probe
AND a read that misses writes one log line naming the agent and the reason, `timed out`, `exited with code N` or `could not start`, and never what the program wrote
AND it keeps the agent's name, title and version, the protocol version, the capabilities and each sign-in method's id, name, type and description, and no `_meta`, no terminal method's arguments or environment
AND records that run the same program share one read and its answer.
WHEN the row names a usage read
THEN the probe runs its command once, shared with the verification read when both name the same arguments, and keeps the windows of an exit 0.
WHEN the record runs another command than its row's
THEN the probe spawns nothing for these reads, and the view shows no line of a row.
WHEN a client opens the agent's page
THEN the view shows the last facts read, and nothing is read.
The reason: a person sees what an ACP agent is, its sign-in and its usage before any session, as plan [an agent shows what initialize says](../plans/acp/20261208-0526-an-agent-shows-what-initialize-says/plan.md) asks.

### Start carries the host's files, shells and tools

WHEN the host starts a session on a backend
THEN `Start.resources` is the store that the resource commands use, when the host has one
AND `Start.terminals.open` opens a host terminal that a client can watch
AND an ACP agent's terminal in a session placed in a machine runs in that machine, through `computers.how`
AND that terminal is still the host's to list and watch
AND `Start.toolsServer` opens an MCP endpoint for the host tools, when the host has a listener
AND `Start.terminalOutputs` keeps an output under a key of the backend, when the session store keeps a folder for the session.
The reason: a session that asked for a machine must not run the agent's commands on the host. A machine path is not a folder the host has - decision [an-acp-agents-terminal-in-a-machine-runs-in-the-machine](../decisions/an-acp-agents-terminal-in-a-machine-runs-in-the-machine.md).

### `ask_user` reaches every backend without a native question tool

WHEN the host contributes its `ask_user` tool
THEN a pi or non-Antigravity ACP session is offered it, and a call puts the questions on the chat and waits for the person's answer
AND a cofold session is offered the host's `ask_user` in place of cofold's own tool of that name
AND a Claude or Antigravity session is not offered it, because each keeps its own native question tool.
The reason: a request the host holds is settled by the host, and only it can send `chat/inputRequested` for the chat the session runs in.
Antigravity runs `ask_question` over ACP `elicitation/create` with no timeout, while its MCP client aborts blocking `tools/call` requests at three minutes.
### A backend takes the host's shell, or keeps its own

WHEN the root config sets `enableCustomTerminalTool`, the host is not Windows, and the host has a terminal store
THEN `Start.tools` carries `bash`, `read_bash`, `write_bash`, `bash_shutdown`, `list_bash` and the other shell's primary, each marked `overridesBuiltInTool`
AND a backend with a tool of the same name replaces its own tool with the host's
AND Claude disallows `Bash` and aliases it to `mcp__ahp__bash`
AND pi drops its own `bash` and `powershell` for the host's
AND a call of one shows the terminal it opened through `opened`, and keeps it in the content of `chat/toolCallComplete`.
WHEN any of the three is not so
THEN the tools are not offered, and a backend keeps its own shell.
The reason: the reference host's terminal tool takes the place of the harness's own.
A backend that kept both would run the model's commands in a shell the person cannot watch.

### An async command is a background row that wakes the session

WHEN a model calls the shell tool with `mode=async`
THEN the call is answered at once with the shell id, and with no output
AND that shell stays busy until the command ends, so the next call opens another
AND the command is a background row on the chat, with the command and the terminal it runs in
AND `vscode/stopBackgroundWork` interrupts it, and the row goes once the command has really ended
AND the end begins a turn that names the command, its exit code and the end of its output, as a wake's turn is begun
AND that turn acts as the person whose turn started the command
AND that turn queues behind a turn that is running, and leaves the chat's wake as it was
AND no turn begins when the host is closing, or when the chat or the session is closed.
WHEN the mode is `sync` or absent
THEN the call waits for the command and answers with its output, as it always has.
The reason: the reference host's description promises `mode=async`, and its own tool does not build it.
A client draws a command that outlives its call as background work.

### A terminal that a tool result names stays

WHEN a tool result names a terminal that the host opened, or an output that a backend kept with `Start.terminalOutputs`
AND no live terminal has that name
THEN a subscribe gets an exited terminal that the host makes from the output that it kept
AND the output goes with its turn, its chat and its session.
WHEN the host reads a transcript
THEN it gives the backend the outputs of the chat that it reads.
The reason: the protocol says that such a terminal stays subscribable while its chat lasts.

### An ACP read loads the session once

WHEN a client opens an ACP session that this process did not watch
THEN the backend spawns a server for the read and sends `session/load`
AND it uses the folder that the server last gave for the session, else the configured folder, else the daemon's folder
AND it keeps the replay and closes that connection.
The reason: a read has no session, so it has no file, terminal or permission handlers for the connection.

### The ACP turn after a read

WHEN the first turn of a resumed ACP session runs
AND the server says it can resume, and the host has turns for the session or the server died
THEN the backend sends `session/resume`, which replays nothing.
WHEN that is not so
THEN the backend sends `session/load` again on the turn's own connection.
WHEN the server can do neither
THEN the turn fails with a message that the session cannot be resumed.

### A model name in the model gateway

WHEN the model gateway names a model
THEN the name is `<maker>/<name>`, and the provider that runs it is a separate key.
WHEN a backend names a model
THEN it uses its own provider reference, such as the pi `<provider>/<id>`.
See [HTTP API and model gateway](http-api-and-proxy.md).
