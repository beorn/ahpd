---
title: A tool title is one short line
domain: acp
status: planned
priority: low
created: 2026-11-28
revalidated: 2026-11-28
refs:
  - git://877b89012 - the last commit that holds the brief `an-acp-tool-call-title-is-one-short-line.md`
  - "[code://packages/agent-acp/src/mapping.ts#L148-L160](../../../../packages/agent-acp/src/mapping.ts#L148-L160) - ACP's `title` as `displayName`"
  - "[code://packages/agent-acp/src/mapping.ts#L233](../../../../packages/agent-acp/src/mapping.ts#L233) - `invocationMessage`"
  - "[code://packages/agent-acp/src/mapping.ts#L345](../../../../packages/agent-acp/src/mapping.ts#L345) - `pastTenseMessage`"
---

## Goal

A person reads an ACP tool call by a short name.
Today Codex puts the whole shell script in the title, and ahpd shows it three times per call.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `877b89012` and are in the brief at the `git://` ref.

## Answers

| What | Source | Task |
| --- | --- | --- |
| `displayName` is the title's first line, cut at 80 characters with an ellipsis | Softov, 2026-11-28, asked for briefs 1 to 13 "fresh here" | 01 |
| The cut counts characters with `Array.from` | (defaulted: it never splits a surrogate pair) | 01 |
| The call keeps the whole title in its input | (defaulted: a client that opens the call reads the whole command) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-name-is-the-first-line](task-01-the-name-is-the-first-line.md) | done | - |

## Risks and tradeoffs

- A title whose first line is empty gives an empty name. - `glossOf` takes the first line that is not empty.

## Resume state

- **Done so far:** task 01; see [implemented.md](implemented.md).
- **Next action:** review the branch.
- **Open questions:** none.
- **Watch out for:** snapshots in the AHP test cases may hold the old long names; update only the ones agent-acp makes.

## Final verification checklist

- [ ] A long title shows as one short line.
- [ ] The agent-acp suite passes, and `check-windows` passes.
