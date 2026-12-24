---
title: A tool policy
created: 2026-10-23
refs:
  - git://95bb0e663 - the commit of ahpd the facts in *What ahpd has today* were checked at, 2026-12-22
  - https://github.com/ahpio/ahp-review/blob/cef8900/briefs/tool-policy.md - where this brief was first written, as a stub
  - "[code://packages/sdk/src/host/gate.ts#L248-L251](../../packages/sdk/src/host/gate.ts#L248-L251) - `chat:answer`, the one grant an answer to a tool call needs, whatever the tool"
  - "[code://packages/sdk/src/host/actions.ts#L184-L205](../../packages/sdk/src/host/actions.ts#L184-L205) - the action gate, which gathers the grants one action needs and refuses the first one missing"
  - "[code://packages/sdk/src/host/chatactions.ts#L2469-L2514](../../packages/sdk/src/host/chatactions.ts#L2469-L2514) - `chat/toolCallConfirmed`: the pending check, the Allow All checks, then `session.confirm`"
  - "[code://packages/sdk/src/host/chatactions.ts#L2548-L2582](../../packages/sdk/src/host/chatactions.ts#L2548-L2582) - where a picked grant is kept: the person's file, the host's rules, or the session's"
  - "[code://packages/sdk/src/host/permissions.ts#L53-L69](../../packages/sdk/src/host/permissions.ts#L53-L69) - `asksForTool`, `eligibleForAutoApproval` by `<server>/<tool>` and `<server>/*`"
  - "[code://packages/sdk/src/access/permissionrules.ts#L83-L104](../../packages/sdk/src/access/permissionrules.ts#L83-L104) - `matchesPermissionRule`, with `Mcp(<server>)` and `Mcp(<server>/<tool>)`"
  - "[code://packages/sdk/src/host/spawn.ts#L633-L655](../../packages/sdk/src/host/spawn.ts#L633-L655) - `ownerAskRules` and `approvesFor`: the owner's ask rules, and whose approvals a turn gets"
  - "[code://packages/sdk/src/host/spawn.ts#L835](../../packages/sdk/src/host/spawn.ts#L835) - a deny rule refuses a call before anyone is asked"
  - "[code://packages/sdk/src/access/users.ts#L1296](../../packages/sdk/src/access/users.ts#L1296) - `askRules`, the `ask` list on a role, team, project or user, paths only"
  - "[code://packages/sdk/src/access/policies.ts#L49-L51](../../packages/sdk/src/access/policies.ts#L49-L51) - the policy kinds `model`, `agent`, `computer`, and the effects `allow`, `deny`"
  - "[code://packages/sdk/src/types/policies.ts#L96-L120](../../packages/sdk/src/types/policies.ts#L96-L120) - one policy row: `scope`, `kind`, `effect`, `match`, limits and a window"
  - "[code://docs/server/USERS.md#L183](../../docs/server/USERS.md#L183) - today's rule: any person whose role holds `chat:answer` may answer a call"
---

# A tool policy

Softov wants an operator to say two things about a tool, whatever a toolset or a session says.
The first is that a person, a team or a bot may not use the tool at all.
The second is that only some people may approve a call to it.
The example: an MCP server `srv` has `create` and `delete`, and only the role `admin` may approve `srv/delete`, while root may approve anything.
This brief is written with [toolsets-for-bots-and-sessions.md](toolsets-for-bots-and-sessions.md), so both use one set of words.

## What others do

- **VS Code** keeps a switch per tool and per tool set, applied to the tools a client announces. It has no notion of who may answer a confirmation. Its `chat.tools.eligibleForAutoApproval` makes a tool ask every time.
- **Claude Managed Agents** set a `permission_policy` per tool: `always_allow`, `always_ask` or `auto`. `always_ask` pauses for a person, and nothing names which person.
- Neither has an approver rule, so the second half of this brief is ahpd's own. The decision [the host puts each tool question](../decisions/the-host-puts-each-tool-question-and-keeps-the-sessions-answer.md) asks such a departure from VS Code to be intentional and necessary.

## What ahpd has today

Who may answer:

