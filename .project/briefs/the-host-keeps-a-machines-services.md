---
title: The host keeps a machine's services
created: 2026-11-25
refs:
  - git://1a5486bab - ahpd main when the facts were checked, 2026-12-23
  - git://c2f41f6 - beorn/ahpd main, where `packages/services` and `packages/deploy` were last read, 2026-12-17
  - git://bae7f6087 - the last ahpd commit that holds briefs/a-service-and-a-deploy-are-list-kinds.md, which this brief covers
  - https://github.com/ahpio/ahpw/commit/7e67ff0 - ahpw main, where `src/resources/lists/index.tsx` reads a list's `placement`
  - file:///github/ahp-review/ahpd-forks/beorn-ahpd/services-and-deploy/README.md - the review of beorn's two packages, and the three plugins it proposes, 2026-12-17
  - file:///github/ahp-review/ahpd-forks/beorn-ahpd/services-and-deploy/INTENT.md - what any implementation must hold to; it wins where the plugin sketches differ
  - file:///github/ahp-review/ahpd-forks/beorn-ahpd/services-and-deploy/ahpd-services.md - the sketch of `@ahpd/services`: record, systemd and launchd kinds, alerts, options
  - file:///github/ahp-review/ahpd-forks/beorn-ahpd/services-and-deploy/ahpd-services-process-compose.md - the sketch of the process-compose kind, from beorn's driver
  - file:///github/ahp-review/ahpd-forks/beorn-ahpd/services-and-deploy/ahpd-deploy.md - the sketch of `@ahpd/deploy`: steps, strategies, layout, options
  - file:///github/ahp-review/ahpd-forks/beorn-ahpd/services-and-deploy/actions-config-lifecycle.md - a row's actions, its settings, and the commands each kind runs for each lifecycle verb
  - file:///github/ahp-review/ahpd-forks/beorn-ahpd/services-and-deploy/process-compose.example.yaml - Postgres, Redis and a web app as the process-compose kind writes them
  - file:///github/ahp-review/ahpd-forks/beorn-ahpd/services-and-deploy/config/README.md - one `config.json` example per plugin, and all three together
  - https://github.com/ahpio/ahpd/pull/474#issuecomment-7176745512 - beorn's proposal of 2026-11-25 22:45 UTC
  - "[briefs/a-list-and-its-kinds.md](a-list-and-its-kinds.md) - lists and kinds, with *Example: a machine's services* and Softov's answers for it"
  - "[briefs/a-plugin-relays-the-person-it-acts-for.md](a-plugin-relays-the-person-it-acts-for.md) - the caller of a list operation, and a relayed person the host can verify: a requisite of this change"
  - "[decisions/a-runtime-kind-starts-only-when-asked.md](../decisions/a-runtime-kind-starts-only-when-asked.md) - why a runtime row stops with the host and reads as stopped after a restart"
  - "[code://packages/sdk/src/types/lists.ts#L36-L102](../../packages/sdk/src/types/lists.ts#L36-L102) - `ListPlacement`, `ListDisplay` and `ListOpen`, added with messaging"
  - "[code://packages/sdk/src/types/lists.ts#L176-L221](../../packages/sdk/src/types/lists.ts#L176-L221) - `class: 'data' | 'runtime'`, and the `start` and `stop` hooks of a runtime kind"
  - "[code://packages/sdk/src/lists/channel.ts#L53-L54](../../packages/sdk/src/lists/channel.ts#L53-L54) - `close` stops each running row of a runtime kind"
  - "[code://packages/sdk/src/types/lists.ts#L189-L206](../../packages/sdk/src/types/lists.ts#L189-L206) - `ListKind.invoke` takes the operation, the row, the input and the process, and no caller"
  - "[code://packages/sdk/src/types/lists.ts#L151-L152](../../packages/sdk/src/types/lists.ts#L151-L152) - `ListRows.list` and `read` take the reader"
  - "[code://packages/sdk/src/types/lists.ts#L297-L308](../../packages/sdk/src/types/lists.ts#L297-L308) - `ListOperation`: on kinds as `<kind>/<operation>`, on the list as `<plugin>/<operation>`, and an `invoke` with no caller"
  - "[code://packages/sdk/src/lists/channel.ts#L244](../../packages/sdk/src/lists/channel.ts#L244) - a list operation's grant: its own `grant`, else `<list>:put`"
  - "[code://packages/sdk/src/lists/channel.ts#L488](../../packages/sdk/src/lists/channel.ts#L488) - reading a list takes `<list>:get`"
  - "[code://packages/sdk/src/types/users.ts#L39](../../packages/sdk/src/types/users.ts#L39) - a grant is `<subject>:<operation>`, with no pattern over rows"
  - "[code://packages/sdk/src/types/plugin.ts#L2009-L2021](../../packages/sdk/src/types/plugin.ts#L2009-L2021) - `ProviderConfiguration`: one page of root config keys for a provider"
  - "[code://packages/server/src/commands/plugin.ts#L655](../../packages/server/src/commands/plugin.ts#L655) - `plugin config set` takes `plugin:options`"
  - "[code://packages/sdk/src/types/kinds.ts#L49-L103](../../packages/sdk/src/types/kinds.ts#L49-L103) - `KindOperation`: `input`, `confirmation`, `grant`, `offered` and `long`, declared once for a kind"
  - "[code://packages/sdk/src/types/plugin.ts#L1956-L1972](../../packages/sdk/src/types/plugin.ts#L1956-L1972) - `registerList`, `registerKind` and `registerOperation`"
  - "[code://packages/sdk/src/types/plugin.ts#L1886](../../packages/sdk/src/types/plugin.ts#L1886) - `registerTriggerType`"
  - "[code://packages/sdk/src/types/plugin.ts#L1561](../../packages/sdk/src/types/plugin.ts#L1561) - `registerTool`"
  - "[code://packages/sdk/src/types/plugin.ts#L1113](../../packages/sdk/src/types/plugin.ts#L1113) - `alert`, a host alert with a ref that replaces an older one"
  - "[code://packages/sdk/src/types/plugin.ts#L1590](../../packages/sdk/src/types/plugin.ts#L1590) - `registerProviderConfiguration`"
  - "[code://packages/sdk/src/types/plugin.ts#L1631](../../packages/sdk/src/types/plugin.ts#L1631) - `registerGrants`"
  - "[code://packages/sdk/src/types/plugin.ts#L622-L633](../../packages/sdk/src/types/plugin.ts#L622-L633) - a served command's `owner`: `user:<id>` or `plugin:<name>`, never both"
  - "[code://packages/sdk/src/types/plugin.ts#L1264-L1280](../../packages/sdk/src/types/plugin.ts#L1264-L1280) - `ownerGrants`: what a record's owner may do, asked by a plugin that acts for them"
  - "[code://packages/messaging/src/plugin.ts#L77-L110](../../packages/messaging/src/plugin.ts#L77-L110) - messaging registers two lists, their kinds and a trigger type"
  - "[code://packages/server/src/commands/vault.ts#L156-L218](../../packages/server/src/commands/vault.ts#L156-L218) - `ahpd vault` has set, delete and list, and no exec"
  - "[code://packages/server/src/service.ts#L1-L20](../../packages/server/src/service.ts#L1-L20) - `ahpd service`, the daemon as the machine's own systemd or launchd service"
  - https://f1bonacc1.github.io/process-compose/ - process-compose, the supervisor beorn's plugin drives (not fetched for this brief)
  - https://capistranorb.com/documentation/getting-started/structure/ - Capistrano's releases folders and `current` link, the layout beorn's deploy uses (not fetched for this brief)
