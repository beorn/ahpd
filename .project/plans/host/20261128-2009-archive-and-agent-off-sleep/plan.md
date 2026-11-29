---
title: Archive and agent-off sleep
domain: host
status: planned
priority: medium
created: 2026-11-28
revalidated: 2026-11-28
requires:
  - plans/host/20261128-2009-a-plugin-is-held-to-its-grants/plan.md
refs:
  - git://877b89012 - the last commit that holds the brief `an-archived-chat-that-never-spoke-stops-its-agent.md and turning-an-agent-off-puts-its-sessions-to-sleep.md`
  - git://9f1716148 - beorn's fork: an archived session whose chat never spoke sleeps
  - git://e1b7097f2 - beorn's fork: an archive offered again asks for the sleep again
  - git://39f5cc389 - beorn's fork: a disable sleeps a quiet session at once, and a busy one after its turn
  - "[code://packages/sdk/src/host/chatactions.ts#L55-L78](../../../../packages/sdk/src/host/chatactions.ts#L55-L78) - the archive flag, which asks for a sleep and swallows a refusal"
  - "[code://packages/sdk/src/host/sleep.ts#L181-L208](../../../../packages/sdk/src/host/sleep.ts#L181-L208) - `quiet` and `sleep`"
  - "[code://packages/sdk/src/agents/channel.ts#L45-L47](../../../../packages/sdk/src/agents/channel.ts#L45-L47) - `x-ahpd/agents/disable`"
  - "[code://.project/plans/plugin/20261111-0032-an-agent-or-connector-turns-off/plan.md](../../../../.project/plans/plugin/20261111-0032-an-agent-or-connector-turns-off/plan.md) - the built plan, where a disable lets a running session finish"
---

## Goal

An archive stops every agent of the session, whether its chat spoke or not.
Turning an agent off puts its sessions to sleep by default, or lets them finish, as a host setting says.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `877b89012` and are in the brief at the `git://` ref.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A sleep an archive asks for stops a chat with no turn; idle eviction keeps the rule | Softov, 2026-11-28, asked for briefs 1 to 13 "fresh here" | 01 |
| A refused sleep is logged with its reason | (defaulted: a swallowed refusal hid this) | 01 |
| An archive offered again asks for the sleep again; clients are not told of a flag that did not move | (defaulted: the latch is about dispatch) | 01 |
| A root config key `agentOffSessions` takes `sleep` or `finish` | Softov, 2026-11-28: "It could be configurable... Sleep or Finish" | 02 |
| The default is `sleep` | Softov, 2026-11-28, chose "Sleep by default" | 02 |
| The release notes say the default changed and how to keep `finish` | (defaulted: a changed default is said) | 02 |
| `finish` lets a running turn finish, then puts the session to sleep | Softov, 2026-11-29, chose "Finish, then sleep" | 03 |
| Turning the agent on again drops a pending sleep | the review of 2026-11-29, as beorn's 39f5cc389 drops it on a wake | 03 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - an-archive-stops-a-chat-that-never-spoke](task-01-an-archive-stops-a-chat-that-never-spoke.md) | done | - |
| [02 - turning-an-agent-off-sleeps-its-sessions](task-02-turning-an-agent-off-sleeps-its-sessions.md) | done | 01 |
| [03 - a-finished-turn-sleeps-its-session](task-03-a-finished-turn-sleeps-its-session.md) | done | 02 |

## Risks and tradeoffs

- A person who turns an agent off mid-turn loses that turn's remaining work. - `finish` keeps it, and the note says so.

## Resume state

- **Done so far:** tasks 01, 02 and 03 are built, see [implemented.md](implemented.md).
- **Next action:** the PR.
- **Open questions:** none.
- **Watch out for:** the grants plan changes `chatactions.ts` too; build this after it merges.

## Final verification checklist

- [x] An archive stops an agent whose chat never spoke.
- [x] A disable sleeps or finishes as the key says.
- [ ] The sdk and server suites pass, and `check-windows` passes.
