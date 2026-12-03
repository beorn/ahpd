---
title: A plugin's commands are prompts
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/plugins/pluginparts.ts#L462-L509](../../../../packages/sdk/src/plugins/pluginparts.ts#L462-L509) - `partsOf`, where a part type is added"
  - "[code://packages/sdk/src/plugins/pluginparts.ts#L156](../../../../packages/sdk/src/plugins/pluginparts.ts#L156) - `placesFor`, a section's folders"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentPlugins/common/pluginParsers.ts#L1546-L1557 - VS Code's `commands/*.md` as `prompt` children
---

## Objective

Each `commands/*.md` file of a plugin is a `prompt` child, named by its file name without the extension.

## Files

- `UPDATE: packages/sdk/src/plugins/pluginparts.ts:462-509` - read the commands folder and add one `prompt` part per file.
- `UPDATE: packages/sdk/test/` - the plugin parts suite; find it with `rg -ln "partsOf" packages/sdk/test`.

## Steps

1. Read VS Code's `pluginParsers.ts` lines 1546 to 1557 at `9f04a0193e28` for the folder, the manifest key and the naming.
2. Find the files with `placesFor(dir, 'commands', manifest.commands)`, as `partsOf` finds agents.
3. Skip a file whose name starts with a dot.
4. Add a part of type `prompt`, named by the file name without `.md`, with the description from its frontmatter.
5. Add the prompt parts after the agents and the skills, in name order.

## Validation

- A plugin with `commands/review.md` and `commands/.hidden.md` has one `prompt` child named `review`.
- A plugin with no commands folder has the parts it had before.
- `pnpm -s typecheck` passes.

## Resume

Built 2026-12-02.
`partsOf` reads `commands/*.md` through `placesFor(dir, 'commands', manifest.commands)` and skips a dotfile.
It adds a `prompt` part after the agents and the skills, named without the file's `.md`.
The part is described by the file's frontmatter.
The Claude customizations plugin case now expects the command as a prompt beside the agent.
No commands folder means no prompt part, which the existing exact part lists already check.
