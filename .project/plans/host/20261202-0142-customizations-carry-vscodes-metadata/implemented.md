---
title: Customizations carry VS Code's metadata - implemented
date: 2026-12-02
refs:
  - git://e6cb14ef77d59264f5512a56b27c81164c84557c
  - "[code://packages/sdk/src/vscode/agentcustomizationmeta.ts](../../../../packages/sdk/src/vscode/agentcustomizationmeta.ts)"
  - "[code://packages/sdk/src/vscode/customizationsourceuri.ts](../../../../packages/sdk/src/vscode/customizationsourceuri.ts)"
  - "[code://packages/sdk/src/plugins/pluginparts.ts](../../../../packages/sdk/src/plugins/pluginparts.ts)"
---

A custom agent file now carries the `_meta` keys that VS Code reads.
A plugin's commands are prompts.
A plugin a window synced names that window's own file for each child.

## What was built

- [`code://packages/sdk/src/vscode/agentcustomizationmeta.ts`](../../../../packages/sdk/src/vscode/agentcustomizationmeta.ts) - `agentMetaOf`, one helper for the agent `_meta`: the first model, `vscode.models`, `vscode.reasoningEffort`, the model policy, the input hint and the empty-chat message.
- Claude's own `effort` fills the reasoning effort when it is the only one. A named `effort` is one of the five levels, and any other text is dropped.
- [`code://packages/agent-claude/src/session/disk.ts`](../../../../packages/agent-claude/src/session/disk.ts) and [`code://packages/agent-claude/src/session/customizations.ts`](../../../../packages/agent-claude/src/session/customizations.ts) - an agent file keeps its whole frontmatter, and the Claude agent spreads the helper's answer.
- [`code://packages/sdk/src/plugins/pluginparts.ts`](../../../../packages/sdk/src/plugins/pluginparts.ts) - a plugin's `commands/*.md` files are `prompt` parts named by the file, with dotfiles skipped.
- [`code://packages/sdk/src/vscode/customizationsourceuri.ts`](../../../../packages/sdk/src/vscode/customizationsourceuri.ts) - `withCustomizationSourceUri` adds `vscode.sourceUri` to each child of a synced plugin, but an MCP server.
- The host publishes the keys and applies no model or effort itself.

## Verified

- New cases in `agentcustomizationmeta.test.ts`, `pluginparts.test.ts`, `client-plugins-session.test.ts` and `customizations.test.ts`.
- Typecheck, boundary, and the sdk, server and agent-claude suites pass.
- The `_meta` keys were checked against VS Code's `agentCustomizationMeta.ts` at `9f04a0193e28`.

## Departures from the plan

- `disk.test.ts` was changed to expect the frontmatter `fields` an agent file now carries.
- `vscode.chatMode` is not set, because it marks the host's own Ask mode.

## Left for later

- Nothing.
