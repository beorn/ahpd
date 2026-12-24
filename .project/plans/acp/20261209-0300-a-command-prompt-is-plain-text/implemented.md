---
title: A command prompt is plain text - implemented
date: 2026-12-11
refs:
  - git://068802a1a - the merge of #721
  - "[code://packages/agent-acp/src/session/handlers.ts#L818-L828](../../../../packages/agent-acp/src/session/handlers.ts#L818-L828) - the permission question's title is the title's first line"
---

An ACP agent may title a tool call with a whole shell command, such as Antigravity's heredocs. The person is now asked to allow it under the command's first line. The question holds no new line, `#` or URL for a client to draw as Markdown. The whole command stays in the call's `toolInput`.

## What was built

- [`code://packages/agent-acp/src/session/handlers.ts#L818-L828`](../../../../packages/agent-acp/src/session/handlers.ts#L818-L828) - `confirmationTitle` is `glossOf(title)`, or the call's display name when the request has no title, and it stays a plain string.
- [`code://packages/agent-acp/src/mapping.ts#L64`](../../../../packages/agent-acp/src/mapping.ts#L64) - `glossOf`, the first non-empty line cut at 80 characters, reused as it was.
- [`code://packages/agent-acp/test/fixtures/acp-server.mjs#L1389`](../../../../packages/agent-acp/test/fixtures/acp-server.mjs#L1389) - `heredocgate` asks for a heredoc with a comment line and a URL.
- `docs/updates/v0_17.md` - the release note.

## Verified

- Accepted as built by Softov on 2026-12-11.
- PR #721, merged 2026-12-09; all 18 CI checks passed.
- `packages/agent-acp/test/agent-acp-tool-title.test.ts`, 7 cases. A raw multi-line command is titled with its first line, and a script keeps its whole text in the call's input.

## Departures from the plan

- none

## Left for later

- ahpw draws a plain-string `confirmationTitle` as Markdown in `Confirm.tsx`, which AHP does not ask for. The plan left ahpw as it is.
