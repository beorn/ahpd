---
title: A Codex session shows its quota and its account
domain: acp
status: built
priority: medium
created: 2026-12-18
revalidated: 2026-12-18
requires:
  - plans/acp/20261218-0058-an-acp-session-shows-its-account-plan/plan.md
refs:
  - git://20e3d18f4 - the commit of ahpd the facts were checked at
  - "[code://packages/agent-acp/src/connection.ts#L166-L169](../../../../packages/agent-acp/src/connection.ts#L166-L169) - `authStatus` and the legacy `_auth/status_update`, the one sign-in report the bridge reads today"
  - "[code://packages/agent-acp/src/connection.ts#L189-L210](../../../../packages/agent-acp/src/connection.ts#L189-L210) - `accountOf`, the legacy status read as an `Account`"
  - "[code://packages/agent-acp/src/connection.ts#L471-L500](../../../../packages/agent-acp/src/connection.ts#L471-L500) - the notification is held until the handshake says the server reports its sign-in"
  - "[code://packages/agent-acp/src/connection.ts#L586-L596](../../../../packages/agent-acp/src/connection.ts#L586-L596) - `initialize` reads the capability; the place to send the two reads"
  - "[code://packages/agent-acp/src/types.ts#L555-L562](../../../../packages/agent-acp/src/types.ts#L555-L562) - the `account` handler, the shape a `quota` handler follows"
  - "[code://packages/agent-acp/src/session/opening.ts#L786-L795](../../../../packages/agent-acp/src/session/opening.ts#L786-L795) - where a session hands the server's account on"
  - "[code://packages/agent-acp/src/session/logins.ts#L190-L210](../../../../packages/agent-acp/src/session/logins.ts#L190-L210) - `noteLoginAccount`: a login's plan or the program's own account"
  - "[code://packages/agent-acp/src/session.ts#L286-L305](../../../../packages/agent-acp/src/session.ts#L286-L305) - `onSnapshots`: where a login's or a program's windows are kept, the routing to reuse"
  - "[code://packages/agent-acp/src/antigravity.ts#L163-L200](../../../../packages/agent-acp/src/antigravity.ts#L163-L200) - `usageKeyOf` and `antigravitySnapshotsOf`, the parser shape to copy"
  - "[code://packages/agent-acp/src/views.ts#L147-L176](../../../../packages/agent-acp/src/views.ts#L147-L176) - `nameOf` and `windowsOf`: how a snapshot key is drawn"
  - npm://@agentclientprotocol/sdk@^1.9.0 - has no typed `quota/status` or `auth/status`; a raw `request` sends them and keeps the unknown capabilities
  - https://github.com/agentclientprotocol/codex-acp/blob/v2.16.1/docs/account-quota.md - `quota/status`, `quota/status_update`, pools and meters
  - https://github.com/agentclientprotocol/codex-acp/blob/v2.16.1/docs/auth-status.md - `auth/status`, `auth/status_update`, `state` and `accounts`
  - https://agentclientprotocol.com/rfds/quotas-and-limits - the ACP quota RFD the Codex methods follow
---

## Goal

