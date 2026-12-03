---
title: Each access decision is one line
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261202-0142-a-host-tool-names-its-path-inputs/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/one-access-model-with-ask-rules-first.md
  - "git://f64c574c1 - beorn's fork: one access line format, an actor on every line, and `ahpd audit`"
  - "git://3170cd1e6 - beorn's fork: one actor record, with how each id was proven, and one line per turn"
  - "[code://packages/sdk/src/host/admission.ts#L344-L352](../../../../packages/sdk/src/host/admission.ts#L344-L352) - `denied`, where a grant refusal is thrown and nothing is logged"
  - "[code://packages/sdk/src/log.ts#L12-L30](../../../../packages/sdk/src/log.ts#L12-L30) - the host's logger and its levels"
  - "[code://packages/server/src/config.ts#L885](../../../../packages/server/src/config.ts#L885) - `daemonLog`, the file the lines land in"
  - "[code://packages/server/src/commands/registry.ts#L30-L75](../../../../packages/server/src/commands/registry.ts#L30-L75) - where each verb is declared"
  - "[code://packages/server/src/commands/usage.ts](../../../../packages/server/src/commands/usage.ts) - a verb that reads a record and prints rows, the shape to copy"
---

## Goal

Each access decision the host makes is one line in the host log, with the actor who asked.
The decisions are the refusals of grants, folders, `session:others` and tool paths, and the allow of each write.
`ahpd audit` reads those lines back.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`. The brief this plan covers is in the first `git://` ref.

### Searches performed

- `rg "access deny|access allow|audit" packages` - none exists.
- `rg "RpcError\(-32009" packages/sdk/src/host` - the refusals the lines cover.

### Runtime path

```
admit / reaches / ownsSession / tool path check -> refusal or write -> access line (actor, decision, subject) -> daemon.log
ahpd audit -> reads daemon.log -> filters -> rows
```

### Gaps

- A refusal leaves only the error the client gets; the host log says nothing.
- No line names how the actor's id was proven.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Each access decision is one line with its actor, and `ahpd audit` reads the lines back | Softov, 2026-12-01, in the brief | 01, 02 |
| This part comes second of the three left | Softov, 2026-12-01: "Paths, lines, start line (Recommended)" | - |
| The lines are each refusal and the allow of each write | (defaulted: the brief's facts on beorn's fork) | 01 |
| The line format and the actor record are beorn's, from `git://f64c574c1` and `git://3170cd1e6` | (defaulted: a port keeps his lines readable by his tools) | 01 |
| A turn's start is one line, with its actor | (defaulted: as `git://3170cd1e6`) | 01 |
| A line holds no token and no secret | (defaulted: the daemon's log never holds a credential) | 01 |
| The proof by a deployment's own plugin in `git://951a7280b` is not taken | Softov, 2026-12-01, in the brief | - |

## Proposed architecture

- **Data flow** - `accessLine(actor, decision, subject, reason)` writes one line through the host's logger.
- **Event flow** - each refusal point and each write calls it before it answers.
- **State flow** - nothing kept; the log is the record.
- **Layer responsibilities** - sdk host: the lines. · server: `ahpd audit`.
- **Source-of-truth files** - [`code://packages/sdk/src/host/admission.ts`](../../../../packages/sdk/src/host/admission.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - an-access-line-names-its-actor](task-01-an-access-line-names-its-actor.md) | done | - |
| [02 - ahpd-audit-reads-the-lines](task-02-ahpd-audit-reads-the-lines.md) | done | 01 |

## Risks and tradeoffs

- A busy host writes many lines. A write's allow line is at `info`, so a log level of `warn` drops them; a refusal is at `warn`.

## Resume state

- **Done so far:** tasks 01 and 02, and the second round: every refusal point task 01 *Resume* lists is covered (served commands, session start and move, automations, lifecycle, workspace, the `spawn.ts` host-policy denial, and the HTTP command scopes). Each access refusal and each allowed write is one line, and `ahpd audit` reads them back. The plan stays `active` until a person checks the final list.
- **Next action:** check the final list below by hand, and read the points task 01 *Resume* leaves out on purpose.
- **Open questions:** none.
- **Watch out for:** the daemon log rotates at start; `ahpd audit` reads the moved file too.

## Final verification checklist

- [ ] A refused `resourceRead` writes one line with the person, the path and the rule.
- [ ] `ahpd audit` lists it.
