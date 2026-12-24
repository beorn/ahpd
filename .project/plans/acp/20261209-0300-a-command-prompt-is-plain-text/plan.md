---
title: A command prompt is plain text
domain: acp
status: built
priority: medium
created: 2026-12-09
revalidated: 2026-12-09
refs:
  - "[code://packages/agent-acp/src/session/handlers.ts#L818-L830](../../../../packages/agent-acp/src/session/handlers.ts#L818-L830) - the permission request that set the whole ACP title as `confirmationTitle`"
  - "[code://packages/agent-acp/src/session/handlers.ts#L870-L880](../../../../packages/agent-acp/src/session/handlers.ts#L870-L880) - the ready action that sends `confirmationTitle` to the client"
  - "[code://packages/agent-acp/src/mapping.ts#L64-L68](../../../../packages/agent-acp/src/mapping.ts#L64-L68) - `glossOf`, the first non-empty line cut at 80 characters"
  - "[code://packages/agent-acp/test/agent-acp-tool-title.test.ts#L21-L24](../../../../packages/agent-acp/test/agent-acp-tool-title.test.ts#L21-L24) - the name tests this plan extends"
  - "[code://packages/agent-acp/test/fixtures/acp-server.mjs](../../../../packages/agent-acp/test/fixtures/acp-server.mjs) - the scripted ACP server, where `heredocgate` asks for a heredoc"
  - "[code://packages/sdk/src/utils/markdown.ts#L26-L32](../../../../packages/sdk/src/utils/markdown.ts#L26-L32) - `escapeMarkdownSyntaxTokens`, which this plan does not use"
  - "[code://packages/sdk/src/host/spawn.ts#L670-L690](../../../../packages/sdk/src/host/spawn.ts#L670-L690) - `toolReady` reads only a string `confirmationTitle`"
---

## Goal

A person who is asked to allow an ACP tool call reads a short title, and the card's layout holds.
Today Antigravity (`agy acp`) titles a `run_command` call with a whole shell heredoc.
ahpd sends that title as the permission question's `confirmationTitle`.
ahpw draws the field as Markdown, so a `#` comment becomes a heading.
The new lines collapse, and a URL becomes a link.
The question's title becomes the command's first line, and the whole command stays in the call's `toolInput`, which the card shows as its arguments.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The bad text is made at `handlers.ts:828`, where `call.confirmationTitle = title ?? call.displayName` keeps the whole ACP `toolCall.title`.
`call.displayName` and `call.invocationMessage` already use `glossOf`, so they are one line.
AHP documents `confirmationTitle` as a short title, and a plain string as text that is not Markdown; `StringOrMarkdown` allows `{ markdown }`.
`confirmationTitle` must stay a plain string, because `spawn.ts:675` handles a host permission rule only when it is a string.

### Searches performed

- `rg "confirmationTitle" packages/agent-acp/src packages/sdk/src` - the field is set in `handlers.ts` and read by `spawn.ts`.
- `rg "glossOf" packages/agent-acp/src` - `mapping.ts` uses it for `displayName`, `invocationMessage` and `pastTenseMessage`; `handlers.ts` uses it for `invocationMessage`.

### Runtime path

```
ACP session/request_permission -> handlers.ts requestPermission() -> call.confirmationTitle
  -> chat/toolCallReady -> ahpw Confirm.tsx <Markdown text={title} /> -> the page
```

### Gaps

- No test asks a permission request whose title is a multi-line command with Markdown tokens in it.
- ahpw's `Confirm.tsx:48` reads `textOf(call.confirmationTitle)` and `Confirm.tsx:60` draws it as `<Markdown>`, so it draws a plain string as Markdown, which is not what AHP says. This plan does not change ahpw.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The permission question's title is the command's first line, as `glossOf` gives it | Softov, 2026-12-09: "for example the first line as a short gloss for the message, and the full command only in a code block or in the plain `toolInput`" | 01 |
| `confirmationTitle` stays a plain string, not `{ markdown }` | (defaulted: `spawn.ts` reads a string title for host permission rules, and a short line holds no Markdown) | 01 |
| The whole command stays in `toolInput` | Softov, 2026-12-09: "the full command only in ... the plain `toolInput`" | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-title-is-the-first-line](task-01-the-title-is-the-first-line.md) | done | - |

## Risks and tradeoffs

- The question no longer holds the whole allowed command. - The first line stays, and `toolInput` holds the command where the client shows the arguments.
- ahpw draws a plain string as Markdown. - A first line with no Markdown token holds, and a fix in ahpw is separate.

## Resume state

- **Done so far:** task 01, 2026-12-09. `implemented.md` was written when Softov accepted the plan as built on 2026-12-11.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **Watch out for:** do not escape Markdown tokens in the title, and do not wrap it as `{ markdown }`; `spawn.ts` needs a plain string.

## Final verification checklist

- [ ] A multi-line command title reaches the AHP call as its first line in the Markdown fields.
- [ ] The whole command is still in `toolInput`.
- [ ] The agent-acp and sdk suites pass, with `pnpm typecheck` and `pnpm boundary`.
