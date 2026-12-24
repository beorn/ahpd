---
title: A missing command is not ready - implemented
date: 2026-12-09
refs:
  - git://8e7392d7b - the merge of #700
  - "[code://packages/sdk/src/agents/channel.ts](../../../../packages/sdk/src/agents/channel.ts) - the program check, the `program` and `install` alerts, and the `install` operation"
  - "[code://packages/agent-acp/src/install.ts](../../../../packages/agent-acp/src/install.ts) - one run of a shipped install line"
---

An ACP record whose program the host cannot find now reads `unavailable`, with an alert that names the program and the line that installs it. A session on it is refused at once with that sentence. A record that runs its shipped row's own command offers an install operation, which runs the vendor's line once and checks the record again.

## What was built

- [`code://packages/sdk/src/machines/agents.ts#L82-L104`](../../../../packages/sdk/src/machines/agents.ts#L82-L104) - `installLine` picks a shipped row's line for a platform, and `notInstalled` builds the one sentence with its hint.
- [`code://packages/sdk/src/types/agent.ts#L1284-L1306`](../../../../packages/sdk/src/types/agent.ts#L1284-L1306) - `Agent.missingProgram`, `Agent.installHint` and `Agent.installer`, with `AgentInstaller` and its answer.
- [`code://packages/sdk/src/agents/channel.ts#L656-L688`](../../../../packages/sdk/src/agents/channel.ts#L656-L688) - `programOf` raises the `program` alert and `pace` re-checks a missing record every 30 seconds.
- [`code://packages/sdk/src/agents/channel.ts#L1759-L1855`](../../../../packages/sdk/src/agents/channel.ts#L1759-L1855) - `installOne` runs one install per record, outside the command queue, and checks the record again.
- [`code://packages/sdk/src/agents/channel.ts#L2206-L2215`](../../../../packages/sdk/src/agents/channel.ts#L2206-L2215) - the `install` operation, listed with `config:change`, with its fixed command `x-ahpd/agents/install` in the method map.
- [`code://packages/agent-acp/src/agent.ts#L313-L316`](../../../../packages/agent-acp/src/agent.ts#L313-L316) - agent-acp answers `missingProgram` and `installHint` from the record, and refuses `create` with the sentence when no machine is named.
- [`code://packages/agent-acp/src/install.ts#L64-L95`](../../../../packages/agent-acp/src/install.ts#L64-L95) - `runInstall` runs one line with the child environment allowlist, stdin closed, a 10 minute limit and redacted output.
- [`code://packages/agent-acp/src/plugin.ts#L438-L442`](../../../../packages/agent-acp/src/plugin.ts#L438-L442) - the hint is the record's line, then its page, then its shipped row's, and `installLine` is set only when the record runs the row's own command.
- [`code://packages/agent-acp/src/presets.ts#L376-L396`](../../../../packages/agent-acp/src/presets.ts#L376-L396) - a template carries the row's `fromEnv`, and a record signs in only once one of those variables is set.
- `docs/plugins/PLUGINS.md`, `packages/agent-acp/README.md` and `docs/updates/v0_17.md` - the `unavailable` row, the `program` and `install` alerts, the operation and the release notes.

## Verified

- Accepted as built by Softov on 2026-12-09.
- PR #700, merged 2026-12-06; all 18 CI checks passed.
- `packages/sdk/test/agents-missing-program.test.ts`, 19 cases: the row of a missing program, its sentence, the timer, the install offer, its grant, its refusals and the check after it.
- `packages/agent-acp/test/agent-acp-missing-program.test.ts`, 9 cases: the hint order, a record with a `machine` block, and a session refused at once.
- `packages/agent-acp/test/agent-acp-install.test.ts`, 8 cases: the shipped line, the environment allowlist, the limit and the redaction.
- `packages/agent-acp/test/agent-acp-presets.test.ts`, 15 cases: a template's `fromEnv` and the records made from it.

## Departures from the plan

- `installHint` is one string on `AcpOptions`, built from the record's install line, then its page, then the shipped row's, rather than the record's two objects.
- A session is refused at `createSession` with `INVALID_PARAMS`, because the host asks the backend for a session at once.
- The channel serves the fixed command `x-ahpd/agents/install`, as every operation has a command; a caller without `config:change` is refused by the gate as `operation:invoke`.
- The record's own `fromEnv` replaces the row's, and an empty list counts as none.

## Left for later

- none
