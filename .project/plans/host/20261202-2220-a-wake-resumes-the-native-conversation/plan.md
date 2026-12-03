---
title: A wake resumes the native conversation
domain: host
status: active
priority: high
created: 2026-12-02
revalidated: 2026-12-02
changes:
  - docs/sdk/SESSIONS.md
refs:
  - https://github.com/ahpio/ahpd/issues/627 - the report: a fresh ACP session whose first turn fails never wakes again
  - https://github.com/ahpio/ahpd/pull/246 - the fix that reads the recorded native id for the catalogue and the transcript
  - "[code://packages/sdk/src/host/spawn.ts#L2211-L2214](../../../../packages/sdk/src/host/spawn.ts#L2211-L2214) - every spawn writes `chatId ?? idOf(uri)`, so the default chat's record gets the host session id"
  - "[code://packages/sdk/src/host/spawn.ts#L1869-L1883](../../../../packages/sdk/src/host/spawn.ts#L1869-L1883) - the record takes the backend's `agentId()` only on `chat/turnComplete` and `chat/turnCancelled`"
  - "[code://packages/sdk/src/host/spawn.ts#L2102-L2105](../../../../packages/sdk/src/host/spawn.ts#L2102-L2105) - `onHandshake`, which ACP calls once `acpSessionId` is set"
  - "[code://packages/sdk/src/host/chatrecord.ts#L155-L210](../../../../packages/sdk/src/host/chatrecord.ts#L155-L210) - `keepChat`: a given `backendId` wins over `was?.backendId`"
  - "[code://packages/sdk/src/host/sleep.ts#L628-L643](../../../../packages/sdk/src/host/sleep.ts#L628-L643) - a wake resumes `lead.one.backendId` and hands spawn no `chatId` for the own default chat"
  - "[code://packages/sdk/src/host/channels.ts#L232-L233](../../../../packages/sdk/src/host/channels.ts#L232-L233) - `chatIdFor` answers `undefined` for the session's own default chat"
  - "[code://packages/agent-acp/src/session/opening.ts#L799-L886](../../../../packages/agent-acp/src/session/opening.ts#L799-L886) - ACP loads or resumes `start.resume`, or calls `session/new` when there is none"
  - "[code://packages/agent-acp/src/catalog.ts#L616-L619](../../../../packages/agent-acp/src/catalog.ts#L616-L619) - the pattern that reads `RequestError.resourceNotFound().code` from a failed load"
  - "[code://packages/agent-acp/test/fixtures/acp-server.mjs#L2124-L2160](../../../../packages/agent-acp/test/fixtures/acp-server.mjs#L2124-L2160) - the fake server: `--load-missing` answers -32002 to `session/load`; `session/resume` has no such flag"
---

## Goal

A session on a backend that names its own conversation, such as an ACP server, wakes into that conversation after a restart.
Today the record of its default chat can hold the host session id.
The wake then asks the server for a conversation that does not exist, and every later turn fails.
After this plan, the record holds the native id as soon as the backend names it, and a wake never writes over it.
A record that still holds the host session id, and names no conversation on the ACP server, opens a new conversation instead of failing.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `3f3f4f80a`.
The working tree has uncommitted changes to `spawn.ts` from plan `claude/20261202-0404-a-resumed-subagent-runs-in-its-chat`, which move the `spawn.ts` lines by about 28; the tasks name symbols, not lines.

### Searches performed

- `rg "keepChat" packages/sdk/src` - spawn, the turn end, `chatactions.ts` and `sessionmethods.ts` write the record; only spawn and the turn end touch the default chat's backend id.
- `rg "agentId: \(\)" packages/agent-*/src` - ACP answers `acpSessionId`, pi `live?.id`, Claude `sdkSessionId`, cofold `start.resume ?? start.chatId ?? idOf(uri)`.
- `rg "onHandshake" packages/*/src` - ACP, Claude and pi call it; ACP calls it after `acpSessionId` is set.
- `git show v0.16.0:packages/sdk/src/host/spawn.ts` - the same `chatId ?? idOf(uri)` is there, so 0.16.0 has the bug.

### Runtime path

```
first turn -> ACP session/new -> acpSessionId = <native> -> turn ends in chat/error -> record keeps <host id>
restart -> wake (sleep.ts) -> spawn resume: <host id> -> ACP session/load <host id> -> -32002 -> turn fails
```

