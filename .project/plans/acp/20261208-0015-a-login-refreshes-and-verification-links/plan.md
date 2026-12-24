---
title: A login reads the agent again, and a verification shows on its row
domain: acp
status: built
priority: high
created: 2026-12-08
revalidated: 2026-12-08
requires:
  - plans/acp/20261207-1713-an-agent-signs-in-with-a-link/plan.md
changes:
  - specs/agent-backends.md
refs:
  - git://e4c953108 - the commit of ahpd this plan was read at
  - "[code://.project/plans/acp/20261207-1713-an-agent-signs-in-with-a-link/plan.md](../20261207-1713-an-agent-signs-in-with-a-link/plan.md) - the login this plan follows, its link rule and its owner rule"
  - "[code://packages/sdk/src/agents/channel.ts#L1779-L1893](../../../../packages/sdk/src/agents/channel.ts#L1779-L1893) - `loginOne`: a zero exit runs `buildAndProbe` on a new backend, and the served one is never probed again"
  - "[code://packages/sdk/src/agents/channel.ts#L1656-L1736](../../../../packages/sdk/src/agents/channel.ts#L1656-L1736) - `installOne`: the same gap after an install that worked"
  - "[code://packages/sdk/src/agents/channel.ts#L1752-L1765](../../../../packages/sdk/src/agents/channel.ts#L1752-L1765) - `linkIn`, the link rule a verification shares"
  - "[code://packages/sdk/src/agents/channel.ts#L806-L830](../../../../packages/sdk/src/agents/channel.ts#L806-L830) - `opened`: the channel wraps `probeChanged`, which the host subscribes to"
  - "[code://packages/sdk/src/agents/channel.ts#L579-L590](../../../../packages/sdk/src/agents/channel.ts#L579-L590) - `programOf`: an agent asked at each row, its alert raised once per sentence, the pattern for the verification"
  - "[code://packages/sdk/src/agents/channel.ts#L2008-L2056](../../../../packages/sdk/src/agents/channel.ts#L2008-L2056) - `operationsOf`, where `verify` joins `login`"
  - "[code://packages/sdk/src/host.ts#L2054-L2094](../../../../packages/sdk/src/host.ts#L2054-L2094) - `probeAgent`: what reads an agent's models and account before a session, and publishes them on `root/agentsChanged`"
  - "[code://packages/sdk/src/host/catalogue.ts#L1212-L1224](../../../../packages/sdk/src/host/catalogue.ts#L1212-L1224) - `setAgentModels`: a session's handshake, the only reader of an ACP agent's models today"
  - "[code://packages/agent-acp/src/agent.ts#L197-L206](../../../../packages/agent-acp/src/agent.ts#L197-L206) - the ACP `probe` answers no models by design"
  - "[code://packages/agent-acp/src/antigravity.ts#L102-L136](../../../../packages/agent-acp/src/antigravity.ts#L102-L136) - the held `⚠ agent executor error:` chunk, which the verification chunk joins"
  - "[code://packages/agent-acp/src/session/handlers.ts#L416-L477](../../../../packages/agent-acp/src/session/handlers.ts#L416-L477) - where the leading chunk is held and parsed"
  - "[code://packages/agent-acp/src/session/turn.ts#L339-L401](../../../../packages/agent-acp/src/session/turn.ts#L339-L401) - `endTurn`, whose error gains `_meta`"
  - "[code://packages/agent-acp/src/presets.ts#L316-L338](../../../../packages/agent-acp/src/presets.ts#L316-L338) - the `antigravity` row, which names its verification"
  - "[code://packages/agent-acp/src/plugin.ts#L578](../../../../packages/agent-acp/src/plugin.ts#L578) - a row's login reaches a record only when the record runs the row's own command"
  - "[code://packages/server/src/wire.ts#L115-L170](../../../../packages/server/src/wire.ts#L115-L170) - the `--wire` capture's replacer"
  - "[code://packages/server/src/commands/run.ts#L1229-L1248](../../../../packages/server/src/commands/run.ts#L1229-L1248) - the daemon hands the channel its host hooks"
---

## Goal

A login that ends well shows at once. Today the agent's page shows "Models 0" and the old state until a person's session opens the agent. After this plan, a login or an install that ends well has the host read the agent again. The page then shows its models and its state without a session.

Antigravity can sign in and still refuse to work until Google verifies the account. Today a person reads only "⚠ Verification Required" in a chat. After this plan, the agent's row raises an alert with an "Open verification page" action. A turn that hits it ends with a readable error and the link. The client half is ahpw's, as [deferred.md](deferred.md) says.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note. The facts were checked at `e4c953108`.

