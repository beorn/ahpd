---
title: A machine off this host reaches its models through this host's proxy
domain: container
status: active
priority: high
created: 2026-10-02
revalidated: 2026-12-04
requires:
  - plans/container/05-p9-an-ssh-machine-runs-a-nested-host/plan.md
  - plans/proxy/01-the-proxy-knows-its-providers-and-models/plan.md
  - plans/proxy/02-the-proxy-serves-a-persons-model-calls/plan.md
  - plans/claude/16-a-preset-that-fails-skips-only-itself/plan.md
changes: []
creates: []
decisions:
refs:
  - git://aa91a554a - the commit of ahpd this plan was revalidated at
  - "[code://packages/server/src/proxy/caller.ts#L25-L44](../../../../packages/server/src/proxy/caller.ts#L25-L44) - `SessionCaller`, what the gateway's `whose` hook answers for a session's token"
  - "[code://packages/server/src/proxy/caller.ts#L98-L114](../../../../packages/server/src/proxy/caller.ts#L98-L114) - `callerOf` asks `whose` after the deployment token and before the directory"
  - "[code://packages/server/src/proxy/listener.ts#L57-L64](../../../../packages/server/src/proxy/listener.ts#L57-L64) - `ProxyOptions.whose`, the hook nothing fills yet"
  - "[code://packages/server/src/commands/run.ts#L764-L789](../../../../packages/server/src/commands/run.ts#L764-L789) - `proxied`, the gateway's options, where `whose` is wired"
  - "[code://packages/server/src/proxy/providers.ts#L45-L65](../../../../packages/server/src/proxy/providers.ts#L45-L65) - the `modelGateway` key: model names, `sessionCalls`, `keyRefusal`; a provider is a connector and holds no key variable here"
  - "[code://packages/sdk/src/types/computers.ts#L62-L81](../../../../packages/sdk/src/types/computers.ts#L62-L81) - `NestedStart`, which carries no gateway today"
  - "[code://packages/sdk/src/types/computers.ts#L113-L122](../../../../packages/sdk/src/types/computers.ts#L113-L122) - `NestedSpawn`, the descriptor a nested start runs"
  - "[code://packages/sdk/src/types/computers.ts#L403-L412](../../../../packages/sdk/src/types/computers.ts#L403-L412) - `ComputerPort.remote`, a machine off this host"
  - "[code://packages/sdk/src/sessions/nested.ts#L124-L135](../../../../packages/sdk/src/sessions/nested.ts#L124-L135) - `NestedAsked`, what a nested start asks the port for"
  - "[code://packages/sdk/src/sessions/nested.ts#L211-L232](../../../../packages/sdk/src/sessions/nested.ts#L211-L232) - `startInside`, which spawns the port's descriptor and owns its stdio"
  - "[code://packages/sdk/src/sessions/nested.ts#L1311-L1340](../../../../packages/sdk/src/sessions/nested.ts#L1311-L1340) - `bringUp`, the nested start every road to a nested session takes"
  - "[code://packages/sdk/src/host/spawn.ts#L1330-L1371](../../../../packages/sdk/src/host/spawn.ts#L1330-L1371) - where a session off this host is made a nested session, with its owner and scope at hand"
  - "[code://packages/sdk/src/host/lifecycle.ts#L843](../../../../packages/sdk/src/host/lifecycle.ts#L843) - `removeSession`"
  - "[code://packages/sdk/src/types/machine.ts#L100-L103](../../../../packages/sdk/src/types/machine.ts#L100-L103) - `EnvNeed`, the variable an agent says its machine needs"
  - "[code://packages/sdk/src/machines/machine.ts#L169-L230](../../../../packages/sdk/src/machines/machine.ts#L169-L230) - `resolveNeeds`, where an env need gets its value"
  - "[code://packages/sdk/src/machines/childenv.ts#L84-L102](../../../../packages/sdk/src/machines/childenv.ts#L84-L102) - `childEnvironment`, which holds a provider's variables back from an agent unless named"
  - "[code://packages/computer/src/plugin.ts#L118-L188](../../../../packages/computer/src/plugin.ts#L118-L188) - `profilesOf`, where a profile's fields are read"
  - "[code://packages/computer/src/plugin.ts#L866-L878](../../../../packages/computer/src/plugin.ts#L866-L878) - a profile on another box's Docker, reached through `DOCKER_HOST=ssh://`"
  - "[code://packages/computer/src/plugin.ts#L1118-L1140](../../../../packages/computer/src/plugin.ts#L1118-L1140) - `namedFor`, the vault-named values a command into a machine is given"
  - "[code://packages/computer/src/plugin.ts#L1936-L1977](../../../../packages/computer/src/plugin.ts#L1936-L1977) - `nestedHost`, the port's `nested`: inline for a runtime that writes its variables into the command, by name otherwise"
  - "[code://packages/computer/src/manifest.ts#L1150-L1200](../../../../packages/computer/src/manifest.ts#L1150-L1200) - the needs a machine from a profile is made with"
  - "[code://packages/computer/src/ssh.ts#L351-L411](../../../../packages/computer/src/ssh.ts#L351-L411) - `sshReach`: the argv, the remote string and `how`, which a VM is reached through too"
  - "[code://packages/computer/src/vm.ts#L587-L595](../../../../packages/computer/src/vm.ts#L587-L595) - a VM's `how`, through `sshReach`"
  - "[code://packages/agent-claude/src/claude.ts#L544-L591](../../../../packages/agent-claude/src/claude.ts#L544-L591) - Claude's `machine()` needs"
  - "[code://.project/plans/container/05-an-agent-in-a-machine/deferred.md](../05-an-agent-in-a-machine/deferred.md) - the host proxy this plan takes from the parent's deferred list"
