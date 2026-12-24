---
title: An agent manages computers through host tools - implemented
date: 2026-12-11
refs:
  - git://a7262388b - the merge of #670
  - git://f42789adf - the merge of #649, the brief this plan built
  - "[code://packages/computer/src/tools.ts](../../../../packages/computer/src/tools.ts) - the computer tools, each sessionless but the two a session holds a machine with"
---

An agent now lists, reads, makes, starts, stops and removes computers on a host, and runs a command in one, through host tools. Every new tool is sessionless, so `/mcp` serves it to a caller with no session, such as the reviewer that builds and checks plans. The computer plugin's own option `tools` turns all of them on, off by default. The daemon key `advancedTools` and the SDK mark `HostTool.advancedPermission` are gone, and `advancedTools: true` still sets the plugin's option for 0.17.

## What was built

- [`code://packages/computer/src/tools.ts#L81-L100`](../../../../packages/computer/src/tools.ts#L81-L100) - `computerTools` and `usable`: a person reaches their own computers, their team's and the host's.
- [`code://packages/computer/src/tools.ts#L106-L170`](../../../../packages/computer/src/tools.ts#L106-L170) - `list_computers` and `get_computer` under `computer:get`, with the state and the sessions inside.
- [`code://packages/computer/src/tools.ts#L267-L418`](../../../../packages/computer/src/tools.ts#L267-L418) - a sessionless `run_in_computer`, `start_computer` and `stop_computer`, and `create_computer` under `computer:put`; `remove_computer` under `computer:delete`.
- [`code://packages/computer/src/plugin.ts#L2804-L2810`](../../../../packages/computer/src/plugin.ts#L2804-L2810) - the tools are registered only when the option `tools` is `true`, with `occupants` as each machine's sessions.
- [`code://packages/computer/package.json#L98`](../../../../packages/computer/package.json#L98) and [`#L222`](../../../../packages/computer/package.json#L222) - the manifest's tools and the `tools` option in the plugin's schema.
- [`code://packages/server/src/plugins.ts#L153-L167`](../../../../packages/server/src/plugins.ts#L153-L167) - `advancedToolsAlias` adds `tools: true` to the computer plugin's entry when it sets none, applied once at start in [`code://packages/server/src/commands/run.ts#L2076`](../../../../packages/server/src/commands/run.ts#L2076).
- `packages/sdk/src/host/tooling.ts`, `actions.ts`, `context.ts` and `types/host.ts` - `advancedPermission` and the host's `advancedTools` are gone.
- `docs/plugins/COMPUTERS.md`, `docs/plugins/PLUGINS.md`, `docs/sdk/HOST.md`, `docs/sdk/TOOLS.md`, the three READMEs, `.project/specs/configuration.md`, `.project/specs/host-tools.md` and `docs/updates/v0_17.md` - the option, the tools, their grants and the alias.

## Verified

- Accepted as built by Softov on 2026-12-11.
- PR #670, merged 2026-12-03; all 18 CI checks passed.
- `packages/computer/test/computer-read-tools.test.ts`, 6 cases: the listing, a computer's state and sessions, and who may read which.
- `packages/computer/test/computer-manage-tools.test.ts`, 8 cases: make, start, stop, remove and run, their grants and their reach.
- `packages/server/test/plugin-advanced-tools-alias.test.ts`, 2 cases: the alias sets the option, and an entry's own `tools` wins.
- `packages/sdk/test/host-tools.test.ts`, 110 cases, with no advanced mark.

## Departures from the plan

- `docs/plugins/COMPUTERS.md` described a `tools: false` option that no code read; the option is now real, with the opposite default.
- A plugin reload does not apply the alias again; it is read once at start.

## Left for later

- 0.19 drops the `advancedTools` alias and the `--advanced-tools` flag. Softov answered 0.18 on 2026-12-03 and moved it to 0.19 on 2026-12-19, so the alias lasts two releases.
