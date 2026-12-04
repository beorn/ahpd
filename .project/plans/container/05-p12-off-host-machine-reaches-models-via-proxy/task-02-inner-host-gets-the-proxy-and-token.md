---
title: The inner host gets the gateway's URL and the token instead of a key
status: done
depends: [task-01-a-session-has-a-token.md]
layer: "sdk | computer | server | agent-claude"
refs:
  - "[code://packages/sdk/src/types/computers.ts#L113-L122](../../../../packages/sdk/src/types/computers.ts#L113-L122) - `NestedSpawn`"
  - "[code://packages/sdk/src/sessions/nested.ts#L211-L232](../../../../packages/sdk/src/sessions/nested.ts#L211-L232) - `startInside`, which owns the host's stdio"
  - "[code://packages/sdk/src/machines/machine.ts#L169-L230](../../../../packages/sdk/src/machines/machine.ts#L169-L230) - `resolveNeeds`"
  - "[code://packages/computer/src/plugin.ts#L118-L188](../../../../packages/computer/src/plugin.ts#L118-L188) - `profilesOf`"
  - "[code://packages/computer/src/plugin.ts#L1118-L1140](../../../../packages/computer/src/plugin.ts#L1118-L1140) - `namedFor`"
  - "[code://packages/computer/src/plugin.ts#L1936-L1977](../../../../packages/computer/src/plugin.ts#L1936-L1977) - `nestedHost`, the port's `nested`"
  - "[code://packages/computer/src/manifest.ts#L1150-L1200](../../../../packages/computer/src/manifest.ts#L1150-L1200) - the needs a profile machine is made with"
  - "[code://packages/computer/src/ssh.ts#L351-L411](../../../../packages/computer/src/ssh.ts#L351-L411) - `sshReach`"
  - "[code://packages/computer/src/vm.ts#L587-L595](../../../../packages/computer/src/vm.ts#L587-L595) - a VM's `how`"
  - "[code://packages/sdk/src/machines/childenv.ts#L84-L102](../../../../packages/sdk/src/machines/childenv.ts#L84-L102) - `childEnvironment`"
  - "[code://packages/agent-claude/src/claude.ts#L544-L591](../../../../packages/agent-claude/src/claude.ts#L544-L591) - Claude's `machine()`"
---

## Objective

A nested session on a profile machine with `modelGateway: true` starts its inner host with the token in each `key` variable.
Each `url` variable of its agent holds the gateway's URL.
A remote Docker gets both by name, with the profile's `modelGatewayUrl`.
A VM reached by ssh gets the URL through a `-R` forward on the session's own ssh, and the token on stdin.
No key or url value from a profile, the plugin, the record's secret fields or this host reaches such a machine.

## Files

- `UPDATE: packages/sdk/src/types/computers.ts:113-122` - `NestedSpawn.input`, written to stdin before AHP, and `NestedSpawn.again`, a new start after a forward that failed.
- `UPDATE: packages/sdk/src/sessions/nested.ts:211-232` - `startInside` writes `input` and starts `again` while the host has said nothing.
- `UPDATE: packages/sdk/src/types/machine.ts:186-229` - `ResolvedNeed.gateway`.
- `UPDATE: packages/sdk/src/machines/machine.ts:169-230` - an env need's `gateway` carried onto its resolved need.
- `UPDATE: packages/computer/src/manifest.ts:36-240` - `Profile.modelGateway` and `Profile.modelGatewayUrl`.
- `UPDATE: packages/computer/src/manifest.ts:1150-1200` - a `gateway` env need is left out of a machine from a gateway profile.
- `UPDATE: packages/computer/src/plugin.ts:118-188` - `profilesOf` reads `modelGateway` and `modelGatewayUrl`.
- `UPDATE: packages/computer/src/plugin.ts:1118-1140` - `namedFor` leaves out every `gateway` variable on a gateway machine.
- `UPDATE: packages/computer/src/plugin.ts:1936-1977` - `nestedHost` delivers the gateway, and the port answers `modelGateway`.
- `UPDATE: packages/computer/src/plugin.ts:192-218` - `proxyForward` in the `ssh` option.
- `UPDATE: packages/computer/package.json` - the schema of `modelGateway`, `modelGatewayUrl` and `ssh.proxyForward`.
- `UPDATE: packages/computer/src/runtime.ts:646` - a runtime's `how` takes a `forward`.
- `UPDATE: packages/computer/src/ssh.ts:351-411` - `-R` and `ExitOnForwardFailure=yes` in the argv when a forward is asked.
- `UPDATE: packages/computer/src/vm.ts:587-595` - the forward passed to `sshReach`.
- `CREATE: packages/computer/src/gateway.ts` - the wrapper, the forward's port or socket, and the forward-failure check.
- `CREATE: packages/server/src/gatewayrelay.ts` - the inner host's side: the variables passed to agents, and the socket relay.
- `UPDATE: packages/server/src/commands/run.ts` - the relay started and `childEnvPass` extended before any agent runs.
- `UPDATE: packages/agent-claude/src/claude.ts:544-591` - `ANTHROPIC_API_KEY` as `gateway: 'key'` and `ANTHROPIC_BASE_URL` as `gateway: 'url'`, neither required.
- `CREATE: packages/computer/test/computer-gateway.test.ts` - the remote Docker and VM starts, through the fake docker and ssh fixtures.
- `CREATE: packages/server/test/gateway-relay.test.ts` - the relay and the passed variables.
- `UPDATE: packages/sdk/test/nested-gateway.test.ts` - `input` and `again`.

