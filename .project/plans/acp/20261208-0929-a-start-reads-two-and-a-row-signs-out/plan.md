---
title: A start reads two agents at once, and a row signs out
domain: acp
status: built
priority: high
created: 2026-12-08
revalidated: 2026-12-08
requires:
  - plans/acp/20261208-0526-an-agent-shows-what-initialize-says/plan.md
changes:
  - specs/agent-backends.md
refs:
  - git://2cfaf4f4d - the commit of ahpd this plan was read at
  - "[code://packages/agent-acp/src/initialize.ts#L137-L190](../../../../packages/agent-acp/src/initialize.ts#L137-L190) - `running`: the read shared per program, and its 8 s limit; it gains 20 s, a two-at-a-time queue and a reason"
  - "[code://packages/agent-acp/src/initialize.ts#L96-L135](../../../../packages/agent-acp/src/initialize.ts#L96-L135) - `aboutOf`, which reads `agentCapabilities.auth.logout` into the kept facts"
  - "[code://packages/agent-acp/src/facts.ts#L107-L119](../../../../packages/agent-acp/src/facts.ts#L107-L119) - `readAndKeepAbout`, the probe's initialize read, which writes the miss line"
  - "[code://packages/agent-acp/src/agent.ts#L210-L250](../../../../packages/agent-acp/src/agent.ts#L210-L250) - `probe`: the initialize read runs beside the verification, usage and model reads"
  - "[code://packages/agent-acp/src/agent.ts#L254-L335](../../../../packages/agent-acp/src/agent.ts#L254-L335) - `verifier`, `signIn` and `loginer`, beside which `signOut` goes"
  - "[code://packages/agent-acp/src/verification.ts#L30-L70](../../../../packages/agent-acp/src/verification.ts#L30-L70) - `VERIFY_READ_MS` and the sign-in state the logout moves"
  - "[code://packages/agent-acp/src/connection.ts#L300-L335](../../../../packages/agent-acp/src/connection.ts#L300-L335) - the spawn, `die`, and the exit the connection hears"
  - "[code://packages/agent-acp/src/connection.ts#L585-L670](../../../../packages/agent-acp/src/connection.ts#L585-L670) - the client calls and `close`, which ends the whole process group"
  - "[code://packages/agent-acp/src/types.ts#L522-L660](../../../../packages/agent-acp/src/types.ts#L522-L660) - `AcpConnectionOptions` and `AcpConnection`, which gain the exit and the logout call"
  - "[code://packages/sdk/src/types/agent.ts#L1300-L1345](../../../../packages/sdk/src/types/agent.ts#L1300-L1345) - `installer`, `loginer`, `verifier` and `signIn`, beside which `signOut` goes"
  - "[code://packages/sdk/src/agents/channel.ts#L570-L612](../../../../packages/sdk/src/agents/channel.ts#L570-L612) - `loginerOf`, `verifierOf`, `signInHookOf` and `signInOf`, which the sign-out offer joins"
  - "[code://packages/sdk/src/agents/channel.ts#L728-L760](../../../../packages/sdk/src/agents/channel.ts#L728-L760) - `offersOf`: `login`, `loginCode` and `verify` are offered there today"
  - "[code://packages/sdk/src/agents/channel.ts#L1848-L1955](../../../../packages/sdk/src/agents/channel.ts#L1848-L1955) - `loginOne`'s end: a zero exit notes `ready` and checks the agent"
  - "[code://packages/sdk/src/agents/channel.ts#L2024-L2065](../../../../packages/sdk/src/agents/channel.ts#L2024-L2065) - `verifyOne`: a read outside the queue, and the alert it drops"
  - "[code://packages/sdk/src/agents/channel.ts#L2126-L2235](../../../../packages/sdk/src/agents/channel.ts#L2126-L2235) - `operationsOf`, the method map and `run`, where `logout` goes"
  - "[code://packages/agent-acp/test/agent-acp-initialize-read.test.ts](../../../../packages/agent-acp/test/agent-acp-initialize-read.test.ts) - the scripted ACP server and the initialize cases"
  - "[code://packages/sdk/test/agents-sign-in.test.ts](../../../../packages/sdk/test/agents-sign-in.test.ts) - the channel cases over a real users file, the pattern for the sign-out cases"
  - npm://@agentclientprotocol/sdk@1.8.0 - `methods.agent.logout`, `LogoutRequest`, `LogoutResponse` and `AgentAuthCapabilities.logout`
  - https://agentclientprotocol.com/protocol/initialization - the agent's `auth.logout` capability
---

## Goal

After a restart, an ACP agent's page showed "Usage: Not read, Models: From a session" and nothing else, because the program's `initialize` answer took 4.8 s cold and the read was cut at 8 s while every agent read at once. After this plan, the initialize read waits 20 s, at most two run at a time, and a miss writes one line naming the agent and the reason. An agent whose program advertises ACP `logout` and whose sign-in is `ready` or `verify` offers Sign out on its row, for `config:change`, with a confirmation. The operation spawns the row's own program, asks `initialize`, sends ACP `logout`, closes it, moves `signIn` to `required`, and checks the agent again. A failure raises a `logout` alert with a short reason. The ahpw half, Sign out in the row menu beside "Sign in again", is built beside this work against the same row, as [deferred.md](deferred.md) says.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note. The facts were checked at `2cfaf4f4d`.

