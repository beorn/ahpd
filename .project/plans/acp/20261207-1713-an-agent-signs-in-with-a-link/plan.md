---
title: An agent signs in with a link
domain: acp
status: built
priority: high
created: 2026-12-07
revalidated: 2026-12-07
requires:
  - plans/acp/20261207-0752-an-install-shows-its-progress-and-terminal/plan.md
changes:
  - specs/agent-backends.md
refs:
  - git://86ea97ca6 - the commit of ahpd this plan was read at, and the last one that holds the brief `briefs/an-acp-agent-installs-and-signs-in-with-progress.md`, whose sign-in half this plan builds
  - "[code://.project/plans/acp/20261207-0752-an-install-shows-its-progress-and-terminal/deferred.md](../20261207-0752-an-install-shows-its-progress-and-terminal/deferred.md) - the install plan's deferred rows, which name this plan"
  - "[code://packages/sdk/src/agents/channel.ts#L1567-L1647](../../../../packages/sdk/src/agents/channel.ts#L1567-L1647) - `installOne`: the run in an owned terminal, the frames, the alert and the answer that `login` copies"
  - "[code://packages/sdk/src/agents/channel.ts#L1490-L1549](../../../../packages/sdk/src/agents/channel.ts#L1490-L1549) - `runInTerminal`: the latest line, the limit that calls `end()`, the output with secrets replaced"
  - "[code://packages/sdk/src/agents/channel.ts#L1404-L1441](../../../../packages/sdk/src/agents/channel.ts#L1404-L1441) - `checkOne`: build and probe, which a zero exit runs again"
  - "[code://packages/sdk/src/agents/channel.ts#L609-L667](../../../../packages/sdk/src/agents/channel.ts#L609-L667) - `offersOf` and `row`: the operations a record offers and the call running on it"
  - "[code://packages/sdk/src/agents/channel.ts#L1721-L1770](../../../../packages/sdk/src/agents/channel.ts#L1721-L1770) - `operationsOf` and `run`, where the two operations are listed and run"
  - "[code://packages/sdk/src/kinds/operations.ts#L296-L315](../../../../packages/sdk/src/kinds/operations.ts#L296-L315) - `inputOf`: an operation's `input` is a JSON Schema the host checks and hands to `run`"
  - "[code://packages/sdk/src/channels/owners.ts#L144-L148](../../../../packages/sdk/src/channels/owners.ts#L144-L148) - `isSecret`: `secret: true`, or `writeOnly: true`, marks a field secret"
  - "[code://packages/sdk/src/host/terminals.ts#L829-L883](../../../../packages/sdk/src/host/terminals.ts#L829-L883) - `ownedTerminal`, which gains a way to type a secret"
  - "[code://packages/sdk/src/host/terminals.ts#L104-L108](../../../../packages/sdk/src/host/terminals.ts#L104-L108) - `ownerKey`: `user:<id>` or `plugin:<name>`, the owner a terminal keeps"
  - "[code://packages/sdk/src/machines/terminals.ts#L350-L374](../../../../packages/sdk/src/machines/terminals.ts#L350-L374) - `tell` and `said`: every piece of output reaches the kept content and the channel here"
  - "[code://packages/sdk/src/machines/terminals.ts#L225](../../../../packages/sdk/src/machines/terminals.ts#L225) - `argvLine`: the store's quoting of a program and its arguments for one shell"
  - "[code://packages/sdk/src/types/agent.ts#L1296-L1306](../../../../packages/sdk/src/types/agent.ts#L1296-L1306) - `Agent.installer`, the hook `loginer` copies"
  - "[code://packages/agent-acp/src/presets.ts#L304-L319](../../../../packages/agent-acp/src/presets.ts#L304-L319) - the `antigravity` row, which gains its login"
  - "[code://packages/agent-acp/src/plugin.ts#L568-L576](../../../../packages/agent-acp/src/plugin.ts#L568-L576) - the row's line reaches a record only when the record runs the row's own command"
  - "[code://packages/agent-acp/src/agent.ts#L226-L238](../../../../packages/agent-acp/src/agent.ts#L226-L238) - the `installer` agent-acp answers, which `loginer` sits beside"
  - "[code://packages/agent-acp/src/connection.ts#L346-L361](../../../../packages/agent-acp/src/connection.ts#L346-L361) - the client capabilities the bridge advertises, which stay without `auth`"
  - "[code://packages/server/src/wire.ts#L113-L170](../../../../packages/server/src/wire.ts#L113-L170) - the `--wire` capture's replacer, which already keeps a `password` out"
  - "[code://packages/sdk/test/agents-missing-program.test.ts](../../../../packages/sdk/test/agents-missing-program.test.ts) - the install cases over a real users file and a real host terminal, the pattern for the login cases"
  - https://antigravity.google/docs/ide/extensions/acp/ - `agy acp --login` signs in by pasting a code, works over SSH, then exits
