---
title: A plugin is held to its grants
domain: host
status: active
priority: high
created: 2026-11-28
revalidated: 2026-11-29
refs:
  - git://877b89012 - the last commit that holds the brief `a-plugin-connection-is-held-to-its-grants.md`
  - git://e838dfb01 - beorn's fork: the same rule at the four gates of task 01
  - git://2c18ddc14 - beorn's fork: four more checks and the census test, which task 02 copies
  - "[code://packages/sdk/src/host/admission.ts#L365](../../../../packages/sdk/src/host/admission.ts#L365) - `admit`, which returns before any check on a host with no users directory"
  - "[code://packages/sdk/src/host/actions.ts#L163](../../../../packages/sdk/src/host/actions.ts#L163) - the action gate, which checks only where there are users"
  - "[code://packages/sdk/src/host/chatactions.ts#L2026](../../../../packages/sdk/src/host/chatactions.ts#L2026) - a config write check that trusts every connection with no users"
  - "[code://packages/sdk/src/host/chatactions.ts#L2324](../../../../packages/sdk/src/host/chatactions.ts#L2324) - a second config write check that trusts every connection with no users"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1459-L1479](../../../../packages/sdk/src/plugins/plugins.ts#L1459-L1479) - the plugin's own principal, whose `can` answers from its entry's grants"
---

## Goal

A plugin's own connection can do only what its entry's `grants` say, on every host.
Today a host with no users directory checks nothing, so a plugin there reaches every method the host serves.
A person and the root connection on such a host stay trusted as today.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `877b89012` and are in the brief at the `git://` ref.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A connection whose principal has `plugin` is checked against its grants with or without a users directory | Softov, 2026-11-28, asked for briefs 1 to 13 "fresh here" | 01 |
| A host with no users directory still trusts its root connection and every connection that is not a plugin | [code://docs/sdk/USERS.md](../../../../docs/sdk/USERS.md) - "a daemon with no `users` key behaves exactly as it did" | 01 |
| A refusal on a host with no users directory names the grant and asks for no sign-in | (defaulted: there are no users to sign in to) | 01 |
| On a host with no users directory, an entry with no `grants` gets the grants its manifest declares in `ahpd.needs`; an entry with `grants` is held to its own list | Softov, 2026-11-28, chose "Manifest asks, entry narrows" | 01 |
| push declares `session:list`, and webhook declares `session:create`, `session:state`, `chat:create`, `chat:turns` and `chat:send` | [code://packages/sdk/src/host/gate.ts](../../../../packages/sdk/src/host/gate.ts) - the grants their calls need | 01 |
| tunnel-devtunnel, agent-claude and bot declare nothing | (defaulted: their connector calls excuse the adapter's own plugin, and bot works on its own agent's sessions) | 01 |
| Allow All, a transcript excerpt, a session placed on a computer, and the config and account shown in root hold a plugin to its grants too | git://2c18ddc14, missed by task 01 and found on 2026-11-29 | 02 |
| The rule is named `heldToGrants`, as in beorn's fork | (defaulted: one name in both trees, so his fork merges without a rename) | 02 |
| A census test lists every `options.users` read in the sdk | git://2c18ddc14 | 02 |
| `mayUseAgent` holds a plugin too | Softov, 2026-11-29: "Close it, add session:write" | 02 |
| webhook and the plugin-connect fixture ask `session:write` | the same answer | 02 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-plugin-connection-is-checked](task-01-a-plugin-connection-is-checked.md) | done | - |
| [02 - every-grant-check-holds-a-plugin](task-02-every-grant-check-holds-a-plugin.md) | done | 01 |

## Risks and tradeoffs

- A plugin from elsewhere that connects and declares no `needs` stops working on a one-person host. - The release note says what to add.

## Resume state

- **Done so far:** task 01, on 2026-11-28, merged as #505. [implemented.md](implemented.md) holds the checks. Task 02, on 2026-11-28, built on its branch `host/20261128-2009-every-grant-check-holds-a-plugin`.
- **Next action:** the PR of task 02, after review.
- **Open questions:** none.
- **Watch out for:** a plugin's session requests go through `starts.can`, which already asks the same principal; do not add a second check there.

## Final verification checklist

- [ ] A plugin connection is refused a method its grants do not hold, on a host with no users directory.
- [ ] The root connection and a person's connection are not affected.
- [ ] The four checks of task 02 refuse a plugin without the grant, and the census test passes.
- [ ] The sdk suite passes, and `check-windows` passes.
