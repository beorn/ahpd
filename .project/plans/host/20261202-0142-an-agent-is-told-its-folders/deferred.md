---
title: An agent is told its folders - deferred
date: 2026-12-02
---

Two lines of VS Code's block wait for `isolate_session` to take its folders.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| The `(shared checkout, not isolated)` mark and its sentence that points at `isolate_session` with the folder's path | Today's `isolate_session` takes no arguments, so the sentence would send the agent to a call that fails | [host/20261202-0142-isolate-session-takes-its-folders](../20261202-0142-isolate-session-takes-its-folders/plan.md) |
| The sentence for folders kept in place under `worktreeFolders: all` | The `worktreeFolders` key does not exist yet | The same plan |
