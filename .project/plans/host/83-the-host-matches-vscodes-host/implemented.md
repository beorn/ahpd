---
title: The host offers what VS Code's own host offers - implemented
date: 2026-12-04
---

VS Code's agent window works against ahpd as it does against VS Code's own host.
It stops a running automation and sends a session to ahpd.
It switches a customization for every session or a folder, and completes `#` in the chat input.

## What was built

- [p1 - The host describes itself as VS Code's host does](../83-p1-the-host-describes-itself/implemented.md), 2026-10-11.
- [p2 - A run is stopped, and runs are capped](../83-p2-a-run-is-stopped-and-runs-are-capped/implemented.md), 2026-10-11.
- [p3 - A remote session is taken and keeps its origin](../83-p3-a-remote-session-keeps-its-origin/implemented.md), 2026-10-11.
- [p4 - A customization is switched for all sessions or a folder](../83-p4-customization-switched-for-all-sessions/implemented.md), 2026-10-11.
- [p5 - A chat is attached to a message](../83-p5-a-chat-is-attached-to-a-message/implemented.md), 2026-10-13.

## Verified

- Each child plan's `implemented.md` names its tests. p5 was checked by hand on 2026-10-13.
- The plan closes on Softov's word of 2026-12-04, "Close it", with every child `built`. No check by hand of p1 to p4 is recorded.

## Departures from the plan

- none.

## Left for later

- `vscode.agentCustomizationSettings` waits for a `codex` provider, as the plan's answers say.
- The origin instruction for the backends with no door of their own: see [p3's deferred.md](../83-p3-a-remote-session-keeps-its-origin/deferred.md).
