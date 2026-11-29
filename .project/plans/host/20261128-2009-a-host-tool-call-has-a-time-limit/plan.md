---
title: A host tool call has a time limit
domain: host
status: planned
priority: medium
created: 2026-11-28
revalidated: 2026-11-28
refs:
  - git://877b89012 - the last commit that holds the brief `a-host-tool-call-has-a-time-limit.md`
  - "[code://packages/sdk/src/tools/server.ts#L268-L289](../../../../packages/sdk/src/tools/server.ts#L268-L289) - `tools/call`, which awaits a host tool with no bound"
  - "[code://packages/sdk/src/tools/clientcalls.ts#L118-L200](../../../../packages/sdk/src/tools/clientcalls.ts#L118-L200) - the bound a client tool call has"
  - "[code://packages/sdk/src/types/host.ts#L978](../../../../packages/sdk/src/types/host.ts#L978) - `clientToolTimeoutMs`, the option"
---

## Goal

A call to one of ahpd's own MCP tools that never finishes ends with an error the model can read.
A client's tool call already ends that way.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `877b89012` and are in the brief at the `git://` ref.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A host tool call races `clientToolTimeoutMs`, 10 minutes by default, zero no limit | (defaulted: the sibling pattern, so both kinds of call end the same way) | 01 |
| When it runs out the call answers `isError`, naming the tool and the bound, and the host logs it once | Softov, 2026-11-28, asked for briefs 1 to 13 "fresh here" | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-host-tool-call-runs-out](task-01-a-host-tool-call-runs-out.md) | done | - |

## Risks and tradeoffs

- A host tool that is slow but working stops at 10 minutes. - The option of a client tool raises it, and zero removes it.

## Resume state

- **Done so far:** task 01 is built; see [implemented.md](implemented.md).
- **Next action:** review the branch, then add the release note at merge.
- **Open questions:** none.
- **Watch out for:** the late result of a tool that ran out is dropped; do not write it after the error answer.

## Final verification checklist

- [x] A hung host tool call ends with `isError`.
- [ ] The sdk suite passes, and `check-windows` passes.
