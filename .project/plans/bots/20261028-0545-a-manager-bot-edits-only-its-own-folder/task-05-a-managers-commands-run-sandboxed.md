---
title: A manager's commands run in the sandbox
status: done
depends:
  - task-02-the-host-holds-a-session-to-a-folder.md
layer: "packages/sdk, packages/computer, packages/agent-claude, packages/agent-pi, packages/agent-cofold, packages/agent-acp"
refs:
  - "[code://packages/sdk/src/types/sandbox.ts#L1-L59](../../../../packages/sdk/src/types/sandbox.ts#L1-L59) - the sandbox switch for each chat and its paths"
  - "[code://packages/sdk/src/sandbox.ts#L39-L46](../../../../packages/sdk/src/sandbox.ts#L39-L46) - `resolveFileSystemPaths`, where a chat's paths are resolved"
  - "[code://packages/sdk/src/host/sandbox.ts](../../../../packages/sdk/src/host/sandbox.ts) - a chat's resolved sandbox, its check at each start and the state a client reads"
  - "[code://packages/sdk/src/machines/computers.ts#L274-L310](../../../../packages/sdk/src/machines/computers.ts#L274-L310) - `computersFor`, which answers `sandboxed` inside the runtime while the chat's sandbox is on"
  - "[code://packages/computer/src/sandbox.ts#L217-L245](../../../../packages/computer/src/sandbox.ts#L217-L245) - `sandboxSettingsOf`, the runtime's writable paths"
  - "[code://packages/agent-pi/src/backend.ts#L360-L380](../../../../packages/agent-pi/src/backend.ts#L360-L380) - pi's shell tool and its `spawnHook`"
  - "[code://packages/agent-cofold/src/turnagent.ts#L385-L403](../../../../packages/agent-cofold/src/turnagent.ts#L385-L403) - cofold's tools and its `shell` option"
  - "[code://packages/agent-acp/src/session/handlers.ts](../../../../packages/agent-acp/src/session/handlers.ts) - `createTerminal`, ACP's `terminal/create`"
  - "[code://packages/agent-claude/src/options.ts#L39-L70](../../../../packages/agent-claude/src/options.ts#L39-L70) - the CLI's own sandbox settings"
  - "[code://packages/sdk/src/host/shells.ts#L270-L320](../../../../packages/sdk/src/host/shells.ts#L270-L320) - the host's shell tool, which starts one shell per chat"
---

## Objective

Every chat of a limited session runs its commands in a sandbox where only its folder is writable. This holds on Claude, pi, cofold and ACP. The sandbox starts on, and the talk's owner may turn it off on a chat. Where no sandbox holds a command, the chat runs and shows a warning, and its file edits stay held by task 02.

## Files

- `UPDATE: packages/sdk/src/host/sandbox.ts` - a limited chat's selection starts on, the folder is its one writable path, and the warning where nothing holds its commands.
- `UPDATE: packages/sdk/src/types/agent.ts` - `Agent.commandSandbox`, where an agent's commands are sandboxed, and `Start.writesOnlyIn`.
- `UPDATE: packages/sdk/src/host/spawn.ts` - hand `Start.writesOnlyIn` to each chat.
- `CREATE: packages/sdk/src/machines/sandboxshell.ts` - one sandbox descriptor per chat, and a command passed through it by its environment.
- `UPDATE: packages/sdk/src/host/shells.ts` - the host's shell tool starts its shell inside the chat's sandbox while it is on.
- `UPDATE: packages/computer/src/sandbox.ts` - leave the command's folder out of the writable paths where `addCurrentWorkingDirectory` is false.
- `UPDATE: packages/agent-claude/src/options.ts` - the CLI's own sandbox on for a limited chat, the folder its one writable path, and no command let out.
- `UPDATE: packages/agent-claude/src/claude.ts` - the `sandboxEnabled` picker where the preset's own sandbox is not on.
- `UPDATE: packages/agent-claude/src/session.ts` - the picker's value over the preset's sandbox, read again at each send.
- `UPDATE: docs/sdk/AHP.md` - where the Claude backend offers the sandbox picker.
- `UPDATE: packages/agent-pi/src/backend.ts` - the `spawnHook` sends each command through the prepared sandbox.
- `UPDATE: packages/agent-cofold/src/turnagent.ts` - the `shell` tool's commands run through the prepared sandbox.
- `UPDATE: packages/agent-acp/src/session/handlers.ts` - `terminal/create` starts through `Start.computers.sandboxed`.
- `CREATE: packages/sdk/test/session-folder-sandbox.test.ts` - the host's cases of a limited chat's sandbox.
- `CREATE: packages/agent-pi/test/agent-pi-folder-sandbox.test.ts` - a pi command that writes out of the folder is refused.
- `CREATE: packages/agent-cofold/test/agent-cofold-folder-sandbox.test.ts` - the same for cofold.
- `CREATE: packages/agent-acp/test/agent-acp-folder-sandbox.test.ts` - the same for an ACP terminal.
- `UPDATE: packages/agent-claude/test/agent-claude-folder-limit.test.ts` - the CLI's sandbox settings of a limited chat.

