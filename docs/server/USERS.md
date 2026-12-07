# Users

Give each person their own token and role, instead of one shared token.

## Turn it on

```json
{ "users": "users.json" }
```

or `--users <file>`. The path is relative to `config.json`'s folder.

## Add a person

```bash
ahpd user add ana --role member
ahpd user token ana --url
```

`--url` prints the whole `ws://…?tkn=…` address, once. Send it to them. Without `--url` it prints the token alone, for a script. Minting again replaces the old token.

| Command | Does |
| --- | --- |
| `ahpd user list` | Show everyone and their grants |
| `ahpd user add <id>` | Add a person. `guest` with no `--role` |
| `ahpd user token <id>` | Mint their token, shown once |
| `ahpd user rm <id>` | Remove them, and their tokens |
| `ahpd user member <id> <team[:project]>...` | Teams and projects their work may be charged to |
| `ahpd user primary <id> [team[:project]]` | Where work that names none is charged |
| `ahpd team add <id>`, `ahpd project add <id>` | Name a team or project. See [Teams and projects](TEAMS.md) |
| `ahpd token mint [--user <id>] [--team <team>] [--scope <team[:project]>]` | Mint a token of their own, shown once |
| `ahpd token list [--user <id>] [--team <team>]` | Show tokens, without any secret or hash |
| `ahpd token rm <token id> [--user <id>] [--team <team>]` | Revoke one token |

`user add` also takes `--issuer <name>`, `--membership <team[:project]>` and `--primary <team[:project]>`.

## Tokens of their own

A person signs in and mints tokens for their own use, or an operator mints one for them. Each token may be limited to some of the person's grants, so a laptop can carry `gateway:write` and nothing else:

```bash
ahpd token mint --user ana --grant gateway:write --label laptop
```

```
<secret>
Shown once. This host keeps only its hash. Revoke it with: ahpd token rm <id>
```

The secret goes to stdout and the warning to stderr, so a script can read the credential alone. `--url` prints the whole `ws://…?tkn=…` address instead. The host keeps only the hash, in the tokens file beside the users file: `users.json` and `users.tokens.json`.

Without `--grant` the token holds every grant its person holds, now and later. A token never holds a grant its person does not hold. A mint refuses one, and each call reads the person's grants again, so a grant taken from the person is taken from the token too. `--expires` takes a date such as `2026-12-31` or an ISO timestamp; without it a token does not expire. A revoked or expired token fails on its next call, with no reconnection.

`--scope <team[:project]>` writes the team and project its calls are charged to, so a client given only the key and a base URL is charged where the operator said rather than where the person's primary is. The mint refuses a scope the person is not in now, and one written `team:*`. A call made with the key is charged to its scope when it names none, and refused with 403 when it names another; the scope is checked at every call, so a membership taken away stops the key without a revoke.

A token also carries spend and call limits of its own, written `amount:measure:period`. The measures are a `model` policy's - `usd`, `tokens` and `calls` - and one key has one total, so every limit is `shared`:

```bash
ahpd token mint --user ana --limit 5:usd:day --limit 100:calls:day --label laptop
```

A gateway call made with the key is refused once one of its limits has no room, with the key's sentence rather than a row's: `token:<id> has no room: 2 / 2 calls this day`. A key's limits only narrow what the policies allow: they never allow a model no policy allows, they never stop the charge to a person's or a team's limits, and they hold for a person who holds `*:*`, and with `policies.check` off. They need a usage store to be counted, because the means of counting is the same one policy limits use.

A token also carries meta of its own, written `--meta name=value` once per entry, cut at the first `=`. A name is 1 to 64 characters and a value at most 256, and a token holds 32 entries at most. A call made with the key writes the key's entries on its usage record, and adds the call's own, as LiteLLM's `spend_logs_metadata`: a name the key holds keeps the key's value. See [The model gateway](GATEWAY.md).

