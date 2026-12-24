---
title: The models readers say what a session says
status: done
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/presets.ts#L229-L241](../../../../packages/agent-acp/src/presets.ts#L229-L241) - the `opencode` and `kilo` rows, which gain the reader"
  - "[code://packages/agent-acp/src/models.ts#L54-L98](../../../../packages/agent-acp/src/models.ts#L54-L98) - `modelsIn` already reads an id with no tab, and `modelsOf` runs the row's command"
  - "[code://packages/agent-acp/test/agent-acp-models.test.ts](../../../../packages/agent-acp/test/agent-acp-models.test.ts) - the fake script and probe cases this task extends"
  - "[code://packages/agent-acp/src/models.ts#L1-L24](../../../../packages/agent-acp/src/models.ts#L1-L24) - the header that documents `agy`'s tab shape and gains the one-id shape"
---

## Objective

`opencode` and `kilo` list their models with no session, because their rows name `models: { args: ['models'] }`. The ids a probe answers are exactly the values a session's `model` option offers, and every other row keeps its models from a session.

## Files

- `UPDATE: packages/agent-acp/src/presets.ts:229-241` - add `models: { args: ['models'] }` to the `opencode` and `kilo` rows; each row now has a models reader beside its `args` and `env`.
- `UPDATE: packages/agent-acp/src/models.ts:1-24` - say in the header that a line may be an id alone, as `opencode models` and `kilo models` print it, and the name is then the id.
- `UPDATE: packages/agent-acp/test/agent-acp-models.test.ts` - add the captured `opencode` and `kilo` lines, the row declaration test and a probe case for a row on one of those commands.

## Steps

1. Add `models: { args: ['models'] }` to the `opencode` row in `packages/agent-acp/src/presets.ts`.
2. Add the same field to the `kilo` row.
3. Extend the header of `packages/agent-acp/src/models.ts` with the `<provider>/<model>` shape and the note that its name is its id.
4. Add `OPENCODE_MODELS` and `KILO_MODELS` fixtures to the test, copied from the runs on 2026-12-08. Include `opencode/big-pickle`, `kilo/~anthropic/claude-opus-latest` and `kilo/~deepseek/deepseek-flash-latest:tee`.
5. Assert `modelsIn(OPENCODE_MODELS)` answers one `{ id, name }` per line, with `name` equal to `id`, and the same for `KILO_MODELS`.
6. Change the row declaration test to expect `['antigravity', 'opencode', 'kilo']` from `presets`, and the same three rows to name a reader.
7. Add a probe case over a fake `opencode` that prints `OPENCODE_MODELS`. Assert its `models` are those ids and that `models` ran.
8. Add a case that a record on a command of its own with an `opencode`-shaped fake reads no models.

## Validation

- `node tools/test-run.mjs packages/agent-acp` passes, with the new cases in `agent-acp-models.test.ts`.
- `pnpm typecheck` passes.
- By hand: `opencode models` and `kilo models` still print one id per line, and neither command needs the network or a sign-in.

## Resume

