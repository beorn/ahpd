---
title: An agent signs in with a link - deferred
date: 2026-12-07
---

These wait on Softov's scope, or on another repository.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| A login into an `acp-login` connector's own profile, such as a connector whose `env` names its own `HOME` | Softov, 2026-12-07: "Daemon user now, connectors later" | unplanned, an acp plan after this one |
| A login row for `gemini`, `copilot` or another agent; each needs its program's own output checked first | Softov, 2026-12-07: "do not add other rows now" | unplanned, one row at a time in `presets.ts` |
| Reading a server's `terminal` auth method from `authMethods`, and advertising `clientCapabilities.auth.terminal` for it, for an agent whose row names no login | the row-named login does not need it, and the bridge advertises no capability it has no handler for | unplanned, acp |
| ahpw draws Log in from the row's `operations`, with the operation's `confirmation`, and shows the row's `operation: { id: 'login', status: 'running' }` as a running sign-in | ahpw is another repository, built after the host side | ahpw, `src/resources/operations/` |
| ahpw reads `link` and `code` from the `login` answer, or `_meta["x-ahpd.link"]` and `_meta["x-ahpd.code"]` from a frame, and draws an "Open sign-in page" button that opens `link` in the person's own browser, never in the host | the same | ahpw, `src/resources/agents/` |
| ahpw draws a field for the code while the row offers `loginCode`, from its `input` schema, as a password field since `code` is `writeOnly`, and sends it with `x-ahpd/invokeOperation` `{ channel: "x-ahpd-agents://", operationId: "loginCode", target: { id }, input: { code } }`; it clears the field after the answer and never keeps the code | the same | ahpw, `src/resources/agents/` |
| ahpw opens the terminal the answer names in `terminal`, or `_meta["x-ahpd.terminal"]`, for a login that names no link or one that failed, and closes the sign-in on the frame where `progress >= total`, showing its `message` | the same | ahpw, `src/resources/agents/` and the `root/progress` listener |