A minted token cannot mint, list or revoke tokens. Sign in with the person's full token for that. `ahpd user token <id>` still mints that one full token, and the tokens a person minted stay.

A team holds a key of its own, minted with `--team` in place of `--user`. It belongs to no person, so no person's departure takes it away, and every call made with it is charged to `team:<team>`:

```bash
ahpd token mint --team backend --grant gateway:call --label ci
```

A team key opens the model gateway and no other door: the websocket, `/api` and the daemon's own port refuse it. It holds `gateway:call` or `gateway:models`, or both, and nothing else. Its scope is its team unless `--scope` names one of that team's projects. Each call is checked against the team, and a `user:` policy row never holds it. It works while its team is in the users file. Removing a team removes its keys too, so a team added back with the same name has none. Root and a caller who holds `user:write` list and revoke one. To mint one, a caller who is not root also needs `gateway:call`. `--team` with `--user` is refused.

At a terminal `--user <id>` names whose tokens they are, and `--team <team>` names a team's keys instead. `token list` without either lists everybody's; `token mint` and `token rm` need one of them, because a terminal has nobody signed in. Over `/api` a person's token acts for that person, and `--user` needs `user:write` and is bounded by that person's grants; `--team` needs `user:write` too. The host mints at most `tokensPerPerson` live tokens per person or team, ten unless configured otherwise; an expired token does not count.

`ahpd token list` shows the id, the label, the team for a team key, the grants, the scope, the meta, the creation date, the expiry and the limits of each token, and never a secret or a hash.

## The access log

Each access decision the host makes is one line in `daemon.log`, with the actor who asked: a refused grant, a path outside a person's folders, a session that is somebody else's, a host tool path outside the folders, and each write that is let through. A refusal is written at `warn`, a write at `info`, so a log level of `warn` keeps the refusals and drops the writes. A line holds ids, paths and the names of rules and grants, never a token, a secret or a file's contents, and a turn's start is one line too, with the actor it runs for.

```
2026-12-02 10:14:03.221 [warning] access deny actor=ana principal=ana principal-proof=proven:ahpd-auth member=absent member-proof=absent action=file:get method=resourceRead resource=/srv/other/a.txt rule=folders reason=outside-folders
```

`ahpd audit` reads those lines back from `daemon.log` and the file a start moved aside, oldest first. It reads the file and needs no running daemon.

| Flag | Keeps |
| --- | --- |
| `--actor <id>` | Decisions about that actor. `unknown` is a line that names none |
| `--decision allow\|deny` | Only one way the decision went |
| `--resource <path or uri>` | An absolute path covers itself and what is under it; any other value matches as written |
| `--since <span or date>` | Decisions at or after `10m`, `2h`, `1d` or an ISO date |
| `--limit <n>` | The newest `n` that matched |

`--json` prints one object per line. What `audit` did not show, and the files it read, is said on stderr.

## Roles

| Role | Can |
| --- | --- |
| `admin` | Everything |
| `member` | Read and write files, sessions and terminals; use the model gateway; run the host's tools at `/mcp`; trust a folder; register their own push devices |
| `guest` | Read sessions and automations |

`mcp:call` is the door at `/mcp`, which serves the host's tools that need no session to a person's MCP client. `member` holds it, and `admin` holds everything, which includes it. Each tool checks its own grants again, so a caller may list only what they may run. A team key cannot hold it. See [MCP](MCP.md).

You can define your own roles in the file. See [sdk/USERS.md](../sdk/USERS.md).

## Whose session it is

A session belongs to the person who started it (`user:<id>`), to the members of the team or project its work is charged to (`team:<name>` or `project:<name>:<project>`), or to the host itself for one the deployment's own token started (`root:<host>`). A `root:` session is the host's own and open to anybody.

