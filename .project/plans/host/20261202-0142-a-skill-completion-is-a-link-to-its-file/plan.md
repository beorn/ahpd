---
title: A skill completion is a link to its file
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/customizations-carry-vscodes-metadata.md
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1088-L1127](../../../../packages/sdk/src/host/sessionmethods.ts#L1088-L1127) - the skills a completion offers, from the session's leaves, each with its `uri`"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1188-L1225](../../../../packages/sdk/src/host/sessionmethods.ts#L1188-L1225) - every completion in the command shape, `isSkill` for a skill"
  - "[code://packages/agent-claude/src/session/customizations.ts#L170-L177](../../../../packages/agent-claude/src/session/customizations.ts#L170-L177) - a skill with no file, under `agent-builtin:`"
  - "[code://packages/sdk/src/host/attachments.ts#L100-L106](../../../../packages/sdk/src/host/attachments.ts#L100-L106) - `isRewritableAttachment`: any resource but a folder is written"
  - "[code://packages/sdk/src/host/attachments.ts#L118-L127](../../../../packages/sdk/src/host/attachments.ts#L118-L127) - `filesOf`: the files a message names, handed to a computer"
  - "[code://packages/sdk/src/resources/attachments.ts#L126-L143](../../../../packages/sdk/src/resources/attachments.ts#L126-L143) - `partsOf`, which names an unread resource to the agent as a reference"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostSkillCompletionProvider.ts#L71-L87 - the skill completion in the resource shape
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudePromptResolver.ts#L56 - Claude's prompt skips a skill resource
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/attachedLocalPaths.ts#L24 - a skill resource gets no read grant
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostSessionHandler.ts#L8731-L8743 - the window sends a skill resource only for a resource-shaped completion
---

## Goal

A skill offered in the `/` menu is a link to its `SKILL.md`, so VS Code's window shows a skill link that opens the file.
The agent still gets the skill as a slash command, and never gets the file as an attachment.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "displayKind" packages/sdk/src` - only `directory` is read; nothing knows `skill`.
- VS Code at `9f04a0193e28`: the window builds a skill resource only from a resource-shaped completion, so no window sends one to ahpd today.

### Runtime path

```
completions -> skill leaf with a file -> { type: 'resource', uri, label: '/name', displayKind: 'skill' } -> window
message -> attachments -> a skill resource skipped: no copy, no reference, no computer
```

### Gaps

- Every skill completion is a simple attachment with `_meta.command`.
- A `resource` attachment with `displayKind: 'skill'` would be written, named to the agent and handed to a computer.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A skill completion is VS Code's resource shape; its `_meta` holds `description` and `argumentHint` | Softov, in the brief, 2026-12-01 | 01 |
| A skill with no file, an `agent-builtin:` uri, or the backend-wide list with no `uri`, keeps the command shape | (defaulted: there is no file to link) | 01 |
| ahpd skips a `displayKind: 'skill'` resource: no copy, no reference to the agent, no file for a computer | Softov, in the brief, 2026-12-01 | 02 |
| ahpw's `host-commands.ts` reads the new shape, in a companion plan in ahpw's `composer` domain | Softov, in the brief, 2026-11-30; (defaulted: an ahpw plan, as earlier paired features) | - |

## Proposed architecture

- **Data flow** - `sessionmethods.ts` answers a skill with a file as a resource; `attachments.ts` and `resources/attachments.ts` skip it on the way back.
- **Layer responsibilities** - sdk only. The backend still runs the skill from the `/name` text of the message.
- **Source-of-truth files** - [`code://packages/sdk/src/host/sessionmethods.ts`](../../../../packages/sdk/src/host/sessionmethods.ts), [`code://packages/sdk/src/host/attachments.ts`](../../../../packages/sdk/src/host/attachments.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-skill-completion-is-a-resource](task-01-a-skill-completion-is-a-resource.md) | done | 02 |
| [02 - a-skill-resource-is-not-a-file](task-02-a-skill-resource-is-not-a-file.md) | done | - |

## Risks and tradeoffs

- ahpw reads completions in the command shape only, at ahpw `d452be4`. Merge the ahpw plan with this one, or ahpw's menu loses its skills.
- Task 02 goes first, so no build ever offers a skill resource that ahpd would then write.

## Resume state

- **Done so far:** planned 2026-12-02 from the brief; task 02 and then task 01 built.
- **Next action:** the reviewer runs the sdk suites and merges this with the ahpw companion plan.
- **Open questions:** none.
- **Watch out for:** the old shape, `_meta.uri` on a simple attachment, is deprecated in VS Code; do not send it. The ahpw companion plan must merge with this one, or ahpw's menu loses its skills. The VS Code copies of the four refs were not in `/home/softov/tmp/vscode-ref/`; the shapes come from the brief at `git://56177b1ec`.

## Final verification checklist

- [ ] VS Code's window shows a skill link from ahpd that opens `SKILL.md`, at 1.148 and at main.
- [ ] A message with a skill resource writes no file, and the agent's prompt names no reference to it.
- [ ] ahpw's `/` menu still lists and runs skills.
