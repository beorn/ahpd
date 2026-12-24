---
title: An agent signs in with a link - implemented
date: 2026-12-09
refs:
  - git://5ec92ea8f - the merge of #708
  - "[code://packages/sdk/src/agents/channel.ts](../../../../packages/sdk/src/agents/channel.ts) - the `login` and `loginCode` operations, the link and the frames"
  - "[code://packages/sdk/src/machines/terminals.ts](../../../../packages/sdk/src/machines/terminals.ts) - `hide`, which keeps a typed secret out of the kept output"
---

A record whose shipped row names a login now offers Log in. The host runs the vendor's sign-in in a terminal only the caller may reach, reads the sign-in link out of its output, and answers it. The same caller sends the pasted code through a second operation, and the host types it into the login without any log, answer, frame or kept output holding it.

## What was built

- [`code://packages/sdk/src/agents/channel.ts#L1863-L1990`](../../../../packages/sdk/src/agents/channel.ts#L1863-L1990) - `loginOne` opens the owned terminal, reads the link at a host the row names, sends the frames, and drops or raises the `login` alert at the end.
- [`code://packages/sdk/src/agents/channel.ts#L2000-L2021`](../../../../packages/sdk/src/agents/channel.ts#L2000-L2021) - `loginCodeOne` accepts a code from the login's owner alone and types it hidden.
- [`code://packages/sdk/src/agents/channel.ts#L328-L331`](../../../../packages/sdk/src/agents/channel.ts#L328-L331) - `loginLine` turns the echo off on POSIX and runs the row's program and arguments.
- [`code://packages/sdk/src/machines/terminals.ts#L916-L921`](../../../../packages/sdk/src/machines/terminals.ts#L916-L921) - the store's terminal replaces each hidden secret with `<secret>` in what it keeps and sends.
- [`code://packages/sdk/src/host/terminals.ts#L872-L879`](../../../../packages/sdk/src/host/terminals.ts#L872-L879) - `typeHidden` hides a value before it writes it and its Enter.
- [`code://packages/agent-acp/src/presets.ts#L385`](../../../../packages/agent-acp/src/presets.ts#L385) - the `antigravity` row names `acp --login`, `accounts.google.com` and a code.
- [`code://packages/agent-acp/src/agent.ts#L346-L360`](../../../../packages/agent-acp/src/agent.ts#L346-L360) - `loginer` answers the row's login, the program found on the sessions' PATH, and the record's credential values as secrets.
- [`code://packages/server/src/wire.ts#L98-L140`](../../../../packages/server/src/wire.ts#L98-L140) - the `--wire` capture writes `<redacted>` for a login code.
- `docs/plugins/PLUGINS.md`, `packages/agent-acp/README.md` and `docs/updates/v0_17.md` - the two operations, their grant, the owner rule, the answer and the frames.

## Verified

- Accepted as built by Softov on 2026-12-09.
- PR #708, merged 2026-12-07; all 18 CI checks passed.
- `packages/sdk/test/terminal-hide.test.ts`, 4 cases: a hidden value in one piece and in two, a held tail said at the exit, and `typeHidden` reaching a program that prints it back.
- `packages/sdk/test/agents-login.test.ts`, 13 cases: the grant, the owner rule, the link's host and scheme, the second login, the limit, the `login` alert and a row with no link.
- `packages/server/test/agent-login-echo.test.ts`, 2 cases: a real pseudoterminal keeps no echo of the code, and shows it when the echo is left on.
- `packages/server/test/wire-writer.test.ts`, 21 cases: the code is `<redacted>` in `loginCode` and in the `invokeOperation` that sends it.
- `packages/agent-acp/test/agent-acp-login.test.ts`, 6 cases: the row's login, the program found, the row's arguments and the environment.

## Departures from the plan

- Each case writes its fake program into its own folder rather than keeping a fixture; `loginLine` and `ownerKey` are exported so the pseudoterminal case runs the channel's own line.
- `login` answers `code`, `running`, and `ok`, `exitCode`, `output` once ended; the last frame carries no `x-ahpd.code`.
- A record removed while it signed in gets no alert and no check.
- The channel's own replacement of a code is a second layer behind the store's `hide`, so no case fails without it.
- The channel's operations are drawn in the client's locale, so `login` and `loginCode` gained Portuguese and Spanish words, which the plan did not name.

## Left for later

- A login into an `acp-login` connector's own profile, a login row for `gemini` or `copilot`, and the ACP `terminal` auth method wait; see [deferred.md](deferred.md).
- ahpw's Log in button, its code field and the "Open sign-in page" action wait in that repository; see [deferred.md](deferred.md).