## Steps

1. Answer a limited chat's selection as `on` unless the chat or its session says `off`.
2. Make the folder the one writable path of a limited chat, with `addCurrentWorkingDirectory` false.
3. Keep the root's read-only and denied paths.
4. Answer a limited chat's sandbox as off where the host has no runtime, and publish the warning in `vscode.sandboxState`.
5. Publish the warning for an ACP chat too, since its own commands are not reached.
6. Leave the command's folder out of the runtime's writable paths where `addCurrentWorkingDirectory` is false.
7. Turn Claude's own sandbox on for a limited chat, with the folder writable and `allowUnsandboxedCommands` false.
8. Prepare one sandbox descriptor per pi chat, and send each command through it from the `spawnHook`.
9. Run cofold's `shell_exec` through the same descriptor, by its `shell` option.
10. Start ACP's `terminal/create` through `Start.computers.sandboxed` while the chat's sandbox is on.
11. Start the host's shell tool inside the chat's sandbox while it is on.
12. Declare `sandboxEnabled` on pi, cofold and ACP, so the owner may turn it off.
13. Declare `sandboxEnabled` on Claude where the preset's own sandbox is not on, and let its value set the CLI's sandbox.

## Validation

- `packages/sdk/test/session-folder-sandbox.test.ts`: a limited chat starts on, with the folder as its one writable path.
- Cases: the owner turns one chat off, and another session keeps its own setting.
- Cases: a host with no runtime answers the sandbox off and shows the warning, and still refuses an edit outside.
- `agent-pi-folder-sandbox.test.ts`, `agent-cofold-folder-sandbox.test.ts` and `agent-acp-folder-sandbox.test.ts`: `touch ../x` fails, and `touch ./x` works.
- The runtime cases skip where the host cannot run the runtime, and say why.
- `node tools/test-run.mjs` passes for each package the task changes.

## Resume

Started on 2026-12-05.

- A limited chat's sandbox is on unless its selection says `off`, its folder the one writable path, with `addCurrentWorkingDirectory` false.
- `Agent.commandSandbox` says where an agent's commands are sandboxed: `host` for pi and cofold, `own` for Claude, `hostTerminals` for ACP.
- Where no runtime holds a limited chat's commands, its sandbox is applied off. The warning goes in `vscode.sandboxState`, which a client reads on the session.
- An ACP chat is warned that its own commands are not reached, even with the runtime there.
- pi's `spawnHook` is synchronous and the port is async, so `prepareSandboxShell` asks the port once per turn.
  Each command then reaches the sandbox through two environment variables. cofold uses the same descriptor as its `shell`.
- A command whose chat sandbox is on and not ready fails, rather than running outside.
- The host's shell tool starts its shell inside the chat's sandbox, and a sandboxed chat takes no shell started outside one.
- Claude's own sandbox is on for every limited chat, with the folder writable and `allowUnsandboxedCommands` false.
- Done on 2026-12-06, after Softov's answer on the picker.
- Claude offers `sandboxEnabled` where its preset's sandbox is not on. The session's `on` or `off` sets the CLI's sandbox, and `default` keeps the preset's, save in a manager's chat, which starts on.
- A preset with `sandbox: "on"` offers no picker. A manager's chat on it is held to the folder too.
- A picker change reaches the next CLI: the values are read again at each send, a preset's session included.
- A stored `on` now wins over a preset's `off`. `agent-claude-declarations.test.ts` says so in place of the old case.
- The runtime cases need ripgrep, bubblewrap and socat. They skip with the reason where the runtime cannot run, and ran here with a copy of ripgrep on `PATH`.
- The runtime makes its sockets in its folder, and a socket path holds 108 bytes, so the tests use a short folder under `/tmp`.
- Found with task 06: a declared picker made the host drop a stored `true` or `false`.
  A stored `true` would then run unsandboxed after the upgrade.
  The host's `storedConfig` now reads `true` as `on` and `false` as `off` before the schema check, for every agent, as the review of 2026-12-06 asked.
