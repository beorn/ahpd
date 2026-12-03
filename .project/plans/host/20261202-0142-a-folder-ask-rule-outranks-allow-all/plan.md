---
title: A folder's ask rule outranks Allow All
domain: host
status: active
priority: high
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/one-access-model-with-ask-rules-first.md
  - "git://16f258dbe - beorn's fork: an `ask:` rule is a managed ask that Allow All and `autoApprove` cannot answer"
  - "git://7bc3dbe29 - beorn's fork: `folder:` and `file:` rules, held by realpath"
  - "[code://packages/sdk/src/types/users.ts#L448-L475](../../../../packages/sdk/src/types/users.ts#L448-L475) - `UserFile`, with `roles` as a map of grants, and `Role`, already `{ id, grants }`"
  - "[code://packages/sdk/src/access/users.ts#L733-L764](../../../../packages/sdk/src/access/users.ts#L733-L764) - the read of the `roles` map"
  - "[code://packages/sdk/src/access/users.ts#L1627-L1665](../../../../packages/sdk/src/access/users.ts#L1627-L1665) - the roles listed, written and removed as a map"
  - "[code://packages/sdk/src/access/people.ts#L1-L33](../../../../packages/sdk/src/access/people.ts#L1-L33) - the `user:`, `team:`, `project:` and `role:` schemes, which serve each record as its JSON"
  - "[code://packages/sdk/src/host/spawn.ts#L643-L725](../../../../packages/sdk/src/host/spawn.ts#L643-L725) - the approval path: managed rules, the managed ask, then auto-approval"
  - "[code://packages/sdk/src/host/spawn.ts#L1474](../../../../packages/sdk/src/host/spawn.ts#L1474) - the start's policy, built where the session's owner is known"
  - "[code://packages/sdk/src/host/permissions.ts#L51](../../../../packages/sdk/src/host/permissions.ts#L51) - `MANAGED_CONFIRMATION_OPTIONS`: Allow Once and Skip"
  - "[code://packages/sdk/src/types/permissions.ts#L19-L27](../../../../packages/sdk/src/types/permissions.ts#L19-L27) - `ManagedSettingsPermissions`, with its `ask` list in the `Read` and `Write` grammar"
  - "[code://packages/sdk/src/types/host.ts#L1054-L1064](../../../../packages/sdk/src/types/host.ts#L1054-L1064) - `managedSettingsPermissions`, the operator's rules for everyone"
  - "[code://packages/agent-claude/src/managed.ts#L1-L21](../../../../packages/agent-claude/src/managed.ts#L1-L21) - Claude's CLI holds managed rules on the calls it answers without `canUseTool`"
  - "[code://packages/agent-claude/src/managed.ts#L87-L100](../../../../packages/agent-claude/src/managed.ts#L87-L100) - a managed `Read` or `Write` rule in Claude's grammar"
  - "[code://docs/server/USERS.md](../../../../docs/server/USERS.md) - the users file, as the docs describe it"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/sessionPermissions.ts#L584-L613 - VS Code answers a managed ask with one-time options only
---

## Goal

An operator can mark a folder or a file so that every tool call on it asks a person.
The mark is an ask rule on a role, a team, a project or a person's own record in the users file.
Allow All and the session's `autoApprove` cannot answer such a question, and the person gets Allow Once and Skip only.
This is the first part of the access model, as the brief names it.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`. The brief this plan covers is in the first `git://` ref.

### Searches performed

- `rg "ask:" packages/sdk/src/access` - no ask rule exists on any record.
- `rg "roles" packages/sdk/src/access/users.ts` - every reader and writer of the `roles` map.
- `rg "canUseTool" packages/agent-claude/src` - Claude asks the host only for the calls its CLI does not answer itself.

### Runtime path

```
users file -> fileUsers reads roles, teams, projects, users -> Principal of the session owner
-> spawn.ts approval: managed rules + the owner's ask rules -> managedApprovalRequired -> Allow Once / Skip
-> spawn.ts start: the owner's ask rules in Start.managedSettings -> agent-claude managed.ts -> the CLI asks
```

### Gaps