---

# The host keeps a machine's services

An agent on an ahpd host should change an application, test it, deploy it, watch it, look into a failure and roll it back.
Each step goes through one host, one set of lists and one set of grants, with no shell handed out beside ahpd.
beorn built most of this in their fork as two packages, `services` and `deploy`, and proposed the shape on #474.
Softov reviewed both packages on 2026-12-17, in six documents and a set of config examples.
This brief joins that review to what ahpd has after the messaging work, so Softov can choose what to build first.

## What others do

- **systemd and launchd** keep a machine's services as unit files, and one command starts, stops or reads each. ahpd writes one for itself with `ahpd service install`.
- **process-compose** keeps services in YAML files given with `-f`, and serves start, stop and logs over a Unix socket. It ignores keys that start with `x-`.
- **docker-compose, kubernetes, pm2 and supervisord** are other supervisors. `actions-config-lifecycle.md` gives the command each one runs for each lifecycle verb.
- **Capistrano** places each release in its own folder, switches a `current` link and keeps the last N folders. beorn's deploy does the same.
- **kubernetes** has three health checks, startup, readiness and liveness, and rolls out and back by itself.

## What beorn has

Read on their fork at `c2f41f6`. Nothing of it is in `ahpio/ahpd`.

| Package | What it is |
| --- | --- |
| `packages/services`, published as `@hallohuman/hightea-services` | About 11k lines. Drives process-compose through its YAML files and socket, and serves `x-hh-services://` with put, remove, start, stop, restart and accept. Has logs, a change log, drift alerts, missed cron runs, memory caps, a landing watch and a partial systemd user backend. |
| `packages/deploy`, published as `@ahpd/deploy` | About 6k lines. Resolves a version to a commit, fetches a worktree, builds, switches a `current` link, checks and keeps N releases. One lock per service, and a journal per run. |
| `ahpd-host-install`, in `packages/deploy` | A customer host's install with four pinned downloads and an exact uninstall. This is provisioning, not deployment. |