---

## Goal

A person signs an ACP agent in from a client, with no shell on the host. Today `agy acp --login` has to be run on the host by hand. After this plan, an agent whose row names a login offers Log in. The host runs the login in a terminal only that person may reach, reads the sign-in link out of what it prints, and answers it. The client opens the link in the person's browser and gives back the code the page shows, which the host types into the login. The login signs in the daemon's own user, so every session of the agent that runs on no `acp-login` connector is signed in. The client half is ahpw's, as [deferred.md](deferred.md) says.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note. The facts were checked at `86ea97ca6`.

### Searches performed

- `rg "ownedTerminal|progress\(" packages/sdk/src` - the install is the one user of `Host.ownedTerminal` and `Host.progress`.
- `rg "write\(" packages/sdk/src/types/host.ts` - an `OwnedTerminal` cannot be typed into by its opener today.
- `rg "ref: '" packages/sdk/src/agents/channel.ts` - an agent row raises `program`, `probe`, `open`, gap and `install` alerts; none says a record is not signed in.
- `rg "password|redact" packages/server/src/wire.ts` - the capture replaces any `password` string and some named commands, and no operation input.
- `rg "auth" packages/agent-acp/src/connection.ts` - the bridge advertises no `auth` capability.
- `command -v agy` - `agy` is installed on this machine; no case runs it.

### Runtime path

```
Log in (command or invokeOperation, config:change, confirmation)
  -> loginOne -> agent.loginer() -> host.ownedTerminal(echo off; exec program args, owner = caller)
  -> terminal/data -> link at an allowed host -> answer { terminal, link, code, progressToken } and root/progress to who may see it
  -> Send code (loginCode, config:change, the login's owner only) -> terminal hides the code -> code + Enter typed
  -> exit 0: login alert dropped, agent checked again; else login alert -> last frame with total
```

### Gaps

