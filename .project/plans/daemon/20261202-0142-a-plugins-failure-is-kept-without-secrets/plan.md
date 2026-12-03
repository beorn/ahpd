---
title: A plugin's failure is recorded without its secrets
domain: daemon
status: active
priority: high
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261202-0142-five-small-host-fixes-from-beorns-fork/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-plugins-failure-is-recorded-without-its-secrets.md
  - git://3939d48c6 - beorn's fork clears a plugin's `writeOnly` and `secret` option values from an error line
  - git://f62d06fd8 - beorn's fork clears those values at every level
  - git://e6dd2d9b5 - beorn's fork writes `plugin-failures.json` beside `daemon.json`, read by `ahpd doctor` and `ahpd status`
  - git://d8b973dfc - beorn's fork clears that file's lines of option values, keyed credentials and `Bearer` values
  - "[code://packages/server/src/plugins.ts#L2178-L2186](../../../../packages/server/src/plugins.ts#L2178-L2186) - `addAlert` keeps an alert on the plugin's row as it was said"
  - "[code://packages/server/src/plugins.ts#L2402](../../../../packages/server/src/plugins.ts#L2402) - a plugin's own `log` is the daemon's, unmasked"
  - "[code://packages/server/src/plugins.ts#L2420-L2424](../../../../packages/server/src/plugins.ts#L2420-L2424) - a plugin's own alert goes to its row unchanged"
  - "[code://packages/server/src/plugins.ts#L2450-L2453](../../../../packages/server/src/plugins.ts#L2450-L2453) - each line of a load goes to the row"
  - "[code://packages/server/src/pluginschannel.ts#L62-L100](../../../../packages/server/src/pluginschannel.ts#L62-L100) - `secretsOf` and `loadProblemOf`, the masking that moves"
  - "[code://packages/server/src/pluginschannel.ts#L357-L366](../../../../packages/server/src/pluginschannel.ts#L357-L366) - a served row's `problem` and alerts are masked when served"
  - "[code://packages/server/src/commands/run.ts#L374-L376](../../../../packages/server/src/commands/run.ts#L374-L376) - `stamp` writes a line to the log as it is"
  - "[code://packages/server/src/commands/run.ts#L1981](../../../../packages/server/src/commands/run.ts#L1981) - each problem of a reload is stamped"
  - "[code://packages/server/src/commands/run.ts#L2012](../../../../packages/server/src/commands/run.ts#L2012) - each problem of the start's load is stamped"
  - "[code://packages/server/src/commands/run.ts#L2404-L2410](../../../../packages/server/src/commands/run.ts#L2404-L2410) - the start's announcement prints each problem as `skipped:`"
  - "[code://packages/server/src/doctor.ts#L222-L240](../../../../packages/server/src/doctor.ts#L222-L240) - `daemonCheck`, which says whether a daemon runs"
  - "[code://packages/server/src/doctor.ts#L296-L355](../../../../packages/server/src/doctor.ts#L296-L355) - `pluginCheck` describes the configured plugins without loading them"
  - "[code://packages/server/src/commands/status.ts#L18-L45](../../../../packages/server/src/commands/status.ts#L18-L45) - `ahpd status` and `GET /status`, with no plugin line"
  - "[code://packages/server/src/config.ts#L794](../../../../packages/server/src/config.ts#L794) - `daemonPath`, `daemon.json` in the config folder"
  - "[code://packages/server/src/redaction.ts#L84-L90](../../../../packages/server/src/redaction.ts#L84-L90) - `redactSecretsInText`, which the required plan makes give one marker"
---

## Goal

No value of a plugin's `writeOnly` or `secret` option reaches a log line, an alert, the start's announcement or a record, at any level.
A start or a reload that skipped a plugin is kept beside the config.
Then `ahpd doctor` and `ahpd status` say so after the start's own output is gone.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "loadProblemOf|secretsOf" packages/server/src` - only `pluginschannel.ts`, when a row is served.
- `rg "plugin-failures" packages` - nothing.

