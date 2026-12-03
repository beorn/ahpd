---
title: A web page cannot open a socket
domain: host
status: active
priority: high
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-web-page-cannot-open-a-socket.md
  - "git://999769418 - beorn's fork refuses a handshake whose `Origin` this host does not serve, before the token"
  - "git://e4e77eedc - beorn's fork drops `access-control-allow-origin` from the plain answers of the WebSocket port"
  - "[code://packages/sdk/src/listen.ts#L166-L201](../../../../packages/sdk/src/listen.ts#L166-L201) - `doorOf`, which never reads `Origin`"
  - "[code://packages/sdk/src/listen.ts#L245-L259](../../../../packages/sdk/src/listen.ts#L245-L259) - `PLAIN_HEADERS`, with `access-control-allow-origin: *`"
  - "[code://packages/sdk/src/listen.ts#L301-L311](../../../../packages/sdk/src/listen.ts#L301-L311) - the Bun branch decides the upgrade on a `Request`"
  - "[code://packages/sdk/src/listen.ts#L401-L408](../../../../packages/sdk/src/listen.ts#L401-L408) - the Deno branch decides the upgrade on a `Request`"
  - "[code://packages/sdk/src/listen.ts#L487-L501](../../../../packages/sdk/src/listen.ts#L487-L501) - the Node branch's `verifyClient`"
  - "[code://packages/sdk/src/listen.ts#L540-L551](../../../../packages/sdk/src/listen.ts#L540-L551) - the Node branch's socket listeners, with no `error` listener"
  - "[code://packages/sdk/src/types/listen.ts#L217](../../../../packages/sdk/src/types/listen.ts#L217) - `DoorOptions`"
  - "[code://packages/server/src/commands/run.ts#L142-L158](../../../../packages/server/src/commands/run.ts#L142-L158) - `apiOrigins`, the allow list of the HTTP API"
  - "[code://packages/server/src/commands/run.ts#L2287-L2297](../../../../packages/server/src/commands/run.ts#L2287-L2297) - the daemon's `listen` call, which passes no origins"
  - "[code://packages/server/src/http.ts#L92-L101](../../../../packages/server/src/http.ts#L92-L101) - `foreign` and `originRefusal`: the API's check, the pattern to copy"
  - "[code://packages/server/src/commands/options.ts#L686-L691](../../../../packages/server/src/commands/options.ts#L686-L691) - `origins`, from `--origin`"
  - "[code://docs/server/CONNECT.md#L43](../../../../docs/server/CONNECT.md#L43) - how a client connects"
  - "[code://docs/server/REMOTE.md#L22-L38](../../../../docs/server/REMOTE.md#L22-L38) - a remote host and its token"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/base/common/network.ts#L295 - VS Code desktop's window runs at `vscode-file://vscode-app`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/browser/webSocketClientTransport.ts#L179 - VS Code opens its socket with the window's `WebSocket`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/webSocketTransport.ts#L83 - VS Code puts an `error` listener on each socket
  - file:///github/ahp-desk/src-tauri/src/ui_source.rs - ahp-desk serves ahpw from `ahpw://localhost/`, or `http://ahpw.localhost/` on Windows and Android
  - file:///github/ahpw/vite.config.ts - the ahpw dev server's `/ahp` proxy forwards the browser's `Origin`; the change to drop it is ahpw's
  - https://www.rfc-editor.org/rfc/rfc6455#section-10.2 - a server SHOULD verify `Origin`, and answer 403 for one it does not take
  - npm://ws@8.21.3 - the Node branch's server; an `error` event with no listener ends the process
---

## Goal

A web page of another site cannot open a WebSocket to ahpd and drive its sessions.
The daemon refuses a handshake whose `Origin` is not on its allow list, on every handshake, and ahpd's own clients still connect.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`. The brief this plan covers is in the first `git://` ref.

### Searches performed

- `rg "origin" packages/sdk/src/listen.ts` - each branch reads `Origin` only to record it on the client's row.
- `rg "uncaughtException" packages/server/src packages/sdk/src` - none, so a socket `error` with no listener ends the daemon.
- `rg "vscode-app" /github/externals/vscode/src/vs/base/common/network.ts` - the desktop window's origin.

### Runtime path

```
upgrade request -> Origin present? -> on the allow list? no: 403 @gate/ws-foreign-origin
-> no Origin, or listed: the door's token check -> socket
```

### Gaps

