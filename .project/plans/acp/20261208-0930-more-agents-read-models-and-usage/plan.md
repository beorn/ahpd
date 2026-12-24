---
title: More agents read their models and usage
domain: acp
status: built
priority: medium
created: 2026-12-08
revalidated: 2026-12-08
requires:
  - plans/acp/20261208-0526-an-agent-shows-what-initialize-says/plan.md
changes:
  - specs/agent-backends.md
refs:
  - "[code://packages/agent-acp/src/types.ts#L84-L105](../../../../packages/agent-acp/src/types.ts#L84-L105) - `AcpModelsShape` and `AcpUsageShape`, the declarations a row names today"
  - "[code://packages/agent-acp/src/models.ts#L55-L98](../../../../packages/agent-acp/src/models.ts#L55-L98) - `modelsIn`, `readModels` and `modelsOf`, the models reader and its 8 second limit"
  - "[code://packages/agent-acp/src/facts.ts#L82-L105](../../../../packages/agent-acp/src/facts.ts#L82-L105) - `usageIn` and `readAndKeepUsage`, the shape a stats reader copies"
  - "[code://packages/agent-acp/src/verification.ts#L37-L148](../../../../packages/agent-acp/src/verification.ts#L37-L148) - `VERIFY_READ_MS`, `runRead` and `runsOf`, the shared run a probe hands each read"
  - "[code://packages/agent-acp/src/agent.ts#L210-L242](../../../../packages/agent-acp/src/agent.ts#L210-L242) - the probe and its `Promise.all`, where a new read joins"
  - "[code://packages/agent-acp/src/plugin.ts#L542-L598](../../../../packages/agent-acp/src/plugin.ts#L542-L598) - `optionsOfRecord` and its row gate, which alone may attach a row's read"
  - "[code://packages/agent-acp/src/plugin.ts#L652-L665](../../../../packages/agent-acp/src/plugin.ts#L652-L665) - `programInputOf`, the data an agent's view asks for"
  - "[code://packages/agent-acp/src/plugin.ts#L711-L715](../../../../packages/agent-acp/src/plugin.ts#L711-L715) - `logins.watchPrograms`, which redraws a view when a program's facts move"
  - "[code://packages/agent-acp/src/views.ts#L73-L117](../../../../packages/agent-acp/src/views.ts#L73-L117) - `ProgramData`, `AgentData` and `ProgramInput`, the view's data model"
  - "[code://packages/agent-acp/src/views.ts#L222-L272](../../../../packages/agent-acp/src/views.ts#L222-L272) - `programDataOf`, which builds the about lines and the data"
  - "[code://packages/agent-acp/src/views.ts#L310-L329](../../../../packages/agent-acp/src/views.ts#L310-L329) - `AGENT_VIEW`, the List of KeyValue lines this change copies"
  - "[code://packages/agent-acp/src/presets.ts#L229-L241](../../../../packages/agent-acp/src/presets.ts#L229-L241) - the `opencode` and `kilo` rows this change gives readers"
  - "[code://packages/agent-acp/src/presets.ts#L339-L387](../../../../packages/agent-acp/src/presets.ts#L339-L387) - the `antigravity` row, the shape every new reader follows"
  - "[code://packages/agent-acp/src/initialize.ts#L64-L79](../../../../packages/agent-acp/src/initialize.ts#L64-L79) - `NAME_CHARS` and `plainText`, which cut and clean every string a view shows"
  - "[code://packages/agent-acp/test/agent-acp-models.test.ts](../../../../packages/agent-acp/test/agent-acp-models.test.ts) - the scripted fake and the probe test this change extends"
  - "[code://packages/agent-acp/test/agent-acp-agent-view.test.ts#L166-L233](../../../../packages/agent-acp/test/agent-acp-agent-view.test.ts#L166-L233) - the exact view lines a row with no reader draws"
---

## Goal

