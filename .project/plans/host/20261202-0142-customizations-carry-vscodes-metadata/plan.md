---
title: Customizations carry VS Code's metadata
domain: host
status: planned
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/customizations-carry-vscodes-metadata.md
  - "[code://packages/agent-claude/src/session/customizations.ts#L376-L389](../../../../packages/agent-claude/src/session/customizations.ts#L376-L389) - a Claude agent's row, with no `model` and no `_meta`"
  - "[code://packages/agent-claude/src/session/disk.ts#L121](../../../../packages/agent-claude/src/session/disk.ts#L121) - `frontmatterOf`, the flat fields Claude's files are read with"
  - "[code://packages/sdk/src/plugins/pluginparts.ts#L198-L277](../../../../packages/sdk/src/plugins/pluginparts.ts#L198-L277) - the plugin's own frontmatter reader, with no YAML dependency"
  - "[code://packages/sdk/src/plugins/pluginparts.ts#L462-L509](../../../../packages/sdk/src/plugins/pluginparts.ts#L462-L509) - `partsOf`: agents, skills, rules, hooks and servers, and no commands"
  - "[code://packages/sdk/src/host/tooling.ts#L1032-L1042](../../../../packages/sdk/src/host/tooling.ts#L1032-L1042) - `childrenAt`, a synced plugin's children named by the host's copy"
  - "[code://packages/sdk/src/host/tooling.ts#L195-L196](../../../../packages/sdk/src/host/tooling.ts#L195-L196) - `announced`, the plugin as the client announced it, with its own URI"
  - "[code://packages/sdk/src/vscode/skillcustomizationmeta.ts](../../../../packages/sdk/src/vscode/skillcustomizationmeta.ts) - the pattern for a `vscode.*` `_meta` helper in the sdk"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentCustomizationMeta.ts#L17-L38 - the agent `_meta` keys
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentCustomizationMeta.ts#L95-L106 - `withCustomizationSourceUri`, on every child but an MCP server
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentPlugins/common/pluginParsers.ts#L1308-L1334 - `parseAgentFile`, the frontmatter keys read
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentPlugins/common/pluginParsers.ts#L393-L405 - `makeAgentCustomization`, the `model` field and the `_meta`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentPlugins/common/pluginParsers.ts#L1546-L1557 - a plugin's `commands/*.md` as `prompt` children
  - npm://@anthropic-ai/claude-agent-sdk@0.3.325 - `AgentDefinition.effort` at `sdk.d.ts#L95`; the CLI binary reads an agent file's `model` as a string and its `effort`
---

## Goal

A custom agent read from a file tells a VS Code window its models, reasoning effort, model policy, input hint and empty-chat message.
A plugin's commands show as its prompts.
A child of a plugin the window synced names the window's own file, so the Customizations editor opens the right one.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "vscode.models|vscode.sourceUri|vscode.welcomeMessage" packages/` - nothing sets any of the keys.
- `rg -n "commands" packages/sdk/src/plugins/pluginparts.ts` - a plugin's `commands/` folder is not read.
- The Claude CLI binary of `claude-agent-sdk-linux-x64@0.3.325` - the agent parser reads `model` as a string, `effort` as a level or an integer, and no `model-policy`.

### Runtime path

```
agent file -> frontmatter reader -> agentMetaOf(fields) -> agent leaf { model, _meta } -> customizations -> window applies the keys
synced plugin -> partsOf(host copy) -> childrenAt -> child._meta['vscode.sourceUri'] = the client's file
```

### Gaps

- No agent row carries `model` or `_meta`.
- `Not found: a prompt part - searched "prompt" in packages/sdk/src/plugins/pluginparts.ts`.
- A synced child names the host's copy, not the client's file.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The host publishes the keys and applies no model or effort itself | Softov, 2026-12-01: "Publish only" | 01 |
| `reasoning-effort` fills `vscode.reasoningEffort`, and Claude's `effort` fills it when it is the only one | Softov, 2026-12-01: "Both, VS Code's first" | 01 |
| The keys are VS Code's, read from the frontmatter keys VS Code reads | Softov, in the brief, 2026-12-01 | 01 |
| The first model also goes in the protocol's `model` field, and `vscode.models` is set only for two models or more | (defaulted: as VS Code's `makeAgentCustomization`) | 01 |
| An integer `effort` is not sent | (defaulted: `vscode.reasoningEffort` is a string) | 01 |
| One function in the sdk builds the agent's `_meta`, used by agent-claude and by `pluginparts.ts` | (defaulted: code two places need is written once) | 01 |
| A plugin's `commands/*.md` is a `prompt` child, a dotfile skipped, named by the file name without its extension | (defaulted: as VS Code's parser) | 02 |
| Every child of a synced plugin but an MCP server carries `vscode.sourceUri`, the client's file | Softov, in the brief, 2026-12-01 | 03 |

## Proposed architecture

- **Data flow** - each frontmatter reader hands its fields to `agentMetaOf` in `packages/sdk/src/vscode/`, which answers `model` and `_meta`.
- **Layer responsibilities** - sdk: the helper, the plugin parts and the synced children · agent-claude: Claude's file agents.
- **Source-of-truth files** - `packages/sdk/src/vscode/agentcustomizationmeta.ts` (new), [`code://packages/sdk/src/plugins/pluginparts.ts`](../../../../packages/sdk/src/plugins/pluginparts.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-custom-agent-carries-its-metadata](task-01-a-custom-agent-carries-its-metadata.md) | todo | - |
| [02 - a-plugins-commands-are-prompts](task-02-a-plugins-commands-are-prompts.md) | todo | - |
| [03 - a-synced-child-names-the-clients-file](task-03-a-synced-child-names-the-clients-file.md) | todo | 02 |

## Risks and tradeoffs

- The plugin reader is line-based and does not read nested maps today. Task 01 extends it for the `vscode:` block only.
- `customizations.ts` is also changed by `claude/20261124-0943-an-mcp-servers-skills-show-and-load`, built and in review. Rebase on it before task 01.

## Resume state

- **Done so far:** planned 2026-12-02 from the brief.
- **Next action:** [task-01-a-custom-agent-carries-its-metadata.md](task-01-a-custom-agent-carries-its-metadata.md).
- **Open questions:** none.
- **Watch out for:** the Claude CLI reads its own `effort` key, not VS Code's `reasoning-effort`. Both are read here, VS Code's first.

## Final verification checklist

- [ ] A Claude file agent and a plugin agent with `model: [a, b]` carry `model: a` and `vscode.models`.
- [ ] A plugin's `commands/review.md` shows as a `prompt` child named `review`.
- [ ] A synced plugin's agent carries `vscode.sourceUri` with the client's file, and its MCP server does not.
