---
title: An agent manages computers through host tools
domain: plugin
status: built
priority: medium
created: 2026-12-03
revalidated: 2026-12-03
refs:
  - git://4f4317bea - the last commit that holds the brief `an-agent-manages-computers-through-host-tools`
  - "[code://packages/computer/src/provider.ts#L555-L610](../../../../packages/computer/src/provider.ts#L555-L610) - `computerMethods`: the five `x-ahpd/computers/*` methods and the grants they ask"
  - "[code://packages/computer/src/provider.ts#L92-L115](../../../../packages/computer/src/provider.ts#L92-L115) - `ComputerProvider`: `create`, `setState` and `destroy`, which the new tools call"
  - "[code://packages/computer/src/tools.ts#L54-L77](../../../../packages/computer/src/tools.ts#L54-L77) - `computerTools`, `usable` and `find`: who may use which machine"
  - "[code://packages/computer/src/tools.ts#L79-L190](../../../../packages/computer/src/tools.ts#L79-L190) - the three tools, each with `advancedPermission: true`"
  - "[code://packages/computer/src/plugin.ts#L2516-L2528](../../../../packages/computer/src/plugin.ts#L2516-L2528) - where the plugin registers the three tools"
  - "[code://packages/computer/src/plugin.ts#L1498](../../../../packages/computer/src/plugin.ts#L1498) - `occupants`: the sessions inside each machine"
  - "[code://packages/sdk/src/tools/session.ts#L795-L825](../../../../packages/sdk/src/tools/session.ts#L795-L825) - `list_sessions`, a sessionless host tool with a `grant`: the pattern for a tool `/mcp` serves"
  - "[code://packages/sdk/src/host/tooling.ts#L540-L560](../../../../packages/sdk/src/host/tooling.ts#L540-L560) - `permitted` and `ctx.advancedTools`, which go"
  - "[code://packages/sdk/src/host/actions.ts#L585-L600](../../../../packages/sdk/src/host/actions.ts#L585-L600) - the live `advancedTools` push, which goes"
  - "[code://packages/server/src/commands/run.ts#L1565-L1575](../../../../packages/server/src/commands/run.ts#L1565-L1575) - where the daemon hands `advancedTools` to the host"
  - "[code://packages/server/src/commands/options.ts#L781-L785](../../../../packages/server/src/commands/options.ts#L781-L785) - the `advancedTools` key and the `--advanced-tools` flag"
  - "[code://packages/sdk/test/users-read-census.test.ts](../../../../packages/sdk/test/users-read-census.test.ts) - classifies every read of `options.users`"
  - https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/devContainerAgentHostService.ts - VS Code's dev container host, which a client drives and no agent tool reaches
---

## Goal

