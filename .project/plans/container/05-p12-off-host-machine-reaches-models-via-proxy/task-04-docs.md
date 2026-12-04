---
title: The docs say how a remote machine reaches its models
status: done
depends: [task-02-inner-host-gets-the-proxy-and-token.md]
layer: "docs"
refs:
  - "[code://docs/plugins/COMPUTERS.md](../../../../docs/plugins/COMPUTERS.md) - the operator's page for machines and profiles"
  - "[code://docs/server/GATEWAY.md](../../../../docs/server/GATEWAY.md) - the gateway's page"
  - "[code://docs/updates/v0_17.md](../../../../docs/updates/v0_17.md) - the release notes"
---

## Objective

`docs/plugins/COMPUTERS.md` says what `modelGateway`, `modelGatewayUrl` and `ssh.proxyForward` do, which machines take them, and each refusal.
`docs/server/GATEWAY.md` says that a session's own token calls the gateway, and how it is charged.
`docs/updates/v0_17.md` has one line per change a person sees.

## Files

- `UPDATE: docs/plugins/COMPUTERS.md` - a section on a machine that reaches its models through this host's gateway.
- `UPDATE: docs/server/GATEWAY.md` - a session's own token, its life, and the model names an agent sends.
- `UPDATE: docs/updates/v0_17.md` - the release lines.

## Steps

1. Describe the two profile fields and the ssh option, with their defaults, in `COMPUTERS.md`.
2. Name the machines that take them, and say that an ssh box and a node keep their own setup.
3. Say what the machine gets: the token and the URL in its variables, and never a key.
4. Quote the refusals: no model API, and a remote Docker with no `modelGatewayUrl`.
5. Warn that a remote Docker sends the token in clear unless `modelGatewayUrl` is https.
6. In `GATEWAY.md`, say when the host makes and drops a session token, and that `sessionCalls` applies to it.
7. Say that the gateway routes the model name the agent sends, so that name must be one it serves.
8. Add one line per change to `v0_17.md`.

## Validation

- The variables, fields and sentences named match the code.
- No em dash, and one paragraph per line, in each file.

## Resume

Done 2026-12-04.
`COMPUTERS.md` has the two profile rows, the `ssh.proxyForward` row and the section *Models through this host's gateway*, with both refusals quoted from the code.
`GATEWAY.md` says when a session token is made and dropped, and that it opens no other door.
`v0_17.md` has seven lines under *Computers*.
