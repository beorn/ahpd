---
title: A missing command is not ready
domain: acp
status: built
priority: high
created: 2026-12-06
revalidated: 2026-12-06
changes:
  - specs/agent-backends.md
refs:
  - "[code://packages/sdk/src/agents/channel.ts#L459-L473](../../../../packages/sdk/src/agents/channel.ts#L459-L473) - `stateOf`, where a row's state is decided; nothing asks whether the program exists"
  - "[code://packages/sdk/src/agents/channel.ts#L494-L505](../../../../packages/sdk/src/agents/channel.ts#L494-L505) - `row`, which every read of a record builds, and the alerts it carries"
  - "[code://packages/sdk/src/agents/channel.ts#L1239-L1276](../../../../packages/sdk/src/agents/channel.ts#L1239-L1276) - `checkOne`, the Check operation this plan's install follows"
  - "[code://packages/sdk/src/agents/channel.ts#L1352-L1386](../../../../packages/sdk/src/agents/channel.ts#L1352-L1386) - the operations the channel lists and how each runs"
  - "[code://packages/sdk/src/kinds/operations.ts#L354-L400](../../../../packages/sdk/src/kinds/operations.ts#L354-L400) - `invokeOperation` refuses a caller without the operation's grant in the host's words, then asks `offers`"
  - "[code://packages/sdk/src/types/agent.ts#L1220-L1228](../../../../packages/sdk/src/types/agent.ts#L1220-L1228) - `Agent.missingProgram`, the program a backend cannot find on this host"
  - "[code://packages/sdk/src/host/defaultagent.ts#L38](../../../../packages/sdk/src/host/defaultagent.ts#L38) - the only reader of `missingProgram` today, which skips it for a session on a computer"
  - "[code://packages/sdk/src/machines/agents.ts#L75-L83](../../../../packages/sdk/src/machines/agents.ts#L75-L83) - `installLine` over `knownAgents`, the shipped install line by platform"
  - "[code://packages/sdk/src/machines/computers.ts#L30-L33](../../../../packages/sdk/src/machines/computers.ts#L30-L33) - `machineAsked`: a session is placed in a machine by its own `computer` setting"
  - "[code://packages/sdk/src/machines/childenv.ts#L84-L105](../../../../packages/sdk/src/machines/childenv.ts#L84-L105) - `childEnvironment`, the daemon's allowlist a child is given"
  - "[code://packages/sdk/src/host/gate.ts#L224](../../../../packages/sdk/src/host/gate.ts#L224) - `config:change`, the grant for a change to the whole host"
  - "[code://packages/agent-acp/src/agent.ts#L177-L186](../../../../packages/agent-acp/src/agent.ts#L177-L186) - agent-acp's `missingProgram`, read from the options the agent was built with"
  - "[code://packages/agent-acp/src/connection.ts#L171-L178](../../../../packages/agent-acp/src/connection.ts#L171-L178) - the sentence a spawn that finds no program fails with today"
  - "[code://packages/agent-acp/src/session.ts#L516-L533](../../../../packages/agent-acp/src/session.ts#L516-L533) - a session opens its server before it is answered, and a failed open is left to the first turn"
  - "[code://packages/agent-acp/src/plugin.ts#L432-L530](../../../../packages/agent-acp/src/plugin.ts#L432-L530) - `optionsOfRecord`, where a record's own `authenticate` always wins"
  - "[code://packages/agent-acp/src/presets.ts#L384-L396](../../../../packages/agent-acp/src/presets.ts#L384-L396) - `templates`, which copy a row's sign-in without its `fromEnv` condition"
  - "[code://packages/agent-acp/src/logins.ts#L120](../../../../packages/agent-acp/src/logins.ts#L120) - `redactSecret`, reused for the install output"
  - https://github.com/ahpio/ahpw/blob/main/src/resources/agents/merge.ts - ahpw calls a record in the root list `configured` whatever its state
---

## Goal

ahpd serves an ACP agent record whether its program is installed or not.
So a client shows it as configured, and nothing says the program is missing.
After this plan, a record whose program the host cannot find is `unavailable`.
Its alert names the program and the line that installs it.
A session on it fails at once with that sentence.
A person who may change the host's config may run the vendor's own install line from the record.
The host then checks the record again.
ahpd still runs no installer by itself.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `06fc7c923`.

### Searches performed