- One neutral record, and each backend says which fields it carries.
- A write carries `ifVersion`, the hash of the file read. The driver refuses a stale write and asks the caller to read again. Only a local caller gets a diff, and only if the driver remembers that version of the same file.
- An edit splices the entry's lines in the YAML, so comments, order and anchors stay.
- A secret in a record is only a vault reference.
- A deploy takes `{ service, version }`, and its commands come from the service's own record.
- Every failure is a named refusal, never a throw.
- About 200 places are Hightea's own: `x-hh-*` keys, `TRIBE_SOCKET`, seats, paging, hab identity and landings.
- Both packages lean on fork-only server parts: `ahpd secrets exec`, `ahpd cgroup exec`, `ahpd deploy` and `caller.owner` from their PR #36.
- On their machines process-compose starts ahpd, and ahpd is a window onto process-compose.

## What ahpd has today

- **Lists and kinds** are on main: `registerList`, `registerKind` and `registerOperation`. `registerOperation` adds an operation onto kinds another plugin registered, which is the shape of deploy.
- **An added operation's id is settled.** On kinds it is `<kind>/<operation>` under each kind, and on the list as a whole it is `<plugin>/<operation>`. Deploy is `systemd/deploy`, `process-compose/deploy` and so on.
- **messaging and flow are the only plugins that call `registerList` and `registerKind`.** messaging registers two lists, their kinds and a trigger type.
- **A list says how a client draws it**, since the messaging work. `ListDisplay` maps row fields to title, subtitle, timestamp, badge, counter, icon and meta, and `placement` is `primary`, `secondary` or `manage`. `ListOpen` says what a row opens.
- **ahpw reads a list's `display` and `open`** in its generic list view, and keeps only the `open` kinds `detail` and `session`. How much of a services row it draws without new code is not checked.
- **A kind is `data` or `runtime`.** A runtime kind has `start` and `stop` hooks, and its row's state is its process, kept in memory.
- **A runtime row does not outlive the host.** `close` stops each running row, and after a restart every row reads as stopped.
  [The decision](../decisions/a-runtime-kind-starts-only-when-asked.md) says why.
- **A kind's operations are declared once**, at `registerKind`, each with `input`, `confirmation`, `grant`, `offered` and `long`. `offered` hides or shows one per row, but a row cannot add an operation with its own form.
- **A long operation** answers with a process a client follows at `x-ahpd-processes://`.
- **Host alerts, grants, tools and trigger types** exist: `alert`, `registerGrants`, `registerTool` and `registerTriggerType`.
- **`registerProviderConfiguration`** draws one page of root config keys for a provider. Whether it serves several targets of one kind is not checked.
- **A grant is `<subject>:<operation>`**, with no pattern over rows. Reading a list takes `<list>:get`, and an operation takes its own `grant`, else `<list>:put`. `registerGrants` adds the operation words to a subject.
- **A plugin's options** are changed with `plugin config set`, served over HTTP, which takes `plugin:options`. No option is marked as read only from the file.
- **`ahpd vault`** has `set`, `delete` and `list`. It has no `exec` that starts a program with its secrets.
- **There is no `ahpd cgroup exec`.**
- **A kind does not know who ran an operation.** `ListKind.invoke` and `ListOperation.invoke` take no caller, not a person and not a plugin. `ListRows.list` and `read` do take the reader.
- **A served command's `owner`** is `user:<id>` or `plugin:<name>`. When a plugin relays a call, the owner is the plugin.
- **A plugin names a person only through `ahpd.actsFor`**, on `createSession`, and the host believes any name it gives. [a-plugin-relays-the-person-it-acts-for.md](a-plugin-relays-the-person-it-acts-for.md) has the facts.
- **`ownerGrants`** tells a plugin what a record's owner may do, so a plugin can check before it acts for them.
- **The list's name** is `service`, on the channel `x-ahpd-services`. Softov chose "services" on 2026-11-25 in [a-list-and-its-kinds.md](a-list-and-its-kinds.md). `ahpd service` still names the daemon's own unit.
- **A deploy declaration has its own grant**, which no default role holds. Softov chose it on 2026-11-25, in the same brief.
- **No plugin in ahpd** serves services or deploys.