- An agent names no login, so nothing knows which program, arguments or output shape a sign-in has.
- An owned terminal cannot be typed into by the host, and keeps every character a pseudoterminal echoes.
- No operation takes a value that must never be logged, kept or echoed.
- The `--wire` capture would write an operation's input as the client sent it.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Log in signs in the daemon's own user, the one an agent uses with no `acp-login` connector, and needs `config:change`; a connector's own profile waits | Softov, 2026-12-07: "Daemon user now, connectors later" | 03 |
| The login runs in a terminal owned by who pressed Log in; only they, the root connection and a holder of `*:*` reach it; its process ends when the login exits, and the terminal stays so a person can read what went wrong | Softov, 2026-12-07: "Only who pressed Login" | 03 |
| The host runs the login in that terminal and picks the sign-in link out of its output; the client shows "Open sign-in page" and a field for the code, which the host types into the login | Softov, 2026-12-07: "Link button + code field" | 03 |
| The `antigravity` row names its login: the arguments `acp --login`, a link at `accounts.google.com`, and a code read on its input | Softov's run of `agy acp --login`, 2026-12-07: "Open this link in a browser to log in with Google:", an `https://accounts.google.com/o/oauth2/auth?...` link, then "Then paste the authorization code, or the full URL of the page you land on, and press Enter:" | 02 |
| A row names its login as `{ args, link?: { hosts }, code? }`, a shape any row can name; only `antigravity` names one now | Softov, 2026-12-07: "Keep the shape generic so another row (gemini, copilot, others) can name the same later; do not add other rows now" | 02 |
| A row with no `login` offers no Log in; a row whose `login` names no `link` offers a plain terminal login, which answers the terminal and no link, and no code field unless it names `code` | (defaulted: no program's output is guessed, and the terminal is enough to sign in by hand) | 02, 03 |
| The login lives on the preset row in `presets.ts`, beside its arguments and its `authenticate`; `knownAgents` does not repeat it | (defaulted: `presets.ts` holds what only the spawn and the sign-in need, `knownAgents` what a setup reads, and a fact is written once) | 02 |
| The program is the record's command only when it is the row's own command, as for the install line, found on the PATH its sessions run with and run by its absolute path; the arguments are the row's; a record's own `args`, `install` or any other text never runs | (defaulted: the install's rule) | 02 |
| The login runs with the child environment allowlist and the record's `env` over it, the environment a session of the record spawns with; every credential value of it and the record's credential values are secrets | (defaulted: the login signs in the program the sessions run, as they run it) | 02 |
| Log in is offered while the record is on, its program is found, its row names a login and the host has a terminal store; one login per record at a time; it asks a confirmation | Softov's ask, 2026-12-07; (defaulted: with no terminal there is nowhere to type the code) | 03 |
| A login runs at most 10 minutes, `LOGIN_LIMIT_MS`, and the limit ends its whole process group with `end()` | (defaulted: the install's limit, which leaves a person time to sign in) | 03 |
| `login` answers once the link is read, the login exits, or 30 seconds pass with neither: `{ terminal, progressToken, link?, code, running, row }`, with `ok`, `exitCode` and `output` once it ended; the end reaches the person through the last frame, the row and the alert | (defaulted: a sign-in waits on a person, so the link has to reach them before the login can end) | 03 |
| The frames copy the install's: the token `x-ahpd-agents/login/<id>/<uuid>`, "Signing in to <name>" first, then the latest line with each secret and the code replaced, at most each 500 ms, and a last frame "Signed in to <name>" or "The sign-in to <name> failed" with `total`; `_meta` adds `x-ahpd.link` once read and `x-ahpd.code: true` for a row that reads a code | (defaulted: the install's frames, which a client already draws) | 03 |
| The link is the first `https:` URL in the output, escape sequences removed, whose host equals one the row names, with no user name, password or port; any other URL is never offered | Softov's ask, 2026-12-07 | 03 |
| The code goes in a second operation, `loginCode`, and its command `x-ahpd/agents/loginCode`: `input` is `{ code }`, a string marked `secret: true` and `writeOnly: true`; it is offered while a login of the record runs and its row reads a code, and needs `config:change` | (defaulted: `invokeOperation` carries one JSON Schema form per operation, and `login` has to answer the link before the code exists) | 03 |
| Only the login's owner may send its code: the same principal as who pressed Log in, so a holder of `*:*` and the root connection are refused unless they started it | Softov's ask, 2026-12-07 | 03 |
| A code is one line of at most 8192 characters with no control character; the host types it and Enter, `\r` under a pseudoterminal and `\n` on pipes, answers `{ sent: true }`, and never logs, keeps or echoes it; a refusal never quotes it | Softov's ask, 2026-12-07; (defaulted: a pasted full URL fits, and a newline would type a second line) | 01, 03 |
| The kept output holds what the login program wrote and never the code: on POSIX the login runs with the terminal's echo off, `stty -echo` before `exec`, and once a code is typed the terminal replaces it with `<secret>` in everything it writes, holding back a tail that could start it | (defaulted: Softov asked to decide; a holder of `*:*` may read the terminal, so it must not hold the code for anybody) | 01, 03 |
| The `--wire` capture replaces `code` in `x-ahpd/agents/loginCode` and `input` in an `x-ahpd/invokeOperation` of `loginCode` with `<redacted>` | (defaulted: the capture already replaces a `password` wherever it sits) | 03 |
| A zero exit drops the `login` alert and checks the agent again, building it and asking its probe as `check` does, without the owner rule, since `config:change` covers the host; a failure raises a `login` alert with the last line, each secret and the code replaced | Softov's ask, 2026-12-07; (defaulted: no other alert says a record is not signed in, so the sign-in alert is the `login` alert) | 03 |
| The bridge does not advertise `clientCapabilities.auth.terminal` | (defaulted: the row-named login does not need it, and a server told so offers a `terminal` method the bridge has no handler for, against [capabilities advertised only for handlers that exist](../00-acp.md)) | - |
| The login terminal stays after it exits, until the next login of the record, its removal, a dispose by someone the owner rule lets through, or a restart | (defaulted: the install's) | 03 |
| On Windows the login runs in PowerShell with no `stty`; whether the console echoes is the program's | (defaulted: Windows has no echo switch for another process's console) | 03 |
| The ahpw half waits: the button, the field and opening the link | Softov's ask, 2026-12-07 | - |

## Proposed architecture

- **Data flow** - agent-acp's `loginer()` answers the row's login with the program found, the environment and the secrets. The agents channel builds the line, opens an owned terminal with it, reads its output for the link, and sends frames through the host's `progress`. `loginCode` hands the code to the terminal's `typeHidden`.
- **Event flow** - a frame on the first output, on a new latest line at most each 500 ms, when the link is read, and on the exit or the limit. The answer goes out at the link, the exit or 30 seconds. `root/terminalsChanged` when the terminal opens, exits or goes.
- **State flow** - the store keeps each hidden secret per terminal, in memory. The channel keeps each running login by record id, with its owner, its secrets and its link, and the last login terminal of each record, in memory.
- **Layer responsibilities** - the layers split the work this way:
  - sdk store and host: the hidden secret, `typeHidden`, the shared quoting.
  - sdk agents channel: the two operations and commands, the link, the frames, the row, the alert, the check.
  - agent-acp: the row's login, and `loginer`.
  - server: the capture's replacer.
  - docs: the operations, the frames, the row's login and the release notes.
- **Source-of-truth files** - [`code://packages/sdk/src/agents/channel.ts`](../../../../packages/sdk/src/agents/channel.ts), [`code://packages/sdk/src/machines/terminals.ts`](../../../../packages/sdk/src/machines/terminals.ts), [`code://packages/agent-acp/src/presets.ts`](../../../../packages/agent-acp/src/presets.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-terminal-hides-a-typed-secret](task-01-a-terminal-hides-a-typed-secret.md) | done | - |
| [02 - the-antigravity-row-names-its-login](task-02-the-antigravity-row-names-its-login.md) | done | - |
| [03 - an-agent-signs-in-with-a-link](task-03-an-agent-signs-in-with-a-link.md) | done | 01, 02 |
| [04 - the-docs-say-it](task-04-the-docs-say-it.md) | done | 01, 02, 03 |

## Risks and tradeoffs

- A program that draws its own echo one character at a time, with escape sequences between them, can still show the code in the terminal. Only its owner, the root connection and a holder of `*:*` see the terminal, and `agy` reads a plain line.
- The link is read from a program's output. A vendor that changes its output shows no link, and the terminal still signs in by hand.
- The code typed by hand into the terminal, rather than through `loginCode`, is the person's own input and is not hidden.
- A login a holder of `config:change` runs on a person's record signs in the daemon's user for every record of that program.
- ahpw draws nothing of this until its own change, as [deferred.md](deferred.md) says.

## Resume state

- **Done so far:** tasks 01 to 04, 2026-12-07. `implemented.md` was written when Softov accepted the plan as built on 2026-12-09.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **Watch out for:** never run a real `agy` or a real sign-in; every case runs a scripted fake that prints `agy`'s shape.

## Final verification checklist

- [ ] `pnpm typecheck` passes.
- [ ] `pnpm boundary` passes.
- [ ] `node tools/test-run.mjs packages/<pkg>` passes for `sdk`, `server`, `agent-acp`, `computer` and `bot`.
- [ ] Each security case fails with its rule turned off.
- [ ] `scripts/lint-prose.mjs` passes on this plan's folder, or each finding is kept on purpose.