- `rg "missingProgram" packages .project` - the member exists on `Agent`, agent-acp answers it, and only the default agent pick reads it.
- `rg "'unavailable'" packages/sdk/src` - `AgentState` already has `unavailable`, used today for a record whose engine no plugin registers.
- `rg "'config:change'" packages/sdk/src` - the gate asks for it to change the whole host's config and to shut the host down.
- `rg "machineAsked|computer" packages/sdk/src/machines` - a session is in a machine only when its own `computer` setting names one; a record's `machine` block lists what a machine needs.
- `rg "authenticate" packages/agent-acp/src/presets.ts packages/agent-acp/src/plugin.ts` - a template writes `authenticate: { methodId }`, and a record's own `authenticate` is sent on every session.

### Runtime path

```
record -> agents channel sync -> engine.open -> Agent (missingProgram, installHint, installer)
  -> row(): state + alerts (program, install) + operations (install) -> x-ahpd-agents reader
session create -> Agent.create -> missing on the host and not placed in a machine -> rejects with the sentence
invokeOperation install -> config:change -> installer.run (allowlist env, timeout, redacted output) -> check again -> row
```

### Gaps

- A record's row says `ready` when its program is not installed.
- A session on a missing program fails only once its spawn fails, with a sentence that has no install line.
- Nothing re-checks a record, so a client learns of an install only after a restart or an edit.
- A record made from a template signs in with a method whose key it was never given.

## Answers