---

## Goal

A session in a machine off this host may reach its model through this host's model gateway.
It uses a token made for that session and dropped with it.
The gateway is one way for a remote machine to reach its models, not the only way.
A machine whose profile does not set `modelGateway: true` runs as it does today.

This plan does not build the gateway's listener.
The listener is [proxy/02](../../proxy/02-the-proxy-serves-a-persons-model-calls/plan.md), which is built.

## Reconnaissance

The files read and the patterns to reuse are the `refs` above, each with its note.

### What moved since 2026-10-04

- The model proxy is the model gateway since [#345](../../proxy/20261115-1352-the-model-proxy-is-the-model-gateway/implemented.md). The model API serves it, and the root key `modelGateway` holds its model names.
- A provider is a connector since proxy/04. `providers.ts` holds no endpoint and no key variable, and the gateway routes a call by its model name at one base URL.
- proxy/02 built `SessionCaller` and `ProxyOptions.whose`. Nothing fills `whose` yet.
- `NestedStart`, `NestedAsked`, `startInside` and `bringUp` moved; `ComputerPort` gained `reach` and `connect`.
- A joined node is reached over the socket it dialled (p10). An ssh box is made by a create with an `ssh` connector, and its record carries no profile.
- Remote machines with a profile are a profile on another box's Docker (`docker-<profile>.<name>`) and a VM made on a server (`libvirt.<name>`, `proxmox.<name>`). A VM is reached through `sshReach`.
- `EnvNeed` moved to `machine.ts:100-103`. Claude declares no environment need: its key reaches a machine through the record it is handed.
- An agent's child environment holds back every `ANTHROPIC_*` and other provider variable unless `childEnvPass` names it.

### Searches performed

- `rg -n "whose|SessionCaller" packages/server/src packages/sdk/src` - the hook in `caller.ts` and `listener.ts`; `run.ts` passes none.
- `rg -n "remote: true|envInCommand" packages/computer/src` - ssh, VM, node and the remote Docker runtime are remote; ssh and VM write their variables into the command.
- `rg -n "profile" packages/computer/src/ssh.ts packages/computer/src/owners.ts` - an ssh box has no profile.
- `rg -n "keyVariables" packages` - an engine's key variables, read by the agents channel only.
- `rg -n "DEFAULT_CHILD_ENV|PROVIDER_NAMESPACE" packages/sdk/src/machines/childenv.ts` - a provider's variables reach an agent only when named.

### Runtime path

```
session on a profile machine with modelGateway: true
  -> spawn.ts: port.modelGateway(id) -> the agent's gateway needs -> [new] token minted for the chat
  -> bringUp -> NestedAsked.gateway { token, keys, urls, local } -> port.nested(id, { gateway })
     remote Docker: key and url variables by name, url = profile.modelGatewayUrl
     VM over ssh: -R <port or socket>, url inline, token on stdin read by a sh -c wrapper
  -> the inner ahpd passes AHPD_GATEWAY_VARIABLES to its agents (and relays a socket to a loopback port)
  -> the agent calls the gateway with the token -> callerOf -> whose(token) -> session, owner, scope
session closed, removed or its host gone -> token dropped
```

### Gaps

- Nothing mints a credential for one session, and nothing fills `whose`.
- A profile has no `modelGateway` and no `modelGatewayUrl`.
- `NestedStart` carries no gateway, and a nested start cannot write to its host's stdin before AHP.
- The SDK cannot build an ssh `-R` forward, and `sshReach` takes none.
- An `EnvNeed` cannot say it holds a key or a base URL.
- A provider key may reach a gateway machine through a need value of a profile or of the plugin, or through the record's secret fields.

## Answers

| What | Source | Task |
| --- | --- | --- |
| [A nested host is used only for a backend that runs nested and for a machine on another host](../05-an-agent-in-a-machine/plan.md) | the parent plan | 02 |
| The gateway is one way for a machine off this host to reach its models, not the only way; a remote ahpd with its own key or Claude subscription still runs | Softov, 2026-10-14, asked to build task 03: "as the only way a remote ahpd it by proxy calls. so its wrong" | 01, 02 |
| A machine uses its own harness and configuration by default; a profile setting picks the gateway instead | Softov, 2026-10-18, "using the harness and configuration that are on the host first.. we see about proxy in another moment. since it can be like configurable" | 01, 02 |
| The profile setting is `modelGateway: true \| false`, default `false`, the word the root config uses for the gateway; `false` keeps the machine's own harness and configuration | Softov, 2026-12-04, to "which computer profile setting picks the gateway?": "modelGateway: true\|false" | 01, 02, 04 |
| Only a machine made from a profile uses the gateway: a remote Docker and a libvirt or Proxmox VM; an ssh box and a node keep their own setup, and the checklist's case is a session on a VM reached by ssh | Softov, 2026-12-04, asked "which machines can turn on modelGateway?": "Profile machines only" | 01, 02, 04 |
| A remote Docker profile with `modelGateway: true` names in `modelGatewayUrl` the URL its box reaches this host's gateway at; with none, the session is refused at start with a sentence; the docs warn that the token crosses the network in clear unless the URL is https | Softov, 2026-12-04, asked "how does a container on another box's Docker reach the gateway?": "Profile field modelGatewayUrl" | 02, 04 |
| An `EnvNeed` has one optional field `gateway?: 'key' \| 'url'` and no provider id; Claude declares `ANTHROPIC_API_KEY` as `key` and `ANTHROPIC_BASE_URL` as `url`. This replaces the 2026-10-03 answer of a provider id and a role, since the gateway routes by model name at one base URL | Softov, 2026-12-04, asked "what shape does the EnvNeed field take?": "gateway?: 'key' \| 'url'" | 02 |
| The listener is proxy/02's and is not planned here | proxy 01's Resume state, "Next action: the proxy listener plan" | 01, 02 |
| A VM reached by ssh gets a reverse forward (`-R`) on the session's own ssh connection, so nothing listens on a public address | Softov, 2026-10-03, asked "how does a machine off this host reach the proxy's listener?": "as proposed"; its node and remote Docker parts are replaced by the 2026-12-04 rows | 02 |
| The ssh option `proxyForward` picks how the `-R` forward reaches the gateway: `port` (the default), a random remote port retried on `ExitOnForwardFailure`, or `socket`, a remote unix socket that the inner host relays to a loopback URL | Softov, 2026-10-13, asked "the `-R` forward needs a port on the remote box: which?": "configurable"; then "which part do you want to set?": "The method, port by default" | 02 |
| For now the token is kept in memory beside the session, not as a principal in the users directory; a daemon restart mints a new one when the session resumes | Softov, 2026-10-03, asked "is the token a principal in the users directory, or a table in memory?": "as proposed" | 01 |
| p12 stays one plan, with its own tasks, and is not split or merged into p8 | Softov, 2026-10-23, "keep p12 whole" | - |
| Over ssh the token is the first line on the connection's stdin, exported under each key variable by a `sh -c` wrapper, and never in a command line on either host | (defaulted: ssh passes no variable by name, and a command line is readable by every user of a host; accepted by Softov 2026-12-04) | 02 |
| A gateway machine is handed the agent's record without its secret fields, and no key or url variable from a profile, the plugin or this host | (defaulted: no provider key reaches the machine; accepted by Softov 2026-12-04) | 02 |
| A session on a gateway machine is refused at start with a sentence while this host serves no model API | (defaulted: a token with no gateway to call is a session that fails at its first turn; accepted by Softov 2026-12-04) | 01 |
| The token is dropped when the session is removed and whenever it leaves memory: its chat closes, or the host inside it ends | (defaulted: a token outlives nothing it opens; accepted by Softov 2026-12-04) | 01 |
| The port says whether a machine uses the gateway, `ComputerPort.modelGateway?(id)`, and writes the URL into each start it makes | (defaulted: replaces the `proxyUrl` member Softov accepted as `gatewayUrl` on 2026-12-04, because a forwarded port is chosen per start and a URL answered before the start cannot name it) | 01, 02 |
| The token is minted in the nested start, keyed by the chat it starts for and carrying its session, so a create, a resume, a chat restart and an automation each get one, and a second chat does not replace the first chat's token | (defaulted: the nested start is the one road every nested session takes, and each chat starts its own host inside) | 01 |
| `NestedStart.gateway` carries the token, the key and url variable names and this host's local gateway URL; the port delivers them its runtime's way | (defaulted: the SDK knows the token and the agent, and only the runtime knows how its machine is reached) | 01, 02 |
| An agent whose needs declare no `gateway` variable is minted no token, and its session runs as it does today on that machine | (defaulted: a token nothing reads only adds a credential) | 01 |
| The host inside passes each variable named in `AHPD_GATEWAY_VARIABLES` to its agents, and with `AHPD_GATEWAY_SOCKET` relays a loopback port to that socket and sets each variable in `AHPD_GATEWAY_URL_VARIABLES` to it | (defaulted: an agent's child environment holds a provider's variables back unless named, and a socket is no URL an agent reads) | 02 |
| A start whose `-R` forward fails is started again with a new port or socket, at most five times, before the session fails | (defaulted: the bound on the 2026-10-13 retry) | 02 |
| A token's holder names the person its calls are held to from the start: a person this process met, or the one the users file answers for, through the host's `actingFor`, which the host tools share. With a users file and no such person, the start is refused in a sentence and an access line, and no token is made. An owner that is the host, a plugin or nobody keeps the holder it had | (defaulted: the reviewer, 2026-12-04, a session that resumes after a restart before its owner connects had a holder with no person, and the gateway checked no policy for it, as #642 found for host tools) | 01 |
| The host inside removes a forwarded socket when its relay closes and when it exits, and a socket forward carries `-o StreamLocalBindUnlink=yes`, so a stale path never fails a bind | (defaulted: the reviewer, 2026-12-04, sshd leaves the socket under `/tmp` when the session's ssh ends) | 02 |
| ACP presets declare no `gateway` variable yet; an ACP agent on a gateway machine uses its own credentials there | (defaulted: each vendor's base URL variable and model names are checked per preset, in a later plan) | - |

## Proposed architecture

- **Reach** - a remote Docker gets `modelGatewayUrl`; a VM reached by ssh gets `http://127.0.0.1:<random port>` through `-R` with `ExitOnForwardFailure=yes`, or a remote socket the host inside relays.
- **Data flow** - the nested start asks `modelGateway(id)`, mints a token for the chat, and hands `{ token, keys, urls, local }` to `nested`. The token is dropped when the chat closes, its host ends or the session goes.
- **Verification** - the gateway asks `whose`. A session token answers the session, its chat, its owner, the owner's principal and the scope.
- **Layer responsibilities**:
  - `@ahpd/sdk`: the token table, `NestedStart.gateway`, `NestedSpawn.input` and `again`, `EnvNeed.gateway`, the port member.
  - `@ahpd/computer`: the profile fields, the forward, the wrapper, and the key needs left out.
  - `@ahpd/server`: `whose`, the local gateway URL, and the relay inside.
  - `@ahpd/agent-claude`: its two needs.
- **Source-of-truth files** - `CREATE: packages/sdk/src/session-tokens.ts`, `CREATE: packages/server/src/gatewayrelay.ts`.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - A session placed off this host has a token of its own](task-01-a-session-has-a-token.md) | done | p9 task 03 |
| [02 - The inner host gets the gateway and the token instead of a key](task-02-inner-host-gets-the-proxy-and-token.md) | done | 01, p9 task 03 |
| [03 - A machine off this host is refused while a key would travel](task-03-a-key-never-travels.md) | dropped | - |
| [04 - Docs](task-04-docs.md) | done | 02 |

## Risks and tradeoffs

- The token sits in the environment of the host inside and of its agent for the session's life, never in a command line. It opens only that session's model calls, and is dropped with the session.
- A box that keeps a copy can call models until the session ends. The gateway's limits and policy/01's rows apply to the token's owner.
- A remote Docker sends the token to `modelGatewayUrl` over the network - the docs say to use https.
- An agent that calls its provider without honouring a base URL variable cannot use the gateway; it uses its own credentials on that machine.
- The gateway routes the model name the agent sends - the docs say to serve that name in `modelGateway.models`.

## Resume state

- **Done so far:** drafted 2026-10-02, planned 2026-10-03, back to draft 2026-10-14. Task 03 is dropped: it made the proxy the only way a remote machine reaches its models. Revalidated and planned again 2026-12-04 at `aa91a554a`, with Softov's three answers of that day. Tasks 01, 02 and 04 done 2026-12-04. Review fix 2026-12-04: a resumed session's token is held to its owner from the users file, and refused for an owner it does not name. A second review fix: the forwarded socket is removed, and a stale one never blocks a bind.
- **Next action:** run a session on a VM from a profile with `modelGateway: true` by hand, review, then write `implemented.md` and close the plan.
- **Open questions:** none.
- **Watch out for:** p8, p10 and p11 no longer wait for this plan. Do not plan or build the listener here; it is proxy/02's. An ssh box and a node have no profile and never get a token. The words are the code's: model gateway, model API, `modelGateway`.

## Final verification checklist

- [ ] A session on a VM from a profile with `modelGateway: true` answers a turn with no provider key on the VM.
- [ ] Its usage is charged to the session's owner.
- [ ] Disposing the session makes the token refused by the gateway.
- [ ] A profile without `modelGateway` runs a session as before.
- [ ] `pnpm test`, `pnpm typecheck`, `pnpm boundary` green.
- [ ] `docs/plugins/COMPUTERS.md` and `docs/server/GATEWAY.md` updated.
