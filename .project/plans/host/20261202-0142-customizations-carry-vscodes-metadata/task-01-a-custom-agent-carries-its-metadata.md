---
title: A custom agent carries its metadata
status: done
depends: []
layer: "sdk, agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/customizations.ts#L376-L389](../../../../packages/agent-claude/src/session/customizations.ts#L376-L389) - the agent leaf"
  - "[code://packages/agent-claude/src/session/disk.ts#L25-L36](../../../../packages/agent-claude/src/session/disk.ts#L25-L36) - `DiskFile`, which keeps a description and a rule's globs only"
  - "[code://packages/sdk/src/plugins/pluginparts.ts#L198-L277](../../../../packages/sdk/src/plugins/pluginparts.ts#L198-L277) - the plugin frontmatter reader"
  - "[code://packages/sdk/src/plugins/pluginparts.ts#L420](../../../../packages/sdk/src/plugins/pluginparts.ts#L420) - `partOf`, which builds a plugin agent's part"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentPlugins/common/pluginParsers.ts#L1308-L1334 - the keys VS Code reads
---

## Objective

An agent from a Claude file or a plugin carries VS Code's agent keys in its `_meta`, and its first model in `model`.

## Files

- `CREATE: packages/sdk/src/vscode/agentcustomizationmeta.ts` - `agentMetaOf(fields)`, answering `model` and the `vscode.*` `_meta`.
- `UPDATE: packages/sdk/src/index.ts` - export `agentMetaOf` for agent-claude.
- `UPDATE: packages/sdk/src/plugins/pluginparts.ts:198-277` - keep the `vscode:` block's two fields, and give an agent part the helper's fields.
- `UPDATE: packages/agent-claude/src/session/disk.ts:25-36` - keep an agent file's metadata fields on `DiskFile`.
- `UPDATE: packages/agent-claude/src/session/customizations.ts:376-389` - spread the helper's answer into the agent leaf.
- `CREATE: packages/sdk/test/agentcustomizationmeta.test.ts` - the helper's cases.

## Steps

1. Write `agentMetaOf` with VS Code's keys: `model`, `reasoning-effort`, `model-policy`, `argument-hint`, and `vscode:` `welcome-message` and `assisted-approval-instructions`.
2. Take `model` as a string or a list, and put the first in `model`.
3. Put the list in `vscode.models` only for two models or more.
4. Fill `vscode.reasoningEffort` from `reasoning-effort`, else from a named `effort` level; drop an integer `effort`.
5. Keep `model-policy` only when it is `preferred` or `required`.
6. Teach the plugin reader to read the two fields under a `vscode:` map, and ignore any other nested field.
7. Keep the same fields on an agent's `DiskFile` in `disk.ts`, read through the plugin context's `parseYaml`.
8. Spread `agentMetaOf` into the Claude agent leaf and into a plugin agent's part.

## Validation

- `agentcustomizationmeta.test.ts`: one model, two models, `effort` alone, both effort keys, an integer `effort`, a bad policy, and the `vscode:` block.
- A plugin parts case: an agent file with `model: [a, b]` gives `model: a` and `vscode.models: [a, b]`.
- A Claude customizations case: a file agent with `argument-hint` carries `vscode.argumentHint`.
- `pnpm -s typecheck` and `pnpm boundary` pass.

## Resume

Built 2026-12-02.
`agentMetaOf` lives in `packages/sdk/src/vscode/agentcustomizationmeta.ts` and is exported from the sdk.
The plugin reader reads the two fields of a `vscode:` map and gives an agent part the helper's answer.
`DiskFile.fields` keeps an agent's whole frontmatter, read through `parseYaml`, and the Claude agent leaf spreads the helper's answer.
Tests: `packages/sdk/test/agentcustomizationmeta.test.ts`, a plugin parts case and a Claude customizations case.
A named `effort` is the SDK's five levels (`low`, `medium`, `high`, `xhigh`, `max`); any other text is dropped with an integer.
