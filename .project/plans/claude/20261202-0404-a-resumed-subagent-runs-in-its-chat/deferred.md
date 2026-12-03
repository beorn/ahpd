---
title: A resumed subagent runs in its chat - deferred
date: 2026-12-02
---

These cases need state that ahpd does not keep across a restart, or a frame the CLI does not send.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| A `SendMessage` to an agent spawned before the daemon restarted opens no turn. Its messages are dropped as before. | `agentOfTask` and the worker scopes live in memory, and a restored worker chat is a read-only snapshot, not a live chat that `next` can open a turn on. | unplanned |
| A message queued to a running agent that ends before reading it shows twice: as a steer in the run that ended, and as the next run's message. | No frame says when, or whether, the agent read a queued message. | unplanned |
| A `SendMessage` that names an agent by a name, not by its id, gets no steer and no link. | Only the agent id maps to a task. No capture shows a named agent. | unplanned |
