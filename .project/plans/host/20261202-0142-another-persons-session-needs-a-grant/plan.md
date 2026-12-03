---
title: Another person's session needs a grant
domain: host
status: active
priority: high
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/one-access-model-with-ask-rules-first.md
  - "git://d65ff4f0d - beorn's fork: `session:others` to subscribe to, fetch the turns of, or dispose another person's session"
  - "git://e234b6ab8 - beorn's fork: a session command that names no session is refused under `@gate/session-others`"
  - "[code://packages/sdk/src/access/users.ts#L30-L41](../../../../packages/sdk/src/access/users.ts#L30-L41) - the built-in roles"
  - "[code://packages/sdk/src/access/users.ts#L138-L150](../../../../packages/sdk/src/access/users.ts#L138-L150) - the `session` operations and their groups"
  - "[code://packages/sdk/src/host/gate.ts#L561-L573](../../../../packages/sdk/src/host/gate.ts#L561-L573) - `ownAgentExcused`: a plugin's own agents are excused"
  - "[code://packages/sdk/src/host/admission.ts#L364-L400](../../../../packages/sdk/src/host/admission.ts#L364-L400) - `admit`, which reads grants and never an owner"
  - "[code://packages/sdk/src/host/actions.ts#L175-L200](../../../../packages/sdk/src/host/actions.ts#L175-L200) - the dispatch gate, by action and channel"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L757-L778](../../../../packages/sdk/src/host/sessionmethods.ts#L757-L778) - `subscribe`"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L859](../../../../packages/sdk/src/host/sessionmethods.ts#L859) - `fetchTurns`"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1237-L1280](../../../../packages/sdk/src/host/sessionmethods.ts#L1237-L1280) - `listSessions`, every row unless the caller asks for its own"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L2090-L2094](../../../../packages/sdk/src/host/sessionmethods.ts#L2090-L2094) - `disposeSession`"
  - "[code://packages/sdk/src/host/lifecycle.ts#L776-L787](../../../../packages/sdk/src/host/lifecycle.ts#L776-L787) - `mayDispose`: the owner or `session:*`"
  - "[code://packages/sdk/src/host/routing.ts#L212-L225](../../../../packages/sdk/src/host/routing.ts#L212-L225) - `sessionVisible`: every client sees every session"
  - "[code://packages/sdk/src/utils/values.ts#L65-L66](../../../../packages/sdk/src/utils/values.ts#L65-L66) - `ownerOfPrincipal`: `user:` or `plugin:`"
  - "[code://packages/bot/src/provider.ts#L297-L304](../../../../packages/bot/src/provider.ts#L297-L304) - `mayRead`: a `team:` or `project:` owner read through memberships, the pattern reused"
  - "[code://packages/sdk/src/usage/scopes.ts#L62](../../../../packages/sdk/src/usage/scopes.ts#L62) - `covers`, a membership against a team or project"
---

## Goal

On a host with people, a person reads, changes and deletes only the sessions that are theirs, their team's, their project's or the host's.
Another person's session needs the new grant `session:others`, which the built-in `admin` holds and `member` does not.
The listing hides the sessions a person may not open.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`. The brief this plan covers is in the first `git://` ref.

### Searches performed

- `rg "kept.owner\(" packages/sdk/src/host` - the owner is read only by `mayDispose`, the listing filter and a few session moves.
- `rg "team:" packages/sdk/src packages/bot/src` - a session owner is `user:`, `plugin:` or `root:`, and `team:` or `project:` where a plugin names one, as the bot plugin does.
- `rg "sessionAdded|sessionSummaryChanged" packages/sdk/src/host` - the root channel says each session's row to every client.

### Runtime path

```
subscribe / fetchTurns / disposeSession / dispatchAction -> admit (grants) -> new owner check -> -32009 @gate/session-others
listSessions / root session actions -> rows filtered by the same owner check
```

### Gaps

- `subscribe` and `fetchTurns` need `session:state` and `chat:turns`, which `member` holds for every session.
- A `member` can send a message into, or change, a session it does not own.
- `mayDispose` knows no team or project owner.

## Answers

| What | Source | Task |
| --- | --- | --- |
| `session:others` is needed to subscribe to, fetch the turns of, or dispose a session that is not yours; no group grants it | Softov, 2026-12-01, in the brief | 01, 02 |
| A member of a team counts as an owner of that team's sessions | Softov, 2026-12-01, in the brief | 02 |
| Every action sent into a session that is not yours needs `session:others` too | Softov, 2026-12-01: "Every action (Recommended)" | 02 |
| The listing and the root session rows hide the sessions a caller may not open, unless the caller holds `session:others` | Softov, 2026-12-01: "Hide them (Recommended)" | 03 |
| A member of a project counts as an owner of that project's sessions, read through `covers` | (defaulted: the bot plugin's `mayRead` reads `project:` owners the same way) | 02 |
| `admin` holds it through `*:*`, and `session:*` grants it | (defaulted: as `git://d65ff4f0d`) | 01 |
| A `root:` owner's session and a session of an agent a plugin registered are exempt | (defaulted: as `git://d65ff4f0d`; `ownAgentExcused` is the plugin rule) | 02 |
| A session with no owner record, or whose owner left the users file, is another person's | (defaulted: unknown never becomes open, as `git://d65ff4f0d`) | 02 |
| A session command that names no session is refused | (defaulted: as `git://e234b6ab8`) | 02 |
| The refusal is `-32009` with `@gate/session-others` and the owner's kind, never the owner | (defaulted: as `git://e234b6ab8`) | 02 |
| A host with no users file, and the root connection, check nothing | [code://packages/sdk/src/host/gate.ts#L26-L27](../../../../packages/sdk/src/host/gate.ts#L26-L27) | 02 |
| The owner check is one sdk function, and the bot plugin's `mayRead` calls it for its owner part | (defaulted: one reader of owners) | 02 |

## Proposed architecture

- **Data flow** - `ownsSession(owner, principal)` answers whether a principal owns a session: its own `user:`, a covered `team:` or `project:`, or `root:`.
- **Event flow** - `admit` and the dispatch gate ask it for a command or an action that names a session channel; a refusal names the kind.
- **State flow** - nothing new is kept: the owner is the session's kept owner, and memberships are read from the directory.
- **Layer responsibilities** - sdk access: the grant. · sdk host: the check, the listing filter. · bot: reuses the check.
- **Source-of-truth files** - [`code://packages/sdk/src/host/gate.ts`](../../../../packages/sdk/src/host/gate.ts), [`code://packages/sdk/src/access/users.ts`](../../../../packages/sdk/src/access/users.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - session-others-is-a-grant](task-01-session-others-is-a-grant.md) | done | - |
| [02 - a-session-not-yours-needs-others](task-02-a-session-not-yours-needs-others.md) | done | 01 |
| [03 - a-listing-hides-what-you-cannot-read](task-03-a-listing-hides-what-you-cannot-read.md) | done | 02 |
| [04 - the-docs-name-session-others](task-04-the-docs-name-session-others.md) | done | 03 |

## Risks and tradeoffs

- A `member` loses the overview of other people's sessions in ahpw and VS Code. That is the answer chosen.
- beorn's fork checks only three commands, so his next merge meets a wider check here.
- Plan `host/20261128-2009-a-plugin-is-held-to-its-grants` is active in `admission.ts` and `gate.ts`. Merge it first.

## Resume state

- **Done so far:** [task-01-session-others-is-a-grant.md](task-01-session-others-is-a-grant.md), [task-02-a-session-not-yours-needs-others.md](task-02-a-session-not-yours-needs-others.md), [task-03-a-listing-hides-what-you-cannot-read.md](task-03-a-listing-hides-what-you-cannot-read.md), [task-04-the-docs-name-session-others.md](task-04-the-docs-name-session-others.md).
- **Next action:** Softov's review. The reviewer ran the sdk, server, computer and bot suites on 2026-12-02, and all pass after the review fixes in tasks 02 and 03.
- **Open questions:** none.
- **Watch out for:** `subscribe` from `initialize` and `reconnect` passes `admit` as a subscribe too; the owner check must run there.

## Final verification checklist

- [ ] A `member` cannot subscribe to, fetch the turns of, send into or delete another person's session.
- [ ] A team member opens the team's session; a member of another team does not.
- [ ] `admin` opens every session.
- [ ] `listSessions` and the root rows show a `member` only what they may open.
