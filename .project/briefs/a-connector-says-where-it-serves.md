---
title: A connector says where it serves
created: 2026-12-18
refs:
  - git://a6b43afa30b779c0b483893c9556bc9d62bc1c0b - the commit of this repository the facts were checked at
  - "[code://packages/sdk/src/types/connectors.ts#L220-L233](../../packages/sdk/src/types/connectors.ts#L220-L233) - `Connector`: id, adapter, owner, title, tags and config, and nothing that says where it may be used"
  - "[code://packages/sdk/src/connectors/channel.ts#L37-L48](../../packages/sdk/src/connectors/channel.ts#L37-L48) - `x-ahpd/connectors/put` takes `{ id, adapter, owner, title?, tags?, config }`"
  - "[code://packages/sdk/src/connectors/channel.ts#L906-L908](../../packages/sdk/src/connectors/channel.ts#L906-L908) - where a put reads `tags`, the one other field the channel owns on every adapter"
  - "[code://packages/sdk/src/connectors/channel.ts#L1609-L1637](../../packages/sdk/src/connectors/channel.ts#L1609-L1637) - `providers()`: every open connector whose adapter serves models, which is all the gateway sees"
  - "[code://packages/server/src/commands/run.ts#L785](../../packages/server/src/commands/run.ts#L785) - the proxy is handed `providers()`"
  - "[code://packages/server/src/commands/run.ts#L1265](../../packages/server/src/commands/run.ts#L1265) - the model catalogue reads the same `providers()` each hour"
  - "[code://packages/server/src/proxy/route.ts#L1-L20](../../packages/server/src/proxy/route.ts#L1-L20) - a name goes to every open connector of its provider, the caller's own, then the team's, then the host's"
  - "[code://packages/server/src/proxy/route.ts#L114-L125](../../packages/server/src/proxy/route.ts#L114-L125) - `inOrder`, the tiers and the id order a fallback follows"
  - "[code://packages/server/src/proxy/listener.ts#L1216-L1221](../../packages/server/src/proxy/listener.ts#L1216-L1221) - a call reads `providers()` and the policy, and nothing else, before it routes"
  - "[code://packages/server/src/proxy/adapters.ts#L70-L75](../../packages/server/src/proxy/adapters.ts#L70-L75) - the `models` capability: the gateway may call any connector of an adapter that has it"
  - "[code://packages/agent-claude/src/options.ts#L519](../../packages/agent-claude/src/options.ts#L519) - a Claude record's `logins` names `claude-login` connectors"
  - "[code://packages/agent-acp/src/plugin.ts#L143](../../packages/agent-acp/src/plugin.ts#L143) - an ACP record's logins name `acp-login` connectors"
  - "[code://docs/sdk/POLICY.md](../../docs/sdk/POLICY.md) - policies, and the `policies.check` switch that is off by default"
  - "[code://docs/server/GATEWAY.md](../../docs/server/GATEWAY.md) - whose connector serves a call, and the models list"
  - "[code://.project/ideas/cofold-and-pi-take-model-connectors.md](../ideas/cofold-and-pi-take-model-connectors.md) - cofold and pi records naming the connectors that serve models, which would make agents a second user of a model connector"
  - https://docs.litellm.ai/docs/proxy/model_access - LiteLLM key and team model lists, `discoverable`, `access_windows`; page dated 2026-12-18
  - https://docs.litellm.ai/docs/proxy/model_access_groups - LiteLLM access groups; page dated 2026-12-18
  - https://docs.litellm.ai/docs/proxy/configs - LiteLLM `supported_environments` and `credential_list`; page dated 2026-12-18
  - https://openrouter.ai/docs/guides/overview/auth/byok - OpenRouter BYOK sections and fallback; read on 2026-12-18, no date shown
  - https://openrouter.ai/docs/guides/overview/auth/byok/multiple-keys - OpenRouter BYOK key filters; read on 2026-12-18, no date shown
  - https://portkey.ai/docs/product/model-catalog/integrations - Portkey integrations, workspace and model provisioning; read on 2026-12-18, no date shown
---

# A connector says where it serves

Softov wants to add a provider, such as DeepSeek, and say on the connector where it may be used. The places are the model gateway, agents, or neither while it is tested. Today only a policy keeps a connector out of some calls, and policies are off until `policies.check` is on. A switch on the connector turns one provider on or off for one use. It needs no policy, and the connector and its key stay.

## What others do

- **LiteLLM** restricts models per key and per team with a `models` list, which "both hides a model from `GET /v1/models` and blocks calls to it". `model_info.discoverable: false` hides a model and still serves it. `model_info.access_groups` names a group, and a key or team that lists the group may call every model in it. `model_info.access_windows` reserves a deployment for some teams during a daily window, and other teams are routed elsewhere or refused with a 400. `model_info.supported_environments` exposes a model only on a proxy whose `LITELLM_ENVIRONMENT` is `production`, `staging` or `development`. The pages read show no plain on or off flag on a model or a credential, and `credential_list` entries change only in `config.yaml`.
- **OpenRouter BYOK** keeps a person's own provider keys in two sections: "Prioritized", tried before OpenRouter's shared endpoints, and "Fallback", tried after them. Each key has filters, shown as "This key applies to": a model filter, an API key filter and a member filter. The docs say "A key is only used when all of its active filters match the current request". The Management API answers a `disabled` field on a key. The pages read do not say how to set it.
- **Portkey** stores a credential once as an integration, provisions it to all workspaces or to some, and can "Revoke access anytime". An integration allows all models or an allowlist. A rate limit of 0 "disables the provider"; the pages read show no other on or off switch.

