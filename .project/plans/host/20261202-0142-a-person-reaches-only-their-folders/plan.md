---
title: A person reaches only their folders
domain: host
status: active
priority: high
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261202-0142-a-folder-ask-rule-outranks-allow-all/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/file-access-is-full-or-controlled.md
  - "git://bace757a9 - beorn's fork: files served only under the declared folders, resolved by realpath, `O_NOFOLLOW` on a read"
  - "[code://packages/sdk/src/resources/resources.ts#L9-L22](../../../../packages/sdk/src/resources/resources.ts#L9-L22) - the store serves the whole disk, and says why"
  - "[code://packages/sdk/src/resources/resources.ts#L102-L111](../../../../packages/sdk/src/resources/resources.ts#L102-L111) - `allowed`: absolute, resolved through links"
  - "[code://packages/sdk/src/host/resourcemethods.ts#L65-L82](../../../../packages/sdk/src/host/resourcemethods.ts#L65-L82) - `storeFor` and the `resource*` methods, with the connection's principal"
  - "[code://packages/sdk/src/types/resources.ts#L143-L155](../../../../packages/sdk/src/types/resources.ts#L143-L155) - the store's `list`, `read` and `resolve` take no principal"
  - "[code://packages/sdk/src/host/gate.ts#L50-L61](../../../../packages/sdk/src/host/gate.ts#L50-L61) - the `file:` grant of each `resource*` command"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1468-L1473](../../../../packages/sdk/src/host/sessionmethods.ts#L1468-L1473) - `createSession` takes its folders as given"
  - "[code://packages/sdk/src/host/terminals.ts#L771-L773](../../../../packages/sdk/src/host/terminals.ts#L771-L773) - `createTerminal` takes `cwd` as given"
  - "[code://packages/sdk/src/host/attachments.ts#L124](../../../../packages/sdk/src/host/attachments.ts#L124) - a message attachment reads any file URI"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L252-L260](../../../../packages/sdk/src/host/vscodemethods.ts#L252-L260) - `vscode/measureWorktreeDiskUsage` reads any folder"
  - "[code://packages/sdk/src/host/filecompletions.ts#L1-L17](../../../../packages/sdk/src/host/filecompletions.ts#L1-L17) - completions read only under a session's working folders"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1537-L1556](../../../../packages/sdk/src/plugins/plugins.ts#L1537-L1556) - a plugin's principal, `plugin:<name>`"
  - "[code://packages/server/src/commands/options.ts#L640-L646](../../../../packages/server/src/commands/options.ts#L640-L646) - `paths`, the folders the host serves"
  - "[code://packages/server/src/commands/options.ts#L1524-L1538](../../../../packages/server/src/commands/options.ts#L1524-L1538) - with no `paths`, the start folder"
  - "[code://packages/server/src/commands/configure.ts#L539-L543](../../../../packages/server/src/commands/configure.ts#L539-L543) - `ahpd configure` asks which folders to serve"
  - "[code://packages/server/src/commands/run.ts#L2356-L2404](../../../../packages/server/src/commands/run.ts#L2356-L2404) - the start's announcement"
  - "[code://docs/sdk/RESOURCES.md#L21](../../../../docs/sdk/RESOURCES.md#L21) - the docs say `file:` serves the whole filesystem"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/sessions/contrib/chat/browser/newSessionFolderQuickPickAction.ts#L116-L120 - VS Code's folder dialog, opened with no default folder
---

## Goal

A host chooses how much of the disk a connection reaches, with the setting `fileAccess`: `full` or `controlled`.
Under `controlled`, the default, a person reaches only the daemon's `paths` and the `folders` of their roles, teams, projects and own record.
Root and plugins reach the whole disk, and a host with no users file stays as it is.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`. The brief this plan covers is in the first `git://` ref.

### Searches performed

- `rg "localPath\(" packages/sdk/src/host` - every command that takes a path from a client.
- `rg "folders" packages/sdk/src/types/users.ts` - no record names a folder before plan A's task 01.

### Runtime path

```
resource* / createSession / createTerminal / attachments / measureWorktreeDiskUsage
-> host check: fileAccess, root, plugin, Principal folders -> realpath containment -> -32009, or the store
```

### Gaps

- The store cannot tell one person from another, and serves the whole disk.
- `createSession`, `createTerminal`, an attachment and `measureWorktreeDiskUsage` read any path.
- VS Code's folder dialog walks the disk from a folder it picks, which is not yet recorded.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A host setting with `full` and `controlled`, room for a third value later | Softov, 2026-12-01, in the brief | 02 |
| `full`: every admitted connection reaches the whole disk | Softov, 2026-12-01, in the brief | 03 |
| `controlled`: root reaches the whole disk, and a person reaches only their folders | Softov, 2026-12-01, in the brief | 03 |
| A person's folders are the union of `paths` and the `folders` of their roles, teams, projects and user record | Softov, 2026-12-01, in the brief | 01 |
| Roles are a list of `{ id, grants, folders, ask }`, and teams, projects and users take `folders` | Softov, 2026-12-01: "ok for roles becoming a list"; built in [a-folder-ask-rule-outranks-allow-all](../20261202-0142-a-folder-ask-rule-outranks-allow-all/plan.md) | 01 |
| The default is `controlled` | Softov, 2026-12-01, in the brief | 02 |
| A host with no users file trusts every connection, so `controlled` changes nothing there | Softov, 2026-12-01, in the brief (defaulted there) | 03 |
| `ahpd configure` asks for the value | Softov, 2026-12-01, in the brief | 02 |
| The check resolves links and `..` before it compares | Softov, 2026-12-01, in the brief | 03 |
| `controlled` also holds every path a person names: session folders, terminal cwd, attachments, worktree disk usage | Softov, 2026-12-01: "Every named path (Recommended)" | 04 |
| A plugin's connection reaches the whole disk | Softov, 2026-12-01: "The whole disk (Recommended)" | 03 |
| An existing host is told by a start line and the release notes | Softov, 2026-12-01: "Start line and changelog (Recommended)" | 02 |
| A parent of an allowed folder lists only the entries on the way down to it | Softov, 2026-12-01: "Only the way down (Recommended)" | 03 |
| The option is `fileAccess`, flag `--file-access` | (defaulted: the name of the setting the brief describes) | 02 |
| `paths` here is the daemon's own `paths`, with the start folder when none is named | (defaulted: [code://packages/server/src/commands/options.ts#L1524-L1538](../../../../packages/server/src/commands/options.ts#L1524-L1538)) | 01 |
| The check sits in the host, not the store, since the store takes no principal | [code://packages/sdk/src/types/resources.ts#L143-L155](../../../../packages/sdk/src/types/resources.ts#L143-L155) | 03 |
| A write, a delete and a move also check the final entry, and a read opens with `O_NOFOLLOW` | (defaulted: as `git://bace757a9`) | 03 |
| A refusal is `-32009` and names the folder rule it missed | (defaulted: as the other `file:` refusals) | 03 |
| A member's folder dialog opens in the first folder their own records name, their user record before their roles, teams and projects, and at the daemon's first `paths` entry when they name none; root, a plugin, `full` and a host with no users file open at the daemon's | Softov, 2026-12-02: "a member default folder can be their own first folder" | 03 |
| Completions follow the session folders, since they read only under them | [code://packages/sdk/src/host/filecompletions.ts#L1-L17](../../../../packages/sdk/src/host/filecompletions.ts#L1-L17) | 04 |

## Proposed architecture

- **Data flow** - the `Principal` answers `folders`, resolved by realpath. The host answers `reaches(principal, path)`.
- **Event flow** - each path command asks `reaches` before it calls its store or its port, and refuses with `-32009`.
- **State flow** - nothing is kept; the directory reads the users file on each question.
- **Layer responsibilities** - sdk access: `folders` on the `Principal`. · sdk host: `reaches` and its callers. · server: the option, configure and the start line.
- **Source-of-truth files** - [`code://packages/sdk/src/host/resourcemethods.ts`](../../../../packages/sdk/src/host/resourcemethods.ts), [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-record-names-its-folders](task-01-a-record-names-its-folders.md) | done | - |
| [02 - file-access-is-a-setting](task-02-file-access-is-a-setting.md) | done | 01 |
| [03 - a-file-command-stays-in-its-folders](task-03-a-file-command-stays-in-its-folders.md) | done | 02 |
| [04 - a-named-path-stays-in-its-folders](task-04-a-named-path-stays-in-its-folders.md) | done | 03 |
| [05 - the-docs-name-file-access](task-05-the-docs-name-file-access.md) | done | 04 |

## Risks and tradeoffs

- A shell or an agent runs as the daemon's user and reads what that user can. `controlled` bounds the paths a person names, not the agent; the docs say so.
- A person may meet a refusal before the operator reads the start line. The release notes name the change.
- The `ahp_resource` tool reads past a person's folders until [a-host-tool-names-its-path-inputs](../20261202-0142-a-host-tool-names-its-path-inputs/plan.md) is built.

## Resume state

- **Done so far:** task 01, a record names its folders; task 02, file access is a setting; task 03, a file command stays in its folders, and a member's folder dialog opens in their first folder; task 04, a named path stays in its folders; task 05, the docs name file access.
- **Next action:** none. The plan is built and stays `active` until Softov reviews it; the final verification checklist below is his to run against a real host.
- **Open questions:** none.
- **Watch out for:** the checklist below is unchecked on purpose - it names a real deployment (`/srv/app`, `/etc/hostname`, a VS Code folder dialog), and the tasks' tests cover the same cases on a fixture instead.

## Final verification checklist

- [ ] Under `controlled`, a `member` with `folders: ["/srv/app"]` reads `/srv/app/x` and is refused `/etc/hostname`.
- [ ] VS Code's folder dialog walks to `/srv/app` and shows nothing beside the way down.
- [ ] Root, a plugin and a host with no users file read `/etc/hostname`.
- [ ] A session, a terminal and an attachment outside the folders are refused.
