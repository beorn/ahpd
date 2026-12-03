---
title: A row whose agent is gone can be disposed
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-row-whose-agent-is-gone-can-be-disposed.md
  - git://0a4e5e621 - beorn's fork disposes a row whose agent is not loaded, with no backend delete
  - git://2bd750451 - beorn's fork marks the orphan's conversation id, so a later listing does not bring it back
  - git://7e3d57f33 - beorn's fork answers a subscribe to a marked id from its mark
  - https://github.com/ahpio/ahpd/issues/287 - beorn's report of `No agent for session` after a restart
  - "[code://packages/sdk/src/host/lifecycle.ts#L776-L787](../../../../packages/sdk/src/host/lifecycle.ts#L776-L787) - `mayDispose`, the owner check that reads the store"
  - "[code://packages/sdk/src/host/lifecycle.ts#L809-L945](../../../../packages/sdk/src/host/lifecycle.ts#L809-L945) - `removeSession`: the damaged-row branch, the refusal, and a normal dispose's cleanup"
  - "[code://packages/sdk/src/host/catalogue.ts#L1360-L1380](../../../../packages/sdk/src/host/catalogue.ts#L1360-L1380) - a row whose recorded agent is not served waits, with no owner"
  - "[code://packages/sdk/src/host/catalogue.ts#L1340-L1350](../../../../packages/sdk/src/host/catalogue.ts#L1340-L1350) - a chat's `backendId` is claimed only while the store holds the chat"
  - "[code://packages/sdk/src/host/chatrecord.ts#L149-L153](../../../../packages/sdk/src/host/chatrecord.ts#L149-L153) - `sessionBackendId`: the default chat's `backendId`, or the session id"
  - "[code://packages/sdk/src/host/snapshots.ts#L663-L670](../../../../packages/sdk/src/host/snapshots.ts#L663-L670) - a subscribe to a session whose agent is not served"
  - "[code://packages/sdk/src/host/history.ts#L419-L422](../../../../packages/sdk/src/host/history.ts#L419-L422) - `loadUnlisted`, the gate a durable unlist extends"
  - "[code://packages/sdk/src/types/sessions.ts#L685-L692](../../../../packages/sdk/src/types/sessions.ts#L685-L692) - `SessionStore.forget`"
  - "[code://packages/server/src/config.ts#L387-L396](../../../../packages/server/src/config.ts#L387-L396) - `silentClients` and `agentOffSessions`, the shape of a daemon key with named values"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L11986-L11989 - VS Code refuses to dispose a session whose provider is not registered
---

## Goal

A person can delete a session row whose agent the host no longer loads, when the owner turns a setting on.
The row goes with what ahpd made for it, no agent is asked to delete the conversation, and the row stays gone.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Gaps

- `removeSession` refuses a row with no live session and no owner, and a waiting row has no owner.
- ahpd has no mark for a disposed row, so a forgotten row comes back when a loaded agent lists its conversation.
- A forgotten row's chats are no longer claimed, so each peer chat's conversation could come back as a row of its own.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A daemon key `orphanSessions` takes `refuse` or `dispose`, and `refuse` is the default, as VS Code refuses | Softov, 2026-12-01: "orphanSessions refuse/dispose" | 01 |
| An orphan dispose removes what ahpd made: checkpoint refs, the scratch folder and the machine's hold; it skips only the agent's delete | Softov, 2026-12-01: "Remove ahpd's own leftovers" | 01 |
| The owner check of every dispose holds for an orphan row | Softov, 2026-12-01, in the brief | 01 |
| The store keeps a mark under the host's id and the conversation's own id; a listing skips it and a subscribe is refused before any backend is asked | Softov, 2026-12-01, in the brief | 02 |
| A session made again on a marked id clears the mark | Softov, 2026-12-01, in the brief | 02 |
| Unlist, which drops a row and keeps the agent's conversation, is not part of this plan | Softov, 2026-12-01, in the brief | - |
| A waiting row always knows its conversation's own id | [code://packages/sdk/src/host/chatrecord.ts#L149-L153](../../../../packages/sdk/src/host/chatrecord.ts#L149-L153) | 02 |
| The mark covers every chat's `backendId`, not only the session's | (defaulted: otherwise a peer chat comes back as a row) | 02 |
| `disposeSession` answers `null`, as AHP's does, with no `disposed-orphan` result | (defaulted: no field AHP lacks) | 01 |
| A subscribe to a marked id is `SessionNotFound`, the code today's refusal uses | (defaulted: the code a client already takes as final) | 02 |
| `createSession` or `vscode/importSession` naming a marked id clears the mark | (defaulted: both make a session on an id) | 02 |
| The mark is kept in the session store, beside the rows | (defaulted: as beorn's `unlisted.json`) | 02 |
| The key is a live daemon key, read at each dispose | (defaulted: the shape of `silentClients`) | 01 |

## Proposed architecture

- **Data flow** - `removeSession` takes an orphan branch when the row waits for its agent and the key is `dispose`. The branch writes the mark, then forgets the row as a normal dispose does.
- **State flow** - the store holds the marks; the catalogue and the subscribe path read them.
- **Layer responsibilities** - sdk: the dispose, the store's mark, the listing and the subscribe · server: the key · docs: `CONFIGURE.md`, `HOST.md`.
- **Source-of-truth files** - [`code://packages/sdk/src/host/lifecycle.ts`](../../../../packages/sdk/src/host/lifecycle.ts), [`code://packages/sdk/src/sessions/sessions.ts`](../../../../packages/sdk/src/sessions/sessions.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-setting-disposes-an-orphan-row](task-01-a-setting-disposes-an-orphan-row.md) | done | - |
| [02 - a-disposed-orphan-stays-gone](task-02-a-disposed-orphan-stays-gone.md) | done | 01 |

## Risks and tradeoffs

- The conversation stays in the agent's own store with no row in ahpd. - The person chose the dispose, and unlist waits as a later idea.
- Removing the checkpoint refs cannot be undone. - Only under `dispose`, and the row never comes back to use them.
- `host/20261129-0131-a-plugin-session-is-reserved-before-it-starts` changes the session store too. - The mark is a new method, so the two meet only at merge.

## Resume state

- **Done so far:** both tasks: the `orphanSessions` key, the orphan branch of `removeSession`, and the store's mark.
- **Next action:** none. The plan waits for review.
- **Open questions:** none.
- **Watch out for:** read the chats and the folder before the row is forgotten, as `removeSession` does today.
  The forget drops the record they come from.

## Final verification checklist

- [ ] Under `refuse`, an orphan dispose is refused with `No agent for session`, as today.
- [ ] Under `dispose`, the row goes from every client, and no agent is asked to delete.
- [ ] A listing after the dispose, by any loaded agent, does not bring the row or a peer chat back.
- [ ] A subscribe to the disposed id is refused before any backend is asked.
- [ ] The sdk and server suites pass, and `check-windows` passes.
