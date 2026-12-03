---
title: A spawned agent gets an allowlisted environment
domain: host
status: active
priority: high
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-spawned-agent-gets-an-allowlisted-environment.md
  - git://bcdbf7af3 - beorn's fork spawns an ACP server with an allowlist and the record's env, and adds `childEnvPass`
  - file:///github/cofold/.project/briefs/the-shell-takes-an-environment.md - the `@cofold/tools` change task 07 waits on, a brief in cofold
  - git://891ec1d90 - beorn's fork skips a credential name that a pass-list prefix selects, with `looksLikeCredentialName`
  - "[code://packages/agent-acp/src/connection.ts#L214-L231](../../../../packages/agent-acp/src/connection.ts#L214-L231) - `connectAcp` spawns the server with `{ ...process.env, ...options.env }`"
  - "[code://packages/agent-acp/src/session/opening.ts#L654-L681](../../../../packages/agent-acp/src/session/opening.ts#L654-L681) - a session's server, on this host or through a machine's program"
  - "[code://packages/agent-acp/src/catalog.ts#L476-L492](../../../../packages/agent-acp/src/catalog.ts#L476-L492) - a catalog read spawns the server through `connectAcp` too"
  - "[code://packages/agent-acp/src/plugin.ts#L117](../../../../packages/agent-acp/src/plugin.ts#L117) - a record's `env`, described as merged over the daemon's own"
  - "[code://packages/agent-acp/src/plugin.ts#L447-L452](../../../../packages/agent-acp/src/plugin.ts#L447-L452) - a row signs in when its key variable is in `process.env`"
  - "[code://packages/agent-acp/src/presets.ts#L290-L296](../../../../packages/agent-acp/src/presets.ts#L290-L296) - `keyVariablesOf`, the key variables a shipped row reads"
  - "[code://packages/sdk/src/machines/agents.ts#L93-L316](../../../../packages/sdk/src/machines/agents.ts#L93-L316) - `knownAgents`, each row's variables, the secret ones marked"
  - "[code://packages/sdk/src/agents/channel.ts#L26-L28](../../../../packages/sdk/src/agents/channel.ts#L26-L28) - a host record's field may be `{ \"fromEnv\": \"NAME\" }`, the way a key moves to a record"
  - "[code://packages/sdk/src/machines/shellenv.ts#L1-L41](../../../../packages/sdk/src/machines/shellenv.ts#L1-L41) - `ShellEnv`, `isShellName` and `shellEnvOf`, the shape the pass key copies"
  - "[code://packages/sdk/src/machines/terminals.ts#L418-L423](../../../../packages/sdk/src/machines/terminals.ts#L418-L423) - a host terminal starts from `shellEnvOf(process.env, shellEnv)`"
  - "[code://packages/sdk/src/host/shellauth.ts#L508-L522](../../../../packages/sdk/src/host/shellauth.ts#L508-L522) - `envFor` sets an askpass only when `process.env` has none"
  - "[code://packages/sdk/src/host/spawn.ts#L1530-L1543](../../../../packages/sdk/src/host/spawn.ts#L1530-L1543) - `Start.shellEnv` and the helper variables, handed to each backend"
  - "[code://packages/sdk/src/types/agent.ts#L563-L576](../../../../packages/sdk/src/types/agent.ts#L563-L576) - `Start.shellEnv`, the field the new one sits beside"
  - "[code://packages/agent-claude/src/options.ts#L444-L462](../../../../packages/agent-claude/src/options.ts#L444-L462) - the Claude CLI's `env`: the daemon's with the record's over it"
  - "[code://packages/agent-claude/src/session/query.ts#L756](../../../../packages/agent-claude/src/session/query.ts#L756) - the CLI's environment is `options.env ?? process.env`"
  - "[code://packages/agent-claude/src/usage.ts#L33](../../../../packages/agent-claude/src/usage.ts#L33) - the usage read's CLI starts from `process.env`"
  - "[code://packages/agent-claude/src/spawn.ts#L155-L158](../../../../packages/agent-claude/src/spawn.ts#L155-L158) - the program that reaches a machine for a Claude CLI gets `process.env`"
  - "[code://packages/agent-claude/src/session/servers.ts#L198](../../../../packages/agent-claude/src/session/servers.ts#L198) - the skills reader's environment is `ctx.cliEnv ?? process.env`"
  - "[code://packages/agent-pi/src/backend.ts#L316-L339](../../../../packages/agent-pi/src/backend.ts#L316-L339) - pi's own shell tool is rebuilt only when the record names `env`"
  - "[code://packages/server/src/commands/join.ts#L229](../../../../packages/server/src/commands/join.ts#L229) - a joined session's host process gets `process.env`"
  - "[code://packages/server/src/config.ts#L688-L716](../../../../packages/server/src/config.ts#L688-L716) - `shellEnvProblems`, the start check the pass key copies"
  - "[code://packages/server/src/commands/options.ts#L1365-L1366](../../../../packages/server/src/commands/options.ts#L1365-L1366) - a bad `shellEnv` stops the start"
  - "[code://packages/computer/src/byname.ts#L22-L31](../../../../packages/computer/src/byname.ts#L22-L31) - `DOCKER_*`, the names the `docker` program reads itself"
  - "[code://docs/sdk/HOST.md#L120](../../../../docs/sdk/HOST.md#L120) - `shellEnv` in the host docs"
  - npm://@anthropic-ai/claude-agent-sdk@0.3.325 - `sdk.d.ts` L1779-L1781, a query with no `env` gives the CLI `process.env`
  - npm://@earendil-works/pi-coding-agent@1.5.2 - `dist/utils/shell.js` L147-L157, pi's shell tool starts from `process.env`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeSdkOptions.ts#L386-L412 - `buildSubprocessEnv`, VS Code's sparse environment for Claude in proxy mode
