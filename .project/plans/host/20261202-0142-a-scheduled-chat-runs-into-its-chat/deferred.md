---
title: A scheduled chat runs into its chat - deferred
date: 2026-12-02
---

The plan does not say what a move does to the marker, and no capture holds a scheduled chat yet.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| A moved chat's marker | `retargeted` writes a `target` into the definition, but the marker still names the old chat and wins on the next read. The plan does not say whether a move rewrites the marker | unplanned |
| `purpose` on the strict wire schema | The schema closes `AutomationSessionOrigin` without `purpose`, VS Code's documented extension, and no capture holds a scheduled chat | unplanned |
