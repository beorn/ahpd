---
title: A reimport keeps its URI scheme
domain: plugin
status: built
priority: medium
created: 2026-12-03
revalidated: 2026-12-03
requires:
  - plans/plugin/20261203-0822-a-reimport-runs-the-plugins-new-code/plan.md
changes:
  - specs/plugin-loading.md
refs:
  - git://8406db06f - the ahpd commit the facts were checked at
  - "[code://packages/server/src/applyplugins.ts#L80-L81](../../../../packages/server/src/applyplugins.ts#L80-L81) - `unfixable`: a plugin with a port or a resource provider is never swapped"
  - "[code://packages/server/src/applyplugins.ts#L179-L209](../../../../packages/server/src/applyplugins.ts#L179-L209) - a reimport or new options of such a plugin answers a restart"
  - "[code://packages/sdk/src/host.ts#L2183-L2196](../../../../packages/sdk/src/host.ts#L2183-L2196) - `portMoved` refuses a fold whose provider for a scheme is another object"
  - "[code://packages/sdk/src/host.ts#L2283-L2326](../../../../packages/sdk/src/host.ts#L2283-L2326) - `replace` writes the fold onto the options object the host was built over"
  - "[code://packages/sdk/src/host.ts#L1457](../../../../packages/sdk/src/host.ts#L1457) - a resource read finds its provider in `options.resourceProviders` at each call"
  - "[code://packages/sdk/src/host/resourcemethods.ts#L74](../../../../packages/sdk/src/host/resourcemethods.ts#L74) - the resource commands find the provider at each call"
  - "[code://packages/sdk/src/host/admission.ts#L345](../../../../packages/sdk/src/host/admission.ts#L345) - the gate finds the provider's `authorize` at each call"
  - "[code://packages/sdk/src/host/root.ts#L683](../../../../packages/sdk/src/host/root.ts#L683) - the root reads the providers at each call"
  - "[code://packages/push/package.json](../../../../packages/push/package.json) - push registers the scheme `push` and the channel `x-ahpd-push`"
  - plans/plugin/59-a-plugin-loads-and-unloads-live/plan.md - the defaulted answer this plan replaces: a URI provider needs a restart
---

## Goal

A person reimports or reconfigures a plugin that serves a URI scheme, such as push, and the new code runs with no restart.
A URI a client holds keeps working, because the scheme stays and the same plugin serves it.
A plugin that sets a port, such as the vault, still needs a restart.

## Reconnaissance

### Searches performed

- `rg -n "resourceProviders" packages/sdk/src` - the host, the resource commands, the gate and the root read `options.resourceProviders` at each call. None keeps a provider object.
- `rg -n "unfixable" packages/server/src` - four places in `applyplugins.ts` treat a provider as a port.

### Runtime path

```
x-ahpd/plugins/reload -> applyPlugins -> unfixable(held) -> restart: true -> ahpw shows "restart the host"
```

### Gaps

- On 2026-12-03 a reimport of push answered a restart, and the row kept saying loaded, with the old code running.
- `portMoved` compares providers by object, so a reimport that registers the same scheme is a move.
- Not checked: whether a provider holds something open per client, such as a watch, that a swap must close or carry over.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A reimport or new options swap a resource provider live when the new code registers the same schemes | Softov, 2026-12-03: "Swap when schemes match" | 02 |
| Plan 59's defaulted answer, a URI provider needs a restart, no longer holds | Softov, 2026-12-03, the same answer | 02 |
| A port, such as the vault, still needs a restart | Softov, 2026-12-03, the option's text | 02 |
| A fold that adds a scheme or removes one still needs a restart | (defaulted: a URI a client holds would point at nothing, or a new one was never advertised) | 02 |
| The same scheme served by another plugin is a move, and needs a restart | (defaulted: the option names the plugin that owns it) | 02 |

## Proposed architecture

- **Data flow** - `portMoved` compares the set of schemes and who owns each, not the provider objects.
- **Event flow** - a swap closes the old plugin, which runs its closers, then the host takes the fold with the new provider.
- **State flow** - `options.resourceProviders` is the one map every reader reads at call time, so the new provider answers the next call.
- **Layer responsibilities** - `@ahpd/sdk` host: what a fold may move · `applyplugins.ts`: which plugins may swap.
- **Source-of-truth files** - [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Every reader finds the provider at each call](task-01-every-reader-finds-the-provider.md) | done | - |
| [02 - A plugin with a scheme swaps live](task-02-a-plugin-with-a-scheme-swaps-live.md) | done | 01 |

## Risks and tradeoffs

- A resource read during the swap finishes on the old provider - its closer may end that read with an error.
- A subscriber of a channel the plugin serves is subscribed to the old channel object - task 01 checks that `wireChannels` moves it.

## Resume state

- **Done so far:** tasks 01 and 02, on 2026-12-03. [implemented.md](implemented.md) says what exists.
- **Next action:** none; the check by hand on push waits for the branch to be the running daemon.
- **Watch out for:** `unfixable` is used for unload, reload, new options and a first load. Only reload and new options change here.

## Final verification checklist

- [ ] A reimport of push under `npm run dev` answers `restart: false`, and a `push:` read answers from the new code.
- [x] A reimport of a plugin that drops a scheme answers a restart.
- [ ] `npm test -w packages/sdk -w packages/server` and `npm run typecheck` pass.
