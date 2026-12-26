# Configure

## First setup

```bash
ahpd configure
```

It asks for the backends and the web UI, then prints what it found on the machine. That is one line each for `node`, `bun` and `deno`, with the first line of their `--version`. It also prints a table of the agents on PATH. `ahpd` needs Node 22.18 or newer; Deno runs it, and each plugin Deno loads needs an `npm:` spec.

The agent table names each agent's version and whether this host already has an `acp` record for it. A `presets` entry a file still holds counts until the next start moves it to a record. It asks `<name>?` for each agent that is not configured, and Enter writes an `agents/<id>.json` record of the kind `acp`, owned by `host`, and names `@ahpd/agent-acp` in `plugins` and installs it when it is not there. An agent already configured is shown as configured and not asked about again. A record you wrote keeps its own `command`, `install` and `page`, and those win over the shipped row. Agents that are not on PATH are listed after the questions with the vendor's install line for your system. When the row has no line for that system, its page is shown instead. Nothing is asked about them. A `claude` or `pi` on PATH is listed under "Also found" and changes none of the backend questions.

Enter takes the web UI on a first run, and a later run keeps the answer the file holds.

Then it asks for the host, port, token and folders. Each question shows the current value, so Enter keeps it. Run it again to change a setting.

| Answer | Writes |
| --- | --- |
| Yes to a backend | Installs it and adds it to `plugins` |
| No to a backend you have | `enabled: false`, options kept |
| Yes to the web UI | Installs `@ahpd/web` and adds it to `plugins` |
| No to a web UI you have | `enabled: false`, options kept |
| Yes to a found agent | An `agents/<id>.json` record of the kind `acp`, and `@ahpd/agent-acp` named in `plugins` and installed when it is not there |
| No to a found agent | Nothing for that agent |
| An agent that is not on PATH | Its install line or page in the output; no question |
| Enter at the token | A new token in `connection-token`, mode 0600 |
| No to a folder | Leaves it out of `paths` |
| No to every folder | `"paths": []`, which serves no folder: `ahpd start` refuses until one is named |
| Yes to "Add a person now?" | The person in the users file, with the roles typed, `member` on Enter; `users` set to `users.json` beside `config.json` when it names no file |
| Yes to "Turn the policy checks on?" | `policies.check: true`, the other `policies` keys kept |
| Yes to "Allow every person every ...?" | One row per kind in `policies.json`: `everyone-agent`, `everyone-computer` and `everyone-model`, scope `all`, `*` for the kind |

After the marketplaces it asks whether to add a person. Enter is No. A yes asks for the id, then the roles as a comma-separated list. The question lists the roles the host defines, and a role it does not define is asked again. One run can add more than one person.