`session:others` reads, changes or ends a session somebody else owns, and it is in neither of the `session` groups, so a `member` does not hold it with `session:read` and `session:write`. Every command and every action on a session the caller does not own needs it: subscribing to it, fetching its turns, sending into it, changing it and deleting it. `admin` holds it through `*:*`. Nothing else holds it: `session:*` does not, so a role or a plugin that needs other owners' sessions names `session:others` in its grants. The host's own `root:` session is anybody's and needs no grant.

The listing follows the same owner. `listSessions`, the root channel's session rows and the `list_sessions` tool show a person only the sessions they may open - their own, their team's, their project's and the host's - unless they hold `session:others`. A host with no users file, and the deployment's own connection, check nothing.

The grant's place in the table of operations, and the refusal a caller reads, are [sdk/USERS.md](../sdk/USERS.md#whose-session-it-is).

## What a person reaches

`folders` on a role, a team, a project or a person's own record names a folder that person reaches, and the daemon's `paths` is reached by everyone. The union is the person's folders, each resolved by realpath and counted once; a folder a record names that does not resolve is kept as written and said once in the log.

```json
{
  "roles": [
    { "id": "editor", "grants": ["file:read", "file:put"], "folders": ["/srv/app"] }
  ],
  "users": [
    { "id": "ana", "roles": ["editor"], "folders": ["/srv/ana"] }
  ]
}
```