### Searches performed

- `rg "readInitialize|readAndKeepAbout|VERIFY_READ_MS" packages/agent-acp/src` - the initialize read shares `VERIFY_READ_MS`, so it stops at 8 s as the verification, model and usage reads do.
- `rg "signOut|logout" packages/sdk/src packages/agent-acp/src` - the only `logout` is the flag read from `initialize` and drawn on the agent's view; no operation, hook or ACP call exists.
- `rg "const running = new Map" packages/agent-acp/src/initialize.ts` - a read is shared per program and arguments; nothing bounds how many programs read at once.
- `rg "const probeAgent|const probing" packages/sdk/src/host.ts` - the host runs one probe at a time per provider, and every record has its own provider, so a start probes every record at once.
- `rg "logout" node_modules/@agentclientprotocol/sdk` - the SDK has `methods.agent.logout` and the typed `LogoutRequest` and `LogoutResponse`, and `agentCapabilities.auth.logout` is the capability that says an agent takes it.

### What Softov saw

On 2026-12-08, after a restart, Kilo and OpenCode showed only "Usage: Not read, Models: From a session", with no program or version. Pressing Check filled Kilo's view, with Kilo 7.8.15 and ACP 1. On this host, `kilo acp` answers `initialize` after about 4.8 s cold, `opencode acp` after 3.2 s, and `agy acp` after 0.4 s.

The start probes every enabled record at once, as `host.ts` does above. Each initialize read is cut at 8 s, as `VERIFY_READ_MS` says, and a read that misses keeps what it had and writes nothing. So a program slower than 8 s cold, in a start that spawns every program together, shows no fact and says why nowhere.

### Runtime path

```
daemon start or check -> each record's probe at once
  -> readAndKeepAbout (initialize read, shared per program) -> miss? -> one log line
  -> the facts kept per program -> each agent's view
a person invokes `logout` on a row
  -> the channel offers it while the facts say auth.logout and signIn is ready or verify
  -> the agent's signOut() spawns the row's program -> initialize -> logout -> close
  -> success: verify dropped, signIn required, probe again
  -> failure: a `logout` alert with the reason
```

### Gaps

