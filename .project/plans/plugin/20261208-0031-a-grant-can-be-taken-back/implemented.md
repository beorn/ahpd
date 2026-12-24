---
title: A grant can be taken back - implemented
date: 2026-12-11
refs:
  - git://b49a3719d - the merge of #711
  - "[code://packages/server/src/pluginschannel.ts](../../../../packages/server/src/pluginschannel.ts) - `revokeMethod`, and the install that loads a moved version again"
  - "[code://packages/server/src/install.ts](../../../../packages/server/src/install.ts) - `removePluginGrants`, `revocationRefusal` and the refusal of a version that does not fit"
---

A plugin waiting for a grant now says, in its log line and its alert, that a client can allow it on the plugin's page. A client takes one grant back with `x-ahpd/plugins/revoke`, and the plugin loses it at once, with no restart, unless it holds a port. A client also moves a plugin to another version, up or down, with `x-ahpd/plugins/install` and `<package>@<version>`. The plugin keeps its entry and runs the new version with no restart. A version that does not fit the daemon's sdk is refused before npm runs.

## What was built

- [`code://packages/server/src/plugins.ts#L1765`](../../../../packages/server/src/plugins.ts#L1765) - the line names the plugin's page in a client before the command and the file.
- [`code://packages/server/src/pluginschannel.ts#L930-L960`](../../../../packages/server/src/pluginschannel.ts#L930-L960) - `revokeMethod` under `plugin:install`, listed as `x-ahpd/plugins/revoke`.
- [`code://packages/server/src/install.ts#L1000-L1056`](../../../../packages/server/src/install.ts#L1000-L1056) - `removePluginGrants`, `revocationRefusal` and `editPluginGrants`, the one entry editor `addPluginGrants` shares.
- [`code://packages/server/src/pluginschannel.ts#L522-L540`](../../../../packages/server/src/pluginschannel.ts#L522-L540) - an install over a configured plugin keeps its entry and imports a version npm moved again.
- [`code://packages/server/src/install.ts#L641-L667`](../../../../packages/server/src/install.ts#L641-L667) - `refuseUnfitting` refuses a named version whose `@ahpd/sdk` range does not admit the daemon, before npm runs.
- [`code://packages/server/src/compat.ts#L42-L51`](../../../../packages/server/src/compat.ts#L42-L51) - `fitsSdk`, whether a range admits the daemon's sdk.
- [`code://packages/server/src/pluginlist.ts#L617-L618`](../../../../packages/server/src/pluginlist.ts#L617-L618) - each version in `x-ahpd/plugins/available` carries `fits`.
- `docs/plugins/PLUGINS.md`, `.project/specs/people-roles-and-grants.md` and `docs/updates/v0_17.md` - the page in the line, the method, its grant and answer, the port restart, a named version and `fits`.

## Verified

- Accepted as built by Softov on 2026-12-11.
- PR #711, merged 2026-12-08; all 18 CI checks passed.
- `packages/server/test/plugins-channel.test.ts`, 77 cases. Seven are the revoke's, from the connection that loses the grant at once to a plugin with a port. Four are a version change, among them a version that does not fit and `fits` on each listed version. Each security case fails with its rule off.
- `packages/server/test/plugin-connect.test.ts`, 10 cases, with the line quoted whole.

## Departures from the plan

- The probe for "the grant stops" is `x-ahpd/plugins/details`, gated by `plugin:list` alone, since `session:write` holds `session:create` as a group.
- The test helper `live()` hands the host to each plugin's connection after a load, as `run.ts` does.
- The entry was already kept over an install, because `enableNames` writes nothing for a name it holds. The new code ran only after a restart, which task 03 fixed.

## Left for later

- *Change version* for a plugin no list has, for a `github:` source, and `ahpd plugin revoke` at the terminal; see [deferred.md](deferred.md).
