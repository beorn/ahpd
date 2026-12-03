---
title: A skill completion is a resource
status: done
depends:
  - task-02-a-skill-resource-is-not-a-file.md
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1088-L1127](../../../../packages/sdk/src/host/sessionmethods.ts#L1088-L1127) - the leaves the skills come from"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1188-L1225](../../../../packages/sdk/src/host/sessionmethods.ts#L1188-L1225) - the completion item"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostSkillCompletionProvider.ts#L71-L87 - the shape to copy
---

## Objective

A skill with a file is offered as `{type: 'resource', uri, label: '/name', displayKind: 'skill'}`, with `description` and `argumentHint` in `_meta`.

## Files

- `UPDATE: packages/sdk/src/host/sessionmethods.ts:1088-1127` - keep each skill leaf's `uri` beside its name.
- `UPDATE: packages/sdk/src/host/sessionmethods.ts:1188-1225` - answer a skill with a file in the resource shape.
- `UPDATE: packages/sdk/test/` - the completions suite; find it with `rg -ln "isSkill" packages/sdk/test`.

## Steps

1. Keep a map from skill name to its leaf's `uri` where `skillsOf` collects the names.
2. Treat a `uri` that is not `file:` as no file, `agent-builtin:` included.
3. Answer a skill with a file as VS Code's resource attachment, `label` `/name`, and `_meta` `description` and `argumentHint` only.
4. Keep the command shape, with `isSkill: true`, for a skill with no file and for every other command.

## Validation

- A session skill with a `SKILL.md` completes as a resource with `displayKind: 'skill'`.
- A built-in skill and a plain command keep the command shape.
- The insert text and the range stay as before.

## Resume

Done: `own` keeps each leaf's `uri`, and `skillsOf` maps a skill's name to its leaf's `uri`. A skill whose uri is `file:` answers `{type: 'resource', uri, label: '/name', displayKind: 'skill'}` with only `description` and `argumentHint` in `_meta`. A skill with no file, an `agent-builtin:` uri and every other command keep the command shape, and the insert text and range are unchanged. Test in `host-harness.test.ts`.