On a host with a users file it then asks whether to turn the [policy checks](../sdk/POLICY.md#the-switch) on. With the checks on, a kind that no `all` row allows refuses every person. So it offers one row for each such kind, and Enter writes them. A row with an id the store already holds is not written, and the run says so. A running daemon reads the rows when it starts again.

It ends with what to run next: `ahpd user token <id> --url` for each person it added, which prints how they connect, and `ahpd start`.

`ahpd` and `ahpd start` offer to run it when there is no `config.json`. They never ask without a terminal.

## config.json

`~/.config/ahpd/config.json` (or `$XDG_CONFIG_HOME/ahpd/config.json`):

```json
{
  "port": 9187,
  "host": "127.0.0.1",
  "paths": ["/work/api", "/work/web"],
  "connectionTokenFile": "connection-token",
  "plugins": ["@ahpd/agent-claude"]
}
```

Every flag is a key, written in camelCase without the dashes: `--worktrees-root` is `worktreesRoot`. [Reference](REFERENCE.md) lists every key.

A relative path in `paths`, `worktreesRoot`, `users` or `connectionTokenFile` is relative to the file's folder.

## Which file wins

```
~/.config/ahpd/config.json   →   the file $AHPD_CONFIG names   →   flags
```

Each one overrides the one to its left, key by key. An object such as `httpApi` merges. A list such as `paths` or `plugins` is replaced whole.

| Want | Use |
| --- | --- |
| Settings for one project | `AHPD_CONFIG=./ahpd.json ahpd` |
| One file only, nothing else | `ahpd --config-file ./ahpd.json` |
| A change for one run | a flag |

::: warning No file is read from the working folder
Starting `ahpd` in a repository never reads an `ahpd.json` there. Use `$AHPD_CONFIG` or `--config-file`.
:::

## Check it

```bash
ahpd config          # files read, then each key and its value
ahpd config --json
```

## Set a key from the terminal

```bash
ahpd config set modelApi true
ahpd config set httpApi '{"port":9300}'
ahpd config unset modelApi
```

The value is read as JSON when it parses, and as text otherwise. A value the start would refuse writes nothing. `plugins` is kept by the [plugin commands](PLUGINS.md). Restart the daemon after a change.

A wrong value stops the start with exit code 2 and names the file and key:

```
/home/you/.config/ahpd/config.json: port must be an integer
```

An unknown key is logged and ignored:

```
/home/you/.config/ahpd/config.json: plugin is not a setting ahpd knows; ignored
```

## Common settings

| Key | Flag | Default | |
| --- | --- | --- | --- |
| `port` | `--port` | `9187` | `0` picks a free port |
| `host` | `--host` | `127.0.0.1` | `0.0.0.0` needs a token. See [Remote access](REMOTE.md) |
| `paths` | `--path` | the start folder | Folders to serve. An empty list serves none, and the daemon refuses to start. See [Run](RUN.md#served-folders) |
| `worktreesRoot` | `--worktrees-root` | `<repo>.worktrees` beside each repo | Where session worktrees go |
| `connectionTokenFile` | `--connection-token-file` | | See [Remote access](REMOTE.md#the-connection-token) |
| `sleepAfterMinutes` | `--sleep-after-minutes` | `30` | Unload a quiet session after this |
| `sessionResidencyLimit` | `--session-residency-limit` | `10` | Most sessions resident at once, running or with their state held |
| `attachmentFetchLimitBytes` | `--attachment-fetch-limit-bytes` | `33554432` | The largest file a client is asked for when a message attaches one the daemon has no copy of; `0` sets no limit |
| `toolResultResourceLimitBytes` | `--tool-result-resource-limit-bytes` | `8388608` | The most bytes kept of one content a tool result or an agent's message carries inline, which a client reads back by a `session-db-resource` URI; larger content is left out, as VS Code keeps nothing over its bound; `0` sets no limit |
| `closedChats` | `--closed-chats` | `hidden` | `delete` removes a closed chat from the backend |
| `logLevel` | `--log-level` | `info` | The lowest level the log holds: `trace`, `debug`, `info`, `warn`, `error` or `off`. See [Run](RUN.md#files) |
| `logTime` | `--log-time` | `local` | The clock of the log's times: `local` or `utc` |
| `unofferedModel` | `--unoffered-model` | `fail` | `keep` keeps a chat's model when a turn names one its agent does not offer, as VS Code does |
| `workspacelessFolder` | `--workspaceless-folder` | `first` | `scratch` works a session that names no folder in a folder of its own, `~/.copilot/chats/<session id>`, made with the session and removed with it, and makes it VS Code's workspace-less session, as VS Code does |
| `rootOwner` | `--root-owner` | `host` | Whose work a session a root connection starts is, under a users directory: `host` is the host itself, `root:<hostName>`, the owner the usage rules charge; `none` is no one, as VS Code's host records no principal for a session made without a validated identity |
| `turnSenders` | `--turn-senders` | `said` | `kept` keeps each turn's sender on the host and says it in no action, as VS Code does |
| `steerReadBack` | `--steer-read-back` | `inTurn` | `ownTurn` reads a steering message back after a restart as VS Code does; `inTurn` keeps it in the turn it steered, as shown live |
| `backendBackgroundWork` | `--backend-background-work` | `drop` | `say` says a backend's own background work actions as the host's, as VS Code does |
| `agentOrchestrationLimitsScope` | `--agent-orchestration-limits-scope` | `sessionTree` | `session` keeps the session tools' counts per session, as VS Code does |
| `silentClients` | `--silent-clients` | `close` | `keep` keeps a client that stays silent after a ping, logging it once, where `close` closes it as VS Code does |
| `agentOffSessions` | `--agent-off-sessions` | `sleep` | What turning an agent off does to its running sessions: `sleep` puts each one to sleep at once and stops a running turn, `finish` lets a running turn finish, and then puts the session to sleep. Either way a queued message waits, and runs when the agent is on again, which wakes the session into its conversation |
| `sideChatSelection` | `--side-chat-selection` | `send` | Whether a side chat's first prompt carries the text of the selection it was made with: `send` adds it under a `Selected text:` line, `omit` leaves it out |
| `queueAfterOwnCancel` | `--queue-after-own-cancel` | When unset, only a stamped backend cancel starts the queue | `wait` keeps queued work pending. `start` advances the queue after a backend cancel. A person or host stop keeps the queue pending |
| `orphanSessions` | `--orphan-sessions` | `dispose` | `dispose` removes the host row, checkpoint refs, scratch folder and machine hold for a session whose agent is unavailable. The conversation stays in the agent's store. `refuse` gives VS Code's `No agent for session` response |
| `sessionChanges` | `--session-changes` | `off` | Where the changes a session made come from. `off` offers none and takes no snapshot. `git` reads them with git and writes a snapshot of the folder at a session's start and at each turn's end; that git runs in the session's folder as this host, outside an agent's sandbox. A commit made from the client then runs none of the repository's hooks, and a push none either |
| `automations` | `--automations` | `file` | `memory` keeps automations until exit, and fires no schedule |
| `terminalAutoApproveDefaults` | `--terminal-auto-approve-defaults` | `vscode` | The rules for a session whose window pushed none; `none` approves no command. See [Terminal rules](#terminal-rules) |
| `managedSettingsPermissions` | (file only) | none | VS Code's managed permissions: `deny` and `ask` rules in the managed grammar (`Shell`, `Read`, `Write`, `Domain`), `disableBypassPermissionsMode: "disable"` to take Allow All away, and `limitTo`, the `Domain` and `Domain(<host>)` rules a fetch stays within. A `Domain` rule names its host whatever a URL's scheme, port or path. A rule the managed grammar refuses stops the start. Under `managedRules: "checked"` the host checks each rule on the tool questions of its kind; it hands the whole to every backend, and the lock holds, under either value. See [A question about a tool call](../plugins/PLUGINS.md#a-question-about-a-tool-call) |
| `managedSettingsSandbox` | (file only) | none | The floor under every session's sandbox, in VS Code's floor shape: `enabled` keeps the sandbox on, `allowBypass` says whether a command may leave it, `allowOutbound` and `allowLocalNetwork` the network, `allowedHosts` takes the place of the hosts a chat allows and `blockedHosts` joins the ones it blocks, `readwritePaths` and `readonlyPaths` take the place of a chat's paths and `deniedPaths` joins its denied ones, the server, credential and developer-tool switches turn those off or on, and `failClosed` keeps the sandbox on with no way out. No chat lowers it. Each session publishes it as `vscode.resolvedSandboxPolicy`. A key VS Code's floor does not have stops the start. See [The sandbox](../plugins/COMPUTERS.md#the-sandbox) |
| `eligibleForAutoApproval` | (file only) | none | VS Code's `chat.tools.eligibleForAutoApproval`: a tool's name to `true` or `false`, where `false` makes the tool's call ask every time, with Allow Once and Skip alone. A tool this host offers is `host/<name>`, an MCP server's tool `<server>/<tool>`, and every tool of a server `<server>/*`. A value that is not `true` or `false` stops the start. Under `managedRules: "checked"` the host reads it on every tool question, and `/mcp` refuses a host tool set `false`, having no session to ask in; under `handed` the host reads it on no question and `/mcp` runs the tool. Under `checked` a tool set `false` asks in every backend and every mode: Claude, pi and cofold put the call to the host before their own mode or a remembered approval settles it, a host tool with `confirm: false` included, and `dontAsk` refuses it. Under `handed` each runtime reads the rule itself, as VS Code's do. It is handed to every backend beside the managed permissions under either value. See [A question about a tool call](../plugins/PLUGINS.md#a-question-about-a-tool-call) |
| `unattendedAutoApprove` | (file only) | `true` | On a host with users, whether a turn nobody at a keyboard sent gets the session owner's approvals: an automation's run, a resumed turn, one an agent or a tool started. The approvals are the permission allow rules, the terminal rules, the edit patterns, the reads in the working folders, auto-approve and workspace trust. `false` makes such a turn ask about every call its agent asks about. A person's turn gets them only in a session that person owns, whatever this says. See [Whose turns are approved](USERS.md#whose-turns-are-approved) |
| `managedRules` | (file only) | `checked` | Who checks `managedSettingsPermissions` and `eligibleForAutoApproval` on a tool question. `checked` is this host's own check: each managed family on every question of its kind from every backend, a `deny` refusing the call and an `ask`, or a tool set `false`, putting the question with Allow Once and Skip alone, and `/mcp` refusing a host tool set `false`. `handed` is VS Code's: the host checks no managed rule and marks nothing, hands the rules to the backends for the runtimes that take them, and puts a question a backend marked managed with Allow Once and Skip, never a grant or Allow All; `/mcp`, which has no runtime to hand a rule to, runs a host tool set `false`. The start's check of the managed document and the Allow All lock hold under both |
| `wire` | `--wire` | | Log every frame to this file, for debugging |

Keys with no flag: `httpApi`, `modelApi`, `mcpTools`, `modelGateway`, `usage`, `policies`, `service`, `mcpServers`, `commandParser`, `tunnelHosts`, `onPath`, `ripgrepPath`, `daemonRecord`. Flags with no key: `--no-plugins`, `--no-cwd`, `--plugin-option`, `--stdio`, `--config-file`. A daemon on `--stdio` has no port, so it leaves `httpApi`, `modelApi` and `routes` of its file out, with one log line each.

`daemonRecord` is how `ahpd stop`, `ahpd status` and the other verbs read `daemon.json`, the record of the running daemon. `fields`, the default, reads each field as it is there, so a record an older daemon wrote still names its daemon in the middle of an upgrade. `schemaVersion` ignores a record of another `schemaVersion` and leaves it where it is, as VS Code's CLI ignores a registry entry of another version.

`rootConfigWrite` is how an object a client writes to root config is written. `merged`, the default, writes it over what the key holds: `null` takes a key back, and `<set>`, which is what a client is shown for a credential, leaves that credential as it is. `replaced` writes each top-level key's value whole, as the protocol's reducer applies a root config change; a `<set>` sent back is then taken out with the credential it stood for.

`ripgrepPath` names the ripgrep program that `@` lists files with, a path or a name looked up on PATH. Unset, it is `rg`. Where `rg` is not found, `@` lists the files of a git folder with `git ls-files`, which skips what `.gitignore` names, and fails in any other folder with a line in the log that names the fix. `ahpd doctor` warns when `rg` is missing.

`onPath` is how `ahpd configure` and `ahpd doctor` find a command on PATH. `runnable`, the default, takes a regular file with an execute bit, tries each `PATHEXT` extension and then the name as written on Windows, and skips an empty entry, so a setup reports what the machine installs and not what the folder it ran in holds. `findExecutable` is VS Code's lookup: any file that is not a folder, with every entry that is not absolute, the empty one among them, read against the working directory.

`service.name` names the service a daemon runs under beside another on the same machine. See [More than one daemon](RUN.md#more-than-one-daemon).

`modelGateway` holds the model names only: a provider is a connector now, added as [The model gateway](GATEWAY.md#adding-a-provider) says. A file that still writes `modelGateway.providers` stops the start.

`httpApi` serves the HTTP API under `/api`, on the daemon's own listener or on a listener of its own with a `port`. `modelApi` serves the [model gateway](GATEWAY.md#turning-it-on) the same way, on the HTTP API's listener or on its own. `mcpTools` says what `/mcp` serves on that same listener: `none`, the default, answers 404, and `all` serves the host's tools that need no session to a person's MCP client. See [MCP](MCP.md).

`tunnelHosts` lets the HTTP API answer to the host name of each tunnel on the list. The plugin routes answer to those names either way, because a webhook usually arrives through a tunnel. Off, the API takes only the names the deployment configured. A tunnel's name is fresh on every start, so there is nothing to write but `true`.

[Reference](REFERENCE.md) has every key.

## Terminal rules

`terminalAutoApproveDefaults` says which rules a session's shell commands are matched against when no window pushed any. `vscode`, the default, is VS Code's terminal auto-approve table, so the commands it approves by default run without a question. `none` approves no command, so every one asks. A pushed empty table approves nothing, and it is not folded into this default.

A VS Code window before 1.148 pushes the rules with `terminalAutoApproveRules`, and ahpw pushes them too. On a host with no users it is one value for the whole host, which the last push sets and every turn reads. On a host with users each person's push is their own and applies to the sessions they own, as [Whose approval settings apply](USERS.md#whose-approval-settings-apply) says. A key written `/.../` that VS Code's default table does not carry needs `config:change`, because a slow expression would stall the daemon for every person. A plain key and a default expression need a sign-in and no grant.

A wrapper runs the command after it, so the allow rules, the table's deny list and every `permissions` deny rule judge that command: `command`, `builtin`, `exec`, `env`, `nice`, `nohup`, `time`, `timeout`, `stdbuf`, `setsid` and `ionice`. `timeout 60 npm test` is approved by a rule for `npm test`, `command rm -rf x` is denied as `rm -rf x` is, and `nice nohup` reads through both. `env A=1 make` is answered as `A=1 make`, and `command -v` runs nothing, so it is matched as written. A wrapper with an option it does not know, a quote or an expansion before its command, or no command at all asks, and its question offers no grant. No grant names a wrapper. PowerShell lines are matched as written.

`commandParser` names a `.js` or `.ts` module whose default export reads a shell command before the rules match it. It answers `(line, shell) => ({ subCommands, writeDests, unanalyzable })`, or `undefined` for a line it cannot read, which asks. The sdk's own splitter is used when the key is absent. A path is relative to the configuration file. The module is imported by file URL as a plugin is. A file that does not import, or whose default export is not a function, stops the start. As with `plugins`, naming a module runs its code in the daemon with the daemon's permissions. A `.ts` module needs Node 22.18 or newer, Bun, or Deno, which strip types as they load.