Every installed ACP agent reads its own models list or usage statistics command, where it has one. Its row then says more than "Usage: Not read" and "Models: From a session". `opencode` and `kilo` have both readers after this plan. The local token and cost counts they print are drawn as lines, not as quota windows. Every other installed agent keeps the line it has, and *Reconnaissance* records why.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg -n "modelsIn|readModels|modelsOf" packages/agent-acp/src packages/agent-acp/test` - the models reader is `modelsIn`, and a row names it as `models: { args, levels? }`.
- `rg -n "usageIn|readAndKeepUsage|runsOf" packages/agent-acp/src` - the usage read shares the probe's runs and is kept in `facts.ts`.
- `rg -n "rowId|rowArgs" packages/agent-acp/src/plugin.ts` - a row's reads attach only when the record runs the row's own command.
- `rg -n "Progress|KeyValue|List|Text|DateTime" packages/agent-acp/src/views.ts packages/ahpw` - the view kinds are `Progress`, `KeyValue`, `List`, `Text` and `DateTime`; `Progress` needs a `max` and draws a percentage.
- `rg -n "opencode|kilo" .project/plans .project/specs` - no plan or spec names a models or stats reader for these rows.

### Installed agents and their own commands

Every row whose program is installed on this host was checked once, read-only, on 2026-12-08. No sign-in ran and no account changed.

| Row (command) | Models command | Usage or stats command | Added | Why not |
| --- | --- | --- | --- | --- |
| `opencode` (`opencode`) | `opencode models [provider]`, one `<provider>/<model>` per line, exit 0 | `opencode stats`, a local cost and token table, exit 0 | `models: { args: ['models'] }`, `stats: { args: ['stats'], parse }` | - |
| `kilo` (`kilo`) | `kilo models [provider]`, the same shape, exit 0 | `kilo stats`, the same table, exit 0 | `models: { args: ['models'] }`, `stats: { args: ['stats'], parse }` | - |
| `gemini` (`gemini`) | `gemini models`, a table of 4 ids; `gemini --list-models` prints the same | none | none | the 4 ids are not the 6 a session's `model` option offers, and the names differ: `gemini-3.5-flash` against `gemini-3.8-flash`, `gemini-3.1-flash-lite` against `gemini-3.5-flash-lite`; no safe map |
| `copilot` (`copilot`) | none | none | none | its help names `--model` and a `billing` config page, not a models list or a stats command |
| `codex` (`codex-acp`) | none | none | none | `codex-acp --help` starts the ACP server and does not return; the adapter names no models or stats command |
| `cursor` (`cursor-agent`) | `cursor-agent --list-models` | none | none | it exits 1 with "Authentication required"; a read needs a sign-in |
| `qwen` (`qwen`) | none | none | none | its help names a `--model` field, not a list, and no stats command |
| `devin` (`devin`) | `devin models` | none | none | it exits 1 with "Not logged in"; a read needs a sign-in |
| `antigravity` (`agy`) | `agy models`, read by #712 | `agy usage --json`, read by #714 | already read | - |

The models check: the ids each candidate lists are the values of the `model` config option a `session/new` answer offers on the same day. `opencode` lists 29 ids and the session offers the same 29. No id is on one side alone. `kilo` lists 431 and the session offers the same 431, `:tee` ids included. `gemini` lists 4 and the session offers 6, so it fails the check and no reader is added.

### Captured output

`opencode models` and `kilo models` write one id per line, with no tab and no header:

```
opencode/big-pickle
opencode/deepseek-v4.1-flash-free
kilo/~anthropic/claude-opus-latest
kilo/~deepseek/deepseek-flash-latest:tee
```

`opencode stats` and `kilo stats` write the same box table on stdout and exit 0. It reads local state only:

```
┌────────────────────────────────────────────────────────┐
│                       OVERVIEW                         │
├────────────────────────────────────────────────────────┤
│Sessions                                              2 │
│Messages                                              0 │
│Days                                                  1 │
└────────────────────────────────────────────────────────┘

┌────────────────────────────────────────────────────────┐
│                    COST & TOKENS                       │
├────────────────────────────────────────────────────────┤
│Total Cost                                        $0.00 │
│Avg Cost/Day                                      $0.00 │
│Avg Tokens/Session                                    0 │
│Median Tokens/Session                                 0 │
│Input                                                 0 │
│Output                                                0 │
│Cache Read                                            0 │
│Cache Write                                           0 │
└────────────────────────────────────────────────────────┘
```

`gemini models` writes a human table of 4 ids. `cursor-agent --list-models` and `devin models` write an authentication error and exit 1.

### Runtime path

```
record -> optionsOfRecord (the row gate) -> acpAgent probe
  -> modelsOf | readAndKeepStats | readAndKeepUsage | readAndKeepAbout
  -> stats kept by absolute program | watchStats -> OpenLogins.programsMoved
  -> programInputOf -> agentDataOf -> AGENT_VIEW
