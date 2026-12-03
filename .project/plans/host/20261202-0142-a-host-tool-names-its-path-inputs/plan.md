---
title: A host tool names its path inputs
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261202-0142-a-person-reaches-only-their-folders/plan.md
  - plans/host/20261202-0142-a-folder-ask-rule-outranks-allow-all/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/one-access-model-with-ask-rules-first.md
  - "git://3555afd4e - beorn's fork: a host tool declares its path inputs, and a bounded role's call is held to its rules"
  - "git://aa1ae6469 - beorn's fork: a relative declared path is refused"
  - "git://1088714a0 - beorn's fork: `ahp_resource` and `create_session` declare their path inputs"
  - "git://1d28c148c - beorn's fork: the person's `/mcp` door keeps the tools' path inputs"
  - "[code://packages/sdk/src/types/host.ts#L1465-L1500](../../../../packages/sdk/src/types/host.ts#L1465-L1500) - `HostToolCommon`, where a tool says what it is"
  - "[code://packages/sdk/src/host/tooling.ts#L3055-L3070](../../../../packages/sdk/src/host/tooling.ts#L3055-L3070) - a session's host tool runs here"
  - "[code://packages/sdk/src/host/tooling.ts#L2889](../../../../packages/sdk/src/host/tooling.ts#L2889) - a sessionless host tool runs here"
  - "[code://packages/sdk/src/tools/index.ts#L39-L48](../../../../packages/sdk/src/tools/index.ts#L39-L48) - `ahp_resource`, `uri`"
  - "[code://packages/sdk/src/tools/session.ts#L626-L640](../../../../packages/sdk/src/tools/session.ts#L626-L640) - `create_session`, `workspace`"
  - "[code://packages/sdk/src/tools/session.ts#L830-L860](../../../../packages/sdk/src/tools/session.ts#L830-L860) - `set_workspace`, `workspaceFolder`"
  - "[code://packages/sdk/src/tools/comments.ts#L512-L517](../../../../packages/sdk/src/tools/comments.ts#L512-L517) - `addComment` `resourceUri` and `listComments` `resource`"
  - "[code://packages/bot/src/provider.ts#L271](../../../../packages/bot/src/provider.ts#L271) - a plugin tool's `workspace` input"
---

## Goal

A host tool says which of its inputs hold a path.
A call of such a tool in a session is held to the session owner's folders and ask rules, as the person's own commands are.
So an agent cannot read past its owner's folders through `ahp_resource` or start a session outside them.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`. The brief this plan covers is in the first `git://` ref.

### Searches performed

- `rg "properties:" packages/sdk/src/tools` - the inputs that take a path: `uri`, `workspace`, `workspaceFolder`, `resourceUri`, `resource`.
- `rg "registerTool" packages/*/src` - the bot, computer and tasks plugins register tools; bot's `workspace` and tasks' `folder` are paths.

### Runtime path

```
agent calls a host tool -> tooling.ts run -> declared path inputs -> reaches(owner) and ask rules -> run, or an error result
```

### Gaps

- No host tool declares its path inputs.
- A tool runs with the host's reach, whatever the session owner may reach.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A host tool declares its inputs that hold a path, and a bounded role's call is held to its rules | Softov, 2026-12-01, in the brief | 01, 02 |
| This part comes first of the three left, before access lines and the start line | Softov, 2026-12-01: "Paths, lines, start line (Recommended)" | - |
| A relative declared path is refused | (defaulted: as `git://aa1ae6469`) | 02 |
| A relative value of an input the tool resolves itself, `create_session`'s `workspace` as a project name, is not refused before the tool runs; the tool holds the folder it resolved through `ToolCall.reach` (`namesFolders`) | Softov, 2026-12-03: "Resolve, then check" | 02 |
| The rules are the session owner's, as for the person's own commands | (defaulted: the agent acts for the session's owner) | 02 |
| A path under an ask rule makes the call a managed ask, as in plan A | (defaulted: one rule for every path a person's work names) | 02 |
| A plugin's tool declares its own path inputs through the same field | (defaulted: one field for every host tool) | 01 |

## Proposed architecture

- **Data flow** - `HostToolCommon.paths` lists input names; tooling.ts reads them from the call's input.
- **Event flow** - before `run`, each named input passes `reaches` from [a-person-reaches-only-their-folders](../20261202-0142-a-person-reaches-only-their-folders/plan.md) for the session owner.
- **State flow** - nothing new.
- **Layer responsibilities** - sdk types: the field. · sdk tools: the declarations. · sdk host: the check. · bot, tasks: their declarations.
- **Source-of-truth files** - [`code://packages/sdk/src/host/tooling.ts`](../../../../packages/sdk/src/host/tooling.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-host-tool-declares-its-path-inputs](task-01-a-host-tool-declares-its-path-inputs.md) | done | - |
| [02 - a-bounded-call-stays-in-its-folders](task-02-a-bounded-call-stays-in-its-folders.md) | done | 01 |

## Risks and tradeoffs

- A tool that takes a path and does not declare it stays unbounded. A test lists every tool input whose name or description says path, folder, uri or workspace.

## Resume state

- **Done so far:** tasks 01 and 02.
- **Next action:** Softov's review.
- **Open questions:** none.
- **Watch out for:** `ahp_resource` also reads `vscode-agent-client://` URIs, which name no local path, so a URI of another scheme is skipped. `paths` takes a dotted name for an object input, as `scope.folder` of the plan tools. A relative path is refused only for a caller the host bounds, since `create_session`'s `workspace` also takes a project name and a host that bounds nothing keeps it. The bot's `workspace` at `packages/bot/src/provider.ts` is a field of a bot's record and not of a tool, so it declares nothing. A path under an ask rule is read in `spawn.ts` from the call's `toolInput`, for a tool this host offered.

## Final verification checklist

- [ ] A `member` session's agent gets an error from `ahp_resource` on `/etc/hostname` under `controlled`.
- [ ] The same call succeeds for a session of root.