## Who writes

- **beorn's fork** holds both packages. A host list makes the services plugin a kind, and its channel and operations move to the host.
- **Hightea** reads `x-hh-services://` and `x-hh-deploys://` today, and would read the host's channels instead.
- **beorn's machines** keep their files with `x-hh-*` keys, through the process-compose kind's `extensionPrefix` option.
- **ahpw** has a generic list view. Whether it can grey out a field from a kind's capabilities is not checked.
- **`ahpio/ahpd` has no open PR**, at `1a5486bab`. No remote branch name points at lists, kinds, the vault or `service.ts`.

## The change

The review's INTENT holds for every plugin. Where a plugin sketch differs, INTENT wins, and *Where the sketches differ from INTENT* lists each case.

### Three concepts, three owners

| Concept | Owner | Never does |
| --- | --- | --- |
| Provisioning: packages, the supervisor, OS users, folders | `@ahpd/computer` for boxes, a later provisioning plugin for a machine | Fetch or start the application |
| Deployment: fetch, build, migrate, switch, check, keep history | `@ahpd/deploy` | Install packages, or supervise a process |
| Services: start, stop, restart, reload, state, health, logs | `@ahpd/services` and its kinds | Fetch or build code, or create users |

- Deploy reaches a service only through its row: its declaration, and its `restart` or `reload` operation.
- A row that names an OS user who does not exist is refused, not created.

### Plugins

| Plugin | What it is | Where it lives |
| --- | --- | --- |
| `@ahpd/services` | The `service` list, the neutral record, grants, change log, alerts, and the `systemd` and `launchd` kinds | `ahpio/ahpd` |
| `@ahpd/services-process-compose` | The `process-compose` kind, from beorn's driver | `ahpio/plugins`, kept by beorn if they want |
| `@ahpd/deploy` | `deploy` on every row with a deploy declaration, as `<kind>/deploy`, `rollback` on a release row, and the `deployments` and `releases` lists | `ahpio/ahpd` |

- No code in `@ahpd/services` names a kind. A test checks that.
- Each kind declares its capabilities: lifecycle verbs, how it edits, its fields, and `argv`, `image` or `shell`.
  They also say health, schedule, logs, secrets, and the supervisor versions it supports.
- A field a kind cannot carry is refused by name, never dropped.
- The lists set `display` and `placement: 'manage'`, so any client draws them.
- Each operation is also a host tool.
  Each event is a trigger type: a deploy that ended, a row that failed, a health check that changed.

### The record

The neutral record is what a client reads and writes, whatever the kind. It is beorn's `ServiceRecord` without `landing` and `child`, in camelCase.

