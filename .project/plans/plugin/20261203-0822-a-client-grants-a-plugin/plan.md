---
title: A client grants a plugin what it asks for
domain: plugin
status: built
priority: high
created: 2026-12-03
revalidated: 2026-12-03
requires:
  - plans/host/20261129-0131-a-manifest-declares-its-grants/plan.md
changes:
  - specs/plugin-loading.md
  - specs/people-roles-and-grants.md
refs:
  - git://8406db06f - the ahpd commit the facts were checked at, and the last commit that holds the brief a-plugin-asks-for-its-grants.md, which this plan covers
  - "[code://packages/server/src/plugins.ts#L877-L893](../../../../packages/server/src/plugins.ts#L877-L893) - `manifestFields`, the manifest a row carries: `callerGrants`, and no `grants`"
  - "[code://packages/server/src/plugins.ts#L1688-L1703](../../../../packages/server/src/plugins.ts#L1688-L1703) - the entry's grants, and the alert that names what the manifest asks for and the entry lacks"
  - "[code://packages/sdk/src/types/plugin.ts#L1827](../../../../packages/sdk/src/types/plugin.ts#L1827) - `PluginManifest`, with `callerGrants` and no `grants`"
  - "[code://packages/server/src/pluginschannel.ts#L276-L336](../../../../packages/server/src/pluginschannel.ts#L276-L336) - `rowOf`, one plugin's row"
  - "[code://packages/server/src/pluginschannel.ts#L436-L449](../../../../packages/server/src/pluginschannel.ts#L436-L449) - `changed`, the pattern a writing method follows: write, apply, answer `restart`"
  - "[code://packages/server/src/pluginschannel.ts#L484-L536](../../../../packages/server/src/pluginschannel.ts#L484-L536) - the served install, which writes no grants"
  - "[code://packages/server/src/pluginschannel.ts#L818-L829](../../../../packages/server/src/pluginschannel.ts#L818-L829) - the reload method"
  - "[code://packages/server/src/install.ts#L884-L923](../../../../packages/server/src/install.ts#L884-L923) - the install works out what the entry lacks with `holds`, and writes it on consent"
  - "[code://packages/server/src/install.ts#L934-L944](../../../../packages/server/src/install.ts#L934-L944) - `refuseUnheld`: a caller grants only what it holds, or nothing is written"
  - "[code://packages/server/src/install.ts#L956](../../../../packages/server/src/install.ts#L956) - `addPluginGrants`, the one writer of an entry's grants"
  - "[code://packages/server/src/commands/plugin.ts#L179-L184](../../../../packages/server/src/commands/plugin.ts#L179-L184) - `grantorOf`, the caller's grants as `mayGrant`, root unchecked"
  - "[code://docs/plugins/WEBHOOKS.md#L323](../../../../docs/plugins/WEBHOOKS.md#L323) - the webhook entry in the docs, with four grants that differ from the manifest's six"
  - research/settings-only-the-file-holds.md - the survey of other settings the brief held, kept apart
---

## Goal

A person installs or reimports a plugin in a client, and the client says which grants the plugin asks for and its entry lacks.
The person clicks *Allow*, and the host writes those grants into the plugin's entry and applies it.
Nobody edits the configuration file, and nothing is granted without a person.

## Reconnaissance

### Searches performed

- `rg -n "grants" packages/server/src/pluginschannel.ts` - only the grant each method needs. No method writes an entry's grants.
- `rg -n "addPluginGrants|refuseUnheld" packages/server/src` - both in `install.ts`, used by the command line and the HTTP install.

### Runtime path

```
ahpw Install -> x-ahpd/plugins/install -> installPlugins(enable, no grant) -> apply -> row + alert "its manifest asks for ..."
ahpw Allow -> x-ahpd/plugins/grant -> addPluginGrants -> apply -> row with nothing ungranted
```

### Gaps

- A row carries the manifest's `callerGrants`, and not its `grants`. A client reads what a plugin asks for only in the alert's text.
- No method writes an entry's grants, so a client cannot grant.
- The install and reload answers do not say what the entry lacks.
- `WEBHOOKS.md` shows an entry with four grants, and the webhook manifest asks for six.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Install and reimport answer the grants the entry lacks, and a client asks; *Allow* calls a new `x-ahpd/plugins/grant` | Softov, 2026-12-03: "Answer, then Allow" | 02, 03 |
| One *Allow* for every grant the plugin asks for | Softov, 2026-11-14, in the brief | 02 |
| The manifest's field is `grants` | Softov, 2026-11-29, plan host/20261129-0131 | 01 |
| The row carries the manifest's `grants`, and `ungranted`, the ones the entry lacks | (defaulted: a client needs no copy of `holds`) | 01 |
| `ungranted` and the load alert come from one function | (defaulted: the two must never disagree) | 01 |
| `x-ahpd/plugins/grant` needs `plugin:install` | (defaulted: a grant widens what the plugin's code may do, as an install does) | 02 |
| A caller grants only what it holds, as `refuseUnheld` says for an install | [`code://packages/server/src/install.ts#L934`](../../../../packages/server/src/install.ts#L934) | 02 |
| *Allow* writes only the grants the entry lacks, and keeps the rest | [`code://packages/server/src/install.ts#L888-L897`](../../../../packages/server/src/install.ts#L888-L897), the install's rule | 02 |
| ahpw's *Allow* is planned in ahpw, after this plan | (defaulted: a brief or plan is written in the repository built first) | - |

## Proposed architecture

- **Data flow** - the manifest's `grants` and the entry's `grants` give `ungranted`, which the row, the alert and each answer carry.
- **Event flow** - *Allow* writes the entry, and the apply reconfigures the plugin, because its spec changed.
- **State flow** - the configuration file holds the grants. The row is read from it at each refresh.
- **Layer responsibilities** - `@ahpd/sdk`: the `PluginManifest` type · `plugins.ts`: `ungrantedOf` · `install.ts`: the writer, shared · `pluginschannel.ts`: the row, the method and the answers.
- **Source-of-truth files** - [`code://packages/server/src/install.ts`](../../../../packages/server/src/install.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The row says what the plugin asks for](task-01-the-row-says-what-it-asks-for.md) | done | - |
| [02 - A client grants a plugin](task-02-a-client-grants-a-plugin.md) | done | 01 |
| [03 - Install and reimport answer the gap](task-03-install-and-reimport-answer-the-gap.md) | done | 01 |

## Risks and tradeoffs

- The plugin runs a moment without its grants after an install - its alert says so, and the answer tells the client to ask.
- A plugin with a port or a scheme needs a restart for new grants - [a reimport keeps its URI scheme](../20261203-0822-a-reimport-keeps-its-uri-scheme/plan.md) removes that for a scheme.

## Resume state

- **Done so far:** tasks 01, 02 and 03, on 2026-12-03. [implemented.md](implemented.md) says what exists, and [deferred.md](deferred.md) what waits.
- **Next action:** none in ahpd; ahpw's *Allow* is the next plan.
- **Watch out for:** the loader has no users-directory rule for grants; `ungranted` follows the load alert on every host.

## Final verification checklist

- [x] A row carries the manifest's grants and `ungranted` while its entry has none, as the `plugin-asks` fixture shows.
- [x] `x-ahpd/plugins/grant` writes the grants the entry lacks, and the row's `ungranted` is empty.
- [x] A caller without the grants is refused with -32009, and the entry is unchanged.
- [ ] `npm test -w packages/server` and `npm run typecheck` pass.