A Codex session shows the account's rate-limit windows and credits in its Usage view, as an Antigravity session does.
It shows the account and its sign-in state from the current Codex report, and an older Codex still shows them from the legacy one.
The windows update while the session is open.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "_auth/status_update|authStatus" packages/agent-acp/src` - one legacy notification, read only when `_meta.authStatus` is in the handshake.
- `rg "quota" node_modules/.../@agentclientprotocol/sdk/dist` at 1.9.0 and 2.15.0 - neither SDK has a typed quota method.
- A probe against SDK 1.9.0: `agentCapabilities.quota` and `agentCapabilities.auth.status` survive the parse, and `request('quota/status', {})` returns the raw result.

### Runtime path

```
codex-acp -> initialize (quota, auth.status) -> connection quota/auth reads and updates -> session onSnapshots / noteLoginAccount -> plan store -> sayMeta -> Usage view
```

### Gaps

- The bridge never sends `auth/status` and never reads `auth/status_update`.
- The bridge never sends `quota/status` and never reads `quota/status_update`.
- No parser maps Codex pools and meters to `QuotaSnapshots`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Build Codex now; Goose and omp stay in [deferred.md](deferred.md) | Softov, 2026-12-18: "Codex only for now" | - |
| Read `auth/status` and `auth/status_update` when the server advertises `auth.status`, and keep the legacy `_auth/status_update` for an older Codex | Softov, 2026-12-18: "Prefer new, keep legacy" | 01 |
| Send both reads raw with the pinned SDK, with no SDK upgrade | (defaulted: the probe shows SDK 1.9.0 keeps the capabilities and sends the methods) | 01, 02 |
| `authenticated` with an active entry that names an email is `signedIn`, with its label as the plan, and with none is `unavailable`; `unauthenticated` is `signedOut`; `not_required` is `unavailable`; `unknown` changes nothing | (defaulted: `unknown` is a check still running, and the update follows) | 01 |
| A report from `auth/status` wins over a legacy one on the same connection | (defaulted: follows the answer to prefer the current report) | 01 |
| A meter's key is `session` for `PT5H`, `weekly` for `P7D`, else its window; a pool other than `codex` adds `:<poolId>` | (defaulted: the keys `views.ts` already draws for Antigravity and Claude) | 02 |
| `remainingPercentage` is `100 - usedPercent`, clamped to 0 to 100; `resetsAt` is `resetDate` | (defaulted: the only reading of the two fields) | 02 |
| A `credits` pool's `spend_cap` meter is `overage` and `overageEntitlement` on a `credits` key | (defaulted: the fields the view already draws as *Extra usage*) | 02 |
| A failed `quota/status` read leaves the windows as they were; `{ pools: [] }` clears them | Codex docs: "A successful read replaces the previous snapshot" | 02 |

## Proposed architecture

- **Data flow** - `connection.ts` sends `auth/status` and `quota/status` after `initialize` when advertised, and hands the results to the `account` and new `quota` handlers.
- **Event flow** - `auth/status_update` and `quota/status_update` reach the same handlers; the legacy `_auth/status_update` stays as it is.
- **State flow** - the session routes snapshots as `onSnapshots` does: an open login's `measured`, or the program's `noteUsage`; then `sayMeta` publishes `quotaSnapshots`.
- **Layer responsibilities** - `agent-acp` only; the SDK and the host do not change.
- **Source-of-truth files** - [`code://packages/agent-acp/src/connection.ts`](../../../../packages/agent-acp/src/connection.ts), a new `packages/agent-acp/src/codex.ts` for the two parsers.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - codex reads auth status](task-01-codex-reads-auth-status.md) | done | - |
| [02 - codex reads quota status](task-02-codex-reads-quota-status.md) | done | 01 |

## Risks and tradeoffs

- Both methods are unstable in ACP - the parsers ignore what they do not know, and each read is bounded as every ACP call is.
- No Codex is installed on this machine - the tests use a fake server with the documented shapes; a live check waits for an install.
- A label such as `ChatGPT Plus` replaces a plan such as `plus` from the legacy report - the label is what Codex says to show.

## Resume state

- **Done so far:** tasks 01 and 02, on 2026-12-18; see [implemented.md](implemented.md) and [deferred.md](deferred.md).
- **Next action:** none.
- **Open questions:** none.
- **Watch out for:** the main checkout holds another session's uncommitted changes to `opening.ts` and `clientcalls.ts`; this plan is built in its own worktree and branch.

## Final verification checklist

- [x] A fake Codex server's `auth/status` sets the session's account, and its update changes it.
- [x] A fake server with only the legacy notification still sets the account.
- [x] A fake Codex server's `quota/status` fills `quotaSnapshots`, and its update replaces them.
- [x] A server that advertises neither capability gets neither request.
- [x] `node tools/test-run.mjs packages/agent-acp` passes, and the workspace typecheck passes.
