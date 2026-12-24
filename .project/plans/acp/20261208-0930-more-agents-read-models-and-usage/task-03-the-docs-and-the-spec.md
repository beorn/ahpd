---
title: The docs and the spec
status: done
depends: ["task-01-the-models-readers-match-a-session.md", "task-02-the-stats-read-and-its-view.md"]
layer: "docs"
refs:
  - "[code://packages/agent-acp/README.md#L106-L112](../../../../packages/agent-acp/README.md#L106-L112) - the models, usage and view paragraphs this task corrects"
  - "[code://docs/plugins/PLUGINS.md#L2224-L2224](../../../../docs/plugins/PLUGINS.md#L2224) - the probe paragraph that names only antigravity's models"
  - "[code://docs/updates/v0_17.md#L128-L143](../../../../docs/updates/v0_17.md#L128-L143) - the ACP notes this task adds a line to"
  - "[code://.project/specs/agent-backends.md#L425-L448](../../../../.project/specs/agent-backends.md#L425-L448) - the models and view scenarios this task extends"
---

## Objective

The README, `PLUGINS.md`, the release notes and the agent-backends spec say which rows read models and stats. They say what a stats line is and how the view draws it. No sentence claims that only `antigravity` names a reader after this change.

## Files

- `UPDATE: packages/agent-acp/README.md:106` - add `opencode` and `kilo` to the models paragraph, with the one `<provider>/<model>` per line shape and the session match.
- `UPDATE: packages/agent-acp/README.md:110` - add the `stats: { args, parse }` declaration, the two rows that name it and the 8 second read.
- `UPDATE: packages/agent-acp/README.md:112` - add Stats to the view's line list and say it draws as a list of label and value lines, only where a row names a reader.
- `UPDATE: docs/plugins/PLUGINS.md:2224` - name `opencode models` and `kilo models` beside `agy models`, and add the stats reader and its table.
- `UPDATE: docs/updates/v0_17.md:141` - add one ACP bullet for the models readers and one for the stats reader and its view.
- `UPDATE: .project/specs/agent-backends.md:425-448` - say the models reader's ids are the session's, and add a scenario for the stats read and the Stats lines.

## Steps

1. In `packages/agent-acp/README.md`, rewrite the models paragraph to name `antigravity`, `opencode` and `kilo`. Say `opencode models` and `kilo models` print one `<provider>/<model>` per line that is already a session's id.
2. Rewrite the usage paragraph to add `stats: { args, parse }` and the two rows that name it. Say it reads a local table within the 8 second limit.
3. Add Stats to the view's line list. Say the section is a list of label and value lines. Draw it only for a row that names a stats reader.
4. In `docs/plugins/PLUGINS.md`, name `opencode models` and `kilo models` beside `agy models`, and say `opencode stats` and `kilo stats` fill the Stats section from local counts.
5. In `docs/updates/v0_17.md`, add one bullet under `### ACP` for the two new models readers. Add a second bullet for the stats reader and the Stats lines.
6. In `.project/specs/agent-backends.md`, say a models reader answers the values a session's `model` option offers.
7. Add a scenario, `An ACP agent's row reads its local stats`, with the same row gate, limit and environment as usage. An exit 0 read becomes label and value lines. The view draws them under Stats only where a row names a reader.
8. Run the prose lint on the four files and fix any finding this task introduced.

## Validation

- `node /home/softov/.claude/skills/do-spec/scripts/lint-prose.mjs packages/agent-acp/README.md docs/plugins/PLUGINS.md docs/updates/v0_17.md .project/specs/agent-backends.md` reports only findings that were already there.
- Every relative link and every `code://` ref resolves.
- By hand: no sentence says `antigravity` is the only row with a models or usage reader. The view list includes Stats.

## Resume

