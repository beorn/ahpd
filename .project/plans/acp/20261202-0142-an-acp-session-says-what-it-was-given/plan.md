---
title: An ACP session says what it was given
domain: acp
status: active
priority: low
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/an-acp-session-says-what-it-was-given.md
  - git://861b34309 - beorn's fork keeps the `_meta` of the ACP answer that opened the conversation
  - git://8d79ff977 - beorn's fork says on the session's `_meta` whether the host's tools were offered, and why not
  - "git://923c7472e - beorn's fork logs a session whose client declared tools that were left out"
  - git://47af0c017 - beorn's fork counts the ACP updates it did not draw
  - "[code://packages/agent-acp/src/session/opening.ts#L310-L403](../../../../packages/agent-acp/src/session/opening.ts#L310-L403) - `serversFor` decides whether the host's tools go to the server"
  - "[code://packages/agent-acp/src/session/opening.ts#L372](../../../../packages/agent-acp/src/session/opening.ts#L372) - `hostTools` off, or a host with no tools server, leaves the tools out and says nothing"
  - "[code://packages/agent-acp/src/session/opening.ts#L380](../../../../packages/agent-acp/src/session/opening.ts#L380) - an endpoint that cannot open leaves the tools out and says nothing"
  - "[code://packages/agent-acp/src/session/opening.ts#L770-L781](../../../../packages/agent-acp/src/session/opening.ts#L770-L781) - the call of `serversFor`, with its log and `leftOut` callbacks"
  - "[code://packages/agent-acp/src/session/opening.ts#L827-L886](../../../../packages/agent-acp/src/session/opening.ts#L827-L886) - the fork, resume, load and new answers, whose `_meta` is not read"
  - "[code://packages/agent-acp/src/session/opening.ts#L683-L691](../../../../packages/agent-acp/src/session/opening.ts#L683-L691) - an update from a server the session let go of is dropped"
  - "[code://packages/agent-acp/src/session/handlers.ts#L232-L234](../../../../packages/agent-acp/src/session/handlers.ts#L232-L234) - an update for another ACP session id is dropped"
  - "[code://packages/agent-acp/src/session.ts#L266-L299](../../../../packages/agent-acp/src/session.ts#L266-L299) - `sessionState` carries no `_meta`"
  - "[code://packages/agent-acp/src/session/context.ts#L65](../../../../packages/agent-acp/src/session/context.ts#L65) - `SessionContext`, where the session's state is held"
  - "[code://packages/sdk/src/host/facts.ts#L423-L429](../../../../packages/sdk/src/host/facts.ts#L423-L429) - `agentMeta` reads the backend's `_meta` off its session state"
  - "[code://packages/sdk/src/host/facts.ts#L478-L490](../../../../packages/sdk/src/host/facts.ts#L478-L490) - the host's keys win a clash with the backend's"
  - "[code://packages/sdk/src/host.ts#L1146-L1150](../../../../packages/sdk/src/host.ts#L1146-L1150) - a backend's `session/metaChanged` is said with the whole composed map"
  - "[code://packages/sdk/src/host/facts.ts#L34](../../../../packages/sdk/src/host/facts.ts#L34) - `ahpd.pullRequests`, a key of ahpd's own spelt with `ahpd.`"
  - "npm://@agentclientprotocol/sdk@1.8.0 - `NewSessionResponse`, `LoadSessionResponse`, `ResumeSessionResponse` and `ForkSessionResponse` each carry `_meta`"
  - https://github.com/microsoft/agent-host-protocol/blob/v1.1.0/types/channels-session/state.ts#L250-L257 - `SessionState._meta`, provider-specific keys a client may read
  - plans/acp/20261129-0949-an-acp-agent-reaches-mcp-through-the-host/plan.md - the plan that added `leftOut` and `proxied` to `serversFor`
---

## Goal

A client sees on an ACP session's state what the session got at its start.
It sees the `_meta` of the ACP answer that opened the conversation.
It sees whether the host's tools were offered and why not, and how many updates agent-acp dropped.
The host log says each reason the host's tools were left out.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Gaps