- `roles` is a map of grant lists, so a role cannot carry a list of folders or ask rules.
- A team and a project hold an `id` and a `title` only.
- The host's managed ask reads the operator's rules for everyone, never a person's role.
- Claude answers reads in its working folder without asking the host, so a rule checked only by the host misses them.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Ask rules and `session:others` are the first parts a plan takes | Softov, 2026-12-01, in the brief | 01, 02, 03, 04 |
| `roles` becomes a list of records, `[{ id, grants, folders, ask }]` | Softov, 2026-12-01: "ok for roles becoming a list" | 01 |
| An upgraded host reads both forms of `roles`, today's map and the list, and an `ahpd` command that writes the users file writes roles as a list | Softov, 2026-12-01: "Read both, write the list" | 01, 04 |
| Teams, projects and users take `folders` and `ask` too, so every record has the same shape | Softov, 2026-12-01: "ok for roles becoming a list" | 01 |
| Ask rules for everyone stay in config.json's `managedSettingsPermissions.ask`, in its `Read(...)` and `Write(...)` grammar; no new key | Softov, 2026-12-01: "recorded on the user file. the everyone is the config.json that already exists" | - |
| An ask entry is `folder:<path>` or `file:<path>` | Softov, 2026-12-01, in the brief: `ask:folder:<path>` and `ask:file:<path>`, as `git://16f258dbe` | 01 |
| The host hands the ask rules to Claude's managed settings | Softov, 2026-12-01: "Hand them to Claude (Recommended)" | 03 |
| A managed ask from an ask rule keeps waiting after a grant | Softov, 2026-12-01: "It keeps waiting (Recommended)"; built in [approvals-follow-vscode](../20261202-0142-approvals-follow-vscode/plan.md) | - |
| The rules that apply are the session owner's: their roles, teams, projects and own record | (defaulted: spawn.ts already reads the owner's own rules through `personRulesOf`, and `git://16f258dbe` reads the owner's) | 02 |
| An ask-rule question offers Allow Once and Skip only | [code://packages/sdk/src/host/permissions.ts#L51](../../../../packages/sdk/src/host/permissions.ts#L51) | 02 |
| A deny rule still wins over an ask rule, and a person's own `ask` in `permissions` keeps today's meaning | (defaulted: as `git://16f258dbe`) | 02 |
| A path is inside a rule when its realpath is the rule's path or under it; a `..` or a link that leaves it is outside | (defaulted: as `git://7bc3dbe29`) | 02 |
| Under `managedRules: handed` the host checks no ask rule, as it checks none of the operator's | (defaulted: the ask rules ride the managed rules, so they follow the same switch) | 02 |
| `folders` is declared here and read by [a-person-reaches-only-their-folders](../20261202-0142-a-person-reaches-only-their-folders/plan.md) | (defaulted: one shape for the two lists, made once) | 01 |

## Proposed architecture

- **Data flow** - the users file gives each record an `ask` list. The `Principal` answers the ask rules its roles, teams, projects and record hold.
- **Event flow** - a tool question reaches spawn.ts. The owner's ask rules join the managed `ask` rules the host checks, before auto-approval.
- **State flow** - nothing is kept: the directory reads the file on every question, as it does for grants.
- **Layer responsibilities** - sdk access: the record shape and the `Principal`. · sdk host: the managed ask and the start's managed settings. · agent-claude: unchanged.
- **Source-of-truth files** - [`code://packages/sdk/src/types/users.ts`](../../../../packages/sdk/src/types/users.ts), [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-record-holds-ask-rules](task-01-a-record-holds-ask-rules.md) | done | - |
| [02 - an-ask-path-is-a-managed-ask](task-02-an-ask-path-is-a-managed-ask.md) | done | 01 |
| [03 - claude-is-handed-the-ask-rules](task-03-claude-is-handed-the-ask-rules.md) | done | 02 |
| [04 - the-docs-name-ask-rules](task-04-the-docs-name-ask-rules.md) | done | 03 |

## Risks and tradeoffs

- ACP, pi and cofold ask the host only when they choose to, so an ask rule covers what they ask about and nothing more. The docs say so.
- beorn's fork writes the rules as strings in a role's grant list. A merge of his users file meets a different shape.

## Resume state

- **Done so far:** tasks 01, 02, 03 and 04.
- **Next action:** Softov's review. The reviewer ran the sdk, agent-claude, server and computer suites on 2026-12-02, and all pass.
- **Open questions:** none.
- **Watch out for:** the role list also overrides a built-in role of the same `id`, as the map does today. A Windows path is handed to Claude as written, such as `Read(C:\x/**)`, since `agent-claude/src/managed.ts` reads only POSIX paths; whether Claude on Windows reads that form is not checked, and the host's own check covers Windows either way.

## Final verification checklist

- [ ] A role, a team, a project and a user with `ask: ["folder:/srv/x"]` make a read under `/srv/x` ask, with Allow Once and Skip.
- [ ] Allow All and the session's `autoApprove` leave that question waiting.
- [ ] A deny rule on the same path refuses the call.
- [ ] A Claude session asks for a read under the folder, inside its working folder too.
