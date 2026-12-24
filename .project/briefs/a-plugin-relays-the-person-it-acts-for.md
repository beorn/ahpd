---
title: A plugin relays the person it acts for
created: 2026-12-23
refs:
  - git://1a5486bab - ahpd main when the facts were checked
  - "[code://packages/sdk/src/types/plugin.ts#L1532-L1556](../../packages/sdk/src/types/plugin.ts#L1532-L1556) - `connect`: a plugin's session acts as the host, or for the owner it names under `ahpd.actsFor`"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1538-L1560](../../packages/sdk/src/host/sessionmethods.ts#L1538-L1560) - the `ahpd.actsFor` check: only a plugin's connection, then `actsForChecked`, then the person's `session:create`"
  - "[code://packages/sdk/src/host/owners.ts#L120-L124](../../packages/sdk/src/host/owners.ts#L120-L124) - `actingFor`: a `root:` or `plugin:` owner acts as the host"
  - "[code://packages/sdk/src/host/owners.ts#L174-L195](../../packages/sdk/src/host/owners.ts#L174-L195) - `actsForChecked`: any `user:` the users file names and who stands, or any `root:`"
  - "[code://packages/sdk/src/lists/channel.ts#L547-L589](../../packages/sdk/src/lists/channel.ts#L547-L589) - `run` gets the reader, and calls `invoke` without it"
  - "[code://packages/sdk/src/types/lists.ts#L201-L206](../../packages/sdk/src/types/lists.ts#L201-L206) - `ListKind.invoke`, with no caller"
  - "[code://packages/sdk/src/types/lists.ts#L305](../../packages/sdk/src/types/lists.ts#L305) - `ListOperation.invoke`, with no caller"
  - "[code://packages/sdk/src/types/plugin.ts#L622-L633](../../packages/sdk/src/types/plugin.ts#L622-L633) - a served method's `handle` gets the reader and the `owner`"
  - "[code://packages/bot/src/plugin.ts#L885](../../packages/bot/src/plugin.ts#L885) - the bot names its bot's owner under `ahpd.actsFor`"
  - "[code://packages/bot/src/plugin.ts#L1224](../../packages/bot/src/plugin.ts#L1224) - the bot names an owner for a conversation too"
  - "[code://docs/plugins/PLUGINS.md#L1390](../../docs/plugins/PLUGINS.md#L1390) - a vault read trusts the `owner` a plugin passes: \"a plugin is trusted code here\""
  - "[briefs/tool-policy.md](tool-policy.md) - Softov's answer of 2026-12-22: \"The host trusts no plugin's word on who answered\""
  - "[briefs/plugin-runtimes-external.md](plugin-runtimes-external.md) - a plugin is loaded into the daemon's process today"
  - "[briefs/the-host-keeps-a-machines-services.md](the-host-keeps-a-machines-services.md) - the services change log needs who ran an operation, and for whom"
  - "[briefs/a-list-operation-hands-its-kind-the-caller.md](a-list-operation-hands-its-kind-the-caller.md) - the caller the host already knows, which needs no proof"
  - "[code://packages/bot/src/plugin.ts#L904-L907](../../packages/bot/src/plugin.ts#L904-L907) - a bot's owner may be `root:`"
  - "[code://docs/plugins/BOTS.md](../../docs/plugins/BOTS.md) - `ahpd.actsFor`, documented for bots"
  - "[code://docs/updates/v0_17.md](../../docs/updates/v0_17.md) - `ahpd.actsFor` in the 0.17 notes"
  - https://www.rfc-editor.org/rfc/rfc8693 - OAuth 2.0 Token Exchange, whose `act` claim names who acts for whom (not fetched for this brief)
  - https://kubernetes.io/docs/reference/access-authn-authz/authentication/#user-impersonation - Kubernetes impersonation, gated by the `impersonate` verb (not fetched for this brief)
---

# A plugin relays the person it acts for

A plugin that acts for a person must tell the host who that person is.
The host must not take the plugin's word for it.
Softov set this as a requisite of the services plugins on 2026-12-23: the change log names who ran an operation, and for whom.
Today one path relays a person, `ahpd.actsFor`, and the host believes any name a plugin gives it.
This brief sets out how a relayed person could be proven, so Softov can choose.
The caller of a list operation, which the host already knows, is [a brief of its own](a-list-operation-hands-its-kind-the-caller.md).

## What others do

- **OAuth 2.0 Token Exchange** (RFC 8693) gives a service a token for a user, with an `act` claim that names the service acting. The issuer signs it, so the service cannot make one up.
- **Kubernetes impersonation** lets a caller send `Impersonate-User`. Only a caller that holds the `impersonate` verb on that user or group may send it.
- **beorn's hab** signs identity tokens with an RFC 8693 `act` chain, as the services review records. ahpd does not have hab.

None of the three was fetched for this brief.

## What ahpd has today

- **A plugin's session acts as the host** unless the plugin names an owner. It names one under `ahpd.actsFor` in the `_meta` of `createSession`.
- **The host checks the name, not the claim.** `actsForChecked` takes any `user:` the users file names and who still stands, or any `root:`. Then the person must hold `session:create`.
- **No grant lets a plugin name an owner.** Any plugin's own connection may name any person.
- **Naming `root:` gives the host's power**, the same as naming nobody.
- **Released surface:** `ahpd.actsFor` shipped in `v0.17.0`, and `BOTS.md`, `PLUGINS.md` and the 0.17 notes document it.
- **The bot is its only user** in `ahpio/ahpd` and in the local `plugins` checkout. A bot's owner may be `root:`.
- **The bot names its bot's owner** for each bot session and conversation. The owner comes from the bot plugin's own records.
- **A vault read trusts the `owner` a plugin passes.** PLUGINS.md calls the plugin "trusted code here".
- **A served method's `handle`** gets the reader and the `owner` from the host. The host knows them, so the plugin cannot change them.
- **A plugin runs in the daemon's process.** [plugin-runtimes-external.md](plugin-runtimes-external.md) proposes running plugins outside it.
- **tool-policy** keeps the host from trusting a plugin's word on who answered a question. The bot checks the approver rule itself before it relays.

## Who writes

- **The bot plugin** is the one user of `ahpd.actsFor`. Any check added to the name changes how the bot opens sessions and conversations.
- **The services plugins** in [the-host-keeps-a-machines-services.md](the-host-keeps-a-machines-services.md) need the person a relaying plugin acts for, in their change log.
- **A plugin outside `ahpio/ahpd`** that names `ahpd.actsFor` since 0.17 would be refused by any check added to it. None is known.
- **tool-policy** relies on the bot's own check. A proven person could replace that check.
- **`ahpio/ahpd` has no open PR**, at `1a5486bab`.

## The change

1. A plugin that relays a person gives the host something the host can verify. The plugin cannot make it up.
2. The host refuses a relayed person it cannot verify.
3. A relayed call is checked and logged as the person, with the plugin named as the actor.
4. A list operation's caller carries the relayed person too, once it can be proven.

How item 1 is proven is open. *Open points* lists the ways and what each opens.

## Open points

1. **How a relayed person is proven.** Each way, and what else it opens:
   - **A proof per call.** When a person's call reaches a plugin, the host gives the plugin a short-lived proof bound to both.
     The plugin attaches it to the calls it makes for that person. It opens: how long a proof lives, whether it can be used more than once, and how it travels to a plugin outside the process. It does not cover a plugin that acts later, such as a bot answering a day after.
   - **A standing delegation.** A person, or an admin, records that a plugin may act for them, and the host checks that record. It opens: where the record lives, who may write it, how it is revoked, and that work done days later is attributed to the person.
   - **A grant to name a person.** A plugin needs a grant, as Kubernetes' `impersonate`, to name an owner. It opens: the plugin's word is still trusted once it holds the grant, and an operator who grants it trusts that plugin with every person.
2. **What a relayed call may do.** The person's grants, or only what both the person and the plugin hold.
3. **`root:` as a named owner.** Whether a plugin may still name `root:`, and what the bot does for a bot that root owns.
4. **A plugin session that names nobody** acts as the host today. Whether that stays.
5. **The vault read.** Whether the `owner` a plugin passes to a vault read is proven the same way.
6. **The bot's sessions and conversations** that already act for an owner. What happens to them when a proof is required.
7. **tool-policy's relay.** Whether a proven person replaces the bot's own approver check.
