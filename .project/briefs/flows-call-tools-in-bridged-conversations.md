---
title: Flows call tools in bridged conversations
created: 2026-12-20
refs:
  - git://b0d6695a8 - the commit on feat/messaging-whatsapp-flow where these facts were checked
  - "[code://packages/flow/src/plugin.ts#L244-L355](../../packages/flow/src/plugin.ts#L244-L355) - conversation_message handler passes tools as an empty array"
  - "[code://packages/flow/src/engine.ts#L315-L358](../../packages/flow/src/engine.ts#L315-L358) - call node looks up and runs tools from ctx.tools"
  - "[code://packages/flow/src/plugin.ts#L117-L162](../../packages/flow/src/plugin.ts#L117-L162) - flow agent provider binds start.tools into ctx.tools"
  - "[code://packages/messaging/src/tools.ts#L22-L275](../../packages/messaging/src/tools.ts#L22-L275) - messaging tools registered on the host"
---

# Flows call tools in bridged conversations

Flows triggered from bridged messaging conversations should execute `call` nodes against host, connector, and Activepieces tools just like the `flow` agent provider.
This brief records the current gap where `ctx.tools` is empty on the `messaging.responder` path, plus the deferred follow-up areas for messaging, flows, and toolsets.

## What others do

Workflow engines such as n8n and Activepieces bind connector credentials and tool runners into every trigger run, not only chat sessions.
Within `ahpd`, the `flow` agent provider already receives `start.tools` from the host and passes them into `FlowExecutionContext.tools`.

## What ahpd has today

In [`code://packages/flow/src/plugin.ts`](../../packages/flow/src/plugin.ts), the `flow` agent provider passes `start.tools` into `ctx.tools` so `call` nodes can run host, connector, and Activepieces tools.
In the same file, the `messaging.responder` contributor handles bridged conversations such as WhatsApp.
That handler now binds `ctx.tools` from `PluginHost.toolsFor`, for the owner of the conversation's connector or else the flow's `owner`, as the [spec](../specs/messaging-and-flows.md) says.
What remains open is below.

Separately, three related areas remain deferred after the initial messaging branch:

- A built-in visual Flow builder UI in `ahpw`, replacing the generic `Flows` explorer and JSON editor.
- Toolset and per-bot tool scoping control, replacing blanket exposure of `@ahpd/messaging` tools.
- Additional messaging platform plugins, including a WebSocket site-chat connector, Instagram and Messenger, and Telegram.

## Who writes

The branch `feat/messaging-whatsapp-flow` in `ahpd` owns [`code://packages/flow/src/plugin.ts`](../../packages/flow/src/plugin.ts) and [`code://packages/messaging/src/tools.ts`](../../packages/messaging/src/tools.ts).
The sibling branch `feat/plugin-explorers-inbox` in `ahpw` owns the Inbox, Flows explorer, and Session UI components.
No other active branch modifies `@ahpd/flow` or `@ahpd/messaging`.

## The change

Bind eligible host, connector, and Activepieces tools into `ctx.tools` inside the `conversation_message` listener of `@ahpd/flow`, scoped to the conversation owner's grants and connector bindings.
Respect flow node timeouts, `on_error` branches, and host permission rules when a flow invokes a tool from a bridged conversation.
Review the `@ahpd/flow` node model against Doop and Controllr flow patterns before building the dedicated visual Flow builder in `ahpw`.

## Open points

- Should a bridged conversation flow inherit connector bindings from the conversation owner, from the flow record itself, or from both?
- Should `@ahpd/flow` stay graph-based (`nodes` map) or adopt a visual step/edge schema aligned with Doop and Controllr before `ahpw` builds its editor?
