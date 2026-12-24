---
title: An ACP agent offers its installer
status: done
depends: [task-01-a-missing-program-is-unavailable.md]
layer: "sdk, agent-acp"
refs:
  - "[code://packages/sdk/src/agents/channel.ts#L1352-L1386](../../../../packages/sdk/src/agents/channel.ts#L1352-L1386) - the operations, `offers` and `run`"
  - "[code://packages/sdk/src/kinds/operations.ts#L354-L400](../../../../packages/sdk/src/kinds/operations.ts#L354-L400) - the grant check and the `offers` check before a run"
  - "[code://packages/sdk/src/machines/agents.ts#L75-L83](../../../../packages/sdk/src/machines/agents.ts#L75-L83) - `installLine` over `knownAgents`"
  - "[code://packages/agent-acp/src/logins.ts#L120](../../../../packages/agent-acp/src/logins.ts#L120) - `redactSecret`"
---

## Objective

An ACP record whose program is missing and whose command is its shipped row's offers `install`.
The operation runs the shipped line for this platform once, for a caller with `config:change`, then checks the record again.

## Files

- `UPDATE: packages/sdk/src/types/agent.ts` - add `installer?()`, the shipped line and a `run` that runs it once.
- `UPDATE: packages/sdk/src/agents/channel.ts` - list `install` with `config:change`, offer it on a missing record with an installer, run it outside the queue, and check again.
- `UPDATE: packages/sdk/src/types/index.ts` - export `AgentInstall` and `AgentInstaller`.
- `UPDATE: packages/sdk/src/i18n/pt.json` - the `install` operation's words in Portuguese.
- `UPDATE: packages/sdk/src/i18n/es.json` - the `install` operation's words in Spanish.
- `UPDATE: packages/sdk/test/agents-channel.test.ts` - the listed operations now hold `install`.
- `UPDATE: packages/agent-acp/src/types.ts` - add `installLine`, the shipped line this host may run, to `AcpOptions`.
- `UPDATE: packages/agent-acp/src/session/opening.ts` - add `installLine` to the keys a fresh read puts on a session's options.
- `UPDATE: packages/agent-acp/src/plugin.ts` - set `installLine` from `knownAgents` only when the record's command is its shipped row's.
- `CREATE: packages/agent-acp/src/install.ts` - run one line in the system shell with the allowlist, stdin closed, a limit and redacted output.
- `UPDATE: packages/agent-acp/src/agent.ts` - answer `installer` from `installLine` while the program is missing.
- `UPDATE: packages/sdk/test/agents-missing-program.test.ts` - the operation's offer, its grant, its refusals and the check after it.
- `CREATE: packages/agent-acp/test/agent-acp-install.test.ts` - the line chosen, the environment, the limit and the redaction.

## Steps

1. Add `installer?(): AgentInstaller | undefined` to `Agent`, with `line` and `run()` answering `{ ok, exitCode, output }`.
2. Add `install` to `operationsOf` with `grant: config:change` and a confirmation that names a script from the internet.
3. Offer `install` on a row whose mode is on, whose program is missing, and whose agent has an installer.
4. Refuse a second install of an id while one runs.
5. Run the installer outside `inTurn`, raise or drop an `install` alert, ask `programOf` again, and refresh.
6. Answer `{ ok, exitCode, output, row }`.
7. In `plugin.ts`, take the row's id from the record's id or its `base`.
8. Set `installLine` from `installLine(knownAgents[id], process.platform)` only when the command equals the row's.
9. In `install.ts`, spawn `/bin/sh -c <line>`, or `powershell -NoProfile -NonInteractive -Command <line>` on Windows.
10. Give the spawn the host's `childEnv`, else `childEnvironment(process.env)`, and stdin closed.
11. End the process tree at 10 min and answer `ok: false` with the time in the output.
12. Keep the last 8000 characters, and replace each credential value of the environment and the record's `env`.

## Validation

- `packages/sdk/test/agents-missing-program.test.ts` holds these cases:
  - The list names `install` with the grant `config:change`.
  - The host refuses a caller without that grant with `refusalReason`.
  - A record with no installer, or with its program found, does not offer it.
  - A run checks the record again and answers its row.
  - The host refuses a second run of one id while one runs.
- `packages/agent-acp/test/agent-acp-install.test.ts` holds these cases:
  - The line is the shipped one, never the record's `install`.
  - A custom command and a changed command offer no installer.
  - The run gets the allowlist, and no variable outside it.
  - A run past its limit ends.
  - The output carries no credential value.
- `node tools/test-run.mjs <file>` for each file.

## Resume

Done 2026-12-06.
The channel also serves the fixed command `x-ahpd/agents/install`, with the grant `config:change`, as every other operation has one.
A caller without `config:change` is refused by the gate before the operation runs, so the refusal names `operation:invoke`, as for every operation today.
The run's output keeps the last 8000 characters after the secrets are replaced.