| Field | What it holds |
| --- | --- |
| `name` | Unique on one machine. |
| `exec` | `{ argv }`, or `{ shell }` when a shell is meant. |
| `cwd`, `user` | The folder and the OS user the program runs in. |
| `env` | `{ $secret }` references, or a plain value only for a name in the `plainEnv` option. |
| `restart` | `{ policy, backoffSeconds?, maxRestarts? }`, with `policy` one of `always`, `on_failure`, `no`. |
| `dependsOn` | `[{ name, condition }]`, with `condition` one of `started`, `ready`, `completed`. |
| `health` | `startup`, `readiness` and `liveness`, each an `http` or `exec` check. |
| `schedule` | `{ cron }` or `{ interval }`, with `timezone` and `runOnStart`. A scheduled row is a job. |
| `memory` | `{ alarm, kill }`, only on a kind that can measure. |
| `stop`, `reload` | How the kind's verbs behave: a signal and a timeout, or a reload command. |
| `actions` | The row's own actions, as *Actions* says. |
| `settings` | The program's own settings, as *Settings* says. |
| `owner` | Who an alert names. Paging is `@ahpd/push` or a bot, not this plugin. |
| `source` | `{ kind, id }`: `file`, `program`, `agent` or `ci`. A row with no source is not the plugin's to prune. |
| where it comes from | `owned`, `inherited`, `overridden` or `foreign`. Only what ahpd's file declares is writable. The review gives this no field name. |
| `deploy` | The deploy declaration, kept whole. `@ahpd/deploy` validates it. |
| live: `status`, `pid`, `restarts`, `startedAt`, `health` results | Read from the supervisor, marked `x-ahpd-live`, never written. |

- A write changes only the keys the record maps to. Unknown keys, comments and order stay, and a file the kind cannot edit safely is refused.
- Every write carries `ifVersion`, the sha256 of what the kind read. `"absent"` creates only.
- Drift is a state. A person accepts a change made in the file with `accept`.
- A secret reaches a program by the kind's own way first, such as systemd's `LoadCredential=`, and by `ahpd vault exec` second.
- Writing a `$secret` reference needs `vault:read` on that name, and a row names only references its binding allows.
- A kind with no place for extra keys keeps them beside its file, in `<configDir>/services/<kind>/<name>.json`.

### Lifecycle verbs

| Verb | Meaning |
| --- | --- |
| `start` | Run a stopped row now. Says nothing about boot. |
| `stop` | Stop it and keep it stopped. The restart policy must not bring it back. |
| `restart` | Stop, then start, with the definition already loaded. It never takes an edit. |
| `reload` | Ask the running program to read its config again. |
| `apply` | Make the supervisor take the row's edited definition. |
| `enable`, `disable` | Start, or do not start, at boot. |

- `start` and `stop` are the host's ids. The other verbs are kind operations, offered only when the kind lists them in its capabilities.
- Each kind says what an edit takes: `editTakesEffect` is `apply`, `apply-and-restart` or `recreate`. The plugin runs it after a write, or marks the row `pending apply`.
- Each state offers its verbs: `stopped`, `failed` and `completed` offer start and apply, `running` offers stop, restart, reload and apply, `starting` and `backoff` offer stop.
- A row tunes `stop` and `reload` but never gives its own `start`: that is `exec`.
- The command each kind runs for each verb is in `actions-config-lifecycle.md`, for systemd, launchd, process-compose, docker-compose, kubernetes, pm2 and supervisord.

### Actions

A row may declare actions of its own, such as `migrate`, `backup`, `clear-cache` or `create-admin { email }`.

- An action is `exec: { argv }` or an `http` call to the running program on localhost. It has no `shell` form.
- Input fills whole argv items, after the host checks it against the action's `input` schema. It never reaches a shell.
- An action runs as the row's OS user, with the row's secrets.
- A `long` action is a process at `x-ahpd-processes://`.
- `confirmation` is `KindOperation.confirmation`: a client asks, and an agent's call becomes an `ask:` unless its role allows it outright.
- Declaring an action needs `service:command`. Running one needs `service:action`.
- At first, `@ahpd/services` serves one generic `action` operation with input `{ name, input }`, through `registerOperation`. It works on today's SDK, but every action shares one form and one grant.
- The target is operations per row, `<kind>/action.<name>`, each with its own form, confirmation and grant. That is an SDK change.
- Agents get `service_actions { service }` to list them and `service_action { service, action, input }` to run one.
- A running program that registers its own actions with ahpd is not planned.

### Settings

- A service's own settings, such as `LOG_LEVEL` or `WORKERS`, are on its row, never in ahpd's root config.
- `settings` has a `schema`, its `values`, `deliver` as `env` or a file, and `onChange` as `reload`, `restart` or `none`.
- Changing a value needs `service:configure`. Changing the `schema` or a `deliver.file` needs `service:command`.
- A field with `format: secret` is stored as a `$secret` reference.
- A kind's own settings, such as how to reach its supervisor, are its plugin's options.
- The review gives a kind with several targets a page each with `registerProviderConfiguration`. That page holds root config keys for one provider, so this does not fit as written.

