---
title: A grant follows the answer
domain: plugin
status: planned
priority: high
created: 2026-11-30
revalidated: 2026-11-30
refs:
  - https://github.com/ahpio/ahpd/issues/287#issuecomment-7283921627 - beorn's review of 2026-11-30, the three install findings
  - "[code://packages/server/src/commands/plugin.ts#L266-L303](../../../../packages/server/src/commands/plugin.ts#L266-L303) - the served install needs only `plugin:install` and passes `grant` through"
  - "[code://packages/server/src/commands/plugin.ts#L360-L375](../../../../packages/server/src/commands/plugin.ts#L360-L375) - the served update passes `grant` the same way"
  - "[code://packages/server/src/install.ts#L885-L917](../../../../packages/server/src/install.ts#L885-L917) - an install writes the grants only on `--grant` or a yes"
  - "[code://packages/server/src/plugins.ts#L1637-L1650](../../../../packages/server/src/plugins.ts#L1637-L1650) - an entry with no `grants` on a host with no users gets the manifest's grants at load"
  - "[code://packages/server/src/install.ts#L1153-L1162](../../../../packages/server/src/install.ts#L1153-L1162) - a package a list refused is put back, and `unput` names one that was not"
  - "[code://packages/server/src/install.ts#L1195-L1250](../../../../packages/server/src/install.ts#L1195-L1250) - the update compares and grants every moved package but the SDK"
  - "[code://packages/server/src/commands/token.ts#L71-L73](../../../../packages/server/src/commands/token.ts#L71-L73) - how a served command reads its caller, `context.request?.actor`"
  - "[code://packages/sdk/src/access/users.ts#L1222-L1243](../../../../packages/sdk/src/access/users.ts#L1222-L1243) - `can(grant)` on a principal"
---

## Goal

A plugin holds a grant only when a person with that grant gave it. A caller cannot give a plugin more than the caller holds.
The next load does not give a declined grant.
A package that failed its check gets no grant.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `1eb903fb9`.

### Gaps

- `POST /api/plugin/install` and `plugin update` over HTTP take `grant: true` from any caller with `plugin:install`. Nothing checks that the caller holds the grants written.
- An install that is declined prints "nothing was granted" and writes a string entry. The loader then gives that entry its manifest's `grants` on a host with no users.
- An update gives the same entry every new grant its manifest asks for, with no answer.
- A package that a marketplace list refused and that npm could not put back is still compared, and `--grant` can write its grants.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Fix every real finding of beorn's review before 0.16.0 | Softov, 2026-11-30: "All real ones before 0.16.0" | 01, 02, 03 |
| Drop the auto-grant: an entry with no `grants` gets none, on every host | Softov, 2026-11-30: "Drop the auto-grant" | 02 |
| A served caller may give only the grants it holds; the terminal and the deployment token hold all | (defaulted: the rule every other served grant check uses) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-caller-grants-only-what-it-holds](task-01-a-caller-grants-only-what-it-holds.md) | implemented | - |
| [02 - an-entry-holds-only-what-it-lists](task-02-an-entry-holds-only-what-it-lists.md) | implemented | - |
| [03 - a-package-not-put-back-gets-no-grant](task-03-a-package-not-put-back-gets-no-grant.md) | implemented | - |

## Risks and tradeoffs

- Task 02 changes existing hosts: a string entry on a host with no users loses the grants it was given at load. Its plugin is refused host actions until `ahpd plugin install --grant` or a `grants` list. The 0.16.0 notes say this, with the command.

## Resume state

- **Done so far:** tasks 01, 02 and 03 are implemented; see [implemented.md](implemented.md).
- **Next action:** review the branch `plugin/20261130-2040-a-grant-follows-the-answer`.
- **Open questions:** none.
- **Watch out for:** a served install refused 403 leaves the entry enabled in the file. The daemon does not load it until the next apply or restart.

## Final verification checklist

- [ ] A served install and update with `grant: true` from a caller missing a grant are refused with 403, and nothing is written.
- [ ] A declined install leaves the plugin with no grants after a reload, on a host with no users.
- [ ] The 0.16.0 notes name the change for string entries.
