---
title: An agent says its sign-in state
domain: acp
status: built
priority: high
created: 2026-12-08
revalidated: 2026-12-08
requires:
  - plans/acp/20261208-0015-a-login-refreshes-and-verification-links/plan.md
changes:
  - specs/agent-backends.md
refs:
  - git://8f6fcb8b9 - the commit of ahpd this plan was read at
  - "[code://.project/plans/acp/20261207-1713-an-agent-signs-in-with-a-link/plan.md](../20261207-1713-an-agent-signs-in-with-a-link/plan.md) - `login` and `loginCode`, their grant, their owner rule and their link rule, which all stay"
  - "[code://.project/plans/acp/20261208-0015-a-login-refreshes-and-verification-links/plan.md](../20261208-0015-a-login-refreshes-and-verification-links/plan.md) - the `verify` alert and operation, and the check after a login, which all stay"
  - "[code://packages/sdk/src/agents/channel.ts#L721-L728](../../../../packages/sdk/src/agents/channel.ts#L721-L728) - `offersOf`: `login` and `verify` are offered side by side today"
  - "[code://packages/sdk/src/agents/channel.ts#L767-L785](../../../../packages/sdk/src/agents/channel.ts#L767-L785) - `row`: the row that gains `signIn`"
  - "[code://packages/sdk/src/agents/channel.ts#L594-L604](../../../../packages/sdk/src/agents/channel.ts#L594-L604) - `verificationOf`: the `verify` alert, the source of `signIn: 'verify'`"
  - "[code://packages/sdk/src/agents/channel.ts#L1895-L1910](../../../../packages/sdk/src/agents/channel.ts#L1895-L1910) - the end of `loginOne`: a zero exit drops the `login` alert and checks the agent, a failure raises it"
  - "[code://packages/sdk/src/types/agent.ts#L1308-L1340](../../../../packages/sdk/src/types/agent.ts#L1308-L1340) - `loginer`, `verifier` and `probeChanged`, beside which `signIn` goes"
  - "[code://packages/agent-acp/src/verification.ts](../../../../packages/agent-acp/src/verification.ts) - the verification kept per program, with its listeners; the sign-in state joins it"
  - "[code://packages/agent-acp/src/agent.ts#L208-L250](../../../../packages/agent-acp/src/agent.ts#L208-L250) - the probe's read, `probeChanged` and `verifier`"
  - "[code://packages/agent-acp/src/session/turn.ts#L84-L87](../../../../packages/agent-acp/src/session/turn.ts#L84-L87) - `answered`: a completed turn clears the verification"
  - "[code://packages/agent-acp/src/session/turn.ts#L375-L448](../../../../packages/agent-acp/src/session/turn.ts#L375-L448) - `endTurn`, where every turn's failure passes"
  - "[code://packages/agent-acp/src/session/opening.ts#L639-L672](../../../../packages/agent-acp/src/session/opening.ts#L639-L672) - a refused `authenticate`, and ACP `auth_required` read as `authRequired`"
  - "[code://packages/agent-acp/src/antigravity.ts#L111-L146](../../../../packages/agent-acp/src/antigravity.ts#L111-L146) - agy's held executor error, `authRequired` for a credential refusal"
  - "[code://packages/agent-acp/src/presets.ts#L345-L364](../../../../packages/agent-acp/src/presets.ts#L345-L364) - the `antigravity` row's `login` and `verify`"
  - "[code://packages/sdk/test/agents-login.test.ts](../../../../packages/sdk/test/agents-login.test.ts) - the login cases over a real users file and a shell on pipes, the pattern for the channel's cases"
  - "[code://packages/agent-acp/test/agent-acp-verification.test.ts](../../../../packages/agent-acp/test/agent-acp-verification.test.ts) - the verification cases with a fake `agy`, the pattern for the bridge's cases"
---

## Goal

An agent's page offers one main action, the one its sign-in state calls for. Today the Antigravity page offers "Log in" and "Open verification page" at the same time, and a person cannot tell which one to press. After this plan, the agent's row says its sign-in state: sign-in required, verification required, or ready. The client draws Log in as the main action while a sign-in is required or nothing is known. It draws "Open verification page" only while the account waits on a verification. A person can always sign in again from the row's menu. The client half is ahpw's, as [deferred.md](deferred.md) says.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note. The facts were checked at `8f6fcb8b9`.

