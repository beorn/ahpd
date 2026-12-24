---
title: An agent shows what initialize says
domain: acp
status: built
priority: high
created: 2026-12-08
revalidated: 2026-12-08
requires:
  - plans/acp/20261208-0321-an-agent-says-its-sign-in-state/plan.md
changes:
  - specs/agent-backends.md
refs:
  - git://c3d2112d2 - the commit of ahpd this plan was read at
  - git://c634fc8 - the commit of ahpw read for how a view is drawn
  - "[code://.project/plans/acp/20261208-0015-a-login-refreshes-and-verification-links/deferred.md](../20261208-0015-a-login-refreshes-and-verification-links/deferred.md) - the deferred row that names this plan"
  - "[code://packages/agent-acp/src/agent.ts#L208-L231](../../../../packages/agent-acp/src/agent.ts#L208-L231) - `probe`: the verification read and the model read run side by side, and the initialize read joins them"
  - "[code://packages/agent-acp/src/verification.ts#L100-L145](../../../../packages/agent-acp/src/verification.ts#L100-L145) - `readAccount`: one run of `agy usage --json`, whose output the usage read shares"
  - "[code://packages/agent-acp/src/verification.ts#L147-L160](../../../../packages/agent-acp/src/verification.ts#L147-L160) - `rowProgramOf` and `verifyEnvOf`: the program and the environment every read the row names runs with"
  - "[code://packages/agent-acp/src/models.ts](../../../../packages/agent-acp/src/models.ts) - the model reader, the pattern for a read with the row's limits"
  - "[code://packages/agent-acp/src/presets.ts#L120](../../../../packages/agent-acp/src/presets.ts#L120) - the row's `usage`, a function today, which becomes a declaration"
  - "[code://packages/agent-acp/src/presets.ts#L333-L375](../../../../packages/agent-acp/src/presets.ts#L333-L375) - the `antigravity` row: `login`, `verify`, `models` and `usage`"
  - "[code://packages/agent-acp/src/antigravity.ts#L149-L216](../../../../packages/agent-acp/src/antigravity.ts#L149-L216) - `antigravitySnapshotsOf` and `readAntigravityUsage`, agy's usage parser and its read for a connector"
  - "[code://packages/agent-acp/src/adapter.ts#L38-L58](../../../../packages/agent-acp/src/adapter.ts#L38-L58) - `probePreset`: a connector's check spawns the ACP server for `initialize`, the pattern for the read"
  - "[code://packages/agent-acp/src/adapter.ts#L98-L109](../../../../packages/agent-acp/src/adapter.ts#L98-L109) - `measure`: a connector's usage read, which takes the row's declaration"
  - "[code://packages/agent-acp/src/connection.ts#L230](../../../../packages/agent-acp/src/connection.ts#L230) - `connectAcp`: the spawn, the handshake and the close of the whole process group"
  - "[code://packages/agent-acp/src/plugin.ts#L540-L582](../../../../packages/agent-acp/src/plugin.ts#L540-L582) - a row's reads reach a record only when the record runs the row's own command"
  - "[code://packages/agent-acp/src/plugin.ts#L654-L667](../../../../packages/agent-acp/src/plugin.ts#L654-L667) - the engine's `main` view capability and `open`, which hands the view handle"
  - "[code://packages/agent-acp/src/logins.ts#L376-L407](../../../../packages/agent-acp/src/logins.ts#L376-L407) - `agentOpened` and `showAgent`: the agent's view and its data today"
  - "[code://packages/agent-acp/src/views.ts](../../../../packages/agent-acp/src/views.ts) - `AGENT_VIEW` and `agentDataOf`, which gain the program's facts"
  - "[code://packages/agent-claude/src/views.ts](../../../../packages/agent-claude/src/views.ts) - the Claude agent's view, the shape this one keeps"
  - "[code://packages/agent-acp/src/session/logins.ts#L187-L197](../../../../packages/agent-acp/src/session/logins.ts#L187-L197) - `noteLoginAccount`: where a session's account reaches a view today"
  - "[code://packages/sdk/src/types/plugin.ts#L926-L976](../../../../packages/sdk/src/types/plugin.ts#L926-L976) - `ViewComponent` and `PluginView`: the kinds, the `{ path }` binding and the size limits"
  - npm://@agentclientprotocol/sdk@1.8.0 - `InitializeResponse`, `AgentCapabilities`, `AuthMethod` and `Implementation`, the fields the read keeps
  - https://agentclientprotocol.com/protocol/initialization - what `initialize` answers
