---
title: A pi record turns off pi's own tools
domain: pi
status: active
priority: low
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/pi-reaches-the-hosts-mcp-servers.md, whose `builtinTools` part this plan covers
  - "git://492047737 - beorn's fork adds `builtinTools: false` to agent-pi"
  - git://37a0595ae - beorn's fork adds `builtinTools` to the plugin manifest test
  - git://ba60537b5 - beorn's fork clears the `builtinTools` test folders through the shared helper
  - "[code://packages/agent-pi/src/plugin.ts#L87](../../../../packages/agent-pi/src/plugin.ts#L87) - the fields a pi record takes"
  - "[code://packages/agent-pi/src/plugin.ts#L125-L135](../../../../packages/agent-pi/src/plugin.ts#L125-L135) - the record schema, where `hostTools` is described"
  - "[code://packages/agent-pi/src/session.ts#L175-L177](../../../../packages/agent-pi/src/session.ts#L175-L177) - `hostTools: false` drops each tool with no owner"
  - "[code://packages/agent-pi/src/backend.ts#L316-L345](../../../../packages/agent-pi/src/backend.ts#L316-L345) - pi is built with its own tools on, and its shell tool carries the record's variables"
  - npm://@earendil-works/pi-coding-agent@1.5.2 - `dist/core/sdk.d.ts` L33-L54, `noTools: 'builtin'` and `excludeTools`
---

## Goal

A pi record can run pi with no tools of its own, so its sessions use only the host's tools and the host's MCP servers.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "noTools|excludeTools" packages/agent-pi/src` - nothing.
- `rg "builtinTools" packages` - nothing.

### Runtime path

```
record builtinTools -> plugin.ts options -> backend.ts createAgentSessionFromServices({ noTools: 'builtin', excludeTools })
  -> the active tools are checked -> a start with a built-in tool left is refused
```

### Gaps

- No field turns off pi's own tools; `hostTools` only drops the host's.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A pi record takes `builtinTools`, on by default, as beorn's fork does | Softov, 2026-12-01, on the brief's change | 01 |
| Off builds pi with `noTools: 'builtin'`, and leaves out the shell tool that carries the record's variables | Softov, 2026-12-01, on the brief's change | 01 |
| A start that still finds a built-in tool active is refused, and the active tools are logged | Softov, 2026-12-01: "Refuse and log" | 01 |
| `builtinTools` sits beside `hostTools` in the record fields and the plugin options | (defaulted: the two switches are one kind) | 01 |

## Proposed architecture

- **Data flow** - the record field -> the backend's open options -> pi's SDK.
- **Event flow** - none new.
- **State flow** - read when pi opens.
- **Layer responsibilities** - agent-pi only.
- **Source-of-truth files** - [`code://packages/agent-pi/src/backend.ts`](../../../../packages/agent-pi/src/backend.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - pi-runs-without-its-own-tools](task-01-pi-runs-without-its-own-tools.md) | done | - |

## Risks and tradeoffs

- A pi update that adds a built-in tool `noTools` does not cover stops such sessions - the refusal names the tool, so the fix is plain.
- `host/20261202-0142-a-spawned-agent-gets-an-allowlisted-env` always rebuilds pi's shell tool - with `builtinTools: false` it is left out all the same.

## Resume state

- **Done so far:** task-01. The record field and the plugin option `builtinTools` exist, on by default. Off opens pi with `noTools: 'builtin'` and no shell tool, and leaves out a name a host tool stands in for. A start that still finds one of pi's tools active logs them and fails, naming it. The tests in *Validation* pass. `agent-pi-tools.test.ts` gives its mock session a `dispose`; `types.ts` and `session.ts` carry the field and the check.
- **Next action:** none. The reviewer closes the plan.
- **Open questions:** none.
- **Watch out for:** a host tool of the same name as pi's shell tool still stands in for it; only pi's own tools go.

## Final verification checklist

- [ ] A record with `builtinTools: false` offers no pi tool, and the host's tools stay.
- [ ] A start that finds a built-in tool active fails, naming it.
- [ ] The agent-pi suite passes.
