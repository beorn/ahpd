---
title: A grant can be taken back
domain: plugin
status: built
priority: high
created: 2026-12-08
revalidated: 2026-12-08
requires:
  - plans/plugin/20261203-0822-a-client-grants-a-plugin/plan.md
changes:
  - specs/people-roles-and-grants.md
refs:
  - git://e4c953108 - the ahpd commit the facts were checked at
  - "[code://packages/server/src/plugins.ts#L925-L941](../../../../packages/server/src/plugins.ts#L925-L941) - `ungrantedOf` and `grantsOfSpec`, the one rule the alert, the row and the methods read"
  - "[code://packages/server/src/plugins.ts#L1757-L1765](../../../../packages/server/src/plugins.ts#L1757-L1765) - the load alert and log line, which name only the command and the file"
  - "[code://packages/server/src/pluginschannel.ts#L278-L290](../../../../packages/server/src/pluginschannel.ts#L278-L290) - `ungrantedField` and `ungrantedNow`"
  - "[code://packages/server/src/pluginschannel.ts#L349-L352](../../../../packages/server/src/pluginschannel.ts#L349-L352) - a row carries `manifest.grants` and `ungranted`, and `spec` carries the entry's `grants` as written"
  - "[code://packages/server/src/pluginschannel.ts#L455-L468](../../../../packages/server/src/pluginschannel.ts#L455-L468) - `changed`: write, apply, answer `restart`"
  - "[code://packages/server/src/pluginschannel.ts#L856-L895](../../../../packages/server/src/pluginschannel.ts#L856-L895) - `grantMethod`, the sibling the new method copies"
  - "[code://packages/server/src/install.ts#L370-L379](../../../../packages/server/src/install.ts#L370-L379) - `editableEntry`, which keeps every key of an entry"
  - "[code://packages/server/src/install.ts#L967-L985](../../../../packages/server/src/install.ts#L967-L985) - `addPluginGrants`, the writer the removal shares"
  - "[code://packages/server/src/applyplugins.ts#L199-L211](../../../../packages/server/src/applyplugins.ts#L199-L211) - a changed spec reloads the plugin, and a plugin with a port answers `restart: true` and keeps running"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1591-L1595](../../../../packages/sdk/src/plugins/plugins.ts#L1591-L1595) - an unload closes every connection the plugin opened"
  - "[code://packages/server/src/pluginschannel.ts#L503-L575](../../../../packages/server/src/pluginschannel.ts#L503-L575) - the served install, which keeps an entry it already names"
  - "[code://packages/server/src/pluginschannel.ts#L971-L1005](../../../../packages/server/src/pluginschannel.ts#L971-L1005) - the served update, which loads a moved plugin again"
  - "[code://packages/server/src/install.ts#L623-L668](../../../../packages/server/src/install.ts#L623-L668) - `refuseNonPlugins` and `refuseUnfitting`, what an install checks before npm runs"
  - "[code://packages/server/src/pluginlist.ts#L600-L640](../../../../packages/server/src/pluginlist.ts#L600-L640) - `availablePlugins`, each listed version with its `sdk` range"
  - https://github.com/npm/cli/blob/v12.0.2/workspaces/arborist/lib/arborist/reify.js - npm saves `<name>@<version>` as `^<version>`
  - "[code://packages/sdk/src/plugins/plugins.ts#L1624-L1630](../../../../packages/sdk/src/plugins/plugins.ts#L1624-L1630) - the plugin's principal, frozen with the entry's grants at each load"
---

## Goal

A person sees in a client that a plugin waits for a grant, and allows it from the plugin's page.
The person can also take one grant back from a client, and the plugin loses it at once.
Nobody edits the configuration file for either.
A person also moves a plugin to another version from a client, up or down, and the plugin keeps its entry.

## Reconnaissance

### Searches performed

- `rg -n "does not grant; run" packages docs` - the alert is written in `plugins.ts`, and `plugin-connect.test.ts` quotes it whole.
- `rg -n "grants" packages/server/src/rootconfig.ts` - root config writes a plugin's options, never its grants.
- `rg -n "connects|opened" packages/sdk/src/plugins/plugins.ts` - an unload closes the plugin's connections, so a reload drops what the old principal held.

### Runtime path

```
ahpw Remove -> x-ahpd/plugins/revoke -> removePluginGrants -> apply (unload, load with fewer grants) -> row with ungranted + alert
```

### Gaps

- The alert and the log line name the command and the file, and not the plugin's page.
- No method removes a grant from an entry.
- A row already carries `ungranted`, the mark a client needs: nothing is missing there.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The log line and the alert say a client can allow it on the plugin's page, beside the command | Softov, 2026-12-08: "Notice + Allow on the page" | 01 |
| A row marks a plugin as waiting for a grant with `ungranted`, which it already carries; nothing is added | Softov, 2026-12-08: "Notice + Allow on the page" | 01 |
| ahpw draws the notice with *Allow* under the page's head, and marks the row in the list | Softov, 2026-12-08: "Notice + Allow on the page" | [deferred](deferred.md) |
| A new method takes `{ id, grants }`, removes those grants from the entry, and applies the plugin | Softov, 2026-12-08: "Remove per grant" | 02 |
| The method is `x-ahpd/plugins/revoke`: "revoke" is the usual word for taking a grant back, and `ungrant` reads like the row's `ungranted`, which means asked and not held | (defaulted: a name, asked to be chosen and said why) | 02 |
| It needs `plugin:install`, as *Allow* does, and nothing more: the caller need not hold the grant, because a removal only narrows and `plugin:install` already removes a plugin whole | Softov, 2026-12-08: "Remove per grant" | 02 |
| A client confirms with the row's `spec.grants`, what can be removed, and `manifest.grants`, what the plugin asks for; the answer carries `ungranted` after the apply | (defaulted: both are on the row already) | 02 |
| A grant the entry does not hold, word for word, is refused in words, and nothing is removed | Softov, 2026-12-08: "Remove per grant" | 02 |
| A grant covered by a wildcard or a group the entry holds is refused, naming the grant that covers it | (defaulted: removing the wildcard removes more than asked, and splitting it rewrites other grants) | 02 |
| One grant refused removes none | (defaulted: as `unheldRefusal` writes none) | 02 |
| A grant held twice in the list loses every copy | (defaulted: the person asked that it stops) | 02 |
| A grant the loader drops for its shape can be removed, by its words | (defaulted: the entry holds it, so a person can clean it up) | 02 |
| The entry is rewritten through `editableEntry`, the writer `addPluginGrants` uses: every other key and entry stays, and `grants` goes when it is empty | (defaulted: an entry with no grants reads as one with `grants: []`) | 02 |
| An entry written by hand, one an install wrote, and one `--grant` wrote follow one rule | Softov, 2026-12-08: "Remove per grant" | 02 |
| A plugin named only by `--plugin` at start has no entry, and is refused as the grant method refuses it | [`code://packages/server/src/pluginschannel.ts#L879-L880`](../../../../packages/server/src/pluginschannel.ts#L879-L880) | 02 |
| ahpw puts *Update* and *Change version* on an installed plugin's page: *Change version* lists the versions newest first, each marked whether it fits | Softov, 2026-12-08: "Update + Change version" | [deferred](deferred.md) |
| *Change version* installs with `x-ahpd/plugins/install` and `<package>@<version>`, also to go back down | Softov, 2026-12-08: "Update + Change version" | 03 |
| An install over a configured plugin keeps its entry: options, grants, `enabled` and every other key | Softov, 2026-12-08: "Update + Change version" | 03 |
| An install over a configured plugin loads it again when npm moved its version, as `update` does | (defaulted: the new code ran only after a restart, which a version change from a client cannot be) | 03 |
| A named version whose `@ahpd/sdk` range does not admit the daemon is refused in words before npm runs, and the version installed before stays | Softov, 2026-12-08: "Update + Change version" | 03 |
| `x-ahpd/plugins/available` marks each version with `fits`; `details` is unchanged | (defaulted: `available` already lists each version with its `sdk` range, and a client then needs no semver reader) | 03 |
| A named version the list marks `deprecated` installs as before; ahpw shows the mark | (defaulted: unchanged, and going back down may need one) | - |
| A plugin with a port keeps its old grants until the daemon restarts, and the answer says `restart: true` | [`code://packages/server/src/applyplugins.ts#L204-L211`](../../../../packages/server/src/applyplugins.ts#L204-L211) | 02 |

## Proposed architecture

- **Data flow** - `{ id, grants }` and the entry give the grants to remove, and the entry is written without them.
- **Event flow** - the apply sees a changed spec, unloads the plugin, which closes its connections, and loads it with the grants left.
- **State flow** - the configuration file holds the grants. The row's `ungranted` and alert are read again at the refresh.
- **Layer responsibilities** - `install.ts`: `removePluginGrants`, beside `addPluginGrants` over one entry editor · `pluginschannel.ts`: `revokeMethod` · `plugins.ts`: the alert's words.
- **Source-of-truth files** - [`code://packages/server/src/install.ts`](../../../../packages/server/src/install.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The alert names the plugin's page](task-01-the-alert-names-the-plugins-page.md) | done | - |
| [02 - A client revokes a grant](task-02-a-client-revokes-a-grant.md) | done | - |
| [03 - A client changes a plugin's version](task-03-a-client-changes-a-version.md) | done | - |

## Risks and tradeoffs

- A plugin with a port runs with the revoked grant until a restart - the answer says `restart: true`, and the docs say so.
- A daemon started with `--no-plugins` answers `restart: true` too - the file is right, and the next start reads it.

## Resume state

- **Done so far:** tasks 01, 02 and 03, on 2026-12-08. ahpw #183 drew the screens. `implemented.md` was written when Softov accepted the plan as built on 2026-12-11.
- **Next action:** none; the plan is `built`.
- **Watch out for:** `plugin-connect.test.ts` quotes the alert whole; the revoke reads `ungranted` after `changed`, as the reload does.

## Final verification checklist

- [x] The alert and the log line name the plugin's page and the command.
- [x] A revoke removes the grants named, keeps the rest of the file, and applies the plugin.
- [x] A caller without `plugin:install` is refused, and the file is unchanged.
- [x] The plugin's connection is refused what it lost, with no restart.
- [x] A grant the entry does not hold is refused in words.
- [x] An install of `<package>@<version>` keeps the entry and loads the new version with no restart.
- [x] A version that does not fit is refused before npm runs.
- [x] `pnpm typecheck`, `pnpm boundary`, and the sdk, server and push suites pass.
