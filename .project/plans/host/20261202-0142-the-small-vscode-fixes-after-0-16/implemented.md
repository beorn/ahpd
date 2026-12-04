---
title: The small VS Code fixes after 0.16 - implemented
date: 2026-12-02
refs:
  - git://c4a6abb76da1b1aa6fa870878ff797b56d27711f
  - "[code://packages/sdk/src/host/chatactions.ts](../../../../packages/sdk/src/host/chatactions.ts)"
  - "[code://packages/agent-pi/src/mapping.ts](../../../../packages/agent-pi/src/mapping.ts)"
  - "[code://packages/sdk/src/host/changesets.ts](../../../../packages/sdk/src/host/changesets.ts)"
---

Four small gaps against VS Code after 0.16 are closed.
An archive moves the modified time.
pi bounds a command's live output.
A peer chat has its own Session Changes.
A test pins that a patch keeps an unknown nested field.

## What was built

- [`code://packages/sdk/src/host/chatactions.ts`](../../../../packages/sdk/src/host/chatactions.ts) and [`code://packages/sdk/src/sessions/sessions.ts`](../../../../packages/sdk/src/sessions/sessions.ts) - archiving or restoring a session or chat sets its `modifiedAt` to now, never earlier than it was. The store keeps it across a restart.
- [`code://packages/sdk/src/host/catalogue.ts`](../../../../packages/sdk/src/host/catalogue.ts) - the kept time is one more candidate for a live session's `modifiedOf`, a chat's row and a listed row.
- [`code://packages/agent-pi/src/mapping.ts`](../../../../packages/agent-pi/src/mapping.ts) - `bash_execution_update` sends at most the newest 80,000 characters. The whole output stays for the result.
- [`code://packages/sdk/src/host/changesets.ts`](../../../../packages/sdk/src/host/changesets.ts) - a chat that is not the session's default advertises `chat-session/<chat>`, read from the edits made in that chat, before This Turn.
- `ChangesetSource.observe` takes the chat id, so the source knows which chat made an edit. This touched `types/changes.ts`, `sessions/changes.ts` and `spawn.ts`.
- [`code://packages/server/test/automation-files.test.ts`](../../../../packages/server/test/automation-files.test.ts) - a test pins that an automation patch keeps an unknown nested field. No source change was needed.

## Verified

- `host-catalogue.test.ts`, `sessions.test.ts`, `session-sleep.test.ts`, `agent-pi-mapping.test.ts`, `chat-changesets.test.ts` and `automation-files.test.ts`.
- Typecheck, boundary, and the sdk, server and agent-pi suites pass.
- The tool call case of `changes-refresh.test.ts` fails under load and passed alone on another branch.

## Departures from the plan

- Task 03 needed `types/changes.ts`, `sessions/changes.ts` and `spawn.ts`, which its *Files* did not name.

## Left for later

- Nothing.
