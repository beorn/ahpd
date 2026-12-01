---
title: A held request is matched to its call
status: implemented
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/mapping.ts](../../../../packages/agent-acp/src/mapping.ts) - how an ACP tool call becomes an AHP tool call"
  - npm://@agentclientprotocol/sdk@1.8.0 - the `tool_call` update and what it carries
---

## Objective

A written answer: can the host tell, for an MCP request it holds in the pass-through, which ACP tool call the agent is waiting on?
The answer decides whether task 05 is built.

## Files

- `UPDATE: .project/plans/acp/20261129-0949-an-acp-agent-reaches-mcp-through-the-host/task-01-a-held-request-is-matched-to-its-call.md` - the answer, in its Resume.
- `UPDATE: .project/plans/acp/20261129-0949-an-acp-agent-reaches-mcp-through-the-host/plan.md` - an Answers row with the result.

## Steps

1. Read what an ACP `tool_call` update carries for an MCP tool: its kind, title, `rawInput` and names.
2. Read what the pass-through sees of a `tools/call`: the server, the tool name and its arguments.
3. Run Codex and one other ACP template against a stub MCP server.
4. Record both sides of one call for each agent.
5. Check two calls to the same tool at once, and say whether the two sides still pair one to one.
6. Write the answer as sure, sure only for one call at a time, or not sure, with the evidence.
7. Add the Answers row, and set task 05 to `dropped` with the reason if the answer is not sure.

## Validation

- The Resume holds both sides of one recorded call for each agent.
- The plan's Answers table has the result, and task 05's status agrees with it.

## Resume

**Answer: not sure.** ACP itself carries no link from an MCP `tools/call` to an ACP `tool_call`. So the host cannot tell in general which call a held request belongs to. Codex is the exception: its adapter puts the ACP `toolCallId` in the MCP request's `params._meta.callId`, an exact pair. Qwen sends no such field. Task 05 is `dropped`, because a match that is sure for one agent and not the other would mark the wrong call.

**What a `tools/call` shows the pass-through.** The proxy path names one configured server, and the JSON-RPC body carries its own `id`, `params.name` and `params.arguments`. Task 03's `forward` reads the body only as an array buffer. Anything that pairs a held request to a call would have to parse it.

**What an ACP `tool_call` carries.** In `@agentclientprotocol/sdk@1.8.0`, an update carries `toolCallId`, `title`, optional `name`, `kind`, `status`, `content`, `locations`, `rawInput`, `rawOutput` and `_meta`. The schema is `dist/schema/types.gen.d.ts:3425` for `ToolCall` and `:140` for `ToolCallUpdate`. There is no MCP server name and no MCP request id. `name` is optional and is the programmatic tool name only where an agent sends one. `rawInput` is the arguments as the agent saw them. `_meta` is reserved, and the protocol says implementations MUST NOT assume values at its keys. So an agent that put a server or a request id there is not something a host can rely on.

**The two recorded runs (steps 3 and 4).** A stub HTTP MCP server with one tool, `echo`, delayed every `tools/call` by 3 s. The prompt asked each agent to call it twice at the same time, both with `text: "one"`.
- Codex, `codex-acp` 1.13.1. The ACP call was `toolCallId: exec-d1ae0641-00ff-4ed6-b495-924d8a3ca632`, `title: mcp.stub.echo`, `kind: execute`, `rawInput: {server: "stub", tool: "echo", arguments: {text: "one"}}`, `_meta: {is_mcp_tool_call: true}`. The stub received `tools/call` with JSON-RPC id 2 and `params._meta.callId: exec-d1ae0641-00ff-4ed6-b495-924d8a3ca632`, `name: echo`, `arguments: {text: "one"}`. A second call was `exec-473e9a5f-f9a9-4997-90b6-3d0aedba996d`, and its `tools/call` had JSON-RPC id 3 and the same `_meta.callId`. Both sides pair exactly.
- Qwen Code 0.25.3, `qwen --acp`. The ACP call was `toolCallId: call_00_ET_aYRr0CbcKeOsM2yGXsc21500`, `title: echo (stub MCP Server): {"text":"one"}`, `kind: other`, `rawInput: {text: "one"}`, `_meta: {toolName: "mcp__stub__echo", provenance: "mcp", serverId: "stub", startedAt: 1795947634362}`. The stub received `tools/call` with JSON-RPC id 4, `name: echo`, `arguments: {text: "one"}`, and `_meta: {progressToken: 4}`. A second call was `call_01_ET_YgUWu2T3QssDGdlUwRsk2906`, and its `tools/call` had JSON-RPC id 5 and `progressToken: 5`. No field on either side names the other; the pair is readable only from the order and the arguments.
- Gemini CLI 0.68.0, `gemini --acp`, offered only sign-in methods (`oauth-personal`, `gemini-api-key`, `vertex-ai`, `gateway`); `session/prompt` timed out after 90 s and the stub was never contacted.
- Copilot 1.0.100, `copilot --acp`, offered only `copilot-login`, and `session/new` answered `-32000 Authentication required`.
- No `.env` or key file was read.

**Two calls at once (step 5).** Neither agent made them at once. Codex's two `tools/call`s arrived 4.3 s apart and Qwen's 3.6 s apart, while the stub delayed each by 3 s. Each agent started its second ACP call only after the first had answered. So the concurrent case was not observed. For Codex the explicit `_meta.callId` would still pair concurrent calls. For Qwen only the order pairs them. With two calls in flight, the host would have only the server, the tool and the arguments to choose between them.

**Why that is not sure.** Qwen gives the host a tool name and a shape of arguments only. By the schema, any agent that sends no extension does the same. Two concurrent calls to one tool with the same arguments are indistinguishable, and nothing in ACP requires `name` or a stable `rawInput`. The one field that does pair the sides, Codex's `_meta.callId`, is reserved extension space, so the host cannot require it.

**What would make it sure**. An ACP update field, in the protocol rather than in `_meta`, that names the MCP server and the MCP request id would make it sure. So would an agent-side guarantee that `name` and `rawInput` round-trip unchanged with no concurrent duplicates. ACP 1.8.0 has neither.
