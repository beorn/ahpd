---
title: An install shows its progress and its terminal - implemented
date: 2026-12-11
refs:
  - git://01c07bf10 - the merge of #706
  - "[code://packages/sdk/src/agents/channel.ts](../../../../packages/sdk/src/agents/channel.ts) - the install in a terminal, its frames and the row's `operation`"
  - "[code://packages/sdk/src/host/terminals.ts](../../../../packages/sdk/src/host/terminals.ts) - `ownedTerminal` and the owner rule"
---

An ACP agent's install now runs in a host terminal that belongs to the person who pressed Install. While it runs, `root/progress` frames carry the latest output line under "Installing <agent name>". The agent's row says the install is running. A last frame closes the notification on success and on failure alike. The terminal stays after the line ends, so a failure can be read. Only its owner and a holder of `*:*` may list, read, type into or dispose it.

## What was built

- [`code://packages/sdk/src/types/terminals.ts#L214`](../../../../packages/sdk/src/types/terminals.ts#L214) and [`#L291`](../../../../packages/sdk/src/types/terminals.ts#L291) - `Terminal.end()` and `Pty.pid`.
- [`code://packages/sdk/src/machines/terminals.ts#L1035-L1058`](../../../../packages/sdk/src/machines/terminals.ts#L1035-L1058) - `end` kills the pty's process group by its pid, or ends the tree with `taskkill /T /F` on Windows, or runs `close`'s group kill on pipes.
- [`code://packages/server/src/pty.ts#L123-L124`](../../../../packages/server/src/pty.ts#L123-L124) - the pseudoterminal says its pid.
- [`code://packages/sdk/src/host/terminals.ts#L829-L895`](../../../../packages/sdk/src/host/terminals.ts#L829-L895) - `ownedTerminal`, `mayTerminal`, `terminalsFor`, `forgetTerminalOwner` and `progressTo`.
- [`code://packages/sdk/src/host/admission.ts#L427-L438`](../../../../packages/sdk/src/host/admission.ts#L427-L438) - `ownerOfTerminal` refuses a command on another person's terminal with `@gate/terminal-others`.
- [`code://packages/sdk/src/host/actions.ts#L206-L215`](../../../../packages/sdk/src/host/actions.ts#L206-L215) - a dispatch on another person's terminal is refused.
- [`code://packages/sdk/src/host/root.ts#L920`](../../../../packages/sdk/src/host/root.ts#L920), [`code://packages/sdk/src/host.ts#L871`](../../../../packages/sdk/src/host.ts#L871) and [`code://packages/sdk/src/host/tooling.ts#L3081`](../../../../packages/sdk/src/host/tooling.ts#L3081) - the root snapshot, `root/terminalsChanged` and `ahp_terminals` list only the terminals the reader may see.
- [`code://packages/sdk/src/agents/channel.ts#L1700-L1761`](../../../../packages/sdk/src/agents/channel.ts#L1700-L1761) - `runInTerminal`: the frames at most each 500 ms, the limit that ends the tree, the secrets replaced and the output cut.
- [`code://packages/sdk/src/agents/channel.ts#L1779-L1860`](../../../../packages/sdk/src/agents/channel.ts#L1779-L1860) - `installOne`: one install per record, the kept terminal, the alert and the answer with `terminal` and `progressToken`.
- [`code://packages/sdk/src/agents/channel.ts#L843`](../../../../packages/sdk/src/agents/channel.ts#L843) - the row carries `operation: { id: 'install', status: 'running' }`.
- [`code://packages/agent-acp/src/agent.ts#L325-L337`](../../../../packages/agent-acp/src/agent.ts#L325-L337) - the installer answers its environment and its secrets beside `run`.
- [`code://packages/server/src/commands/run.ts#L1247-L1248`](../../../../packages/server/src/commands/run.ts#L1247-L1248) - the daemon hands the channel the host's `ownedTerminal` and `progress`.
- `docs/plugins/PLUGINS.md`, `packages/agent-acp/README.md`, `.project/specs/agent-backends.md` and `docs/updates/v0_17.md` - the terminal, its owner rule, the frames, the row's `operation` and the answer.

## Verified

- Accepted as built by Softov on 2026-12-11.
- PR #706, merged 2026-12-07; all 18 CI checks passed.
- `packages/server/test/terminal-end.test.ts`, 2 cases: `end` takes the shell and a background child with it, on pipes and under a real pseudoterminal.
- `packages/server/test/server-pty.test.ts`, 18 cases, with the pseudoterminal's pid.
- `packages/sdk/test/host-terminal-owner.test.ts`, 7 cases: the owner rule on a command, a dispatch, the root list, the projection and `ahp_terminals`. Each case fails with the rule turned off.
- `packages/sdk/test/agents-missing-program.test.ts`, 19 cases: the install in a terminal, its frames, the row's `operation`, the limit and the answer.
- `packages/agent-acp/test/agent-acp-install.test.ts`, 8 cases: the installer's environment and secrets.

## Departures from the plan

- The owner is kept as `user:<id>` or `plugin:<name>`, so a plugin and a person of one name are two owners. A session with no recorded owner sees no owned terminal in `ahp_terminals`.
- `invokeOperation` handed `run` no client id, so `run` takes it as a fifth argument.
- `INSTALL_LIMIT_MS` and `INSTALL_OUTPUT_CHARS` moved to the sdk, and agent-acp re-exports them.
- The frames keep `_meta`, as the host's debug logs and VS Code's host already send it. The protocol's strict schema reports it as undeclared on `ProgressParams`.
- The `terminal-end` cases live in `packages/server`, because a real pseudoterminal needs the daemon's `node-pty` loader.

## Left for later

- A login into an `acp-login` connector's own profile, and ahpw's running Install on the agent's row; see [deferred.md](deferred.md).