- agent-acp reads the session id, modes, config options and models from an opening answer, and drops its `_meta`.
- `serversFor` says nothing when `hostTools` is off, when the host has no tools server, or when the endpoint cannot open.
- agent-acp drops an update for another ACP session id, and one from a server it let go of, and counts neither.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The `_meta` of the opening answer is put on the session state's `_meta` unchanged | Softov, 2026-12-01, in the brief | 01 |
| A key the host sets wins over the same key from the server, as today | [code://packages/sdk/src/host/facts.ts#L478-L490](../../../../packages/sdk/src/host/facts.ts#L478-L490) | 01 |
| The key is `ahpd.hostTools`: `{ available: true }`, or `{ available: false, reason }` | Softov, 2026-12-01: "ahpd.hostTools" | 02 |
| A session of a host with no tools server carries no `ahpd.hostTools` | Softov, 2026-12-01, in the brief | 02 |
| `serversFor` logs every reason it leaves the host's tools out, once per session whose client declared tools | Softov, 2026-12-01, in the brief | 02 |
| The dropped updates are counted on the session's `_meta` as `ahpd.droppedUpdates` | Softov, 2026-12-01: "count them" | 03 |
| agent-acp's own keys win over the server's opening keys | (defaulted: agent-acp's keys are facts the server cannot know) | 01, 02 |
| A newer opening answer, from a reopened dead server or a load, replaces the kept map whole | (defaulted: the map describes the conversation as it is now) | 01 |
| A change to the map is said with `session/metaChanged`, which the host fills from `sessionState()` | [code://packages/sdk/src/host.ts#L1146-L1150](../../../../packages/sdk/src/host.ts#L1146-L1150) | 01, 02, 03 |
| The reasons are beorn's words from `git://8d79ff977` | (defaulted: the fork's tested text) | 02 |
| The count starts at zero with each server process, as beorn's | (defaulted: the reference's rule) | 03 |
| `ahpd.droppedUpdates` is absent while the count is zero | (defaulted: as `sessionState` sets `inputNeeded` only while there is any) | 03 |
| An update dropped after the session is disposed is not counted | (defaulted: no client reads that session) | 03 |

## Proposed architecture

- **Data flow** - `opening.ts` keeps the opening answer's `_meta` and the host tools answer on the context. `handlers.ts` and the let-go handler count their drops there.
- **State flow** - `sessionState()` lays the three on `_meta`; each change emits `session/metaChanged`.
- **Layer responsibilities** - agent-acp only. The host already composes a backend's `_meta`.
- **Source-of-truth files** - [`code://packages/agent-acp/src/session/opening.ts`](../../../../packages/agent-acp/src/session/opening.ts), [`code://packages/agent-acp/src/session.ts`](../../../../packages/agent-acp/src/session.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-opening-answers-meta-is-kept](task-01-the-opening-answers-meta-is-kept.md) | done | - |
| [02 - a-session-says-whether-it-has-host-tools](task-02-a-session-says-whether-it-has-host-tools.md) | done | 01 |
| [03 - dropped-updates-are-counted](task-03-dropped-updates-are-counted.md) | done | 01 |

## Risks and tradeoffs

- The count changes on each drop, and each change sends `session/metaChanged`. - A drop is rare, since #516 shows strays in own turns.
- beorn's clients read `ahpd/hostTools` and `ahpd/unshownUpdateCount`. - ahpd spells its keys with a dot, and the docs name them.
- `the-rest-of-an-mcp-tokens-lifetime` and `a-spawned-agent-gets-an-allowlisted-environment` change `opening.ts` too. - Different lines; they meet at merge.

## Resume state

- **Done so far:** tasks 01, 02 and 03 are done: the opening `_meta`, `ahpd.hostTools` and `ahpd.droppedUpdates`.
- **Next action:** none; every task is done, and the reviewer runs the suites.
- **Open questions:** none.
- **Watch out for:** the host fills `session/metaChanged` from `sessionState()`, and the action replaces the map whole.
  So every key must be on `sessionState()` before agent-acp emits the action.

## Final verification checklist

- [ ] An ACP server's `_meta` on `session/new` shows on the session state.
- [ ] `ahpd.hostTools` says each reason the host's tools were left out.
- [ ] `ahpd.droppedUpdates` counts an update for another session id.
- [ ] The agent-acp suite passes, and `check-windows` passes.
