---
title: A manifest declares its grants
domain: host
status: active
priority: high
created: 2026-11-29
revalidated: 2026-11-29
requires:
  - plans/host/20261128-2009-a-plugin-is-held-to-its-grants/plan.md
refs:
  - git://bae7f6087 - the ahpd main the facts were checked at
  - git://33683afcd - beorn's fork: `callerGrants` and the manifest `grants`, which this plan copies
  - "[code://packages/server/src/plugins.ts#L556-L561](../../../../packages/server/src/plugins.ts#L556-L561) - the manifest field `needs`, added by #505"
  - "[code://packages/server/src/plugins.ts#L628](../../../../packages/server/src/plugins.ts#L628) - where the manifest reader takes `needs`"
  - "[code://packages/server/src/plugins.ts#L1552-L1565](../../../../packages/server/src/plugins.ts#L1552-L1565) - the rule that gives an entry with no `grants` the manifest's list, on a host with no users"
  - "[code://packages/sdk/src/plugins/plugins.ts#L860-L888](../../../../packages/sdk/src/plugins/plugins.ts#L860-L888) - a registration that needs a grant no `ahpd.grants` entry lists, which is one log line today"
  - "[code://packages/server/src/install.ts#L518](../../../../packages/server/src/install.ts#L518) - `InstallOptions`, which has no consent step for grants"
  - "[code://packages/server/src/commands/plugin.ts#L255-L300](../../../../packages/server/src/commands/plugin.ts#L255-L300) - `ahpd plugin install`, served and on a terminal"
  - "[code://docs/plugins/PLUGINS.md#L1247](../../../../docs/plugins/PLUGINS.md#L1247) - the plugin connection section, which names `needs`"
  - "[code://docs/plugins/PLUGINS.md#L1641](../../../../docs/plugins/PLUGINS.md#L1641) - the manifest table row for `needs`"
---

## Goal

A plugin's manifest says two lists before the plugin runs: what its own connection needs, and what a caller needs to use what it serves.
A person sees both at install and says yes to the first.
The loader refuses a plugin that registers something its caller list does not name.
So a role editor never misses a grant that every caller is refused for.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at ahpd `bae7f6087` and beorn's fork `e26825d9d`.

### Gaps

- The manifest field for the plugin's own connection is `ahpd.needs`, a name only ahpd has. beorn's fork calls it `grants`.
- `ahpd plugin install` never shows a plugin's grants, and never asks before it writes them.
- A grant a registration needs and no `ahpd.grants` entry lists is one log line, and the plugin loads. Every caller is then refused with no reason a person can see.
- No manifest field lists the caller grants. beorn's push, bot, computer and tasks manifests carry `callerGrants`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The manifest field for the plugin's own connection is `grants`, as beorn's fork | Softov, 2026-11-29: "Both: name `grants`, ask at install, keep the runtime rule" | 01 |
| `ahpd plugin install` prints the list, and writes it into the entry only with `--grant` or a yes at a terminal | Softov, 2026-11-29, the same answer | 01 |
| On a host with no users, an entry with no `grants` still gets the manifest's list | Softov, 2026-11-29, the same answer | 01 |
| An install never asks on a pipe, with `--json`, or served, and never asks for grants the entry already holds | git://33683afcd | 01 |
| A manifest declares `callerGrants`, the grants its channels, methods and tunnel kinds ask of a caller | Softov, 2026-11-29: "Copy callerGrants" | 02 |
| A manifest that carries `callerGrants` and registers something that needs a grant the list does not name is refused at load | git://33683afcd, `PLUGIN_GRANTS_UNDECLARED` | 02 |
| A manifest without `callerGrants` loads as today, with one line that names every grant to add | git://33683afcd | 02 |
| A wildcard in either list is refused, and a caller grant on a subject the plugin registers nothing on is reported and left out of `ahpd.grants` | git://33683afcd | 02 |
| `needs` is not read any more | (defaulted: it was never released, so no plugin outside this repository has it) | 01 |

## Proposed architecture

- **Data flow** - the manifest reader takes `grants` and `callerGrants` into the manifest. The install reads the same reader, prints both lists, and writes `grants` into the entry on consent. The fold advertises `callerGrants` in `ahpd.grants` before it checks the registrations against the catalogue.
- **State flow** - the entry in `config.json` holds the consented `grants`, as today. The manifest holds what the plugin asks.
- **Layer responsibilities** - server: the manifest reader, the install and the runtime rule · sdk: the fold, the catalogue and the load check.
- **Source-of-truth files** - [`code://packages/server/src/plugins.ts`](../../../../packages/server/src/plugins.ts), [`code://packages/sdk/src/plugins/plugins.ts`](../../../../packages/sdk/src/plugins/plugins.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-own-grants-are-asked-at-install](task-01-the-own-grants-are-asked-at-install.md) | done | - |
| [02 - a-manifest-lists-its-caller-grants](task-02-a-manifest-lists-its-caller-grants.md) | done | 01 |

## Risks and tradeoffs

- A plugin whose `callerGrants` is wrong does not load. - The refusal names each missing grant, and a plugin with no field loads.
- The manifest `grants` reads close to the root's `ahpd.grants` catalogue. - PLUGINS.md says which is which in one sentence, as beorn's commit does.

## Resume state

- **Done so far:** tasks 01 and 02. See [implemented.md](implemented.md).
- **Next action:** Softov reviews the branch.
- **Open questions:** none.
- **Watch out for:** `contracts.grants` in a manifest, such as bot's `["bot"]`, is a list of subjects a plugin may register, not of operations. It is a different field and stays.

## Final verification checklist

- [ ] `ahpd plugin install` prints both lists, and writes `grants` only on consent.
- [ ] push and webhook work on a host with no users with no `grants` in their entries.
- [ ] A manifest with `callerGrants` that misses a grant its registrations need does not load, and the refusal names the grant.
- [ ] The server and sdk suites pass, and `check-windows` passes.