### Searches performed

- `rg "probeAgent|setAgentModels|held.models" packages/sdk/src` - an agent's models reach the root from its `probe` or from a session's handshake, and nothing else.
- `rg "probe:" packages/agent-acp/src/agent.ts` - the ACP `probe` answers `models: []`, because ACP names models only on `session/new`.
- `rg "agy models|models" packages/agent-acp/src/presets.ts` - no row reads its models out of band; `agy --help` lists a `models` subcommand with no `--json` flag.
- `rg "learnModels|modelOption" packages/agent-acp/src/session/config.ts` - a session lists the values of the server's `model` option, and the older `availableModels` only where a server names no such option.
- `rg "onChange\(\)" packages/sdk/src/agents/channel.ts` - an edit calls the host's `probeChanged` listener; a login or an install calls nothing.
- `rg "interface Alert" packages/sdk/src/types/plugin.ts` - an alert has `level`, `text`, `ref` and `at`, and no action.
- `rg "translate" packages/sdk/src/resources/recordschannel.ts` - a row is shaped by locale only, never by reader.
- `rg "interface ErrorInfo" @microsoft/agent-host-protocol` - a turn's error declares `_meta`.

### What agy sends

Read on this host on 2026-12-08, as softov, with `agy` 1.5.25. Each query value is `...`.

`agy usage --json` exits 1, writes nothing on stdout, and writes this on stderr, with no escape sequence:

```
Error: Eligibility check failed: Your current account is not eligible for Antigravity. Verify your account to continue.

Alternatively, try signing in with another personal Google account.

Please verify your account in your browser to continue:
https://accounts.google.com/v3/signin/continue?plt=...&continue=...&sarp=...&scc=...&flowName=...&authuser=...
```

The link is one line of 319 characters at `accounts.google.com`, path `/v3/signin/continue`. Its `continue` is `https://developers.google.com/gemini-code-assist/auth/auth_success_gemini`.

`agy acp --process-per-session`, then `initialize`, `session/new` and a prompt:

- `initialize` advertises `_meta.antigravity` with `tier`, `systemPrompt.append` and `autoReview`, and `auth.logout`. It names the methods `oauth-personal`, `oauth-business`, `gemini-api-key` and `agent-platform`.
- `session/new` works, and answers 20 `availableModels`, the modes and the `configOptions`.
- The prompt is answered with `available_commands_update`, `usage_update`, one `agent_message_chunk` of text `"\n⚠ Verification Required\n"`, and `{ "stopReason": "end_turn" }`. No JSON-RPC error, no link and no `_meta` arrive.

So the link comes only from `agy usage --json`, and the ACP stream says only that a verification is needed.

`agy models` exits 0. It writes `Fetching available models...` on stderr, and on stdout one line per model, an id and a name split by a tab, with no escape sequence:

```
gemini-4-neon-high	Gemini 4 Neon (High)
gemini-4-neon-xhigh	Gemini 4 Neon (XHigh)
...
gemini-pro-orchestrator-neon	Orchestrator (Neon)
gemini-pro-orchestrator	Orchestrator (Carbon)
...
claude-sonnet-5-5-high	Claude Sonnet 5.5 (High)
```

The 20 lines are `session/new`'s `availableModels`. A session's `model` option has 8 values, the same ids with the level taken off, and its `thought_level` option has `low`, `medium`, `high` and `xhigh`.

### Runtime path

```
login or install exits 0 -> buildAndProbe -> options.probeAgain(id) -> host probeAgent(served agent)
  -> probe answers models and account -> root/agentsChanged -> the client's page

agy turn -> held "⚠ Verification Required" chunk -> end_turn -> row's verification read (agy usage --json)
  -> link at an allowed host -> chat/error { authRequired, message, _meta["x-ahpd.link"] }
  -> verification noted -> probeChanged -> channel refresh -> row alert { ref: verify, operation: verify }
  -> verify (config:change) -> read again -> { link } or { verified: true }
```

### Gaps