### Grants

| Grant | Lets the holder | Runs code |
| --- | --- | --- |
| `service:watch` | see rows, state and health | no |
| `service:logs` | read output. The sketch bounds a read at 1000 lines | no |
| `service:control` | start, stop, restart, reload | no |
| `service:configure` | change restart, schedule, replicas, `dependsOn`, `http` checks, memory, `stop`, a signal `reload`, setting values | no |
| `service:secrets` | add or remove `$secret` references | reads those secrets |
| `service:command` | change `exec`, `cwd`, `user`, an `exec` check or reload, actions, a settings schema, the deploy declaration | yes, as the row's OS user |
| `service:action` | run a row's declared actions | runs only declared commands |
| `service:deploy` | deploy a declared version | runs only declared commands |
| `service:rollback` | make an earlier release current | no new code |

- The review gives no grant for `apply`. The sketch puts `accept` under `service:edit`, which INTENT splits, and INTENT does not name `accept`.
- Each grant fits today as an operation's `grant` and a `registerGrants` entry on the subject `service`.
- `service:command` is also gated by `remoteCommands`, an option read only from the file on the machine. It is off by default.
- With `remoteCommands` off, a person writes a new command in the file on the machine, then runs `accept`.
- A row's `user` is never root or ahpd's own user, unless the machine's file names that user.
- A grant can narrow to rows, such as `service:control` on `web*`. A grant has no pattern over rows today, so this is a host change.

### Lifecycle of the rows

- A supervised row keeps running when ahpd stops, restarts or crashes.
- A new kind class, `supervised`, reads its live state from the supervisor at each subscribe and on its events. Its close only stops watching.
- At start ahpd reads the supervisor, rebuilds live state and raises drift. It starts nothing.
- When the supervisor is down, each row says `supervisor unreachable`, and every write is refused.
- At start each kind reads the supervisor's version. Outside `supports`, its rows are watch only.

### Alerts and change log

- `services-drift:<name>`: the file changed outside ahpd, or the supervisor runs a set the file does not declare.
- `services-gave-up:<name>`: the supervisor stopped restarting a row.
- `services-memory:<name>`: a row passed its alarm or was killed.
- They are checked at start, after each operation, and every `checkEvery`.
- The change log is JSONL, mode 0600: who changed which row, and the diff with `env` values and references named, never values.

### The systemd and launchd kinds

- **systemd**: one user unit per row in `systemd.unitDir`, named `<prefix><name>.service`, with `ahpd-` as the prefix. A unit without the prefix is never touched.
- Boot is a field, `boot: true`, not a side effect of start. A user unit runs with nobody logged in only with `loginctl enable-linger`.
- systemd waits for start, not for health, so `dependsOn` with `ready` is refused on it.
- beorn's `systemd.ts` writes, enables and removes units. The kind adds the read side: parse its units, `systemctl --user show`, `journalctl`.
- **launchd**: one agent per row in `launchd.agentDir`, labelled `<labelPrefix><name>`, in `gui/$UID`. `KeepAlive` carries `restart`, and `StartCalendarInterval` carries a `cron` with no ranges or steps.

### The process-compose kind

- It reads every `-f` file and writes only the last one, the machine's own. A row from an earlier file is `inherited`, and says which file to edit.
- An edit splices the entry's lines. A layout the splice cannot handle is refused as `UNSUPPORTED_LAYOUT`.
- After a write it asks process-compose to reload over the socket, and checks the entry reads back as the record. A failed reload is `RELOAD_FAILED`.
- An `env` with a `$secret` is written as an `ahpd vault exec` command, and read back as `exec` and `env`. A wrapper in any other form makes the row read only.
- Extra fields ride on `x-ahpd-*` keys: `x-ahpd-deploy`, `x-ahpd-source`, `x-ahpd-memory`, `x-ahpd-owner`. A deploy with no process is a top-level `x-ahpd-deploys:` entry.
- At start it checks each key it uses with `process-compose --dry-run`. A refusal makes the kind watch only.
- It adds `dependsOn` on `ready` and `completed`, and catches up a missed cron run once.
  It also reads replicas as rows `<name>-0` and on, polls memory, and raises a gave-up alert.
