---
title: A host can keep a silent client
domain: host
status: planned
priority: low
created: 2026-11-28
revalidated: 2026-11-28
refs:
  - git://877b89012 - the last commit that holds the brief `a-host-can-keep-a-client-that-ignores-ping.md`
  - "[code://packages/sdk/src/liveness.ts#L1-L40](../../../../packages/sdk/src/liveness.ts#L1-L40) - the liveness check, VS Code's monitor"
  - "[code://.project/plans/host/20261121-0555-the-host-watches-its-clients-and-stays-awake/plan.md](../../../../.project/plans/host/20261121-0555-the-host-watches-its-clients-and-stays-awake/plan.md) - the built plan that chose VS Code's ping and close"
---

## Goal

The host closes a client that stays silent after a ping, as VS Code does, unless its owner sets it to keep such clients.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `877b89012` and are in the brief at the `git://` ref.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A root config key `silentClients` takes `close` or `keep` | Softov, 2026-11-28: "It could be configurable... default as vscode does" | 01 |
| The default is `close`, as VS Code does | Softov, 2026-11-28: "default as vscode does" | 01 |
| With `keep` the host still pings, logs once per connection, and does not close | (defaulted: the ping still shows a live client) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-setting-keeps-a-silent-client](task-01-a-setting-keeps-a-silent-client.md) | done | - |

## Risks and tradeoffs

- A dead client is kept with `keep` until its socket closes. - The default is `close`.

## Resume state

- **Done so far:** task 01 is built, see [implemented.md](implemented.md).
- **Next action:** review of the build, and the `check-windows` run on its PR.
- **Open questions:** none.
- **Watch out for:** a key read at each timeout picks up a config change without a restart.

## Final verification checklist

- [ ] Both values behave as described.
- [ ] The sdk and server suites pass, and `check-windows` passes.