## Steps

1. Read `modelGateway` as `true` only, and `modelGatewayUrl` as a non-empty `http` or `https` URL, in `profilesOf` and the schema.
2. Answer `modelGateway(id)` true for a machine off this host whose profile sets it.
3. Leave every `gateway` env need out of a machine made from a gateway profile, in the manifest and in `namedFor`.
4. Hand a gateway machine the record's `bare` copy.
5. Refuse a remote Docker start with a sentence when its profile names no `modelGatewayUrl`.
6. For a remote Docker, put the token under each key variable and the URL under each url variable, by name.
7. For a runtime that writes variables into the command, wrap the host command in a `sh -c` that reads stdin.
8. Make the wrapper export that line under each key variable, unset its own copy, and `exec` the host.
9. Return the token and a newline as the spawn's `input`.
10. With `proxyForward: 'port'`, pick a random port from 20000 to 59999 and forward it to the local gateway URL.
11. With `proxyForward: 'socket'`, forward a random socket path under `/tmp` and set `AHPD_GATEWAY_SOCKET` and `AHPD_GATEWAY_URL_VARIABLES`.
12. Add `-o ExitOnForwardFailure=yes` and the `-R` to `sshReach`'s argv only when the start asks for a forward.
13. Answer `again` with a new port or socket after a failed forward, at most five starts in all.
14. In `startInside`, write `input` first and buffer what the client writes until the host's first stdout byte.
15. Start `again` when the host exits before any stdout byte, and replay `input` and the buffer to the new host.
16. Set `AHPD_GATEWAY_VARIABLES` to every key and url name, so the inner host passes them to its agents.
17. In the server, add those names to `childEnvPass` and remove the three gateway variables from its own environment.
18. With `AHPD_GATEWAY_SOCKET`, listen on `127.0.0.1:0`, pipe each connection to the socket, and set each url variable to that port.
19. Declare Claude's two needs, so a machine without a gateway leaves them out when nothing gives them a value.

## Validation

- `computer-gateway.test.ts`: a remote Docker start passes `-e NAME` for each variable, its value in the spawned env only.
- `computer-gateway.test.ts`: the port refuses a remote Docker start with no `modelGatewayUrl`, in the sentence.
- `computer-gateway.test.ts`: a gateway profile with a need value for `ANTHROPIC_API_KEY`, and the daemon's own `ANTHROPIC_API_KEY`, give the machine neither value.
- `computer-gateway.test.ts`: the record handed to a gateway machine has no secret field.
- `computer-gateway.test.ts`: a VM start carries `-R <port>:127.0.0.1:<local port>` and `ExitOnForwardFailure=yes`, the URL inline, and the token only in `input`.
- `computer-gateway.test.ts`: with `proxyForward: 'socket'`, the argv forwards a socket path and the command names it.
- `computer-gateway.test.ts`: `again` answers a new port after a forward failure, and nothing after five.
- `computer-gateway.test.ts`: a profile without `modelGateway` starts exactly as before.
- `nested-gateway.test.ts`: the host reads `input` before `initialize`, and `again` replaces a host that exits at once.
- `gateway-relay.test.ts`: the named variables pass to an agent's child environment, and a call to the loopback port reaches the socket.
- `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass.

## Resume

Done 2026-12-04.
The forward, the wrapper and the forward-failure check are in `packages/computer/src/gateway.ts`; `gatewayStart` in `plugin.ts` uses them.
`GATEWAY_VARIABLES`, `GATEWAY_SOCKET` and `GATEWAY_URL_VARIABLES` live in `@ahpd/sdk`, since the server and the computer plugin both read them.
`namedFor` reads a machine again only when it is off this host, so a machine here costs no extra `inspect`.
The remote Docker cases went into `computer-far-docker.test.ts` and the VM cases into `computer-libvirt.test.ts`, beside the loaders they use.
`computer-gateway.test.ts` holds the wrapper and forward cases; `gateway-relay.test.ts` and `nested-gateway.test.ts` hold the rest.
`agent-claude-options.test.ts` and `agent-machine-needs.test.ts` now expect Claude's two gateway needs.