### Searches performed

- `rg "signIn" packages/sdk/src packages/agent-acp/src` - no agent row says a sign-in state; `signIn` is a connector adapter's sign-in only.
- `rg "noteVerification|readAndNote" packages/agent-acp/src` - the verification moves at a read, at a turn that meets it, and at a completed turn, kept per program.
- `rg "authRequired|AUTH_REQUIRED" packages/agent-acp/src` - a turn ends `authRequired` for ACP `auth_required`, for agy's credential refusal and for a connector's refusal; a refused `authenticate` ends `sendFailed`.
- `rg "'login'|'verify'" packages/sdk/src/agents/channel.ts` - `offersOf` adds `login` and `verify` with no regard to each other.

### What agy says signed out

Read on this host on 2026-12-08, with `agy` 1.5.25, `HOME` and `XDG_CONFIG_HOME` set to an empty folder so the daemon user's account was not touched. `agy usage --json` exits 1 and writes `Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.` on stderr. `agy models` exits 1 and writes `Error: Please sign in to view available models. Launch the CLI without arguments to sign in.` on stderr.

### Runtime path

```
login exits 0 -> channel notes ready -> check -> probe reads agy usage --json -> ready, verify or required
login fails -> login alert, channel notes required
turn ends authRequired, a refused authenticate, or "Authentication required" -> required
turn completes -> ready
verify read: link -> verify; exit 0 -> ready; "please sign in" -> required
  -> the program's state moves -> probeChanged -> channel refresh -> row { signIn, operations }
```

### Gaps

