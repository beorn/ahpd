---
title: An ACP probe reads its models
status: done
depends: [task-01-a-login-reads-the-agent-again.md]
layer: agent-acp
refs:
  - "[code://packages/agent-acp/src/agent.ts#L197-L215](../../../../packages/agent-acp/src/agent.ts#L197-L215) - the probe, which runs the verify read and answers no models today"
  - "[code://packages/agent-acp/src/verification.ts](../../../../packages/agent-acp/src/verification.ts) - the verify read, whose program, environment and limit the models read shares"
  - "[code://packages/agent-acp/src/antigravity.ts#L176-L201](../../../../packages/agent-acp/src/antigravity.ts#L176-L201) - `readAntigravityUsage`, the row-named reader this copies"
  - "[code://packages/agent-acp/src/session/config.ts#L195-L206](../../../../packages/agent-acp/src/session/config.ts#L195-L206) - a session lists the server's `model` option, whose ids the probe's must match"
---

## Objective

An ACP agent whose row names a model reader answers its models from its probe, with the ids a session lists. A login, an install or a start then shows them with no session.

## Files

- `CREATE: packages/agent-acp/src/models.ts` - the shape's reader: run, parse the lines, fold the levels.
- `UPDATE: packages/agent-acp/src/verification.ts` - the program, the environment and the limit are shared by both reads.
- `UPDATE: packages/agent-acp/src/presets.ts` - the `models` field, and the `antigravity` row's value.
- `UPDATE: packages/agent-acp/src/types.ts` - `AcpModelsShape` and `AcpOptions.models`.
- `UPDATE: packages/agent-acp/src/plugin.ts` - a record gets the row's `models` only when it runs the row's own command.
- `UPDATE: packages/agent-acp/src/agent.ts` - the probe runs the models read beside the verify read.
- `CREATE: packages/agent-acp/test/agent-acp-models.test.ts` - the reader and the probe, with a scripted fake.
- `UPDATE: packages/agent-acp/README.md` - the row's model reader.
- `UPDATE: docs/plugins/PLUGINS.md` - an ACP probe answers models where its row names a reader.
- `UPDATE: docs/updates/v0_17.md` - the release note.
- `UPDATE: .project/specs/agent-backends.md` - the model reader requirement.

## Steps

1. Add `AcpModelsShape { args, levels? }` and the `models` field on the preset row and on `AcpOptions`.
2. Name `models: { args: ['models'], levels: ['low', 'medium', 'high', 'xhigh'] }` on the `antigravity` row.
3. Pass the row's `models` to a record only for the row's own command.
4. Write `readModels`: run the program for at most 8 s and read `<id>\t<name>` lines from stdout.
5. Fold a named level off each id and name, and keep one model per id in first-seen order.
6. Answer no models for an exit other than 0, and never log the output.
7. Run the models read and the verify read side by side in the probe, and answer the models.
8. Write the cases in *Validation*, with a fake program, never `agy`.

## Validation

- `packages/agent-acp/test/agent-acp-models.test.ts` holds these cases:
  - agy's 20 lines fold to the 8 ids and names a session's `model` option lists;
  - a line with a level the row does not name keeps its id;
  - a name whose level does not match its id keeps its name;
  - an exit other than 0, or no lines, answers no models;
  - the probe answers the models, and a record with no reader answers none and runs nothing;
  - a record that does not run the row's own command reads no models.
- `node tools/test-run.mjs packages/agent-acp` passes, and the other suites as the plan says.

## Resume

Unblocked 2026-12-08 by Softov's answer.

Done 2026-12-08. Departures and findings:

- `agy models` lists 20 ids with the thinking level in each, while a session lists the 8 values of agy's `model` option. The reader folds the row's levels off, which gives the session's 8 ids and names in its order; the plan's *Answers* has the row.
- `rowProgramOf` in `verification.ts` is the program both reads run, and `VERIFY_READ_MS` their shared limit.
- The probe runs the two reads side by side, so a check stays under its 10 seconds.
- The models carry no `configSchema` of levels: a session adds it once it opens, as before.
- The fold and the own-command gate were each checked to fail their case when turned off.
- The docs were changed in this task, since task 04 had said an ACP probe names no model.
