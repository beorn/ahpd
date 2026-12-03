---
title: A start needs a token or the flag
domain: daemon
status: active
priority: high
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-web-page-cannot-open-a-socket.md
  - "git://4b6e73552 - beorn's fork stops a start that has no token, token file or users file, on loopback too"
  - "[code://packages/server/src/commands/options.ts#L1684-L1728](../../../../packages/server/src/commands/options.ts#L1684-L1728) - `secret`: loopback with no token key runs with no token"
  - "[code://packages/server/src/commands/run.ts#L329](../../../../packages/server/src/commands/run.ts#L329) - every start calls `secret`, a `--stdio` start too"
  - "[code://packages/server/src/commands/configure.ts#L489-L526](../../../../packages/server/src/commands/configure.ts#L489-L526) - `ahpd configure` writes a token file by default"
  - "[code://packages/server/src/commands/configure.ts#L740-L749](../../../../packages/server/src/commands/configure.ts#L740-L749) - `offerConfigure`, only with no configuration file and a terminal"
  - "[code://packages/server/test/server-secret.test.ts](../../../../packages/server/test/server-secret.test.ts) - the cases of `secret`"
  - "[code://packages/server/src/commands/join.ts#L222](../../../../packages/server/src/commands/join.ts#L222) - `ahpd join` starts its host with `--stdio`"
  - "[code://packages/computer/src/plugin.ts#L1925](../../../../packages/computer/src/plugin.ts#L1925) - a nested host starts with `--stdio`"
  - "[code://docs/sdk/AUTHENTICATION.md#L34](../../../../docs/sdk/AUTHENTICATION.md#L34) - \"Loopback with no token needs no secret\""
  - "[code://docs/server/CONNECT.md#L43](../../../../docs/server/CONNECT.md#L43) - a loopback host with no token needs no `connectionToken`"
  - "[code://package.json#L18](../../../../package.json#L18) - `pnpm dev`, which starts the daemon with the developer's configuration"
---

## Goal

A daemon that listens on a port starts only with a token, a token file, a users file that names somebody, or `--without-connection-token`.
Loopback no longer runs open by default, so a web page on the same machine meets a token too.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`. The brief this plan covers is in the first `git://` ref; the socket half is [a-web-page-cannot-open-a-socket](../../host/20261202-0142-a-web-page-cannot-open-a-socket/plan.md).

### Searches performed

- `rg "connection-token|--stdio" packages/server/test` - the daemon tests start with `--stdio` or a token; update.test.ts runs only `status`.
- `rg "connection-token" Dockerfile docker` - the image passes a token file.

### Runtime path

```
ahpd run -> secret(options) -> token / token file / users file with a person / --without-connection-token / --stdio -> start; else stop with the words
```

### Gaps

- `secret` does not read the users file.
- A loopback start with no token key runs open, and the docs call it safe.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A start needs a token, a token file, a users file or `--without-connection-token`, on loopback too | Softov, 2026-12-01: "Require a token or the flag" | 01 |
| A users file that names at least one person counts on any bind; one that names nobody does not | Softov, 2026-12-01, in the brief (defaulted there) | 01 |
| A `--stdio` start is not held to the rule | Softov, 2026-12-01, in the brief | 01 |
| The docs drop "Loopback with no token needs no secret", and `CONNECT.md` drops the loopback host with no token | Softov, 2026-12-01, in the brief | 03 |
| The stop words: "Network startup requires --connection-token, --connection-token-file, or a nonempty --users file. For local development, explicitly pass --without-connection-token." | (defaulted: beorn's text, `git://4b6e73552`) | 01 |
| A `from` line of a start on a users file alone says so | (defaulted: the start says where its credential came from) | 01 |

## Proposed architecture

- **Data flow** - `secret` reads the users file's people count, beside the token keys.
- **Event flow** - none.
- **State flow** - none.
- **Layer responsibilities** - server: `secret`, its tests, the docs.
- **Source-of-truth files** - [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-loopback-start-needs-a-credential](task-01-a-loopback-start-needs-a-credential.md) | done | - |
| [02 - tests-and-dev-start-with-a-token](task-02-tests-and-dev-start-with-a-token.md) | done | 01 |
| [03 - the-docs-drop-the-open-loopback](task-03-the-docs-drop-the-open-loopback.md) | done | 01 |

## Risks and tradeoffs

- A person whose configuration has no token key stops after the update. The stop words say what to pass, and the release notes say it.

## Resume state

- **Done so far:** tasks 01-03, 2026-12-02. `secret` returns early for `--stdio`, counts the people in a `--users` file, accepts one that names somebody on any bind, and stops every other listening start with the words; its cases pass. The release note is in `docs/updates/v0_17.md` under *Access*, since `CHANGELOG.md` is a link to that folder. Every daemon start in `packages/server/test` carries `--without-connection-token` or a token, the service cases put it in their configuration so the unit inherits it, and `DEVELOPER.md` says how `pnpm dev`, `pnpm start` and `pnpm dev:bun` take one. Each changed test file passes. `AUTHENTICATION.md` states the rule with its four credentials and the `--stdio` exemption, and `CONNECT.md` no longer offers a loopback host with no token; every relative link in both resolves.
- **Next action:** Softov's review. The reviewer ran the server, sdk and computer suites on 2026-12-02, and all pass but one computer case that failed at random, now [a-bring-back-leftover-check-reads-other-files-folders.md](../../../problems/a-bring-back-leftover-check-reads-other-files-folders.md).
- **Open questions:** none.
- **Watch out for:** plan `daemon/20261127-0707-a-stdio-host-leaves-out-its-listeners` reads `FILE_ONLY` in `options.ts`; a `--stdio` start stays free of the rule.

## Final verification checklist

- [ ] `ahpd run` on `127.0.0.1` with no token key stops with the words.
- [ ] The same start with a users file that names a person runs.
- [ ] `ahpd join` and a computer's nested host start as before.