---

## Goal

A person sees what an ACP agent is before any session opens. Today an ACP agent's page lists only its `acp-login` connectors and their plans. After this plan, the page also shows the program's name, version and capabilities, and its sign-in methods.
It shows the sign-in state, the account and plan, and the usage windows where the row reads them. The page shows how the row reads usage and models. The host reads all of it at a check, never at a page open.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note. The facts were checked at `c3d2112d2`, and ahpw at `c634fc8`.

### Searches performed

- `rg "initialize\(\)" packages/agent-acp/src` - a session, a listing, a delete and a connector's check run `initialize`; the agent's probe runs none.
- `rg "\.usage\b" packages/agent-acp/src` - the row's `usage` reader runs only for an `acp-login` connector that names the row as its `preset`, never for the daemon user's own account.
- `rg "args: \['usage', '--json'\]" packages/agent-acp/src` - the `antigravity` row's verification already runs `agy usage --json`, the same command its usage reader runs.
- `rg "onAccount|noteLoginAccount" packages/agent-acp/src/session` - a session's account reaches the host's root and a connector's view; no agent view keeps it.
- `rg "KeyValue|VIEW_KINDS" /github/ahpw/src/resources/plugins` - ahpw draws `Text` and `KeyValue` as React text, and repeats a component over a `List`; a path the data does not hold draws nothing.
- `rg "PluginViewPanel" /github/ahpw/src/resources/agents` - the agent's page draws the record's `main` view as it is sent.

### What agy sends

Read on this host on 2026-12-08, with `agy` 1.5.25, with `initialize` only, and no session.

`agy acp --process-per-session` answers `initialize` with:

```json
{
  "protocolVersion": 1,
  "agentCapabilities": {
    "loadSession": true,
    "promptCapabilities": { "image": true, "audio": false, "embeddedContext": true },
    "sessionCapabilities": { "resume": {}, "close": {}, "load": {}, "list": {}, "additionalDirectories": {}, "fork": {} },
    "mcpCapabilities": { "http": true },
    "auth": { "logout": {} },
    "_meta": { "antigravity": { "tier": true, "systemPrompt": { "append": true }, "autoReview": true } }
  },
  "agentInfo": { "name": "Antigravity ACP Server", "version": "1.5.25" },
  "authMethods": [
    { "id": "oauth-personal", "name": "Log in with Google", "description": "Log in with your Google account" },
    { "id": "oauth-business", "name": "Log in with Gemini Enterprise", "description": "Log in with your Gemini Enterprise account" },
    { "id": "gemini-api-key", "name": "Gemini API key", "description": "Use an API key with Gemini Developer API" },
    { "id": "agent-platform", "name": "Gemini Enterprise Agent Platform", "description": "Use Gemini Enterprise Agent Platform (formerly Vertex AI) with Application Default Credentials" }
  ]
}
```

It also repeats three keys in snake case (`load_session`, `session_capabilities`, `mcp_capabilities`), which ACP does not name. No method names a `type`, so each is ACP's default, `agent`. The answer holds no account-specific value.

`agy usage --json` still exits 1 with the verification text the [verification plan](../20261208-0015-a-login-refreshes-and-verification-links/plan.md) records. Its answer on success is the shape `antigravitySnapshotsOf` reads: `{ status: "SUCCESS", command: { name: "usage", data: { groups: [{ name, buckets: [{ id, window, remaining_fraction, reset_time }] }] } } }`. Its groups name families such as "Gemini Models", never a model id, so a usage read cannot list models.

### Runtime path

```
check, start, edit, login or install that ends well -> probe
  -> initialize read: row's program + row's args, initialize only, at most 8 s, closed -> kept per program
  -> usage read: one run of the row's usage args, shared with the verification read -> windows kept per program
  -> models read, as before
session on the daemon user's sign-in -> account noted per program
kept facts move -> agent views of records on that program -> setViewData('/', data)
page open -> the last data, no read
```

### Gaps