- No branch of `listen` reads `Origin` before it admits.
- The plain 401 and 426 send `access-control-allow-origin: *`, so a page can tell a host is there.
- A bad frame on the Node branch ends the daemon.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The door refuses an upgrade whose `Origin` is present and not on the allow list, with 403 | Softov, 2026-12-01, in the brief | 01 |
| An upgrade with no `Origin` goes on to the token check | Softov, 2026-12-01, in the brief | 01 |
| The allow list is the one `apiOrigins` makes for the daemon's port, so `origins` and `resource` widen the API and the socket | Softov, 2026-12-01, in the brief | 02 |
| The check is in all three branches of `listen`, before the token | Softov, 2026-12-01, in the brief | 01 |
| The check runs on every handshake, a host with a token included | Softov, 2026-12-01: "Every handshake (Recommended)" | 01 |
| `vscode-file://vscode-app` and ahp-desk's origins are on the default list | Softov, 2026-12-01: "Both by default (Recommended)" | 02 |
| `Origin: null` is refused | Softov, 2026-12-01: "Refuse it (Recommended)" | 01 |
| ahpw's dev proxy drops `Origin` on `/ahp`, a change proposed in ahpw | Softov, 2026-12-01: "The proxy drops it (Recommended)"; nothing here changes ahpw | - |
| The plain 401, 426 and 403 carry no `access-control-allow-origin` | Softov, 2026-12-01, in the brief | 03 |
| ahpw from another origin, and ahpapp on a `0.0.0.0` host reached by its address, connect only when named with `--origin`; the docs and the refusal say so | Softov, 2026-12-01, in the brief | 05 |
| The 403 reads `@gate/ws-foreign-origin: this host does not answer a web page at <origin>` | (defaulted: as `git://999769418`) | 01 |
| `ListenOptions.origins` is a list or a function read per request, because the port is known after the bind | (defaulted: as `git://999769418`) | 01 |
| With no `origins`, `listen` allows the loopback names at the bound port, `http` and `https` | (defaulted: as `git://999769418`) | 01 |
| The Node branch puts an `error` listener on each socket, so a bad frame closes that socket only | (defaulted: the brief's second hole; VS Code adds one) | 04 |
| ahp-desk's origins are `ahpw://localhost` and `http://ahpw.localhost` | (defaulted: from ahp-desk's `ui_source.rs`; task 02 checks them in the running app) | 02 |
| The default origins are `vscode-file://vscode-app`, `ahpw://localhost` and `http://ahpw.localhost`, used now and checked by hand later | Softov, 2026-12-02: defaults now, checked by hand later | 02 |

## Proposed architecture

- **Data flow** - `listen` reads the request's `Origin` and asks `origins` for the list.
- **Event flow** - a refused handshake answers 403 and never reaches the door.
- **State flow** - none.
- **Layer responsibilities** - sdk listen: the check, the headers, the listener. · server: the list it passes.
- **Source-of-truth files** - [`code://packages/sdk/src/listen.ts`](../../../../packages/sdk/src/listen.ts), [`code://packages/server/src/commands/run.ts`](../../../../packages/server/src/commands/run.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-socket-refuses-a-foreign-origin](task-01-the-socket-refuses-a-foreign-origin.md) | done | - |
| [02 - the-daemon-passes-its-origins](task-02-the-daemon-passes-its-origins.md) | done | 01 |
| [03 - a-plain-answer-has-no-cors-header](task-03-a-plain-answer-has-no-cors-header.md) | done | - |
| [04 - a-bad-frame-closes-only-its-socket](task-04-a-bad-frame-closes-only-its-socket.md) | done | - |
| [05 - the-docs-name-the-origin-rule](task-05-the-docs-name-the-origin-rule.md) | done | 02, 03 |

## Risks and tradeoffs

- An app with an origin nobody listed stops connecting after the update. Task 02 checks the two apps in their running form, and the refusal names `--origin`.
- The ahpw dev server needs its own change in ahpw, or `--origin http://127.0.0.1:5180`, until that change lands.

## Resume state

- **Done so far:** [task-01-the-socket-refuses-a-foreign-origin.md](task-01-the-socket-refuses-a-foreign-origin.md), [task-02-the-daemon-passes-its-origins.md](task-02-the-daemon-passes-its-origins.md), [task-03-a-plain-answer-has-no-cors-header.md](task-03-a-plain-answer-has-no-cors-header.md), [task-04-a-bad-frame-closes-only-its-socket.md](task-04-a-bad-frame-closes-only-its-socket.md), [task-05-the-docs-name-the-origin-rule.md](task-05-the-docs-name-the-origin-rule.md).
- **Next action:** Softov's review, and his check by hand of the three default origins in [web-page-socket-origins.md](../../../pending/web-page-socket-origins.md). The reviewer ran the sdk, server and computer suites on 2026-12-02, and all pass.
- **Open questions:** none.
- **Watch out for:** [a-removed-person-loses-live-access](../20261202-0142-a-removed-person-loses-live-access/plan.md) changes the same three branches next. The three default origins are checked by hand later, in [web-page-socket-origins.md](../../../pending/web-page-socket-origins.md).

## Final verification checklist

- [ ] A page at `http://evil.example` gets 403 from the socket, with a token and without.
- [ ] ahpc, ahpw served by the daemon, VS Code desktop and ahp-desk connect.
- [ ] A bad UTF-8 frame closes one socket and the daemon stays up.
