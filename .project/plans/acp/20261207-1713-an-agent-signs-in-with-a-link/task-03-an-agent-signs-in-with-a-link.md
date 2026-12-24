---
title: An agent signs in with a link
status: done
depends: [task-01-a-terminal-hides-a-typed-secret.md, task-02-the-antigravity-row-names-its-login.md]
layer: sdk, server
refs:
  - "[code://packages/sdk/src/agents/channel.ts#L1567-L1647](../../../../packages/sdk/src/agents/channel.ts#L1567-L1647) - `installOne`, the pattern `loginOne` copies"
  - "[code://packages/sdk/src/agents/channel.ts#L1490-L1549](../../../../packages/sdk/src/agents/channel.ts#L1490-L1549) - `runInTerminal`, whose reading of the output the login shares"
  - "[code://packages/sdk/src/agents/channel.ts#L1404-L1441](../../../../packages/sdk/src/agents/channel.ts#L1404-L1441) - `checkOne`, split so a zero exit runs its build and probe"
  - "[code://packages/sdk/src/kinds/operations.ts#L296-L315](../../../../packages/sdk/src/kinds/operations.ts#L296-L315) - `inputOf`, which checks `loginCode`'s input"
  - "[code://packages/server/src/wire.ts#L113-L170](../../../../packages/server/src/wire.ts#L113-L170) - the capture's replacer"
  - "[code://packages/server/test/terminal-end.test.ts](../../../../packages/server/test/terminal-end.test.ts) - a case under a real pseudoterminal, the pattern for the echo case"
---

## Objective

An agent record whose row names a login offers Log in to a holder of `config:change`. The login runs in a terminal the caller owns, and the answer names the terminal and the link at a host the row allows. The same person sends the code through `loginCode`, which the host types into the login and never shows. The end drops or raises the `login` alert and closes the frames.

## Files

- `UPDATE: packages/sdk/src/agents/channel.ts` - `login` and `loginCode`, as commands and operations; the running logins; the link; the frames; the row's `operation`; the alert; the check; the kept terminal; `LOGIN_LIMIT_MS` and the `loginLimitMs` option.
- `UPDATE: packages/sdk/src/index.ts` - exports `LOGIN_LIMIT_MS`.
- `UPDATE: packages/sdk/src/host/terminals.ts` - `ownerKey` is exported, so the channel names the login's owner as the terminal does.
- `UPDATE: packages/server/src/wire.ts` - the capture replaces a login code.
- `UPDATE: packages/sdk/src/i18n/pt.json` - the words of `login` and `loginCode` in Portuguese.
- `UPDATE: packages/sdk/src/i18n/es.json` - the words of `login` and `loginCode` in Spanish.
- `UPDATE: packages/sdk/test/agents-channel.test.ts` - the channel lists eight operations.
- `CREATE: packages/sdk/test/agents-login.test.ts` - the channel's cases, over a real users file and a real host terminal on pipes.
- `UPDATE: packages/server/test/wire-writer.test.ts` - the code is `<redacted>` in both commands.
- `CREATE: packages/server/test/agent-login-echo.test.ts` - the login line under a real pseudoterminal keeps no echo of the code.

## Steps

1. Split `checkOne` into the owner rule and `buildAndProbe(record)`.
2. Add `loginerOf(id)`, asked only while the record is on and its program is found.
3. Offer `login` in `offersOf` where `loginerOf` answers and `options.terminal` is set, and `loginCode` while a login of the record waits for a code.
4. List both in `operationsOf` with `config:change`; `login` with a confirmation, `loginCode` with its `input` schema.
5. Build the line: on POSIX `stty -echo 2>/dev/null; exec` and `commandLine`, on Windows PowerShell's `commandLine`.
6. Open the owned terminal named "Log in to <name>", with the login's `env`, owned by the caller, replacing the record's last login terminal.
7. Read the output as `runInTerminal` does, sharing its code, and pick the link with the row's hosts.
8. Answer at the link, the exit or 30 seconds, and keep the run going in the background, never rejecting.
9. Send the frames, with `x-ahpd.link` and `x-ahpd.code` in `_meta`.
10. End the group at `LOGIN_LIMIT_MS`, then drop or raise the `login` alert, run `buildAndProbe` on a zero exit, and send the last frame.
11. Take `loginCode`: refuse anyone but the login's owner, a code that is not one line or is too long, and a login that reads none.
12. Add the code to the login's secrets and call `typeHidden`, then answer `{ sent: true }`.
13. Carry `operation: { id: 'login', status: 'running' }` on the row while it runs, and dispose the kept terminal on removal.
14. Replace the code in the capture, for both commands.
15. Write the cases in *Validation*, with the fake program, never `agy`.

## Validation

- `packages/sdk/test/agents-login.test.ts` holds these cases, each security one checked to fail with its rule off:
  - a caller without `config:change` is refused `login` and `loginCode`, and no terminal opens;
  - the terminal runs the loginer's program and arguments and no record text;
  - the answer and the frames carry the `accounts.google.com` link, and only to the owner, the root connection and `*:*`;
  - a URL at another host, over `http:`, with a user name or at a host that only ends with an allowed one is never offered;
  - another member with `config:change`, and a holder of `*:*`, are refused `loginCode`, and nothing reaches the program;
  - the owner's code reaches the program, which exits 0, the `login` alert goes and the agent is checked again;
  - the code is in no log line, answer, alert, frame or kept output, also when the program prints it back;
  - a failure raises the `login` alert with the last line, the code replaced;
  - a second login while one runs is refused, and the row reads `running`;
  - a login past a short limit is ended with its child, and raises the `login` alert;
  - a row with a login and no link answers the terminal and no link.
- `packages/server/test/wire-writer.test.ts` shows `<redacted>` for the code in both commands.
- `packages/server/test/agent-login-echo.test.ts` shows no code in the content under a pseudoterminal, and fails without `stty -echo`; it returns early where `node-pty` does not load.
- `node tools/test-run.mjs packages/sdk` and `packages/server` pass.

## Resume

Done 2026-12-07. Departures and findings:

- The fake program is written by each case into its own folder, not kept as a fixture, so the case sets its link, its echo and its wait.
- `loginLine` is exported from the channel's module, so the pseudoterminal case runs the channel's own line.
- `ownerKey` is exported from `host/terminals.ts`: the code's sender is compared as the terminal names its owner.
- `login` answers `code`, `running`, and `ok`, `exitCode` and `output` once ended; the last frame carries no `x-ahpd.code`.
- A record removed while it signed in gets no alert and no check.
- Each security case was checked to fail with its rule off: the grant, the owner rule, the link's host, its scheme, user name and port, the store's `hide`, the echo, and the row's arguments in agent-acp. The channel's own replacement of the code is a second layer: with the store's `hide` on, the code never reaches it, so no case fails without it.
- The agents channel's operations are drawn in the client's locale, so `login` and `loginCode` gained Portuguese and Spanish words. The plan did not know of the catalogs; the full sdk run found it.
