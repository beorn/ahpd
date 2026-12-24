---
title: A grant narrows to rows
created: 2026-12-23
refs:
  - git://1a5486bab - ahpd main when the facts were checked
  - "[code://packages/sdk/src/types/users.ts#L39](../../packages/sdk/src/types/users.ts#L39) - a grant is `<subject>:<operation>`"
  - "[code://packages/sdk/src/lists/channel.ts#L244](../../packages/sdk/src/lists/channel.ts#L244) - a list operation's grant: its own `grant`, else `<list>:put`"
  - "[code://packages/sdk/src/lists/channel.ts#L488](../../packages/sdk/src/lists/channel.ts#L488) - reading a list takes `<list>:get`"
  - "[code://packages/sdk/src/lists/channel.ts#L176-L180](../../packages/sdk/src/lists/channel.ts#L176-L180) - a list with instances shows an instance by its owner"
  - "[specs/people-roles-and-grants.md](../specs/people-roles-and-grants.md) - grants, roles and the resource operations of a plugin scheme"
  - file:///github/ahp-review/ahpd-forks/beorn-ahpd/services-and-deploy/INTENT.md - section 6, `service:control` on `web*` only
---

# A grant narrows to rows

An operator wants a person to restart the `web` services of a machine and nothing else.
That is a grant over some rows of a list, such as `service:control` on `web*`.

## What others do

Not researched for this brief.

## What ahpd has today

- **A grant is `<subject>:<operation>`**, with no pattern over rows or records.
- **A list operation** takes its own `grant`, else `<list>:put`. Reading takes `<list>:get`.
- **A list with instances** shows an instance by its owner: a person, a team or the host. That narrows by instance, not by row.

## Who writes

- **`ahpio/ahpd` has no open PR**, at `1a5486bab`.

## The change

- A grant may name the rows it reaches, by a pattern over the row's id.
- A grant with no pattern reaches every row, as today.

## Open points

1. **Where the pattern is written.** In the grant's text, in a role's entry, or in a policy row.
2. **Reading.** Whether a person who may act on some rows sees only those rows.
3. **Which lists.** Every list, or only a list that says it takes patterns.
