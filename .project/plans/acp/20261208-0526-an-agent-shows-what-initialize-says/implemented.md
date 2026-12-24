---
title: An agent shows what initialize says - implemented
date: 2026-12-09
refs:
  - git://c622e3700 - the merge of #714
  - "[code://packages/agent-acp/src/initialize.ts](../../../../packages/agent-acp/src/initialize.ts) - the initialize read and what it keeps"
  - "[code://packages/agent-acp/src/views.ts](../../../../packages/agent-acp/src/views.ts) - the lines, methods and windows an agent's view draws"
---

An ACP agent's page now says what its program is: its name, version, protocol, capabilities and sign-in methods, beside its sign-in state, its account and plan, its usage windows and how its row reads usage and models. The probe spawns the row's own program for `initialize` and for its usage command, the one usage run shared with the verification, and keeps each answer per program. Opening the page reads nothing and draws the last data.

## What was built

- [`code://packages/agent-acp/src/initialize.ts#L206`](../../../../packages/agent-acp/src/initialize.ts#L206) - `readInitialize` spawns the row's program once with the row's arguments, asks `initialize` alone, closes the process, and answers what it kept or why it missed.
- [`code://packages/agent-acp/src/initialize.ts#L106`](../../../../packages/agent-acp/src/initialize.ts#L106) - `aboutOf` keeps `protocolVersion`, `agentInfo`, the capabilities and at most sixteen `authMethods`, and nothing else.
- [`code://packages/agent-acp/src/initialize.ts#L95`](../../../../packages/agent-acp/src/initialize.ts#L95) - `plainText` removes control and format characters, folds white space, and cuts names to 200 characters and descriptions to 500.
- [`code://packages/agent-acp/src/facts.ts#L21-L78`](../../../../packages/agent-acp/src/facts.ts#L21-L78) - `ProgramFacts`, the map from a program's absolute path to its facts, `watchFacts`, `factsOf`, and the notes for usage, the initialize answer and the account.
- [`code://packages/agent-acp/src/facts.ts#L82-L125`](../../../../packages/agent-acp/src/facts.ts#L82-L125) - `usageIn`, `readUsage`, `readAndKeepUsage` and `readAndKeepAbout`, which keep an answer and leave the facts read before on a miss.
- [`code://packages/agent-acp/src/verification.ts#L96-L158`](../../../../packages/agent-acp/src/verification.ts#L96-L158) - `RowRun`, `RowRuns`, `runRead` and `runsOf`, so one argument list runs once and the verification and the usage read share it.
- [`code://packages/agent-acp/src/types.ts#L101`](../../../../packages/agent-acp/src/types.ts#L101) - `AcpUsageShape`, the row's `usage` as `{ args, parse }`.
- [`code://packages/agent-acp/src/types.ts#L442-L455`](../../../../packages/agent-acp/src/types.ts#L442-L455) - `AcpOptions.usage` and `AcpOptions.rowArgs`.
- [`code://packages/agent-acp/src/presets.ts#L410`](../../../../packages/agent-acp/src/presets.ts#L410) - the `antigravity` row names `usage: { args: ['usage', '--json'], parse: antigravityUsageIn }`.
- [`code://packages/agent-acp/src/antigravity.ts#L192`](../../../../packages/agent-acp/src/antigravity.ts#L192) - `antigravityUsageIn` parses agy's JSON and never throws.
- [`code://packages/agent-acp/src/adapter.ts#L30`](../../../../packages/agent-acp/src/adapter.ts#L30) - `CONNECTOR_USAGE_READ_MS`, the connector's 30 seconds.
- [`code://packages/agent-acp/src/adapter.ts#L105-L114`](../../../../packages/agent-acp/src/adapter.ts#L105-L114) - `measure` runs the row's declaration with the connector's environment, or the adapter's own reader.
- [`code://packages/agent-acp/src/plugin.ts#L544-L592`](../../../../packages/agent-acp/src/plugin.ts#L544-L592) - a record carries the row's `usage` and its `rowArgs` only when it runs the row's own command.
- [`code://packages/agent-acp/src/plugin.ts#L655-L672`](../../../../packages/agent-acp/src/plugin.ts#L655-L672) - `programInputOf` answers the kept facts, the sign-in state and the row's read commands, and nothing for a record on its own command.
- [`code://packages/agent-acp/src/agent.ts#L224-L262`](../../../../packages/agent-acp/src/agent.ts#L224-L262) - the probe runs the verification, usage, models and initialize reads together, each row command once.
- [`code://packages/agent-acp/src/views.ts#L234-L291`](../../../../packages/agent-acp/src/views.ts#L234-L291) - `programDataOf` writes one line per known fact and keeps the structured `program` facts, and `agentDataOf` adds the logins.
- [`code://packages/agent-acp/src/views.ts#L329`](../../../../packages/agent-acp/src/views.ts#L329) - `AGENT_VIEW` draws the lines, the sign-in methods, the usage windows and then the logins list.
- [`code://packages/agent-acp/src/logins.ts#L356-L415`](../../../../packages/agent-acp/src/logins.ts#L356-L415) - `OpenLogins.programOf`, `watchPrograms`, `agentOpened` and `programsMoved`, which set each open agent view's data again.
- [`code://packages/agent-acp/src/session/logins.ts#L190-L199`](../../../../packages/agent-acp/src/session/logins.ts#L190-L199) - a session on the daemon user's own sign-in notes its account and plan, and a connector's session does not.
- [`code://packages/agent-acp/src/plugin.ts#L714-L721`](../../../../packages/agent-acp/src/plugin.ts#L714-L721) - `watchFacts` and `watchSignIn` refresh the open agent views, and the view capability is titled "Agent".
- `packages/agent-acp/README.md`, `docs/plugins/PLUGINS.md`, `.project/specs/agent-backends.md` and `docs/updates/v0_17.md` - the read, its limits, the `usage` declaration and the view.

## Verified

- Accepted as built by Softov on 2026-12-09.
- PR #714, merged 2026-12-08; all 18 CI checks passed.
- `packages/agent-acp/test/agent-acp-usage-read.test.ts`, 9 cases: one `usage --json` run serves both reads, the old windows stay on a verification and on output that is not agy's JSON, each command runs once, a row with no reader reads none, a connector's own environment, nothing the program wrote reaches the log, and the `antigravity` row's declaration.
- `packages/agent-acp/test/agent-acp-initialize-read.test.ts`, 16 cases at main: one spawn with the row's arguments and no process left, agy's answer with no `_meta`, the row's arguments over a record's own, a record on its own command reads nothing, one spawn for two probes, the limit and the old answer, a terminal method's arguments and environment left out, markup as text cut to its limit, and nothing the server wrote in the log. #718 added the miss line, the two-at-a-time queue and the slow start to this file.
- `packages/agent-acp/test/agent-acp-agent-view.test.ts`, 11 cases: the program's lines, methods and windows, the row's words before any read, a row with no reader, a record on its own command, the data set again when a read or the sign-in moves and not at a page open, markup as text, no environment value, the kinds ahpw draws within the view limits, and the account and masked email.
- `packages/agent-acp/test/agent-acp-antigravity-logins.test.ts`, 3 cases: one reads the `antigravity` row's `usage` as a declaration, and its parse of a non-JSON answer.
- The first suite run failed 9 cases in `agent-acp-ports` and `agent-acp-owed` until `tools/ahp.strict.schema.json` was generated; both pass after `node tools/schema.mjs`.

## Departures from the plan

- `runRead`, `runsOf` and `accountIn` live in `verification.ts`, so the verification and the usage read take the same run.
- `readUsage`, `usageIn`, `readAndKeepUsage` and `readAndKeepAbout` live in `facts.ts` beside the store, since the probe and the connector's adapter both call them.
- The connector's read keeps 30 seconds and runs the program by name with the connector's environment; `readAntigravityUsage` and `ANTIGRAVITY_USAGE_READ_MS` went away, and a connector case was added to the usage-read file.
- `plainText` removes every `Cc`, `Cf`, `Zl` and `Zp` character, bidi overrides among them, and folds runs of white space to one space.
- A capability counts as advertised when its key holds anything but `null` or `false`, as ACP's `{}` flags say it, and `mcpCapabilities` is read as `http` and `sse` only.
- `aboutOf` drops a method with no `id` or no `name`.
- The initialize read was cut at 8 seconds as the plan asked; #718 raised it to 20 seconds, ran at most two at a time, and wrote one miss line, because a cold Kilo answered after 8 seconds.
- `OpenLogins` asks `watchPrograms` once, when its first agent view opens, since a plugin load has no hook to stop a watch; a load that opens no view adds no listener.
- `programInputOf` answers nothing for a record whose `rowArgs` is absent, so a record on its own command shows no line of a row.
- The account is noted only on this host, and only for a record that runs its row's own command; `maskedEmail` keeps one character of a local part of three or fewer, so `ana@example.test` shows as `a****@example.test`.
- The view's lines read "Sessions", "Prompts", "MCP servers" and "Sign-out", then "Sign-in", "Account", "Plan", "Usage" and "Models"; a Stats line and its title joined the view in #717, after this plan.
- The usage read's row-own-command case and the view's connector-account case were each checked to fail with their rule turned off.

## Left for later

- A `models` value that says a row's agent names no models, the facts kept across a restart, and a connector's own profile on the agent's view wait; see [deferred.md](deferred.md).
- ahpw needs no change: it draws the record's `main` view as sent; [deferred.md](deferred.md) says so.