- A login or an install that ends well probes a new backend, never the served one. The root keeps its old models and account.
- The ACP `probe` answers no models, so a probe alone still shows "Models 0" for an ACP agent.
- Nothing reads a verification out of a turn; the chunk reaches the chat as text.
- An alert names no action, and a row cannot show one reader a link it hides from another.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Build both now: the refresh after a login and the verification alert | Softov, 2026-12-08: "Build both now" | 01, 02, 03 |
| After a login that ends well the host reads the agent's models and its state again at once, reusing what reads them today; the same after an install that ends well | Softov, 2026-12-08: "After a login that ends well, the host reads the agent's models and its state again at once ... do the same after an install that ends well if it has the same gap" | 01 |
| What reads them today is the host's `probeAgent`; the channel gains `probeAgain(id)`, which the daemon wires to a new `Host.probeAgain`, and calls it after the check a zero exit runs | (defaulted: the one reader of a backend's models and account before a session; the backend `buildAndProbe` makes is not the one the host serves) | 01 |
| The row names how its agent's models are read, as `models: { args, levels? }` beside `usage`, `login` and `verify`, read by a reader in agent-acp as `usage` is; `antigravity` names `agy models`; a row that names none keeps its models from a session | Softov, 2026-12-08: "Models reader: the row names it, your option 1 ... Model the row field as a generic declaration of how the agent's models are read, beside `usage`, `login` and `verify` ... so other rows can name theirs later; a row that names none keeps today's behavior (models from a session)" | 02 |
| The probe runs the models read at a start, after a login or an install, and at an edit, with the verify read's limits: the row's own program on the sessions' PATH, the session's environment, at most 8 seconds, never logged | Softov, 2026-12-08: "The probe after a login or install, and at start, runs it with the same limits as the verify read" | 02 |
| `agy models` exits 0, writes "Fetching available models..." on stderr, and one `<id>\t<name>` line per model on stdout: 20 lines such as `gemini-4-neon-high\tGemini 4 Neon (High)` | the run of 2026-12-08 in *What agy sends* | 02 |
| The reader folds a level the row names out of each id and name, `gemini-4-neon-high` and "Gemini 4 Neon (High)" to `gemini-4-neon` and "Gemini 4 Neon", one model per id in first-seen order; `antigravity` names the levels `low`, `medium`, `high` and `xhigh` | (defaulted: a session lists the 8 values of agy's `model` option, with the level a separate `thought_level` option, and a model chosen before a session must be one the session offers, or `unofferedModel: fail` ends its turn) | 02 |
| A read that exits other than 0, or names no model, answers no models, and the host keeps what it had | (defaulted: the host already ignores an empty probe list) | 02 |
| A verification shows as a `warning` alert on the agent's row, `ref: 'verify'`, with an "Open verification page" action | Softov, 2026-12-08: "the host shows it as an alert on the agent's row, with the verification link as an \"Open verification page\" action" | 03 |
| The answer arrives as one `agent_message_chunk` `"\n⚠ Verification Required\n"` and `end_turn`; the link comes only from `agy usage --json`, on stderr, after "Please verify your account in your browser to continue:" | the run of 2026-12-08 in *What agy sends* | 03 |
| The `antigravity` row names its verification as `{ args: ['usage', '--json'], link: { hosts: ['accounts.google.com'] }, says: 'verify your account' }`; a row with none reads no verification | Softov, 2026-12-08: "The row names the hosts a verification link may be at, as it names the login's (`accounts.google.com`)" | 03 |
| A verification link is the first `https:` URL at a host the row names, with no user name, password or port, in output that holds the row's `says`, case folded; the login's rule is shared, not copied | Softov, 2026-12-08: "never offer a link at any other host or scheme"; (defaulted: `says` keeps a sign-in link at the same host from reading as a verification) | 03 |
| The read runs the row's own program found on the PATH, as `loginer` does, with the session's environment, for at most 10 seconds | (defaulted: the login's rule for the program; a turn waits on it) | 03 |
| The alert carries no link: it names `operation: 'verify'`, and the `verify` operation reads the link again and answers it to a holder of `config:change` alone | Softov's ask, 2026-12-08: a test for "who sees the alert's link"; (defaulted: a row goes to every holder of `agent:list`, the channel cannot shape it per reader, and `config:change` is who may run Log in for the same account) | 03 |
| `verify` answers `{ link, verified: false, row }` while the account waits, `{ verified: true, row }` once the read exits 0, and `{ verified: false, row }` when the output holds no link; a verified answer drops the alert and probes the agent again | (defaulted: a fresh link each time, since its `plt` may expire) | 03 |
| A turn that hits it ends with `chat/error`, `errorType: 'authRequired'`, a message that names the verification page and holds no link, and `_meta["x-ahpd.link"]` set to the link when one was read | Softov, 2026-12-08: "A session's turn that hits it still ends with a readable error, with the same link where the client can show it (decide how, defaulted row)"; (defaulted: `ErrorInfo` declares `_meta`, the login's frames use the same key, and a message is written to logs) | 03 |
| A verification is noted for the program, so every record that runs the same program shows it; a turn that completes, or a read that exits 0, clears it | (defaulted: the login signs in the daemon's user, whose account every such record runs on) | 03 |
| A turn on an `acp-login` connector that hits it fails over as an executor error does today, and reads no verification | (defaulted: a connector's own profile is deferred by [the login plan](../20261207-1713-an-agent-signs-in-with-a-link/deferred.md)) | 03 |
| The probe of an agent whose row names a verification runs the read, so the alert shows after a login, at a start and at an edit | (defaulted: Softov's "its state again at once" for this account) | 03 |
| The link is never in a log line or a problem line; the `--wire` capture replaces the query of every `https:` string under a `link` or `x-ahpd.link` key with `<redacted>` | Softov, 2026-12-08: "no token in logs" | 03 |
| ahpw draws the alert's action, the link in a chat, and the page refresh | Softov, 2026-12-08: "The ahpw part ... is ahpw's; list in `deferred.md` exactly what ahpw needs to read" | - |
| ahpw keeps the sign-in box inline, with no floating dialog | Softov, 2026-12-08: "Keep it inline" | - |

## Proposed architecture

- **Data flow** - after a login or an install that ends well, the channel asks the host to probe the served agent again, and the host publishes what the probe answers. agent-acp reads a verification out of a turn or a probe with the row's reader, keeps it per program, and answers it through `Agent.verifier()`. The channel raises the alert from it and answers the link through `verify`.
- **Event flow** - `root/agentsChanged` after the probe; the agent's `probeChanged` when a verification moves, which the channel's wrapper also turns into a refresh of its rows.
- **State flow** - agent-acp keeps each program's verification sentence in memory; the channel keeps the alert, raised once per sentence. The link is never kept.
- **Layer responsibilities** - the layers split the work this way:
  - sdk: `Host.probeAgain`, the channel's `probeAgain`, the shared link rule, `Agent.verifier`, `Alert.operation`, the `verify` operation and command.
  - agent-acp: the row's verification, the reader, the held chunk, the turn's error and the probe's read.
  - server: the wiring and the capture's replacer.
  - docs: the operation, the alert, the row's verification and the release notes.
- **Source-of-truth files** - [`code://packages/sdk/src/agents/channel.ts`](../../../../packages/sdk/src/agents/channel.ts), [`code://packages/agent-acp/src/antigravity.ts`](../../../../packages/agent-acp/src/antigravity.ts), [`code://packages/agent-acp/src/presets.ts`](../../../../packages/agent-acp/src/presets.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-login-reads-the-agent-again](task-01-a-login-reads-the-agent-again.md) | done | - |
| [02 - an-acp-probe-reads-its-models](task-02-an-acp-probe-reads-its-models.md) | done | 01 |
| [03 - a-verification-shows-on-the-row](task-03-a-verification-shows-on-the-row.md) | done | 01 |
| [04 - the-docs-say-it](task-04-the-docs-say-it.md) | done | 01, 03 |

## Risks and tradeoffs

- An ACP row that names no model reader still shows "Models 0" until a session opens it. Only `antigravity` names one.
- The model list is read from a vendor's text. A vendor that changes it shows no model, and a session still lists them.
- The verification is read from a vendor's text. A vendor that changes it shows no link, and the turn still ends with the error.
- The probe of the `antigravity` row starts `agy usage --json` at each start and each edit, at most 10 seconds each.
- The person in the session sees the link in the turn's error, whatever grants they hold. Softov asked for it; the link only works for whoever can sign in to that Google account.

## Resume state

- **Done so far:** tasks 01 to 04, 2026-12-08. `implemented.md` was written when Softov accepted the plan as built on 2026-12-09.
- **Next action:** none; the plan is `built`. The agent's `initialize` view went on as [an agent shows what initialize says](../20261208-0526-an-agent-shows-what-initialize-says/plan.md), as [deferred.md](deferred.md) named.
- **Open questions:** none.
- **Watch out for:** never run a real `agy` in a test; every case runs a scripted fake that prints agy's shape in *What agy sends*.

## Final verification checklist

- [ ] `pnpm typecheck` passes.
- [ ] `pnpm boundary` passes.
- [ ] `node tools/test-run.mjs packages/<pkg>` passes for `sdk`, `server`, `agent-acp`, `computer` and `bot`.
- [ ] Each security case fails with its rule turned off: the link's host and scheme, who sees the alert's link, and no token in logs.
- [ ] `scripts/lint-prose.mjs` passes on this plan's folder, or each finding is kept on purpose.