- A kernel memory cap with `ahpd cgroup exec` waits for that host command.
- It works whether process-compose starts ahpd or runs beside it, and it starts neither.
- beorn's `compose.ts` is 2000 lines in one file. A port splits read, write, memory and schedules.

### Deploy

- `deploy` takes `{ version }` on a row and nothing that chooses a command. It is a long operation, and its journal is the process's lines.
- Its steps are resolve, fetch, build, `beforeSwitch`, switch, restart, check and prune. Restart is the row's own operation, so no watcher on the `current` link is needed.
- Each step runs in its own process group with only `passEnv` and its own `$secret` references, and a timeout that stops the whole group.
- A failed check switches back only when the row declares `migrations: expand-only` and has a check.
- A second deploy of the same row is refused with the running deploy's id. There is no queue.
- An unfinished deploy found at start is reported as `outcome unknown at <step>`, never resumed.
- A step's output stays on the machine, with `env` values removed. It is not in the operation's answer.

| Strategy | Fetch | Needs on the machine |
| --- | --- | --- |
| `git` | a worktree of `repo` at the sha, from one object store per repo | git, the toolchain, disk |
| `artifact` | download `source` with `{version}` filled in, check `checksum`, unpack with beorn's `untar.ts` | the runtime only |
| `image` | `docker pull`, then `exec` names the image's digest | Docker. Later. |

- Each row's folder is `<stateDir>/deploy/<name>/` with `objects/`, `releases/<sha>/`, `current`, `deploy.log` and `deploy.lock`.
- `deployments` is a list with one row per run: service, machine, strategy, and version asked and resolved.
  A run's row also has from, to, who asked, each step, the outcome and `rollbackOf`.
- `releases` is a list with one row per release, with `current`, `previous` and `pinned`. A pruned release keeps its row with `pruned: true`.
- An outcome is `switched, checked`, `switched, unchecked`, `switched back`, `failed at <step>` or `outcome unknown at <step>`.
- A service row carries `deployed` and `deploying` as live fields.
- `rollback` is an operation on a release row: "make this one current". It restarts and checks like a deploy, and is itself a deployment row with `rollbackOf`.
- A `kubernetes` kind with `nativeRollout` fills the same rows from the rollout's own history.
- Options: `stateDir`, `strategies`, `keep` (3), `timeouts` for build, `beforeSwitch` and check, `passEnv`, `git.allowedRepos`, and `artifact.allowedSources`, which never allows `http:` or `file:`.

### Options of `@ahpd/services`

| Option | Default | What it sets |
| --- | --- | --- |
| `machine` | the host name | How messages name the machine. |
| `kinds` | those the OS has | `[]` turns the systemd and launchd kinds off, and the list stays. |
| `plainEnv` | `[]` | Names whose `env` value may be plain. |
| `remoteCommands` | `false` | Whether a client may write what `service:command` covers. Read only from the file. |
| `changeLog` | `<configDir>/services/changes.jsonl` | Where the change log is. |
| `checkEvery` | `5m` | The drift and health check. |
| `systemd.unitDir`, `systemd.prefix` | `$XDG_CONFIG_HOME/systemd/user`, `ahpd-` | Where units go, and how they are named. |
| `launchd.agentDir`, `launchd.labelPrefix`, `launchd.logDir` | `~/Library/LaunchAgents`, `dev.ahpd.svc.`, `<configDir>/services/logs` | Where agents go, how they are named, where output goes. |

The process-compose kind adds `files`, `socket`, `tokenFile`, `binary`, `extensionPrefix`, `memory.everyMs`, `memory.cgroup` and `schedules.catchUp`.

### Where the sketches differ from INTENT

INTENT wins in each case.

| Sketch | Says | INTENT says |
| --- | --- | --- |
| `ahpd-services.md` | `command` is one shell line | `exec` is `argv` by default, and `shell` is its own field under `service:command` |
| `ahpd-services.md` | `dependsOn` condition `healthy` | `ready`, from the readiness check |
| `ahpd-services.md` | one `health` check | `startup`, `readiness` and `liveness` |
| `ahpd-services.md` | one `service:edit` grant for fields that run nothing | `service:configure` and `service:secrets`, apart |
| `ahpd-services.md`, the systemd unit | `ahpd vault exec ... -- 'node dist/server.js'`, one shell word | the program after `--` as separate arguments |
| `ahpd-deploy.md` | `rollback` on the service row under `service:deploy`, to the last way back | `rollback` on a release row under `service:rollback`, to any release on disk |
| `ahpd-deploy.md` | the journal is the history | `deployments` and `releases` are lists, and history outlives the folders |

