---
title: Agent Merge runs per folder - deferred
date: 2026-12-03
---

What the plan did not build, found in its review.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| A host that starts again resumes the watch of each session whose folder entry is on, as VS Code's host restores persisted enabled sessions ([agentService.ts#L1700-L1712](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L1700-L1712)). | The watch was kept in memory before this plan, so a restart dropped it then too. The entries are kept, and the next change to a session's entries starts its watch. | unplanned |
| The host writes `agentMerge.controller.folders`, its own state per folder. | Nothing in ahpd reads it yet; the key is only kept away from the backend. | unplanned |
