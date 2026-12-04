---
title: A backend's own cancel starts the queue - deferred
date: 2026-12-02
---

The fix for the refused start lies in another project.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| ahpw's reducer applies a refused `chat/turnStarted` | the plan pinned the refusal in ahpd, and the fix is ahpw's own change | ahpw |
