---
title: pi reaches the host's MCP servers - deferred
date: 2026-12-03
---

The client has no way to bound a stream, so the setting has nothing to map to.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| Map `streamMaxMs` to the client | `@cofold/mcp-client` has no total bound for a stream | unplanned |