### Host changes under the plugins

Each is its own change, and each comes before the plugin that needs it.

| Change | Brief |
| --- | --- |
| The `supervised` kind class | [a-supervised-kind-outlives-the-host.md](a-supervised-kind-outlives-the-host.md) |
| `ahpd vault exec` | [the-vault-starts-a-program-with-its-secrets.md](the-vault-starts-a-program-with-its-secrets.md) |
| The caller in `invoke` | [a-list-operation-hands-its-kind-the-caller.md](a-list-operation-hands-its-kind-the-caller.md) |
| A relayed person the host can verify. Softov set it as a requisite on 2026-12-23. | [a-plugin-relays-the-person-it-acts-for.md](a-plugin-relays-the-person-it-acts-for.md) |
| An option no client can write, for `remoteCommands` | [a-plugin-option-is-read-only-from-the-file.md](a-plugin-option-is-read-only-from-the-file.md) |
| Operations per row, for actions | [a-row-has-operations-of-its-own.md](a-row-has-operations-of-its-own.md) |
| Grants narrowed to rows | [a-grant-narrows-to-rows.md](a-grant-narrows-to-rows.md) |
| `ahpd cgroup exec`, a kernel memory cap | Later, no brief yet |

### Left out

- beorn's landing watch, seats, paging, `TRIBE_SOCKET`, hab identity, `RETIRED` stubs and `hightea service add`.
- `ahpd-host-install`. Pinned, checksummed downloads with an exact uninstall are worth a separate brief for ahpd's own installer.
- The `x-hh-deploys://` channel and the `ahpd deploy` verb. A verb could return as `ahpd service deploy <name> <version>`, calling the operation.
- A fleet view across machines. Each host keeps its own machine.
- Replacing kubernetes or Nomad. A kubernetes kind is a window onto a cluster.

## Open points

1. **Which comes first.** The `supervised` class blocks every supervised kind, and `ahpd vault exec` blocks secrets with ahpd down. A systemd kind on `runtime` could ship first, with rows that read as stopped after a restart.
2. **`supervised` against the decision.** [a-runtime-kind-starts-only-when-asked](../decisions/a-runtime-kind-starts-only-when-asked.md) stops every row at close. A supervised class is a second class beside it, or a runtime kind that reports a row it did not start.
3. **Operations per row.** An SDK change other lists could use too, such as a todo row with its own buttons. Its ids must not shadow `start` or `remove`.
4. **`apply` after every write, or on request.** A batch of edits applied together needs a pending state per row.
5. **Restart or watch after a switch.** Restart through the kind is simpler.
   beorn's landing watch also sees a row started by hand, or edited to point at another link.
6. **Grants narrowed to rows.** The nine `service:*` grants fit as operation grants. A grant over some rows only needs a host change, or is dropped.
7. **A file-only option.** Open in [a-plugin-option-is-read-only-from-the-file.md](a-plugin-option-is-read-only-from-the-file.md).
8. **The caller of a list operation.** Open in [a-plugin-relays-the-person-it-acts-for.md](a-plugin-relays-the-person-it-acts-for.md).
9. **The deploy declaration's grant.** Softov chose on 2026-11-25 that it is written under its own grant, which no default role holds, in [a-list-and-its-kinds.md](a-list-and-its-kinds.md). The review puts it under `service:command`. The two disagree.
10. **Deploying ahpd itself.** `ahpd update` exists. Whether ahpd is a row of its own list is open.
11. **One machine or many.** A list across machines needs the hub to read a joined node's lists, which `ahpd join` does not give.
12. **kubernetes rows** are Deployments only at first. StatefulSets, CronJobs and Jobs come after.
13. **The grants of `apply` and `accept`.** The review names none for `apply`, and only the sketch's `service:edit` for `accept`.
14. **Who ports it.** beorn offered their plugins through `ahpio/plugins`. They can port to lists and kinds, or ahpd writes the plugins from their code.
