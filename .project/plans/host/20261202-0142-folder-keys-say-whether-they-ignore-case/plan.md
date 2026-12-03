---
title: The host says whether folder keys ignore case
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/the-host-says-whether-folder-keys-ignore-case.md
  - "[code://packages/sdk/src/host/facts.ts#L159-L199](../../../../packages/sdk/src/host/facts.ts#L159-L199) - the folder keys and scope ids ahpd publishes today"
  - "[code://packages/sdk/src/resources/fileuri.ts#L102](../../../../packages/sdk/src/resources/fileuri.ts#L102) - `uriOf`, `pathToFileURL(path).href`, the spelling of a key today"
  - "[code://packages/sdk/test/host-github.test.ts#L125-L175](../../../../packages/sdk/test/host-github.test.ts#L125-L175) - the cases that pin `workingDirectoryKeys` today"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentWorkingDirectoryKeyPolicyMeta.ts#L6-L28 - the key `vscode.workingDirectoryKeyPolicy` and its two values
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostWorkingDirectories.ts#L24-L35 - a folder key is the URI's comparison key, and a scope id is the SHA-1 of the sorted keys
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/base/common/resources.ts#L162-L166 - `getComparisonKey`, which is `URI.toString()` with the path folded or not
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/base/common/uri.ts#L544-L568 - `encodeURIComponentFast`, which encodes every character that is not unreserved
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/state/sessionState.ts#L1131-L1141 - the window's comparer for each policy
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/state/sessionState.ts#L1801-L1802 - a recorded key is read first, by the exact folder string
---

## Goal

A VS Code window on any OS finds the Git facts an ahpd host writes for a folder.
The host says in `vscode.workingDirectoryKeyPolicy` that its keys match case.
It spells each folder key and scope id as VS Code spells them, so a key the window derives is the key ahpd wrote.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "workingDirectoryKeyPolicy" packages` - nothing.
- `rg "workingDirectoryKeys|workingDirectoryScopeIds|githubData|gitData" /github/ahpw/src` - nothing: ahpw derives no folder key at `d452be4`.

### Runtime path

```
facts.ts metaOf -> session _meta (state, summary, session/metaChanged) -> window readWorkingDirectoryKey -> recorded key, else derived with the host's policy
```

### Gaps

- No session carries `vscode.workingDirectoryKeyPolicy`.
- `uriOf` leaves `: ( ) @ + , ; = ! $ & ' * [ ]` raw and writes a Windows drive as `C:`.
- VS Code encodes those characters and lowercases the drive as `c%3A`, so a derived key misses ahpd's key.
- A scope id hashes the raw folder strings, not their keys.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Every session with a folder carries `vscode.workingDirectoryKeyPolicy: matchCase`, on every OS | (defaulted, 2026-12-01, in the brief: ahpd's keys are exact) | 01 |
| Keys and scope ids use VS Code's `URI.toString` spelling, matching case | Softov, 2026-12-01: "VS Code's spelling" | 01 |
| The policy is written on a session with a folder even when it has no GitHub facts | (defaulted: VS Code writes it with the identities, not with the facts) | 01 |
| `workingDirectoryKeys` stays keyed by the folder string the session lists, and its value is the new key | [code://packages/sdk/src/host/facts.ts#L189-L194](../../../../packages/sdk/src/host/facts.ts#L189-L194) | 01 |

## Proposed architecture

- **Data flow** - `facts.ts` computes one key per folder with a shared helper, and the scope id from the sorted, distinct keys.
- **State flow** - nothing is stored; the key is computed each time `_meta` is composed.
- **Layer responsibilities** - sdk: the helper in `resources/fileuri.ts` and its use in `host/facts.ts`.
- **Source-of-truth files** - [`code://packages/sdk/src/host/facts.ts`](../../../../packages/sdk/src/host/facts.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-host-says-its-key-policy](task-01-the-host-says-its-key-policy.md) | done | - |

## Risks and tradeoffs

- A key changes for a folder with those characters, and on a Windows host. - A window reads the new key at the next `_meta` update.
- Plan [each-folder-has-its-own-git-state](../20261202-0142-each-folder-has-its-own-git-state/plan.md) adds keys beside these. - It uses the same helper.

## Resume state

- **Done so far:** task 01, every step.
- **Next action:** Softov's review. The reviewer ran the sdk, server and computer suites on 2026-12-02. The policy on every session's `_meta` met three test files that expected none: the protocol's own cases now compare without the host's own key, and `sessions.test.ts` and `session-import.test.ts` expect it; all pass.
- **Open questions:** none.
- **Watch out for:** `check-windows` and the sdk suite are unrun here; each changed test file passes alone.

## Final verification checklist

- [x] A session with a folder carries `vscode.workingDirectoryKeyPolicy: matchCase`.
- [x] A folder named `a(1)` has the key `file:///.../a%281%29`, as VS Code derives it.
- [x] A scope id equals VS Code's `getWorkingDirectoryScopeId` with match case for the same folders.
- [ ] The sdk suite passes, and `check-windows` passes.