---

## Goal

Every agent program that ahpd spawns starts with a fixed list of the daemon's environment variables.
Its record's own `env` goes over that list, and nothing else of the daemon's environment reaches it.
A provider key that reaches the daemon then no longer reaches every agent, where one tool call could print it.
An operator changes the list in `config.json`, and a name that looks like a credential is never added that way.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "\.\.\.process\.env" packages/*/src` - the spreads the brief lists. Only the agent programs in *Answers* change.
- `rg "childEnvPass|looksLikeCredentialName" packages` - nothing.
- `rg "fromEnv" packages/agent-acp/src` - codex, devin and cursor sign in when their key is in `process.env`.

### Runtime path

```
config.json childEnvPass -> start check -> host option -> one sdk function builds the base from process.env
  -> Start.childEnv beside Start.shellEnv -> each backend spawns with { ...base, ...record env }
  -> held-back names logged once per command
```

### Gaps

- No allowlist, no pass key and no credential-name check exist.
- pi's own shell tool and the Claude CLI with no record `env` get the daemon's whole environment.
- The shell authentication helper reads `process.env` to decide whether to set its own askpass.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The allowlist covers the ACP server on this host and through a machine's program, the Claude CLI, pi's shell tool, the host terminals and a joined node's host process | Softov, 2026-12-01, on the brief's change | 03, 04, 05, 06 |
| All these spawns share one allowlist | Softov, 2026-12-01, on the brief's change | 01 |
| The default list is beorn's list plus every `XDG_*` name, without `SSH_AUTH_SOCK` | Softov, 2026-12-01: "beorn's list + XDG_*, no SSH_AUTH_SOCK" | 01 |
| The list is configurable, so an operator can change the default | Softov, 2026-12-01: "Can it be configurable? Default pass nothing or the list suggested so user can change it?" | 02 |
| The pass list is a `config.json` key, `childEnvPass`, beside `shellEnv` | Softov, 2026-12-01: "A config.json key" | 02 |
| An entry `NAME` or `NAME*` adds names, and `!NAME` removes a default name | Softov, 2026-12-01: "the pass key adds (`NAME`, `NAME*`) and removes (`!NAME`) default names" | 01, 02 |
| An added entry that looks like a credential stops the start; a name a prefix selects is skipped when it looks like one | (defaulted: the brief's change, as `git://891ec1d90` does) | 01, 02 |
| `shellEnv` goes over the base (allowlist and pass list), for shells only | Softov, 2026-12-01: "shellEnv goes over the base" | 05 |
| A machine's program gets the allowlist, `DOCKER_*`, `SSH_AUTH_SOCK` and the machine's own `env` | Softov, 2026-12-01: "Allowlist plus its own names" | 03, 04 |
| An existing host moves over by the update notes and a start warning that names the record to fix; no record is rewritten | Softov, 2026-12-01: "Notes and a start warning" | 02 |
| `looksLikeCredentialName` is one function in the sdk, used by the start check and by the spawn | (defaulted: the brief's change) | 01 |
| Held-back names are logged once per command, names only, at `info` | (defaulted: the brief's change, as `git://bcdbf7af3` does) | 01 |
| The base is built once by the host and handed to each backend as `Start.childEnv`, beside `Start.shellEnv`; a spawn with no session takes it from the plugin host | (defaulted: one place computes it, as `shellEnv` is handed on) | 01, 02 |
| The Claude usage read gets the same base; its `BEFORE_TOKEN` removal stays | (defaulted: it is a Claude CLI) | 04 |
| A Claude CLI in a machine follows the rule of an ACP server in a machine | (defaulted: the same program reaches the machine) | 04 |
| The helper decides whether to set `SSH_ASKPASS` and `GIT_ASKPASS` from the child's base, not from `process.env` | (defaulted: otherwise neither the inherited nor the helper's askpass reaches the shell) | 05 |
| agent-cofold's own shell gets the base, like pi's shell | Softov, 2026-12-01: "Yes, like pi's shell" | 07 |
| The `@cofold/tools` change goes in a second cofold brief, `the-shell-takes-an-environment`, and task 07 waits on its release | Softov, 2026-12-01: "A second cofold brief" | 07 |
| The program that starts a host inside a machine (`nested.ts:225`) stays as it is | (defaulted: the brief's list does not name it) | - |
| `docker`, `ssh`, `virsh`, `git`, `ahpd start` and `ahpd restart` spawns stay as they are | (defaulted: none of them is an agent) | - |
| The joined host is handed `childEnvPass`, so its own agents get the same base | (defaulted: the joined host runs agents under the same operator) | 06 |

## Proposed architecture

- **Data flow** - `config.json` `childEnvPass` -> `Config` -> host option -> `childEnvironment(process.env, pass)` -> `Start.childEnv` -> each backend's spawn, with the record's `env` over it.
- **Event flow** - none new; the held-back names are a log line per command.
- **State flow** - the base is computed when a session starts; a changed `childEnvPass` applies after a restart.
- **Layer responsibilities** - sdk: the list and the base · server: the key, its checks and the warning · backends, cofold's shell included: spawn from the base.
- **Source-of-truth files** - `packages/sdk/src/machines/childenv.ts`, new in task 01.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-sdk-builds-an-allowlisted-env](task-01-the-sdk-builds-an-allowlisted-env.md) | done | - |
| [02 - a-pass-list-is-read-and-checked](task-02-a-pass-list-is-read-and-checked.md) | done | 01 |
| [03 - an-acp-server-gets-the-allowlist](task-03-an-acp-server-gets-the-allowlist.md) | done | 02 |
| [04 - the-claude-cli-gets-the-allowlist](task-04-the-claude-cli-gets-the-allowlist.md) | done | 02 |
| [05 - pi-shell-and-terminals-get-the-allowlist](task-05-pi-shell-and-terminals-get-the-allowlist.md) | done | 02 |
| [06 - a-joined-host-gets-the-allowlist](task-06-a-joined-host-gets-the-allowlist.md) | done | 02 |
| [07 - cofolds-shell-gets-the-allowlist](task-07-cofolds-shell-gets-the-allowlist.md) | done | 02 |

## Risks and tradeoffs

- A host whose agents read a key from the daemon's environment stops signing them in at upgrade.
  The start warning names each record, and the update notes give the `{ "fromEnv": "NAME" }` line.
- An agent's `git push` over ssh finds no key agent by default - the update notes say to add `SSH_AUTH_SOCK` to `childEnvPass`.
- beorn's fork reads `AHPD_CHILD_ENV_PASS` - his next merge meets a `config.json` key instead, and the function names follow his.
- `pi/20261202-0142-a-pi-record-turns-off-pis-own-tools` and task 05 both change pi's shell tool in `backend.ts` - whichever lands second keeps both rules.
- `pi/20261202-0142-pi-reaches-the-hosts-mcp-servers` starts `stdio` servers in the daemon's process - it gives them this base through the client's base-environment option.

## Resume state

- **Done so far:** task 07 (`@cofold/tools@^0.5.0`, cofold's shell takes `env` from `Start.childEnv` with the record's `env` over it, `withShellEnv` removed), task 01 (`machines/childenv.ts`, `Start.childEnv`, `childenv.test.ts`), task 03 (ACP spawns take `Start.childEnv`, `machinebase.ts`, sign-in reads the record's `env` only, `PluginContext.childEnv` is a function read at spawn), task 06 (a joined host starts from `hostEnvOf`: the allowlist, `childEnvPass` read from the config the host loads itself, `NODE_OPTIONS` and `AHPD_*` except the hub token, and the session's `env`; held-back names logged once), task 05 (pi's shell tool is rebuilt every session from `Start.childEnv` with the session's variables over it, `shellTerminals({ childEnv })`, `envFor(chat, base)` reads the askpass names from the child's base, `agent-pi-shell-env.test.ts`), task 04 (the Claude CLI, its usage read and a machine's docker program take `Start.childEnv` with the record's `env` over it, `machineBase` in the sdk, `agent-claude-child-env.test.ts`), task 02 (`childEnvPass` key and check, `childEnv` on `Start` and `PluginContext`, start warning `childEnvWarnings`, docs and notes).
- **Next action:** none; every task is done, and the final verification checklist is what is left.
- **Open questions:** none.
- **Watch out for:** `options.ts` and `query.ts` in agent-claude each spread `process.env` in more than one place (`query.ts` L325, L466, L586, L756); change them all.

## Final verification checklist

- [ ] Each agent program sees no name outside the base and its record's `env`.
- [ ] That holds for an ACP server, a Claude CLI, a pi shell command, a host terminal and a joined host.
- [ ] `childEnvPass: ["ANTHROPIC_API_KEY"]` stops the start, and `["A*"]` does not pass `ANTHROPIC_API_KEY`.
- [ ] `!TZ` removes `TZ` from every agent.
- [ ] A record that relied on a daemon key is named in a start warning.
- [ ] `pnpm -s typecheck` passes, and the sdk, server, agent-acp, agent-claude and agent-pi suites pass.