- No row says whether its agent is signed in, so a client cannot pick one main action.
- A check cannot tell a signed-out agy from a signed-in one: both make `agy usage --json` exit 1 with no verification.
- A refused `authenticate` and a failure that says "Authentication required" end the turn with nothing that marks them as a sign-in failure.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The host offers exactly one main action by the agent's sign-in state, and a person can always sign in again from the row's menu | Softov, 2026-12-08, testing #712: "its one or another... why both actions are allowed at the same time?", then "One by state, re-login in menu" | 02 |
| An agent row whose row names a `login` carries `signIn: 'required' \| 'verify' \| 'ready'`, or no `signIn` while nothing is known yet; nothing else in the row changes shape | Softov, 2026-12-08: the wire fixed for ahpw | 01, 02 |
| `required`: the last check or turn failed with auth required (ACP `auth_required`, "Authentication required", a refused `authenticate`, or the `login` alert). `verify`: the `verify` alert stands. `ready`: a check or turn after a login, or a check that found no auth failure and no verification | Softov, 2026-12-08: the wire fixed for ahpw | 01, 02 |
| The moves: a login that exits 0 notes `ready`, then the check it runs moves it again; a login that fails notes `required`; a verify read that finds a link notes `verify`; one that exits 0 notes `ready`; one that says the sign-in words notes `required`; one that exits otherwise, with no verification, notes `ready`; a turn that fails on auth notes `required`; a completed turn notes `ready` | Softov, 2026-12-08: "Say in a row which events move it"; (defaulted: each move is the wire's rule applied to the event that carries it) | 01, 02 |
| `login` stays in `operations` whenever the row names a login and the program is found, as #708 offers it: on an enabled record, on a host with terminals | Softov, 2026-12-08: the wire fixed for ahpw | 02 |
| `verify` is in `operations` only while `signIn` is `verify`; a row that names no login keeps #712's rule | Softov, 2026-12-08: the wire fixed for ahpw; (defaulted: only a row with a login carries `signIn`) | 02 |
| The state is kept per program in agent-acp, beside the verification, and the agent answers it through `Agent.signIn()`: `{ state, note(state) }`; the channel notes a login's end through it | (defaulted: the login signs in the daemon user, so every record of the program shares one state, as #712 keeps the verification) | 01, 02 |
| The row's `signIn` is `verify` while the `verify` alert stands, and otherwise what the agent's `signIn()` answers; a row whose program is missing carries none | (defaulted: the alert and the operation stay one fact; nothing is known of a program that is not there) | 02 |
| The `antigravity` row's `verify` names `signedOut: 'please sign in'`, words the read's output holds when the program is signed out; a read that holds them notes `required` | the run of 2026-12-08 in *What agy sends signed out*; (defaulted: #708 guesses no program's output, and without the words a signed-out check reads `ready`) | 01 |
| A read that could not run or ran out of time moves nothing; a read that says verification words with no link at a named host moves nothing | (defaulted: such a read found nothing either way) | 01 |
| The probe at a start runs the same read, so it is a check: a state is known once a read answers | (defaulted: the probe is the read a check runs, and it already raises the `verify` alert at a start) | 01 |
| A turn moves the state only when it runs on no `acp-login` connector; a completed connector turn still clears a verification, as #712 does, which leaves `ready` | (defaulted: a connector's own profile is deferred by [the login plan](../20261207-1713-an-agent-signs-in-with-a-link/deferred.md), and #712's rules stay) | 01 |
| A turn fails on auth when it ends `authRequired` and is not a verification, when `authenticate` was refused, or when its failure says "Authentication required", case folded; the turn's error stays as it is | (defaulted: the wire's list, read where each failure is known) | 01 |
| `verify` and `login` keep every rule of #708 and #712: `config:change`, the code only from the login's owner, the link hosts, no link on a row or in a log | Softov, 2026-12-08: "Keep every rule of #708 and #712" | 02 |
| ahpw draws `login` as the main action only while `signIn` is `required` or absent, and as "Sign in again" in the row's menu otherwise; the shape is in [deferred.md](deferred.md) | Softov, 2026-12-08: the wire fixed for ahpw | - |

## Proposed architecture

- **Data flow** - agent-acp keeps each program's sign-in state, `required`, `verify` or `ready`, and answers it through `Agent.signIn()`. The channel reads it at each row, beside the `verify` alert, and writes `signIn` on the row. The channel notes a login's end through the same `signIn()`.
- **Event flow** - each move of a program's state calls the listeners of `watchVerification`. The agent's `probeChanged` fires, and the channel sends the rows again.
- **State flow** - one map per process in agent-acp, from a program's absolute path to its state; the verification is its `verify` value. Memory only, so a restart knows nothing until the start's probe reads.
- **Layer responsibilities** - the layers split the work this way:
  - sdk types: `AgentSignInState`, `AgentSignIn`, `Agent.signIn`, `AgentVerificationShape.signedOut`.
  - agent-acp: the state map, the read's moves, the turn's moves, the row's words.
  - sdk agents channel: `signIn` on the row, `verify` gated by it, the login's notes.
  - docs: the row's `signIn`, the moves, the release notes.
- **Source-of-truth files** - [`code://packages/agent-acp/src/verification.ts`](../../../../packages/agent-acp/src/verification.ts), [`code://packages/sdk/src/agents/channel.ts`](../../../../packages/sdk/src/agents/channel.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - an-acp-program-keeps-its-sign-in-state](task-01-an-acp-program-keeps-its-sign-in-state.md) | done | - |
| [02 - the-row-says-its-sign-in-state](task-02-the-row-says-its-sign-in-state.md) | done | 01 |
| [03 - the-docs-say-it](task-03-the-docs-say-it.md) | done | 01, 02 |

## Risks and tradeoffs

- The state is read from a vendor's text. An agy that changes "please sign in" reads `ready` when signed out, and its first turn moves it to `required`.
- A read that fails for another reason, such as no network, reads `ready`, as the wire says a check with no auth failure does.
- The state is per process and in memory, so a restart shows no `signIn` until the start's probe has read.
- ahpw draws nothing of this until its own change, as [deferred.md](deferred.md) says.

## Resume state

- **Done so far:** tasks 01 to 03, 2026-12-08. `implemented.md` was written when Softov accepted the plan as built on 2026-12-09.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **Watch out for:** never run a real `agy` in a test; every case runs a scripted fake that prints agy's shape.

## Final verification checklist

- [ ] `pnpm typecheck` passes.
- [ ] `pnpm boundary` passes.
- [ ] `node tools/test-run.mjs packages/<pkg>` passes for `sdk`, `server`, `agent-acp`, `computer` and `bot`.
- [ ] Each move has its own case, as the tasks' *Validation* lists them.
- [ ] `scripts/lint-prose.mjs` passes on this plan's folder, or each finding is kept on purpose.