- The probe never asks the program what it is, so nothing knows its version, capabilities or sign-in methods before a session.
- The row's `usage` is a function an agent cannot show or share, and only a connector runs it.
- The agent's view knows nothing of the daemon user's own account, usage or sign-in state.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Build the view now, after #713 | Softov, 2026-12-08: "Finish this, then the view" | 01, 02, 03 |
| The check that finds the program also runs ACP `initialize` once, with no `session/new`, then closes the process | Softov, 2026-12-08: "This information about the initialization, is good to retrieve at the same time we see if command is executable. we do initialize, retrieve some info to show onto the agent" | 02 |
| The read keeps `agentInfo` (`name`, `title`, `version`), `protocolVersion`, `agentCapabilities` (`loadSession`, prompt, MCP, session and auth capabilities) and `authMethods` (`id`, `name`, `type`, `description`); nothing else, `_meta` included | Softov's brief for this plan, 2026-12-08 | 02 |
| The read runs with the verification read's limits: the row's own command found on the sessions' PATH, the session's environment, at most 8 seconds, nothing it writes logged | Softov's brief for this plan, 2026-12-08: "with the same limits as the `verify` and `models` reads" | 02 |
| The read runs only for a record that runs its row's own command, with the row's own arguments; a record's own `args` or command never runs | Softov's brief for this plan, 2026-12-08: "run only the row's own program, never record text"; (defaulted: the install line's rule) | 02 |
| One read of a program is shared while it runs, so records on the same program checked at once spawn it once | Softov's brief for this plan, 2026-12-08: "should not spawn twice if it can share"; (defaulted: a program's answer does not depend on the record) | 02 |
| The initialize read shares nothing with a session or a connector's check: a session runs its own handshake, and a connector's check runs the program on the connector's profile | (defaulted: the probe spawns the ACP server for nothing else, and another profile may answer another state) | 02 |
| The probe runs the row's usage command once, and that one run serves both the verification and the usage windows when both name the same arguments | Softov's brief for this plan, 2026-12-08: "should not spawn twice if it can share"; the `antigravity` row's `verify` and `usage` both run `agy usage --json` | 01 |
| The row names how usage and models are read in the fields it has: `usage` becomes the declaration `{ args, parse }`, and `models` stays `{ args, levels? }`; a row with neither reads none | Softov's brief for this plan, 2026-12-08: "Reuse the existing fields; add only what is missing, so each row says it in one place" | 01 |
| A row with no `usage` reads no usage; a row with no `models` takes its models from a session, as ACP names them on `session/new`; no value says "none" for models until a row needs it | Softov's brief for this plan, 2026-12-08: "Only antigravity has readers today; leave other rows saying none"; (defaulted: every ACP server may name models on `session/new`, so absent is today's rule) | 01 |
| A usage read is the row's own command run by its absolute path for the agent, at most 8 seconds; a connector's read keeps its 30 seconds and its program by name | (defaulted: the agent's read is the verification's own run; the connector's read is out of scope) | 01 |
| A usage read that exits other than 0, or parses to nothing, keeps the windows read before | (defaulted: [the models plan's rule](../20261208-0015-a-login-refreshes-and-verification-links/plan.md), the host keeps what it had) | 01 |
| An initialize read that fails, times out or answers no `protocolVersion` keeps what was read before | (defaulted: the same rule) | 02 |
| The reads run when the probe runs: at a start, at a check, after a login or an install that ends well, after `verify` finds the account verified, at an edit, and when the program's sign-in state moves; opening the page reads nothing and draws the last data | Softov's brief for this plan, 2026-12-08: "run at a check, after a login or install, and on an edit, never on every page open"; (defaulted: the probe already runs at each of these, and the start's probe is a check, as [#713](../20261208-0321-an-agent-says-its-sign-in-state/plan.md) says) | 01, 02, 03 |
| The facts are kept per program by its absolute path, in memory, as the sign-in state is | (defaulted: the reads run as the daemon user, whose program every such record shares) | 01, 02 |
| The account and plan are the last a session on the daemon user's own sign-in reported for that program: the plan type, and the email masked as a connector's view masks it | (defaulted: no read at a check answers an account; a session's handshake and its opening answer do) | 03 |
| The agent's view keeps Claude's shape: data that names each fact, a `View` built of `List`, `KeyValue`, `Text`, `Progress` and `DateTime`, and the logins list as it is | Softov, 2026-12-08: "as view, and data, like we do for claude"; Softov, 2026-12-06: "View onto the plugin show information about acp account and usage" | 03 |
| The view draws one line per known fact, so a fact nobody has read draws no line: program, version, protocol, sessions, prompts, MCP, sign-out, sign-in, account, plan, usage and models | (defaulted: ahpw draws a `KeyValue` with a label even when its value is empty, and a `List` over no items draws nothing) | 03 |
| Usage reads "Read with `agy usage --json`" or "Not read"; models read "Read with `agy models`" or "From a session"; the command is the row's command name and arguments, never a path or an environment | (defaulted: the row's words, which hold nothing of the host) | 03 |
| Every string the program answers is shown as plain text: control characters removed, at most 200 characters for a name and 500 for a description, at most 16 methods; it goes only in a `KeyValue` or `Text` value, never in a `Link` | Softov's brief for this plan, 2026-12-08: "`authMethods` descriptions and agent names are shown as text, never as markup"; (defaulted: the view's 64 KiB limit) | 02, 03 |
| A terminal method's `args` and `env` are never kept; nothing of the session's environment reaches the data | Softov's brief for this plan, 2026-12-08: "secrets in env never reach the view" | 02 |
| ahpw draws the view as it is sent, so it needs no change | ahpw at `c634fc8`: `PluginViewPanel` draws the record's `main` view, and `List`, `KeyValue`, `Text`, `Progress` and `DateTime` are its kinds | - |

## Proposed architecture

- **Data flow** - the probe runs three reads of the row's own program: initialize, usage and models. The usage run also serves the verification. agent-acp keeps the initialize answer and the usage windows per program. A session on the daemon user's sign-in notes its account per program. The plugin builds each agent's view data from those, the sign-in state and the logins.
- **Event flow** - each move of a program's kept facts calls the listeners of `watchFacts`, a set of its own that never asks the probe again. The plugin hears it, and the sign-in state's moves, and sets each open agent view's data again.
- **State flow** - one map per process, from a program's absolute path to its facts, in memory, beside the sign-in state. A restart knows nothing until the start's probe reads.
- **Layer responsibilities** - the work splits this way:
  - agent-acp `presets.ts`, `types.ts`, `plugin.ts`, `adapter.ts`: the row's `usage` declaration, and the row's arguments on the options.
  - agent-acp `facts.ts`, `initialize.ts`, `agent.ts`, `verification.ts`: the kept facts, the reads and the probe.
  - agent-acp `views.ts`, `logins.ts`, `session/logins.ts`: the view and its data, and the account.
  - docs: the agent-acp README, `PLUGINS.md`, the spec and the release notes.
- **Source-of-truth files** - `packages/agent-acp/src/facts.ts`, which task 01 creates, [`code://packages/agent-acp/src/views.ts`](../../../../packages/agent-acp/src/views.ts), [`code://packages/agent-acp/src/presets.ts`](../../../../packages/agent-acp/src/presets.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-row-declares-its-usage-read](task-01-the-row-declares-its-usage-read.md) | done | - |
| [02 - the-probe-reads-initialize](task-02-the-probe-reads-initialize.md) | done | 01 |
| [03 - the-agent-view-shows-the-program](task-03-the-agent-view-shows-the-program.md) | done | 01, 02 |
| [04 - the-docs-say-it](task-04-the-docs-say-it.md) | done | 01, 02, 03 |

## Risks and tradeoffs

- Each probe of a shipped row now spawns its ACP server once. A start probes every enabled record, so a host with many found programs spawns each once at a start.
- A login that ends well probes twice, a new backend and the served one, as [#712](../20261208-0015-a-login-refreshes-and-verification-links/plan.md) does. Each probe runs the initialize read.
- The kept facts are in memory, so a restart shows none until the start's probe has read.
- A vendor that changes its usage JSON shows no windows, and the sign-in state still says where the account stands.

## Resume state

- **Done so far:** tasks 01 to 04, 2026-12-08. `implemented.md` was written when Softov accepted the plan as built on 2026-12-09.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **Watch out for:** never run a real `agy` in a test; every case runs a scripted fake. `watchFacts` must never fire `probeChanged`, or a read starts a probe that reads again.

## Final verification checklist

- [ ] `pnpm typecheck` passes.
- [ ] `pnpm boundary` passes.
- [ ] `node tools/test-run.mjs packages/<pkg>` passes for `sdk`, `server`, `agent-acp`, `computer` and `bot`.
- [ ] Each security case fails with its rule turned off: the row's own program and arguments, no output logged, markup as text, no environment value.
- [ ] `scripts/lint-prose.mjs` passes on this plan's folder, or each finding is kept on purpose.