- The initialize read keeps the verification read's 8 s limit, though a cold ACP server answers after it.
- A start spawns every record's ACP server at once.
- A missed initialize read writes nothing, so nobody sees why the page is empty.
- No agent row offers a sign-out, though `initialize` says the program takes ACP `logout`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The initialize read runs for at most 20 s, and the verification, model and usage reads keep their 8 s limit | Softov, 2026-12-08: "20 s, two at a time, log a miss" | 01 |
| The initialize reads run at most two at a time, at a start and at any other probe | Softov, 2026-12-08: "20 s, two at a time, log a miss"; (defaulted: the cap is on the read that starts an ACP server, so every probe joins it) | 01 |
| A missed initialize read writes one log line naming the agent and the reason, `timed out`, `exited with code N` or `could not start`, and never anything the program printed | Softov, 2026-12-08: "20 s, two at a time, log a miss" | 01 |
| An answer with no `protocolVersion` is not a miss: it keeps what was read before and logs nothing | (defaulted: the answer names three reasons, and this is not one) | 01 |
| Records that share one initialize read share one log line, and it names the agent whose probe started the read | (defaulted: the read is shared per program, and the answer asks for one line) | 01 |
| An agent's row offers `logout`, labelled "Sign out", with a confirmation, for `config:change` | Softov, 2026-12-08: "Sign out in the menu" | 03 |
| `logout` is offered only while the program's initialize facts say `agentCapabilities.auth.logout` and its `signIn` is `ready` or `verify` | Softov, 2026-12-08: "Sign out in the menu" | 02, 03 |
| `logout` spawns the row's own program, asks `initialize`, sends ACP `logout`, and closes the process | Softov, 2026-12-08: "Sign out in the menu" | 02 |
| It runs the row's arguments and environment, and never the record's text | Softov, 2026-12-08: "Sign out in the menu"; (defaulted: the initialize read's rule) | 02 |
| It signs out the daemon user's own sign-in, never an `acp-login` connector's profile | Softov, 2026-12-08: "Sign out in the menu" | 02 |
| A logout that succeeds moves `signIn` to `required` and checks the agent again | Softov, 2026-12-08: "Sign out in the menu" | 03 |
| A logout that succeeds also drops a standing `verify` alert | (defaulted: a signed-out account does not wait on a verification, and the alert would hold `signIn` at `verify`) | 03 |
| One logout of a record runs at a time, and a second is refused | Softov, 2026-12-08: "Sign out in the menu" | 03 |
| A failed logout raises a `logout` alert with a short reason, and leaves `signIn` as it was | Softov, 2026-12-08: "Sign out in the menu" | 03 |
| The reason is the read's own words, `timed out`, `exited with code N`, `could not start` or `refused`, and never what the program printed | (defaulted: the miss log's rule) | 02, 03 |
| A logout runs within 20 s, its handshake included | (defaulted: the initialize read's limit, since it spawns the same program) | 02 |
| The row carries no running marker while a logout runs, unlike `install` and `login` | (defaulted: the answer names none, and the call answers when it ends) | 03 |
| The operation also has the fixed method `x-ahpd/agents/logout`, as every other operation has, and both run one `logoutOne` | (defaulted: every operation the channel lists has a fixed command) | 03 |
| ahpw draws Sign out in the row's menu beside "Sign in again", against this row and operation; its change is not this plan's | Softov's brief for this plan, 2026-12-08: "The ahpw side is built beside this" | - |
| Every case runs a scripted fake: no case runs `agy`, and no case signs a real account out | Softov's brief for this plan, 2026-12-08: "Tests with scripted fakes only" | 01, 02, 03 |
| The docs say it: `PLUGINS.md`, the agent-acp README, the spec and the release page | Softov's brief for this plan, 2026-12-08 | 04 |

## Proposed architecture

- **Data flow** - the probe calls `readAndKeepAbout`, which joins the initialize read for its program and arguments. The read queues behind at most two others, spawns the program, asks `initialize`, and answers its facts or a reason. The facts are kept per program and the miss goes to the log. The channel asks the agent's `signOut()` at each row; agent-acp answers it only while the kept facts advertise `auth.logout`. A run spawns the same program with the row's arguments, asks `initialize`, sends `logout`, and closes.
- **Event flow** - a successful logout drops the `verify` alert, notes `required` through the agent's `signIn().note`, which fires `probeChanged`, and asks the host to probe the agent again. The probe reads `initialize` again, so the facts and the view follow.
- **State flow** - no new kept state: the facts map and the sign-in state map are the ones #714 and #713 added. The logout's own state is one set of ids with a run in flight, in memory.
- **Layer responsibilities** - sdk types: `AgentSignOut` and `Agent.signOut`. sdk agents channel: the offer, the `logout` operation and method, one `logoutOne`, the `logout` alert, and the state moves. agent-acp: the 20 s limit, the two-at-a-time queue, the miss line, the ACP `logout` call, the runner and the hook. docs: `PLUGINS.md`, the README, the spec and the release page.
- **Source-of-truth files** - [`code://packages/agent-acp/src/initialize.ts`](../../../../packages/agent-acp/src/initialize.ts), [`code://packages/sdk/src/agents/channel.ts`](../../../../packages/sdk/src/agents/channel.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-initialize-read-gets-its-own-limit](task-01-the-initialize-read-gets-its-own-limit.md) | done | - |
| [02 - the-agent-signs-its-program-out](task-02-the-agent-signs-its-program-out.md) | done | 01 |
| [03 - the-row-offers-sign-out](task-03-the-row-offers-sign-out.md) | done | 02 |
| [04 - the-docs-say-it](task-04-the-docs-say-it.md) | done | 01, 02, 03 |

## Risks and tradeoffs

- A 20 s read queued behind two others can wait up to a minute before it starts. A start waits for nothing, so this shows as a page that fills later rather than as a failed start.
- A `check` still calls a probe that runs past 10 s `unreachable`, as `CHECK_LIMIT_MS` says. An initialize read that outlives it may fill the facts after the alert, and the next row shows both.
- Two records on one program share one read and one miss line, which names the record whose probe started it.
- A start with many slow programs takes roughly 10 s for every pair, because the queue is two wide. The start binds no probe, so nothing fails.
- A failing logout names a reason of ours, never the program's text. A server that refuses for a reason it explains shows `refused`, and its explanation is nowhere.

## Resume state

- **Done so far:** task 01 - the initialize read waits 20 s, runs two at a time, and writes one miss line; task 02 - an agent answers `signOut()` while its facts say `auth.logout`, and a run spawns the row's program and sends ACP `logout`; task 03 - a row offers Sign out for `config:change`, a run moves the sign-in to `required` and checks the agent again, and a failure raises one `logout` alert; task 04 - `PLUGINS.md`, the agent-acp README, the spec and the release page say all of it.
- **Next action:** none; the final gates passed and `implemented.md` was written when Softov accepted the plan as built on 2026-12-09. The plan is `built`.
- **Open questions:** none.
- **Watch out for:** never run a real agent, `agy`, `kilo` or `opencode` in a case, and never send ACP `logout` to a real account. The initialize read must still write nothing the program printed. The `logout` offer reads the kept facts, so it is absent until a probe has read them.

## Final verification checklist

- [x] `pnpm typecheck` passes.
- [x] `pnpm boundary` passes.
- [x] `node tools/test-run.mjs packages/<pkg>` passes for `sdk`, `server`, `agent-acp`, `computer` and `bot`. The server suite failed one case in the loaded run beside `sdk`; it passed twice alone.
- [x] Each case fails with its change turned off: the 20 s limit, the two-at-a-time queue, the miss line, the offer, the grant, the state move and the alert.
- [x] `scripts/lint-prose.mjs` passes on this plan's folder, or each finding is kept on purpose. The findings are the long and passive sentences these plan files already carry.