### Runtime path

```
a plugin's alert, a load line, a plugin's log -> plugins.ts (masked here) -> the row, the answer's problems
  -> run.ts stamp and the skipped: announcement -> plugin-failures.json beside daemon.json
  -> ahpd doctor, ahpd status, GET /status
```

### Gaps

- The log, the announcement and a plugin's own log carry option values in clear.
- Nothing keeps a skipped plugin after the start's output is gone.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A plugin's alert and each line of its load are masked where they are made, with the masking `loadProblemOf` does | Softov, 2026-12-01, on the brief's change | 01 |
| The masking covers every level | Softov, 2026-12-01, on the brief's change | 01 |
| A plugin's own log lines are masked too | Softov, 2026-12-01: "Yes, masked" | 01 |
| A served row is not masked again | (defaulted: the line is masked once, so the log, the row, the announcement and the file hold one text) | 01 |
| A `$secret` reference stays as it is | [`code://packages/server/src/pluginschannel.ts#L70`](../../../../packages/server/src/pluginschannel.ts#L70) | 01 |
| A start or a reload that skipped a plugin writes it and its masked line to a file beside `daemon.json`; a load with none skipped removes the file | Softov, 2026-12-01, on the brief's change | 02 |
| The file is `plugin-failures.json` | Softov, 2026-12-01: "plugin-failures.json" | 02 |
| The file is written `0600` | (defaulted: as the daemon's other records) | 02 |
| `ahpd doctor` fails when the file holds a line, naming the plugin and its line | Softov, 2026-12-01, on the brief's change | 03 |
| When the daemon is stopped, `ahpd doctor` warns about the last start instead of failing | Softov, 2026-12-01: "A warning about the last start" | 03 |
| `ahpd status` prints each line of the file as `skipped:`; a served `status` reports the live load's skipped plugins | Softov, 2026-12-01, on the brief's change | 03 |

## Proposed architecture

- **Data flow** - each line -> mask in `plugins.ts` -> row and answer -> `run.ts` -> log, announcement and `plugin-failures.json`.
- **Event flow** - none new.
- **State flow** - the file describes the newest load; a load with none skipped removes it.
- **Layer responsibilities** - server only: `plugins.ts` masks, `run.ts` writes, `doctor.ts` and `status.ts` read.
- **Source-of-truth files** - `packages/server/src/pluginfailures.ts`, new in task 02.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-plugin-line-is-masked-where-made](task-01-a-plugin-line-is-masked-where-made.md) | done | - |
| [02 - a-skipped-plugin-is-kept-on-disk](task-02-a-skipped-plugin-is-kept-on-disk.md) | done | 01 |
| [03 - doctor-and-status-name-a-skipped-plugin](task-03-doctor-and-status-name-a-skipped-plugin.md) | done | 02 |

## Risks and tradeoffs

- `redactSecretsInText` gives two markers on a URL cleared twice - the required plan fixes it, and this plan masks once anyway.
- beorn's fork has the same file under the same name - his next merge meets one file and one reader.

## Resume state

- **Done so far:** task 01 masks each plugin line where it is made. Task 02 writes and removes `plugin-failures.json`. Task 03 makes `ahpd doctor` and `ahpd status` name the skipped plugins.
- **Next action:** Softov's review. The reviewer ran the server suite on 2026-12-02, and it passes. `ahpd status` leaves an unreadable record to `ahpd doctor`, a default the build chose.
- **Open questions:** none.
- **Watch out for:** `raised` in `plugins.ts` compares an alert's text with a load line; compare the masked texts, or a line shows twice.

## Final verification checklist

- [ ] A plugin that throws its key in a message leaves no key in the log, the row, the announcement or the file.
- [ ] `ahpd doctor` fails with the plugin's line while the daemon runs, and warns once it is stopped.
- [ ] `ahpd status` and `GET /status` print the `skipped:` lines.
- [ ] The server suite passes.