An agent makes, lists, uses and removes computers on a host through host tools, as a person does through a client.
The reviewer that builds and checks plans works through the host's MCP tools, so each tool is sessionless and `/mcp` serves it to a caller with no session.
The computer plugin turns its tools on with its own option `tools`, off by default.
The daemon key `advancedTools` and the mark `HostTool.advancedPermission` go, with an alias for one release.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg -n "advancedTools|advancedPermission|advanced-tools" packages docs` - the daemon reads `advancedTools` in `options.ts`, `config.ts`, `rootconfig.ts` and `run.ts`; the host reads it in `tooling.ts`, `actions.ts`, `context.ts` and `types/host.ts`; only `packages/computer/src/tools.ts` sets `advancedPermission`. Docs name it in `COMPUTERS.md`, `PLUGINS.md`, `TOOLS.md`, `HOST.md` and the SDK README.
- `rg -n "options\.tools" packages/computer/src` - nothing. `docs/plugins/COMPUTERS.md` says a plugin option `tools: false` removes the three tools, and the plugin reads no such option.

### Runtime path

```
a caller with no session -> /mcp -> sessionlessTools -> a computer tool -> ComputerRuntime or ComputerProvider -> the machine
```

### Gaps

- No tool lists a host's computers or reads one's state or sessions.
- No tool makes, starts, stops or removes a computer for a caller with no session.
- `Not found: a plugin option that turns the computer tools on - searched "options.tools" in packages/computer/src.`

## Answers

| What | Source | Task |
| --- | --- | --- |
| The plugin has host tools that list a host's computers and read one's state and sessions | "you can create computer onto this host if you have tools. If no tools, you could notate the brief to have tools to manage computers." (2026-12-03) | 02 |
| The plugin has host tools that make one from a manifest, start, stop and remove one, and run a command in one | The brief's *The change*, answered by Softov on 2026-12-03 | 03 |
| Make, start and stop ask `computer:put`; remove asks `computer:delete`; list and read ask `computer:get` | The brief's *The change*, "on Softov's answer of 2026-12-03" | 02, 03 |
| A person reaches their own computers, their team's and the host's, as `usable` decides | The brief's *The change*, answered by Softov on 2026-12-03 | 02, 03 |
| Every new tool is sessionless, so `/mcp` serves it to a caller with no session | The brief's *The change*, answered by Softov on 2026-12-03 | 02, 03 |
| The plugin option `tools` turns the computer tools on, off by default, and no other plugin's tool rides on it | "Computer plugin option" (Softov, 2026-12-03) | 01 |
| The option replaces the daemon key `advancedTools`, the flag `--advanced-tools` and the mark `HostTool.advancedPermission` | The brief's *The change*, answered by Softov on 2026-12-03 | 01 |
| Every computer tool is behind the option, the reading ones too | "All behind the option" (Softov, 2026-12-03) | 01 |
| In 0.17 `advancedTools: true` still turns the computer tools on, the start says to move to the plugin option, and 0.18 drops it | "Alias for one release" (Softov, 2026-12-03) | 01 |
| No tool reads a machine's own log | "Not now" (Softov, 2026-12-03): the runtime keeps none | 02 |
| The alias is read once at start: the daemon adds `tools: true` to the computer plugin's options when the entry sets no `tools`, and `advancedTools` is no longer a live key | (defaulted: the host mark is gone, so the daemon alone can carry the old key; a live push of it has nothing left to switch) | 01 |
| The three tools that exist keep their names, their `computer:write` grant and their session-only reach, and move behind the option | The brief: "adds tools beside the three and does not change them" | 01 |
| `run_in_computer` becomes sessionless and asks `computer:put`, as the grant of the other tools that change a machine | (defaulted: the brief names no grant for running a command, and a method that starts a machine asks `computer:put`) | 03 |
| No tool restarts a computer | (defaulted: the brief names make, start, stop, remove and run) | 03 |
| A computer's sessions are the sessions inside it, from the plugin's `occupants` | (defaulted: `occupants` is the one record of which session is in which machine) | 02 |

## Proposed architecture

- **Data flow** - A tool call reaches `computerTools`, which reads `ComputerRuntime` for a listing or a state, and calls `ComputerProvider.create`, `setState` and `destroy` for a change, then refreshes the catalogue.
- **Event flow** - A change refreshes the `computer:` catalogue, as `computerMethods` does, so a client sees it.
- **State flow** - No new state. The option `tools` is read once when the plugin loads.
- **Layer responsibilities** - `packages/computer`: the tools, the option and its schema. `packages/sdk`: drops `advancedPermission` and `advancedTools`. `packages/server`: keeps `advancedTools` as an alias that sets the plugin's option.
- **Source-of-truth files** - [`code://packages/computer/src/tools.ts`](../../../../packages/computer/src/tools.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The option tools and the advancedTools alias](task-01-the-option-tools.md) | done | - |
| [02 - Two read tools](task-02-the-read-tools.md) | done | 01 |
| [03 - The tools that change and run](task-03-the-tools-that-change.md) | done | 02 |

## Risks and tradeoffs

- Removing `HostTool.advancedPermission` breaks a plugin outside this repository that sets it - the mark is a public SDK field, and only the computer plugin sets it here. The release notes say so.
- The daemon's `advancedTools` is no longer live - a root config push of it now asks for a restart.
- `run_in_computer` changes its grant from `computer:write` to `computer:put`, which `computer:write` already holds, so no person loses it.

## Resume state

- **Done so far:** tasks 01, 02 and 03, 2026-12-03. `implemented.md` was written when Softov accepted the plan as built on 2026-12-11.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **Watch out for:** `docs/plugins/COMPUTERS.md` describes a `tools: false` option that no code reads, so the docs are ahead of the plugin. The census at `packages/sdk/test/users-read-census.test.ts` must hold a row for any new read of `options.users`.

## Final verification checklist

- [ ] `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass.
- [ ] Each test file the plan changed passes, then `packages/computer`, `packages/sdk` and `packages/server`.
- [ ] `rg -n "advancedPermission" packages docs` finds nothing but the release note.
- [ ] `docs/updates/v0_17.md` holds the *Computers* lines and the upgrade note.
