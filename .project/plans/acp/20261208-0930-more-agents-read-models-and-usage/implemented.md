---
title: More agents read models and usage - implemented
date: 2026-12-09
refs:
  - git://31fdbb47c - the merge of #717
  - "[code://packages/agent-acp/src/stats.ts](../../../../packages/agent-acp/src/stats.ts) - the local stats table parser, its store and its probe read"
  - "[code://packages/agent-acp/src/presets.ts](../../../../packages/agent-acp/src/presets.ts) - the `opencode` and `kilo` rows' models and stats readers"
---

The `opencode` and `kilo` agents now read their own models list and their local stats from a probe, so their pages say more than "Usage: Not read" and "Models: From a session". Their token and cost counts draw as label and value lines under a Stats title, not as quota gauges. Every other shipped row keeps the line it had, and the plan's survey records why.

## What was built

- [`code://packages/agent-acp/src/presets.ts#L239-L263`](../../../../packages/agent-acp/src/presets.ts#L239-L263) - the `opencode` and `kilo` rows name `models: { args: ['models'] }` and `stats: { args: ['stats'], parse: statsTableIn }`.
- [`code://packages/agent-acp/src/presets.ts#L136`](../../../../packages/agent-acp/src/presets.ts#L136) - `AcpPreset.stats`, the row's stats declaration.
- [`code://packages/agent-acp/src/models.ts#L1-L24`](../../../../packages/agent-acp/src/models.ts#L1-L24) - the header says a line may be an id alone, as `opencode models` and `kilo models` print it, and its name is then the id.
- [`code://packages/agent-acp/src/types.ts#L109-L131`](../../../../packages/agent-acp/src/types.ts#L109-L131) - `AcpStatLine` and `AcpStatsShape`.
- [`code://packages/agent-acp/src/types.ts#L448`](../../../../packages/agent-acp/src/types.ts#L448) - `AcpOptions.stats`, beside `usage`.
- [`code://packages/agent-acp/src/stats.ts#L44`](../../../../packages/agent-acp/src/stats.ts#L44) - `statsTableIn` reads only a line that starts and ends with `│` or `|`, splits its label from its value at two or more spaces, cleans both, and skips a title, a separator and an empty pair.
- [`code://packages/agent-acp/src/stats.ts#L34`](../../../../packages/agent-acp/src/stats.ts#L34) - `STATS_KEPT`, at most 24 lines.
- [`code://packages/agent-acp/src/stats.ts#L68-L87`](../../../../packages/agent-acp/src/stats.ts#L68-L87) - `watchStats`, `statsOf`, `noteStats` and `forgetStats`, the lines kept per absolute program path and their listeners.
- [`code://packages/agent-acp/src/stats.ts#L90-L107`](../../../../packages/agent-acp/src/stats.ts#L90-L107) - `statsIn` and `readAndKeepStats`, which read an exit 0 on the probe's own run and keep the lines read before for a read that found none.
- [`code://packages/agent-acp/src/agent.ts#L238-L250`](../../../../packages/agent-acp/src/agent.ts#L238-L250) - the probe runs the stats read beside the usage read.
- [`code://packages/agent-acp/src/plugin.ts#L589-L590`](../../../../packages/agent-acp/src/plugin.ts#L589-L590) - a record carries the row's `stats` under the same `rowId` gate as `models` and `usage`.
- [`code://packages/agent-acp/src/plugin.ts#L662-L669`](../../../../packages/agent-acp/src/plugin.ts#L662-L669) - `programInputOf` passes the row's stats command and the kept lines.
- [`code://packages/agent-acp/src/plugin.ts#L718-L721`](../../../../packages/agent-acp/src/plugin.ts#L718-L721) - `watchStats` refreshes the open agent views with the facts and the sign-in state.
- [`code://packages/agent-acp/src/views.ts#L234-L289`](../../../../packages/agent-acp/src/views.ts#L234-L289) - `programDataOf` adds the Stats line only for a row that names a reader, and the lines only when a read found some.
- [`code://packages/agent-acp/src/views.ts#L329`](../../../../packages/agent-acp/src/views.ts#L329) - `AGENT_VIEW` draws `statsTitle` as a bold `Text` and `stats` as a `List` of `KeyValue` lines, between the windows and the logins.
- `packages/agent-acp/README.md`, `docs/plugins/PLUGINS.md`, `docs/updates/v0_17.md` and `.project/specs/agent-backends.md` - the three models readers, the stats declaration, the Stats line and the `An ACP agent's row reads its local stats` scenario.

## Verified

- Accepted as built by Softov on 2026-12-09.
- PR #717, merged 2026-12-08; all 18 CI checks passed.
- `packages/agent-acp/test/agent-acp-stats.test.ts`, 15 cases: the box and ASCII tables, output that is not a table, cleaned and cut lines, the 24-line cap, the probe read and its watch, the old lines kept for a bad exit or unreadable output, no lines before a read, a record whose row names no reader, the `opencode` and `kilo` declarations, the Stats line and title, "Not read" when a reader found nothing, no Stats line, title or list for a row without one, and each line drawn as `KeyValue`.
- `packages/agent-acp/test/agent-acp-models.test.ts`, 12 cases: three added by this plan, a line with no name read as its own name, the row declaration over exactly `antigravity`, `kilo` and `opencode`, the `opencode` probe answering the listed ids, and a record on its own command reading nothing.
- The gates recorded in the plan: `pnpm typecheck` and `pnpm boundary` pass, and the `agent-acp` suite passes. After #718 and #719 merged, the linux checks ran the suites again on main and passed.

## Departures from the plan

- The models test keeps the first lines of each captured run rather than all 29 `opencode` ids and 431 `kilo` ids; the row-declaration case still asserts that exactly `antigravity`, `kilo` and `opencode` name a reader.
- The stats table parser reads only a box row, splits at two or more spaces, and keeps at most 24 lines; a title, a separator, an empty pair and any other output yield no line.
- The stats read takes the probe's shared `runsOf`, so it keeps the same 8 second limit and environment as usage, and a row that names the same arguments runs once.
- `stats` attaches to a record under the `rowId` gate, and the probe runs it only for a record that runs its row's own command.
- The Stats line reads "Not read" when a row names a reader that found no line, and no Stats line, title or list is drawn for a row that names none.
- `gemini`, `cursor`, `devin`, `copilot`, `qwen` and `codex` keep no reader, as the survey's table says: `gemini`'s 4 ids are not a session's 6, and the other model commands need a sign-in or name none.
- The plan's last three checklist boxes were left unticked when the branch was written; they are the view test, the gates and the docs, all of which this close records.

## Left for later

- none