- An answer to a tool call needs [`chat:answer`](../../packages/sdk/src/host/gate.ts#L248-L251) and nothing else. The [action gate](../../packages/sdk/src/host/actions.ts#L184-L205) asks by action type, and never reads the tool.
- The [`chat/toolCallConfirmed` case](../../packages/sdk/src/host/chatactions.ts#L2469-L2514) checks that the call is pending and checks Allow All. It reads the answerer only to decide [where a picked grant is kept](../../packages/sdk/src/host/chatactions.ts#L2548-L2582).
- [USERS.md](../../docs/server/USERS.md#L183) says it: any person whose role holds `chat:answer` may answer.

Whether a call asks:

- [`eligibleForAutoApproval`](../../packages/sdk/src/host/permissions.ts#L53-L69) makes a tool ask every time, with Allow Once and Skip alone. Nothing answers it but a person.
- [Permission rules](../../packages/sdk/src/access/permissionrules.ts#L83-L104) `allow`, `deny` and `ask` already match `Mcp(srv/delete)`. They are read from the session, the owner's person file and the host. A [deny refuses](../../packages/sdk/src/host/spawn.ts#L835) before anyone is asked.
- A role, team, project or user may carry an [`ask` list](../../packages/sdk/src/access/users.ts#L1296). It holds paths only, and it is the session owner's, not the answerer's.
- A turn sent by someone other than the owner gets [none of the owner's approvals](../../packages/sdk/src/host/spawn.ts#L633-L655), so each call asks.

Policies:

- Tool rules `allow` and `deny` are kept for a session, for a person in their own file, and for the host. They are read together for each question ([`spawn.ts`](../../packages/sdk/src/host/spawn.ts#L664)). A role, a team and a project have none.
- A [policy row](../../packages/sdk/src/types/policies.ts#L96-L120) has a `scope` (`all`, `user:`, `team:`, `project:`, `token:`), a `kind`, an `effect` and a `match`.
- The [kinds](../../packages/sdk/src/access/policies.ts#L49-L51) are `model`, `agent` and `computer`, and the effects `allow` and `deny`. There is no `tool` kind.

So a tool can be refused or made to ask for everyone.
It cannot be refused for one person, and nothing limits who answers.

## Who writes

- No open branch or pull request touches the `chat/toolCallConfirmed` case, checked 2026-12-22. PR #789 changed its Allow All check and is merged. An approver check goes after Allow All and before `session.confirm`.
- The bot relays a person's answer on its plugin connection ([`ask.ts`](../../packages/bot/src/ask.ts)). The host sees `plugin:bot`, not the person. So the bot checks the approver rule before it relays, as *Answers* says.
- [toolsets-for-bots-and-sessions.md](toolsets-for-bots-and-sessions.md) gives each tool a `permission`. A policy wins over it, as answer 6 of that brief says.

## The change

Two rules, both owned by the operator, both read whatever a toolset says.
Root, and a host with no users directory, may use and approve every tool.

- **Refuse.** A tool, by `<server>/<tool>` or a glob, is not usable for a scope: a person, a team, a project or a bot. A refused call fails without a question.
- **Approvers.** A call to a controlled tool may be answered only by the people an `approve` list names.
- Only the operator names approvers. A toolset says `always_ask` and names nobody (Softov, 2026-12-22: "a toolset does not need to name approvers").
- A controlled tool always asks. Otherwise a session's `allow` rule, a kept grant or Allow All would answer the call with nobody asked, and the rule would never run.
- A refused answer is a refusal at the dispatch boundary, as the decision [a role refuses at the dispatch boundary](../decisions/a-role-refuses-at-the-dispatch-boundary.md) requires. The question is not hidden from other people. A `_meta` hint on the question may tell a client who may answer, so it greys out the buttons.

### Where each rule is written

- **Refuse** is a policy row of a new kind `tool`: `{ "kind": "tool", "scope": "bot:triage", "match": { "tool": "srv/delete" }, "effect": "deny" }`. Its scope may be `all`, `user:`, `team:`, `project:`, `token:` or the new `bot:`.
- **Controlled tools** are a list in the host's config, such as `"controlledTools": ["Mcp(srv/delete)", "Mcp(billing)"]`. Only the host config makes a tool controlled. The key's name is the plan's to choose.
- **Approvers** are an `approve` list on a role, a team, a project or a user in the users file, beside today's `ask`: `"roles": [{ "id": "admin", "approve": ["Mcp(srv/delete)"] }]`.
- Both lists use the tool names the permission rules already match.
- A controlled tool's calls always ask. Only a person whose role, team, project or own record approves it may answer.
- An `approve` entry that names no controlled tool does nothing. The users screen warns about it.

The options that lost:
- One policy row with an `approvers` field. It kept both rules in one file, but a role's own list was closer to the `ask` list a role already carries.
- An `approve` list that gates its tool by naming it. Then one list could gate a tool for everyone by mistake.

### Answers

From Softov, 2026-12-22.

| Question | Answer |
| --- | --- |
| A toolset naming approvers | "a toolset does not need to name approvers." |
| Who may answer through a plugin | The bot checks before it relays. The host gives a plugin a read of whether one person may approve one tool. The bot refuses in the main chat and asks again where the person may not. The host trusts no plugin's word on who answered. |
| `chat/toolCallResultConfirmed` | "host configurable, default to calls only." A host setting makes the approver rule cover the confirmation of a result too. Off by default. |
| How a bot is named | A new `bot:<slug>` scope, so a rule can refuse a tool for one bot even where its owner may use it. |
| Where approvers are written | "Lists on roles, teams, users." An `approve` list in the users file, as *Where each rule is written* says. |
| A project's list | "projects. I think yes." A project carries `approve`, as it carries `ask`. |
| Which tools are controlled | "I think its best then for host to configure all tools that are 'controlled'." The host config lists them, and an `approve` list gates nothing on its own. |

## Open points

1. **Unchecked reference.** GitHub Actions environments have "required reviewers", a list of people and teams who may approve a deployment. Not read for this brief.
