---
title: An install runs in its own terminal, with progress
status: done
depends: [task-01-a-terminal-ends-its-whole-tree.md, task-02-a-host-terminal-belongs-to-who-asked.md]
layer: sdk, agent-acp, server
refs:
  - "[code://packages/sdk/src/agents/channel.ts#L1419-L1470](../../../../packages/sdk/src/agents/channel.ts#L1419-L1470) - `installOne`, which this task changes"
  - "[code://packages/sdk/src/agents/channel.ts#L611-L625](../../../../packages/sdk/src/agents/channel.ts#L611-L625) - `row`, which gains the call running on it"
  - "[code://packages/sdk/src/kinds/operations.ts#L384-L395](../../../../packages/sdk/src/kinds/operations.ts#L384-L395) - `invokeOperation` calls `run` with no client id"
  - "[code://packages/sdk/src/types/agent.ts#L1539-L1551](../../../../packages/sdk/src/types/agent.ts#L1539-L1551) - `AgentInstall` and `AgentInstaller`"
  - "[code://packages/agent-acp/src/agent.ts#L219-L234](../../../../packages/agent-acp/src/agent.ts#L219-L234) - the installer agent-acp answers"
  - "[code://packages/server/src/commands/run.ts#L1229-L1246](../../../../packages/server/src/commands/run.ts#L1229-L1246) - the channel's options"
  - "[code://packages/sdk/src/host/shellcommand.ts#L51](../../../../packages/sdk/src/host/shellcommand.ts#L51) - `removeAnsiEscapeCodes`"
---

## Objective

An install runs its shipped line in a host terminal owned by the caller. The channel sends `root/progress` while it runs and a last frame when it ends. The row says `running` meanwhile, and the answer names the terminal.

## Files

- `UPDATE: packages/sdk/src/types/agent.ts:1539-1551` - `AgentInstaller` gains `env` and `secrets`.
- `UPDATE: packages/sdk/src/agents/channel.ts` - the `terminal` and `progress` options, the run in a terminal, the frames, the row's `operation`, the kept terminal per record, the answer.
- `UPDATE: packages/sdk/src/kinds/operations.ts` - `run` is handed the caller's client id.
- `UPDATE: packages/agent-acp/src/agent.ts:219-234` - the installer answers its environment and its secrets beside `run`.
- `UPDATE: packages/agent-acp/src/install.ts` - the limit and the cut come from the sdk, so the two runs share one value.
- `UPDATE: packages/sdk/src/index.ts` - exports `INSTALL_LIMIT_MS` and `INSTALL_OUTPUT_CHARS`.
- `UPDATE: packages/server/src/commands/run.ts:1229-1246` - the channel's `terminal` and `progress` call the host's.
- `UPDATE: packages/sdk/test/agents-missing-program.test.ts` - the cases below.
- `UPDATE: packages/agent-acp/test/agent-acp-install.test.ts` - the installer's environment and secrets, and the record's own `install` text never answered as its line.

## Steps

1. Add `env?: Readonly<Record<string, string>>` and `secrets?: readonly string[]` to `AgentInstaller`, and answer them from agent-acp.
2. Add `terminal?(asked)` and `progress?(owner, frame)` to `AgentsChannelOptions`, typed as the host's `ownedTerminal` and `progress`.
3. Pass the caller's client id from `invokeOperation` to `run`, and from the fixed command to `installOne`.
4. Make the token `x-ahpd-agents/install/<id>/<uuid>` and send the first frame, "Installing <agent name>", with the `_meta` marks.
5. Open the terminal with the shipped line, the installer's environment, `/bin/sh` or PowerShell, owned by the caller.
6. Read each `terminal/data`, keep the last 16000 characters, and send the latest line, secrets replaced, at most each 500 ms when it changes.
7. End the terminal with `end()` at the limit, and say the limit in the output.
8. Send the last frame with `total` when the terminal exits or the limit ends it.
9. Drop the record's earlier install terminal when a new one opens or the record is removed.
10. Carry `operation: { id: 'install', status: 'running' }` on the row while the id is installing, and refresh the channel at the start and the end.
11. Keep the alert, the second check and the answer of #700, and add `terminal` and `progressToken` to the answer.
12. Run `installer.run()` as before when `terminal` is absent or answers nothing, with the first and the last frame.
13. Wire `terminal` and `progress` to the host in `run.ts`.
14. Write the cases in *Validation*, with a fake line, never a vendor's script.

## Validation

- `packages/sdk/test/agents-missing-program.test.ts` gains these cases, with a fake terminal seam and a real host terminal:
  - a caller without `config:change` is refused the command and the operation, and no terminal opens;
  - the terminal runs the installer's `line` and no other text, and a record whose own `install` text differs runs the shipped line;
  - the frames share one token, start with "Installing <agent name>", carry the terminal's URI, and end with `progress === total` on success and on failure;
  - a credential value written by the line is `<secret>` in each frame, the alert and the answer;
  - the row reads `operation.status: running` while the line runs and carries no `operation` after;
  - a second install while one runs is refused, and the terminal stays readable after the line exits;
  - a line that runs past a short limit is ended, with its child gone, and fails with the `install` alert.
- `packages/agent-acp/test/agent-acp-install.test.ts` gains the installer's `env` and `secrets` cases.
- `node tools/test-run.mjs packages/sdk`, `packages/agent-acp` and `packages/server` pass.

## Resume

Done 2026-12-07. Found on the way:

- The protocol's strict schema reports `_meta` as an undeclared key of `ProgressParams`. The host's debug logs already send `_meta` on `root/progress`, as VS Code's host does, so the frames keep it. A client that reads only declared keys still draws `message`.
- `invokeOperation` handed `run` no client id; `run` now takes it as a fifth argument, so the terminal's claim names the client that asked.
- `INSTALL_LIMIT_MS` and `INSTALL_OUTPUT_CHARS` moved to the sdk, and agent-acp re-exports them.
- A refresh that fails during an install no longer leaves the terminal running unwatched, and a terminal that never says it exited after the limit is waited on 5 s more, then given up.
- The secrets case and the limit case were checked to fail with the rule turned off.
