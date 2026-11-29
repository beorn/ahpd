---
title: A quiet ACP server ends its turn
domain: acp
status: active
priority: high
created: 2026-11-28
revalidated: 2026-11-28
refs:
  - git://877b89012 - the last commit that holds the brief `an-acp-turn-ends-when-its-server-goes-quiet.md`
  - "[code://packages/agent-acp/src/session/opening.ts#L502](../../../../packages/agent-acp/src/session/opening.ts#L502) - `initialize`, awaited with no bound"
  - "[code://packages/agent-acp/src/session/opening.ts#L617-L626](../../../../packages/agent-acp/src/session/opening.ts#L617-L626) - `session/resume`, `session/load` and `session/new`, awaited with no bound"
  - "[code://packages/agent-acp/src/session/turn.ts#L481](../../../../packages/agent-acp/src/session/turn.ts#L481) - `session/prompt`, awaited with no bound"
  - "[code://packages/agent-claude/src/session/query.ts#L43-L51](../../../../packages/agent-claude/src/session/query.ts#L43-L51) - `HANDSHAKE_MS`, the sibling bound in the Claude backend"
  - "[code://packages/sdk/src/tools/clientcalls.ts#L118](../../../../packages/sdk/src/tools/clientcalls.ts#L118) - the 10 minute bound on a client tool call, where zero means no limit"
  - "[code://packages/agent-acp/test/fixtures/acp-server.mjs](../../../../packages/agent-acp/test/fixtures/acp-server.mjs) - the scripted ACP server the tests drive"
---

## Goal

An ACP chat never stays stuck on a server that stopped talking.
A turn whose server is silent past a bound fails with a reason that names the call, its age and the bound.
The chat then takes the next message.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `877b89012` and are in the brief at the `git://` ref.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Every opening call and every prompt has a silence bound, and a turn that passes it fails by name | Softov, 2026-11-28, asked for briefs 1 to 13 "fresh here" | 01, 02 |
| The bound is on silence: every message from the server restarts it | (defaulted: a long replay is not a stuck server) | 01, 02 |
| A prompt has the opening bound until its first output, and ten times it after | (defaulted: a model that reasons is quiet for minutes) | 02 |
| An open tool call is not silence, and has its own longer bound that its updates restart | (defaulted: a server running a build says nothing for minutes) | 02 |
| A wait on a person, a permission or a question, is not silence and no bound ends it | (defaulted: a person decides, and the session shows it needs input) | 02 |
| Options `openingQuietMs` 60000, `promptQuietMs` 600000 and `toolQuietMs` 900000; zero is no limit | (defaulted: the names say what is quiet; zero as `clientToolTimeoutMs` reads it) | 01, 02 |
| A turn is the chat's running turn only once its prompt is sent | (defaulted: a server that never comes up leaves no `activeTurn`) | 03 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - an-opening-call-has-a-silence-bound](task-01-an-opening-call-has-a-silence-bound.md) | done | - |
| [02 - a-prompt-has-a-silence-bound](task-02-a-prompt-has-a-silence-bound.md) | done | 01 |
| [03 - a-turn-runs-only-once-prompted](task-03-a-turn-runs-only-once-prompted.md) | dropped | 02 |

## Risks and tradeoffs

- A bound that is too short fails a slow but working server. - Each bound is an option, and zero turns it off.

## Resume state

- **Done so far:** tasks 01 and 02 on 2026-11-28, and task 03 dropped. [implemented.md](implemented.md) holds the checks.
- **Next action:** the PR, and Softov's review.
- **Open questions:** none.
- **Watch out for:** a load replays a conversation through `session/update`; those updates restart the clock, so the replay is not cut.

## Final verification checklist

- [ ] A silent server fails its turn by name at each bound.
- [ ] A working slow server, a long tool call and a pending permission are not cut.
- [ ] The agent-acp suite passes, and `check-windows` passes.