| What | Source | Task |
| --- | --- | --- |
| ahpd checks an agent's command when it serves the record; a command not found makes the record not ready, with the reason and the install line, and a session on it fails at once with that sentence; ahpd runs no installer by itself | Softov, 2026-12-06: "Mark it missing, show why" | 01, 02 |
| Every agent is checked on the host, whatever its `machine` block; only a session placed in a machine by its own `computer` setting skips the host check | Softov, 2026-12-06: "Check every agent.." | 01, 02 |
| An ACP agent whose program is missing offers an operation that runs the installer | Softov, 2026-12-06: "Also it should offer on acp agents when not installed the operation to run the installer?" | 03 |
| A missing program is the existing state `unavailable`, with an `error` alert whose `ref` is `program`; no new state | (defaulted: `unavailable` already says the host cannot serve the record now) | 01 |
| A record that is `unavailable` for its program stays in the root agent list | (defaulted: a session placed in a machine can still pick it, the start refuses a host session with the sentence, and the root list needs no refresh when a check changes) | 01 |
| The sentence is `<program> is not installed: <line>`, or `<program> is not installed; install it, or put its directory on the PATH the daemon runs with` when no line or page is known | (defaulted: Softov's example sentence, and today's spawn sentence for a record with no line) | 01, 02 |
| The line in the sentence is the record's own `install` for this platform, then its `page`, then the shipped row's | (defaulted: the sentence only shows text, and the record's line describes the command the record runs) | 01 |
| The host checks a record on each read of its row, on Check, after an install, and every 30 s while any record is missing; a ready record is not polled | (defaulted: a stat per PATH folder for the missing records alone, so an install is seen within 30 s without a restart) | 01 |
| A session start checks again on the host before it spawns, unless its own `computer` setting places it in a machine | (defaulted: the program may be removed or installed between two reads of the row) | 02 |
| The install operation runs only the shipped row's line for this platform, from `installLine` over `knownAgents`, never the record's own `install` | Softov's brief, 2026-12-06: a record's `install` is text its owner can edit | 03 |
| A record offers the install operation only when its `command` is the shipped row's command; a custom command offers none | (defaulted: the shipped line installs the row's program, which a changed command does not run) | 03 |
| The install operation needs `config:change`, and a caller without it is refused in the host's own words by `invokeOperation` | (defaulted: `config:change` is the gate's grant for a change to the whole host) | 03 |
| The operation is listed with its grant, as every operation of the channel is, and a client offers it to a caller who holds that grant | (defaulted: a row's `operations` is the same for every reader, and the list carries each operation's grant) | 03 |
| The install runs once per request, never by itself, with the daemon's child environment allowlist, stdin closed, and a 10 min limit that ends its process tree | Softov's brief, 2026-12-06 | 03 |
| A second install of the same record while one runs is refused, and an install runs outside the channel's command queue | (defaulted: a 10 min install must not hold every put and check behind it) | 03 |
| The answer carries the install's exit code and the last 8000 characters of its output, with every credential value of its environment and of the record's `env` replaced; a failed install also raises an `install` alert | (defaulted: enough of the output to read the vendor's error, and never a key) | 03 |
| The install's title, description and confirmation say it downloads and runs the vendor's script from the internet on this host | Softov's brief, 2026-12-06 | 03 |
| A record is never placed in a machine: a session is, by its `computer` setting, so the install operation follows the host check alone | (defaulted: Softov's answer that only a session's `computer` setting places it) | 03 |
| A template's sign-in carries the row's `fromEnv`, and a record's own `authenticate` with `fromEnv`, or with the shipped row's method and no `fromEnv`, signs in only once one of those variables is set | (defaulted: the template docs say a record signs in once its key is filled in) | 04 |

## Proposed architecture

- **Data flow** - agent-acp answers `missingProgram`, `installHint` and `installer` from the record as it is now. The agents channel reads them on each row and builds the state, the alert and the operations.
- **Event flow** - a read, a Check, an install, or the 30 s timer while a record is missing asks the agent again. A change refreshes the channel.
- **State flow** - the alerts stay in memory, as today. The ids found missing are a map in the channel, which the timer reads.
- **Layer responsibilities** - the layers split the work this way:
  - sdk: the `Agent` members, the sentence, the state, the alerts and the operation.
  - agent-acp: the program, the hint, the shipped line, the run and the refusal.
  - docs: the row and the operation.
- **Source-of-truth files** - [`code://packages/sdk/src/agents/channel.ts`](../../../../packages/sdk/src/agents/channel.ts), [`code://packages/agent-acp/src/agent.ts`](../../../../packages/agent-acp/src/agent.ts), [`code://packages/sdk/src/machines/agents.ts`](../../../../packages/sdk/src/machines/agents.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-missing-program-is-unavailable](task-01-a-missing-program-is-unavailable.md) | done | - |
| [02 - a-session-on-it-fails-at-once](task-02-a-session-on-it-fails-at-once.md) | done | 01 |
| [03 - an-acp-agent-offers-its-installer](task-03-an-acp-agent-offers-its-installer.md) | done | 01 |
| [04 - a-template-signs-in-with-its-key](task-04-a-template-signs-in-with-its-key.md) | done | - |
| [05 - the-docs-say-it](task-05-the-docs-say-it.md) | done | 01, 02, 03, 04 |

## Risks and tradeoffs

- The install runs a vendor's script from the internet on the host, such as `curl -fsSL https://antigravity.google/cli/install.sh | bash`. Only the shipped line runs, only for `config:change`, only on request, and the confirmation says so.
- An install may put the program in a folder the daemon's PATH does not hold, such as `~/.local/bin`. The record then stays `unavailable` with the `program` alert, and the answer carries the install's output.
- A record that runs only in machines, with its program missing on the host, reads `unavailable` though its machine sessions run. It stays in the root list, so a client may still place a session of it in a machine.
- ahpw must change, in its own repository:
  - In `src/resources/agents/merge.ts`, an agent in the root list whose record's `state` is not `ready` is not `configured`. Add a status such as `missing` for `state: unavailable` with an alert whose `ref` is `program`, and show that alert's `text` as the reason.
  - Draw the row's `install` operation as a button only for a reader who holds `config:change`, and show its `confirmation` before it runs.
  - Show the operation's answer: `ok`, `exitCode` and `output`, then the new `row`.
  - Do not hide a `standby` record that has the `program` alert: it is the same missing agent.
- The usage view Softov asked for is planned apart. It can reuse `readAntigravityUsage` in [`code://packages/agent-acp/src/antigravity.ts`](../../../../packages/agent-acp/src/antigravity.ts), the row's `usage` reader in [`code://packages/agent-acp/src/presets.ts`](../../../../packages/agent-acp/src/presets.ts), and the channel's agent views. It should read a missing program through `missingProgram` and show the `program` alert rather than run `agy usage`.

## Resume state

- **Done so far:** tasks 01 to 05, 2026-12-06. `implemented.md` was written when Softov accepted the plan as built on 2026-12-09.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **Watch out for:** a record's `machine` block does not place it in a machine; only a session's `computer` setting does.

## Final verification checklist

- [ ] `pnpm exec tsc -p tsconfig.json --noEmit` passes.
- [ ] `pnpm boundary` passes.
- [ ] `node tools/test-run.mjs` passes for `packages/agent-acp`, `packages/sdk` and `packages/server`.
- [ ] `scripts/lint-prose.mjs` passes on this plan's folder.
