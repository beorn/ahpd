---
title: A record lists its own folder
domain: acp
status: planned
priority: medium
created: 2026-11-28
revalidated: 2026-11-28
refs:
  - git://877b89012 - the last commit that holds the brief `an-acp-record-lists-its-own-folder.md`
  - "[code://packages/agent-acp/src/catalog.ts#L774](../../../../packages/agent-acp/src/catalog.ts#L774) - `session/list`, asked with no folder"
  - npm://@agentclientprotocol/sdk@1.8.0 - `ListSessionsRequest.cwd`, a filter by an absolute working directory
---

## Goal

A thread an ACP agent ran in one record's folder is listed under that record, and resumes there.
Today records that share one account each list every thread of it, and a thread goes to whichever lists it first.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `877b89012` and are in the brief at the `git://` ref.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A record with an absolute folder, on a server on this host, asks `session/list` with that `cwd` | Softov, 2026-11-28, chose "Own folder, plus recorded" | 01 |
| A session ahpd recorded in another folder is found by listing that folder | Softov, 2026-11-28, chose "Own folder, plus recorded" | 01 |
| No folder, a relative folder, or a server in a machine lists with no `cwd`, as today | (defaulted: a relative path is not a filter ACP takes) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-listing-asks-for-the-records-folder](task-01-a-listing-asks-for-the-records-folder.md) | done | - |

## Risks and tradeoffs

- A native thread started outside every record's folder is listed by no record. - That is the cost Softov chose.

## Resume state

- **Done so far:** task 01 is built, see [implemented.md](implemented.md).
- **Next action:** review the branch, and write the release note in `docs/updates/v0_16.md`.
- **Open questions:** none.
- **Watch out for:** a server that ignores `cwd` lists everything as before; the change only narrows.

## Final verification checklist

- [ ] Each record lists only its folder's threads, and recorded sessions are found.
- [ ] The agent-acp suite passes, and `check-windows` passes.
