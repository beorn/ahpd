---
title: A host tool words its own question
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/isolate-session-takes-the-folders-it-moves.md, whose confirmation question this plan answers
  - "[code://packages/sdk/src/types/host.ts#L1465-L1540](../../../../packages/sdk/src/types/host.ts#L1465-L1540) - `HostToolCommon`, which has `confirm` and no wording"
  - "[code://packages/sdk/src/types/agent.ts#L120-L150](../../../../packages/sdk/src/types/agent.ts#L120-L150) - `BoundTool`, what a backend is given"
  - "[code://packages/sdk/src/host/tooling.ts#L2904-L2906](../../../../packages/sdk/src/host/tooling.ts#L2904-L2906) - a host tool's fields copied onto the bound tool"
  - "[code://packages/sdk/src/host/tooling.ts#L3083-L3086](../../../../packages/sdk/src/host/tooling.ts#L3083-L3086) - the same copy for the tools server"
  - "[code://packages/agent-claude/src/session/asking.ts#L300-L335](../../../../packages/agent-claude/src/session/asking.ts#L300-L335) - Claude's question: title, invocation and raw input from Claude's tables"
  - "[code://packages/agent-claude/src/kinds.ts#L169-L174](../../../../packages/agent-claude/src/kinds.ts#L169-L174) - `getClaudeConfirmationTitle`, \"Allow tool from host?\""
  - "[code://packages/agent-acp/src/session/handlers.ts#L684-L712](../../../../packages/agent-acp/src/session/handlers.ts#L684-L712) - ACP's question, titled by the server's `toolCall.title`"
  - "[code://packages/agent-pi/src/session.ts#L655-L680](../../../../packages/agent-pi/src/session.ts#L655-L680) - pi's question, `Run <name>?`"
  - "[code://packages/agent-cofold/src/mapping.ts#L625-L655](../../../../packages/agent-cofold/src/mapping.ts#L625-L655) - cofold's question, its prompt or `Run <name>?`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/agentServerToolHost.ts#L35-L52 - `IServerToolDisplay`, VS Code's wording of a host tool
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeCanUseTool.ts#L152-L163 - how VS Code's Claude agent puts that wording on its question
---

## Goal

A host tool can word the question a person is asked before it runs, as VS Code's host tools do.
Every backend's question uses that wording: Claude, ACP, pi and cofold.
A tool can also hide its raw input, when its sentence already names what the input holds.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "confirmationMessage|hideConfirmationInput" packages` - nothing.
- `rg "confirmationTitle" packages/agent-*/src` - each backend writes its own generic title.

### Runtime path

```
HostTool.display(input) -> BoundTool.display -> backend's ask -> chat/toolCallReady { confirmationTitle, invocationMessage, toolInput? } -> window
```

### Gaps

- A host tool cannot say what its question reads.
- Each backend titles a host tool's question with its own generic words.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A host tool gets a display field that every backend's ask reads | Softov, 2026-12-01: "yes, VS Code's sentence" | 01-04 |
| The field is VS Code's `IServerToolDisplay`, computed from the call's input | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/agentServerToolHost.ts#L35-L52 | 01 |
| `confirmationTitle` becomes the call's `confirmationTitle`, `confirmationMessage` its `invocationMessage`, and `hideConfirmationInput` drops `toolInput` | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeCanUseTool.ts#L152-L163 | 02-04 |
| A tool with no display keeps each backend's words as today | (defaulted: the field is optional) | 01 |
| A display that throws is ignored, and the backend's words are used | (defaulted: a question is never lost to a wording bug) | 01 |
| The plan is its own, and [isolate-session-takes-its-folders](../20261202-0142-isolate-session-takes-its-folders/plan.md) requires it | (defaulted, 2026-12-01, with the answer "Confirm text") | - |

## Proposed architecture

- **Data flow** - `HostToolCommon.display?(input)` is copied onto `BoundTool.display` where the host binds tools; each backend calls it when it asks.
- **Layer responsibilities** - sdk: the field and its copy · agent-claude, agent-acp, agent-pi, agent-cofold: each ask reads it.
- **Source-of-truth files** - [`code://packages/sdk/src/types/host.ts`](../../../../packages/sdk/src/types/host.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-host-tool-carries-its-display](task-01-a-host-tool-carries-its-display.md) | done | - |
| [02 - claude-asks-in-the-tools-words](task-02-claude-asks-in-the-tools-words.md) | done | 01 |
| [03 - acp-asks-in-the-tools-words](task-03-acp-asks-in-the-tools-words.md) | todo | 01 |
| [04 - pi-and-cofold-ask-in-the-tools-words](task-04-pi-and-cofold-ask-in-the-tools-words.md) | done | 01 |

## Risks and tradeoffs

- An ACP server may rename a host tool. - Task 03 checks the names first, and stops to ask when they do not match.

## Resume state

- **Done so far:** task 01, task 02, task 04, 2026-12-02.
- **Next action:** task 03, after Softov records what Claude Code's ACP adapter and Codex send as `toolCall.name` and `title` on a host tool call. Tasks 01, 02 and 04 went in one PR; the reviewer ran the sdk, agent-claude, agent-pi, agent-cofold, agent-acp and computer suites on 2026-12-02, and all pass.
- **Open questions:** none.
- **Watch out for:** a hidden input still goes to the tool; only the question leaves it out.

## Final verification checklist

- [ ] A host tool with a display is asked about in its own words on Claude, ACP, pi and cofold.
- [ ] A tool with `hideConfirmationInput` shows no raw input in its question.
- [ ] A tool with no display is asked about as today.
- [ ] The suites of the five packages pass.