A second path needs no failed turn:

```
turn completes -> record = <native> -> restart -> wake resumes <native> -> spawn keepChat writes <host id>
restart before a turn ends -> wake resumes <host id> -> -32002
```

### Gaps

- Spawn writes the host session id over a native id the record already holds.
- The record takes the native id only at a completed or cancelled turn, not when the backend names it.
- ACP has no answer for a resume of an id that names no conversation, so a record written by 0.15 or 0.16 stays broken.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Spawn passes `chatId` to `keepChat` unchanged, so `keepChat` keeps the recorded id and uses the host session id only for a new row | (defaulted: `keepChat` already falls back to `was?.backendId`, then `chatIdFor`, then the session id) | 01 |
| The record takes the backend's `agentId()` at `onHandshake` and at every turn end, `chat/error` included, through one shared function | (defaulted: these are the first moments the id exists; the existing turn-end check is the function to share) | 02 |
| When `session/load` or `session/resume` answers -32002 for an id equal to the host session id, ACP calls `session/new` and keeps the host's turns on screen | "ACP opens a new one (Recommended)", Softov, 2026-12-02 | 03 |
| A missing conversation under any other id fails as it does today | (defaulted: that id is a real native id, and a new conversation would hide its loss) | 03 |

## Proposed architecture

- **Data flow** - the backend's `agentId()` goes into the chat's row in the session store. A wake reads it there and gives it to spawn as `resume`.
- **Event flow** - `onHandshake` and the turn-end actions (`chat/turnComplete`, `chat/turnCancelled`, `chat/error`) call one function that writes the native id when it differs from the row.
- **State flow** - the row's `backendId` is the host session id until the backend names its own; after that, only a new native id changes it.
- **Layer responsibilities** - sdk: never writes the host session id over a native id · agent-acp: opens a new conversation when the host session id names none.
- **Source-of-truth files** - [`code://packages/sdk/src/host/chatrecord.ts`](../../../../packages/sdk/src/host/chatrecord.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-wake-keeps-the-recorded-id](task-01-a-wake-keeps-the-recorded-id.md) | done | - |
| [02 - the-native-id-is-kept-when-named](task-02-the-native-id-is-kept-when-named.md) | done | 01 |
| [03 - acp-opens-a-new-conversation](task-03-acp-opens-a-new-conversation.md) | done | 02 |

## Risks and tradeoffs

- A session opened from the ACP catalogue is named after its native id, so its host session id equals that id. If the server deleted that conversation, task 03 opens a new one instead of failing. The turns stay on screen, so this is accepted.
- On a record written by 0.15 or 0.16, the agent forgets the earlier turns, and the old native conversation stays on the server. Finding it would mean a guess, which the answer in task 03 rejects.
- `onHandshake` can run inside `create`, before the chat is held. The shared function does nothing then, and the turn end writes the id.
- A pi wake does not fail as an ACP one did. Pi takes the chat id or the host session id as its own for a new conversation. It opens a new one under an id it has no file for ([code://packages/agent-pi/src/backend.ts#L610-L618](../../../../packages/agent-pi/src/backend.ts#L610-L618)). Tasks 01 and 02 keep the id pi picks where it refuses the one offered.

## Resume state

- **Done so far:** tasks 01, 02 and 03, and the `keepChat` fallback task 01 needed for a new default chat row.
- **Next action:** none; every task is done and the plan awaits review.
- **Open questions:** none.
- **Watch out for:** the uncommitted `spawn.ts` changes of the subagent plan; build on top of them, do not revert them. Claude's and cofold's native id is usually the host session id. A test of this plan needs a fake backend whose `agentId()` differs.

## Final verification checklist

- [ ] A session that wakes twice with no turn between the wakes still resumes the native id.
- [ ] A first turn that ends in `chat/error` after the backend named its id leaves that id in the record.
- [ ] An ACP wake whose record holds the host session id, and whose server answers -32002, runs its next turn on a new conversation.
- [ ] An ACP wake of any other missing id fails as before.
- [ ] `pnpm typecheck`, `pnpm build`, `pnpm test packages/sdk/test` and `pnpm test packages/agent-acp/test` pass.