Under `fileAccess: controlled`, the default on a host with a users file, a person reaches nothing but those folders: the `file:` resource commands, the working folders of a session they start, a terminal's `cwd`, a file attached to a message, and a worktree whose disk usage is asked for are all held to them. A path is resolved through links and `..` before it is compared, so a link out is refused and one that lands back inside is served. A parent of an allowed folder lists only the entries on the way down to it, so a window's folder dialog can walk up to the root. A refusal is `-32009` and names the path. [RESOURCES.md](../sdk/RESOURCES.md#what-file-serves) has the commands and the way-down listing.

Root, a plugin's own connection and a host with no users file reach the whole disk. `fileAccess: full` turns the question off for every admitted connection, which is what a host without users always did. The mode is set at start with `--file-access` or the `fileAccess` key, and the start line says which one is in force.

A host with no users file admits every connection that passes its door as root. Its start says so in one line, `no access policy declared: every local connection has admin reach`, and `ahpd status` says it again.

A shell or an agent runs as the daemon's user and reads what that user can. The folders bound the paths a person names to the host, not what a process they started opens.

## Ask rules on a folder or a file

A `folder:` or a `file:` entry on a role, a team, a project or a person's own
record makes every tool call there a question for a person:

```json
{
  "roles": [
    { "id": "editor", "grants": ["file:read", "file:put"], "ask": ["folder:/srv/app", "file:/srv/app/secret.txt"] }
  ],
  "users": [
    { "id": "ana", "roles": ["editor"], "token": "sha256:…", "ask": ["folder:/srv/ana"] }
  ]
}
```

`folder:/srv/app` asks for a read or a write of anything under `/srv/app`, and
`file:/srv/app/secret.txt` asks for that file. A path is under a rule by its
real path, so a link or a `..` that leaves the folder is outside it, and one
that enters is inside.

The question offers Allow Once and Skip alone. Allow All and the session's
`autoApprove` cannot answer it, and a deny rule on the same path still refuses
the call first. The rules are the session owner's: the ones on their roles,
their teams, their projects and their own record.

Rules that hold for everyone stay where they always were, in the
configuration's `managedSettingsPermissions.ask`. See [Configure](CONFIGURE.md).

A Claude session asks for a read or a write there even inside its working
folder. An ACP, pi or cofold agent asks the host only when it chooses to, so an
ask rule covers what that agent asks about and nothing more.

An older users file writes `roles` as a map of grants; the host reads it, and
the next `ahpd` command that writes the file turns it into a list.

## Whose turns are approved

A session's approvals are its owner's: the permission allow rules, the terminal rules, the edit patterns, the reads in its working folders, auto-approve and workspace trust. A turn its owner sends gets them. A turn another person sends into the session gets none, so each call its agent asks about asks, and a person whose role holds `chat:answer` may answer it. A turn nobody at a keyboard sent, such as an automation's run or a resumed turn, gets the owner's approvals while `unattendedAutoApprove` is on, the default. See [Configure](CONFIGURE.md).

## Who an Always Allow is for

A question about a command, a file or a URL offers its grants at three levels on a host with users:

| Level | Option | Kept in | Offered |
| --- | --- | --- | --- |
| The session | Allow `make …` in this Session | the session's `permissions` | always |
| The person | Always Allow `make …` for Me | `permissions/<person>.json` in the config folder, for the person who answers | always |
| The host | Always Allow `make …` for Everyone | the host's `permissions` | when the session's owner holds `config:permissions` |

A question reads the session's rules, then the rules of the session's owner, then the host's. So a "for Me" answer approves calls in that person's own sessions, and in no one else's. `admin` holds `config:permissions`, and `member` and `guest` do not. A host grant from a person without it is kept in the session. A push of `permissions` needs `config:permissions` too.

The terminal table's deny list comes before every allow rule, so a command the table denies, such as `rm`, is offered no grant.

"Allow All Commands in this Session" turns on the session's auto-approve. It is not offered, and is refused, where `autoApprovePolicyRestricted` or the managed lock is set. Turning it on also needs `session:configure`.

A host with no users file offers VS Code's options: the session's level and the host's, under VS Code's labels, and Allow All.

## Whose approval settings apply

VS Code pushes three settings from the window at every connect: `terminalAutoApproveEnabled`, `editAutoApprovePatterns` and `autoApprovePolicyRestricted`. ahpw, and a VS Code window before 1.148, push `terminalAutoApproveRules` as well. Together they decide which commands run and which files are written without a question. The window pushes `autoApprovePolicyRestricted` from its policy, and where it is `true` a session's auto-approve and Allow All are off. On a host with users each person's push of them is their own, kept in `permissions/<person>.json` beside their "for Me" rules, and the root config keeps the host's value. Each person's window reads their own values back in the root config, in place of the host's, and the schema it reads marks the four keys `x-ahpd-scope: "person"`. A person's push of only these settings is not said on the root, so their other windows read it at their next connect.

A question in a session reads the session owner's value of each setting, and the host's where the owner keeps none. A session with no owner, or one the host's own connection made, reads the host's. So an admin's window changes the admin's own sessions and nobody else's, and a member's window applies to the member's sessions.

A push of only these settings needs a sign-in. A terminal rule written `/.../` that VS Code's default table does not carry still needs `config:change`, because every expression runs in the daemon for every person. A push of `null` for a setting takes the person's value back, so the host's applies again. A push from the host's own connection, and any push on a host with no users file, sets the host's value as VS Code's host does. On a host with users no window sets the host's value of these four settings.

## Sign in with GitHub or OpenID Connect

```bash
ahpd start --issuer github --resource https://ahpd.example.com/
```

A token from the issuer is accepted for a person whose record names it. See [sdk/AUTHENTICATION.md](../sdk/AUTHENTICATION.md#an-issuer).

`--issuer-verify` (key `issuerVerify`) says how that token is checked. `userinfo`, the default, asks the issuer who the token belongs to. `jwt` checks it here against the key set the issuer publishes. The issuer is not asked, and the token's own `exp` ends the sign-in. `auto` checks here first, and asks the issuer for a token the keys cannot answer. See [sdk/AUTHENTICATION.md](../sdk/AUTHENTICATION.md#checking-a-token-here).

## Require the issuer

By default a person's token signs them in at the door, the same as `authenticate` would. `--require-issuer` (key `requireIssuer`) asks for the issuer's token instead: their own token only opens the socket, and `authenticate` accepts the issuer's alone.