None of them has one switch per use on the credential. The closest are OpenRouter's per-key filters, which are checked before routing, and Portkey's per-workspace provisioning. This brief follows OpenRouter's order: the connector's own switch is read before the route and before any policy.

## What ahpd has today

- A connector is `{ id, adapter, owner, title?, tags?, config }` ([`code://packages/sdk/src/types/connectors.ts`](../../packages/sdk/src/types/connectors.ts#L220-L233)). `title` and `tags` are the channel's own fields, read on every adapter at a put ([`code://packages/sdk/src/connectors/channel.ts`](../../packages/sdk/src/connectors/channel.ts#L906-L908)); everything else is the adapter's `config`. Nothing says where a connector may be used.
- The gateway sees every open connector whose adapter has a `provider`, through `providers()` ([`code://packages/sdk/src/connectors/channel.ts`](../../packages/sdk/src/connectors/channel.ts#L1609-L1637)). The proxy and the hourly model catalogue both read that one list ([`code://packages/server/src/commands/run.ts`](../../packages/server/src/commands/run.ts#L785), [`code://packages/server/src/commands/run.ts`](../../packages/server/src/commands/run.ts#L1265)).
- A model name goes to every open connector of its provider: the caller's own first, then the scope team's, then the host's. Each tier is in id order, and each one after the first is a fallback ([`code://packages/server/src/proxy/route.ts`](../../packages/server/src/proxy/route.ts#L1-L20)). A call reads `providers()` and the policy before it routes, and nothing else ([`code://packages/server/src/proxy/listener.ts`](../../packages/server/src/proxy/listener.ts#L1216-L1221)).
- A session in a machine whose profile sets `modelGateway: true` reaches its models through the gateway, so it follows whatever the gateway serves ([`code://docs/plugins/COMPUTERS.md`](../../docs/plugins/COMPUTERS.md)).
- The only connectors an agent record names today are logins. A Claude record's `logins` name `claude-login` connectors ([`code://packages/agent-claude/src/options.ts`](../../packages/agent-claude/src/options.ts#L519)), and an ACP record's name `acp-login` connectors ([`code://packages/agent-acp/src/plugin.ts`](../../packages/agent-acp/src/plugin.ts#L143)). No agent names a connector that serves models. [The idea that cofold and pi take model connectors](../ideas/cofold-and-pi-take-model-connectors.md) would add that.
- Policies can refuse a model to a caller, and are checked only when `policies.check` is on, which it is not by default ([`code://docs/sdk/POLICY.md`](../../docs/sdk/POLICY.md)). A policy is about who calls, not about which connector serves.
- There is no way to take a connector out of service and keep it: `x-ahpd/connectors/remove` takes its secrets out of the vault with it ([`code://packages/sdk/src/connectors/channel.ts`](../../packages/sdk/src/connectors/channel.ts#L37-L48)).

## Who writes

- `x-ahpd/connectors/put` is the one writer of a connector record. ahpw's connector form sends it, and fills `title` and `tags` beside the adapter's fields. A new channel field is a new field there and in ahpw's form.
- The proxy and the model catalogue read `providers()`, and read nothing else of a connector.
- agent-claude and agent-acp read the logins their records name when a turn picks one.
- At a6b43afa3 no remote branch changes `packages/sdk/src/connectors/channel.ts`, `packages/sdk/src/types/connectors.ts`, `packages/server/src/proxy/route.ts` or `packages/server/src/proxy/listener.ts`. The uncommitted changes in the main checkout do not touch them either.

## The change

- A connector gains `uses`, a channel field beside `title` and `tags`: a list of the places it serves. The places are `gateway` and `agents`.
- A connector with no `uses` serves everywhere, which is what every connector does today, so no stored record changes meaning.
- `uses: []` is a paused connector. It stays stored with its key in the vault, is opened and checked so its row says whether it works, and serves nothing.
- `gateway` is the proxy and the model catalogue. `providers()` leaves out a connector without it, so the route, the fallback, `/v1/models` and a machine's session through the gateway all skip it.
- `agents` is an agent record that names the connector. A turn that picks a login skips one without it, as it skips a login that failed, and goes to the next. A record that names it is still accepted at a put, so turning a connector off for a while does not make a record invalid.
- The place a connector can take follows its adapter. `gateway` is offered for an adapter that serves models. `agents` is offered for an adapter that an agent's `x-ahpd-connector` field names. A place the adapter does not have is refused at a put.
- The switch is read before policies. A connector off for a place is never a candidate there, and policies still apply to the ones left.
- A call whose every candidate is off for the gateway is refused with a reason that names the switch. A person who paused a connector then reads why the call failed.
- ahpw's connector form shows one checkbox per place the adapter has, and the connector's row shows a paused chip when `uses` is empty.
- A usage record does not change: it already names the connector that served the call.

## Open points

- The name of the field: `uses`, `serves`, or `enabled` with places.
- Whether a paused connector is still checked on start and on its schedule, or only when a person asks for a check.
- Whether `agents` is refused for the four model adapters until [the idea that cofold and pi take model connectors](../ideas/cofold-and-pi-take-model-connectors.md) is built. No agent names them yet; offering it now would have the switch ready.
- Whether a person may set `uses` on a host connector they cannot edit otherwise. The brief assumes `uses` is written by whoever may put the connector.
- Whether places grow beyond two, such as a bot or an automation, or a time window as LiteLLM's `access_windows` has. This brief keeps two.