```

### Gaps

- No stats reader exists: `Not found: stats, token, cost - searched packages/agent-acp/src and packages/agent-acp/test.`
- The view has no kind for a count with no maximum: `Progress` draws a percentage of a `max`, and a token count has none.
- The `gemini` row has no reader that matches a session's ids, so it keeps "Models: From a session".

## Answers

| What | Source | Task |
| --- | --- | --- |
| Survey each installed ACP row's CLI once, read-only, and add a models or usage reader where the CLI has one | "Survey and add readers" (Softov, 2026-12-08) | 01, 02 |
| `opencode` and `kilo` name a models reader `{ args: ['models'] }`, one `<provider>/<model>` per line, and their ids are the session's `model` option: 29 and 431 ids, with no id on one side alone | `(defaulted: the commands and session/new were read on 2026-12-08)` | 01 |
| `gemini` names no models reader: its 4 ids are not the session's 6, and the two sets cannot be mapped safely | `(defaulted: gemini models and session/new were read on 2026-12-08)` | 01 |
| `cursor-agent` and `devin` name no reader: their model commands exit 1 because nothing is signed in, and this change never signs in | `(defaulted: cursor-agent --list-models and devin models were run on 2026-12-08)` | 01 |
| `copilot`, `qwen` and `codex-acp` name no models or stats command in their help | `(defaulted: each help was read on 2026-12-08; codex-acp's does not return)` | 01, 02 |
| `opencode` and `kilo` name a stats reader `{ args: ['stats'], parse }`, a local table of sessions, cost and tokens with exit 0 | `(defaulted: opencode stats and kilo stats were run on 2026-12-08, reading local files only)` | 02 |
| Stats draw as a list of `KeyValue` lines under a Stats title, not as `Progress`: a token count and a cost are not a percentage of a quota | `(defaulted: the view kinds are Progress, KeyValue, List and Text, and Progress needs a max)` | 02 |
| The Stats line and section appear only for a row that names a stats reader, so every row without one draws as it does today | `(defaulted: a line for every row would change every existing view)` | 02 |

## Proposed architecture

- **Data flow** - a row names `stats: { args, parse }`. The probe runs it through `runsOf`, which shares the 8 second limit, the sessions' environment and no logger. `parse` turns stdout into sanitized label and value lines. `statsOf(program)` answers the last lines kept.
- **Event flow** - a new read that changes the lines calls `noteStats`. That tells each `watchStats` listener the program. `logins.watchPrograms` listens with the facts and the sign-in state, and redraws each open agent view.
- **State flow** - the lines are kept per absolute program path in a new `stats.ts`, in memory. Every record that runs the same program shows the same lines, as the usage windows are.
- **Layer responsibilities** - `agent-acp` holds the declaration in `types.ts` and the parser and store in `stats.ts`. The row is in `presets.ts`, the read in `agent.ts`, and the gate and input in `plugin.ts`. The lines and section are in `views.ts`. `sdk` and `server` do not change.
- **Source-of-truth files** - [`code://packages/agent-acp/src/stats.ts`](../../../../packages/agent-acp/src/stats.ts), [`code://packages/agent-acp/src/presets.ts`](../../../../packages/agent-acp/src/presets.ts), [`code://packages/agent-acp/src/views.ts`](../../../../packages/agent-acp/src/views.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The models readers match a session](task-01-the-models-readers-match-a-session.md) | done | - |
| [02 - The stats read and its view](task-02-the-stats-read-and-its-view.md) | done | 01 |
| [03 - The docs and the spec](task-03-the-docs-and-the-spec.md) | done | 01, 02 |

## Risks and tradeoffs

- A stats table is human output and may change with a vendor release. The parser accepts only a box row with a label and a value. A read that finds none keeps the lines read before.
- `stats` may take longer than 8 seconds on a large local store. The read answers nothing at the limit and the view keeps what it had, as every other row read does.
- A record on its own command must not read its row's stats. The same `rowId` gate as models and usage covers it, and a test holds that.
- The other builder changes the initialize read's limits and adds Sign out. This plan adds `stats.ts` and touches `types.ts`, `presets.ts`, `agent.ts`, `plugin.ts` and `views.ts` only where the readers go. It never touches `facts.ts`, `initialize.ts` or `verification.ts`.

## Resume state

- **Done so far:** the survey and this plan, and tasks 01 to 03, 2026-12-08. `opencode` and `kilo` name a models reader and a stats reader, tested with the captured output, and the docs and the spec say so. #718 and #719 merged, the linux checks ran the suites again on main, and the close wrote `implemented.md` on 2026-12-09.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **Watch out for:** the session's ids, not the CLI's list, are the authority for a models reader. Do not add `gemini`. Keep every string a view shows through `plainText`.

## Final verification checklist

- [x] `opencode` and `kilo` answer their models and stats from a probe, and no other row answers either.
- [x] The captured models and stats shapes are tested with scripted fakes.
- [x] A record on its own command reads no row's models or stats, and logs nothing.
- [x] The view draws Stats only for a row that names a reader, with `KeyValue` lines under a `Text` title.
- [x] `pnpm typecheck`, `pnpm boundary` and the sdk, agent-acp and server suites pass.
- [x] The README, `PLUGINS.md`, `docs/updates/v0_17.md` and the spec say what changed.
