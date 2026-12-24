---
title: An install shows its progress and its terminal - deferred
date: 2026-12-11
---

Softov split the brief into steps on 2026-12-07: "we could start by steps. first doing the progress and install." The sign-in half went to the next plan. The client half is ahpw's.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| Login into an `acp-login` connector's own profile, such as a connector whose `env` names its own `HOME` | Softov, 2026-12-07: "Daemon user now, connectors later" | unplanned |
| ahpw draws the row's `operation: { id: 'install', status: 'running' }` as a running Install, and keeps the button off while it runs. At ahpw `2e53260`, its agent page reads the row's `operation` for `login` only | ahpw is another repository | ahpw, `src/resources/agents/` |

## Built since

- The `login` operation, the `antigravity` sign-in and the sign-in terminal's owner rule: plan [an agent signs in with a link](../20261207-1713-an-agent-signs-in-with-a-link/plan.md), merged as #708.
- ahpw draws `root/progress` as one notification per token, titled from `_meta["x-ahpd.title"]`, and opens the terminal a frame names: ahpw #181.
