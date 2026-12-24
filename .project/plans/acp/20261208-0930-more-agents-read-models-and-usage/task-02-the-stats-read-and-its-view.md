---
title: The stats read and its view
status: done
depends: ["task-01-the-models-readers-match-a-session.md"]
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/facts.ts#L82-L105](../../../../packages/agent-acp/src/facts.ts#L82-L105) - the usage read this reader copies, without a change to that file"
  - "[code://packages/agent-acp/src/agent.ts#L210-L242](../../../../packages/agent-acp/src/agent.ts#L210-L242) - the probe's `Promise.all`, where the stats read joins"
  - "[code://packages/agent-acp/src/plugin.ts#L542-L598](../../../../packages/agent-acp/src/plugin.ts#L542-L598) - the row gate that attaches `stats`"
  - "[code://packages/agent-acp/src/plugin.ts#L652-L665](../../../../packages/agent-acp/src/plugin.ts#L652-L665) - `programInputOf`, which hands the view the command words and the lines"
  - "[code://packages/agent-acp/src/views.ts#L222-L272](../../../../packages/agent-acp/src/views.ts#L222-L272) - `programDataOf`, where the Stats line and section are built"
  - "[code://packages/agent-acp/src/views.ts#L310-L329](../../../../packages/agent-acp/src/views.ts#L310-L329) - `AGENT_VIEW`, where the Stats title and list join"
  - "[code://packages/agent-acp/src/initialize.ts#L64-L79](../../../../packages/agent-acp/src/initialize.ts#L64-L79) - `plainText` and `NAME_CHARS`, which clean and cut each label and value"
---

## Objective

A row that names a stats reader has it run once at the probe. The read uses the same 8 second limit and environment as the usage read. The agent's view draws the lines it found under a Stats title. `opencode` and `kilo` name the reader; every other row draws as it did.

## Files

- `CREATE: packages/agent-acp/src/stats.ts` - the table parser, the per-program store and its listeners, and the probe read.
- `UPDATE: packages/agent-acp/src/types.ts:100-105` - add `AcpStatLine` and `AcpStatsShape` beside the usage shape.
- `UPDATE: packages/agent-acp/src/types.ts:405-416` - add `stats?: AcpStatsShape` to `AcpOptions`, after `usage`.
- `UPDATE: packages/agent-acp/src/presets.ts:116-126` - add `stats?: AcpStatsShape` to `AcpPreset`, after `usage`.
- `UPDATE: packages/agent-acp/src/presets.ts:229-241` - add `stats: { args: ['stats'], parse: statsTableIn }` to the `opencode` and `kilo` rows.
- `UPDATE: packages/agent-acp/src/agent.ts:24-26` - import `readAndKeepStats`.
- `UPDATE: packages/agent-acp/src/agent.ts:230-240` - run the stats read in the probe's `Promise.all`, beside the usage read.
- `UPDATE: packages/agent-acp/src/plugin.ts:25-30` - import `statsOf` and `watchStats`.
- `UPDATE: packages/agent-acp/src/plugin.ts:584-589` - attach the row's `stats` under the `rowId` gate.
- `UPDATE: packages/agent-acp/src/plugin.ts:652-665` - pass `stats` and `statsLines` in `programInputOf`.
- `UPDATE: packages/agent-acp/src/plugin.ts:711-715` - include `watchStats` in `logins.watchPrograms`.
- `UPDATE: packages/agent-acp/src/views.ts:14-17` - import `AcpStatLine`.
- `UPDATE: packages/agent-acp/src/views.ts:73-117` - add `stats` to `ProgramData`, `AgentData` and `ProgramInput`.
- `UPDATE: packages/agent-acp/src/views.ts:222-272` - add the Stats line, the section and the data.
- `UPDATE: packages/agent-acp/src/views.ts:310-329` - add `statsTitle` and `stats` to `AGENT_VIEW`.
- `CREATE: packages/agent-acp/test/agent-acp-stats.test.ts` - the captured table, the parser, the probe, the row gate and the view.

## Steps

1. Add `AcpStatLine` as `{ label: string; value: string }` and `AcpStatsShape` as `{ args: string[]; parse(stdout: string): AcpStatLine[] | undefined }` to `packages/agent-acp/src/types.ts`.
2. Add `stats?: AcpStatsShape` to `AcpOptions` and to `AcpPreset`. Document it as read by the probe with `usage`'s limit and environment.
3. Create `packages/agent-acp/src/stats.ts` with `statsTableIn`. It reads only a line that starts and ends with `│` or `|`.
4. Strip the box characters. Split a label from a value at two or more spaces. Run both through `plainText(value, NAME_CHARS)`.
5. Skip an empty pair and keep at most 24 lines.
6. Add `statsOf`, `noteStats`, `forgetStats` and `watchStats` to `stats.ts`.
7. Keep the last lines per absolute program path, as `facts.ts` keeps its facts.
8. Add `statsIn(shape, run)`, which reads only an exit 0 and catches a throwing `parse`.
9. Add `readAndKeepStats(options, runs)`. It keeps a read that answered lines and leaves the old ones for one that did not.
10. Add `stats: { args: ['stats'], parse: statsTableIn }` to the `opencode` and `kilo` rows in `packages/agent-acp/src/presets.ts`.
11. Import `readAndKeepStats` in `packages/agent-acp/src/agent.ts`.
12. Add the stats read to the probe's `Promise.all`, beside the usage read.
13. In `packages/agent-acp/src/plugin.ts`, attach `stats` under the `rowId` gate.
14. Pass `[options.command, ...options.stats.args].join(' ')` as `stats` and `statsOf(program)` as `statsLines` from `programInputOf`.
15. Add `watchStats` to `logins.watchPrograms`.
16. In `packages/agent-acp/src/views.ts`, add `stats?: AcpStatLine[]` and `reads.stats?: ReadData` to `ProgramData`.
17. Add `statsTitle?: string` and `stats: LineData[]` to `AgentData`.
18. Add `stats?: string` and `statsLines?: AcpStatLine[]` to `ProgramInput`.
19. In `programDataOf`, add the Stats line only for an input that names `stats`.
20. Draw `statsTitle` and `stats` only when lines exist.
21. Add `reads.stats` only for a row that names a reader.
22. In `AGENT_VIEW`, add `statsTitle` as a bold `Text` and `stats` as a `List` over `/stats` with `statLine`.
23. Add `statLine` as `KeyValue` over `label` and `value`, between the windows and the logins.
24. Add `stats: []` to the no-program answer of `agentDataOf`.
25. Write `packages/agent-acp/test/agent-acp-stats.test.ts` with the captured table from *Reconnaissance* and a fake `opencode` and `kilo`.
26. Cover the parser, the probe, the watch and an exit other than 0. Cover output that is not the table, the row gate, the view and the log.

## Validation

- `node tools/test-run.mjs packages/agent-acp` passes, with the new cases in `agent-acp-stats.test.ts`.
- `pnpm typecheck` and `pnpm boundary` pass.
- By hand: `opencode stats` and `kilo stats` still print the captured table and exit 0, with no network and no sign-in.
- By hand: an `opencode` record's view shows `Stats: Read with opencode stats` and one line per table row.
- A `gemini` record still shows only `Usage: Not read` and `Models: From a session`.

## Resume

