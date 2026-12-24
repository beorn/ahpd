---
title: The docs say it
status: done
depends: [task-01-the-initialize-read-gets-its-own-limit.md, task-02-the-agent-signs-its-program-out.md, task-03-the-row-offers-sign-out.md]
layer: "docs"
refs:
  - "[code://docs/plugins/PLUGINS.md#L2128-L2260](../../../../docs/plugins/PLUGINS.md#L2128-L2260) - the agents channel, its alerts, its state moves and its operations"
  - "[code://packages/agent-acp/README.md#L100-L115](../../../../packages/agent-acp/README.md#L100-L115) - the probe's reads and the agent view"
  - "[code://.project/specs/agent-backends.md#L330-L460](../../../../.project/specs/agent-backends.md#L330-L460) - the ACP statements"
  - "[code://docs/updates/v0_17.md#L135-L145](../../../../docs/updates/v0_17.md#L135-L145) - the release bullets"
---

## Objective

The contract, the package README, the spec and the release page say the initialize read's 20 s limit, its two-at-a-time queue, its miss line, and the `logout` operation.

## Files

- `UPDATE: docs/plugins/PLUGINS.md:2128-2260` - the `logout` alert row, the sign-in move row, "ten operations", the offer and command lists, and a paragraph on `logout` beside `verify`.
- `UPDATE: packages/agent-acp/README.md:100-115` - the initialize read's 20 s, its two-at-a-time queue, its miss line, and the Sign out operation.
- `UPDATE: .project/specs/agent-backends.md:330-460` - the read's limit, the queue, the miss line and the sign-out statements.
- `UPDATE: docs/updates/v0_17.md:135-145` - one bullet for both changes.

## Steps

1. In `PLUGINS.md`, add `logout` to the alerts table with its short reason, add the `logout` moves to the sign-in state table, and say `logout` is offered only with the capability and a `ready` or `verify` state.
2. Change "nine operations" to ten, add `logout` to the operation list and to the commands table, and write its paragraph: confirmation, `config:change`, the row's own program, `initialize` then `logout`, the close, the 20 s limit, `required` on success, the `logout` alert on failure.
3. In the agent-acp README, say the initialize read waits 20 s, runs two at a time, writes one miss line with no program text, and that a record whose facts advertise `auth.logout` offers Sign out.
4. In the spec, extend *An ACP agent's view says what its program is* with the 20 s limit, the queue and the miss line, and add a statement block for the sign-out: offered, run, state move, alert, one at a time.
5. Add one release bullet to `docs/updates/v0_17.md`, dated in the page's own style, naming the 20 s read, the two-at-a-time start, the miss line and the `logout` operation.
6. Check that `deferred.md` still names the ahpw row, and leave it as it is.

## Validation

- `node ~/.claude/skills/do-spec/scripts/lint-prose.mjs .project/plans/acp/20261208-0929-a-start-reads-two-and-a-row-signs-out .project/specs/agent-backends.md` passes, or each finding is kept on purpose.
- A read of each changed section shows the command, the grant, the label, the state move and the alert, with no em dash.
- `pnpm typecheck` still passes, since no source changes in this task.

## Resume

`PLUGINS.md` carries the `logout` alert row, the two sign-in moves, the ten operations, the list entry, the `x-ahpd/agents/logout` table row and a paragraph on the sign-out. The agent-acp README says the 20 s read, the two-at-a-time queue, the miss line and the Sign out operation. The spec's view block says the limit, the queue and the miss line, the sign-in block says when `logout` is offered, and a new block states the sign-out. `docs/updates/v0_17.md` has one ACP bullet for both changes. `deferred.md` still names the ahpw row.

Gates: `pnpm typecheck` passes, and lint-prose prints only the long and passive findings this plan's files already carry.

- **Next action:** none; the plan stays `active` for the final gates.
- **Open questions:** none.
- **Watch out for:** the README's initialize paragraph and the spec's view block must keep saying that the other reads stay at 8 seconds, or the 20 s reads as if it reached them.
