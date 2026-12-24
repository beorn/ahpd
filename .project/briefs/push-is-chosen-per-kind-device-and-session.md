---
title: Push is chosen per kind, per device and per session
created: 2026-12-04
refs:
  - git://f5631559ab8ec4163210ed1fbaaa896a072d9c8e - the commit of this repository the facts were checked at
  - "[code://packages/push/src/plugin.ts#L15-L37](../../packages/push/src/plugin.ts#L15-L37) - what the plugin tells today, and in whose words"
  - "[code://packages/push/src/plugin.ts#L62-L86](../../packages/push/src/plugin.ts#L62-L86) - `COMPLETED_DELAY_MS` and `shownOf`, the status a notice is read from"
  - "[code://packages/push/src/plugin.ts#L117-L141](../../packages/push/src/plugin.ts#L117-L141) - `BODIES`, the three notices' words"
  - "[code://packages/push/src/plugin.ts#L227-L246](../../packages/push/src/plugin.ts#L227-L246) - `session_start` and `session_opened` keep which clients opened a session"
  - "[code://packages/push/src/plugin.ts#L248-L271](../../packages/push/src/plugin.ts#L248-L271) - `audience`, the devices a session's notice goes to"
  - "[code://packages/push/src/plugin.ts#L281-L341](../../packages/push/src/plugin.ts#L281-L341) - `notify`, the words, `data` and the urgency of one notice"
  - "[code://packages/push/src/plugin.ts#L367-L414](../../packages/push/src/plugin.ts#L367-L414) - `moved` and `take`: a root `sessionSummaryChanged` status move is the trigger"
  - "[code://packages/push/src/plugin.ts#L416-L453](../../packages/push/src/plugin.ts#L416-L453) - the plugin's own connection subscribes to the root and lists sessions"
  - "[code://packages/push/src/channel.ts#L6-L47](../../packages/push/src/channel.ts#L6-L47) - `DEVICES_SCHEME`, `x-ahpd-push://`, the caller's own devices as records"
  - "[code://packages/push/src/channel.ts#L59-L103](../../packages/push/src/channel.ts#L59-L103) - `x-ahpd/push/put` and `x-ahpd/push/remove`"
  - "[code://packages/push/src/provider.ts#L55-L127](../../packages/push/src/provider.ts#L55-L127) - the device record: `lang`, `owner`, `client`, `audience` and the transport fields"
  - "[code://packages/push/src/provider.ts#L135-L173](../../packages/push/src/provider.ts#L135-L173) - the described bodies, `additionalProperties: false`"
  - "[code://packages/push/src/provider.ts#L219-L234](../../packages/push/src/provider.ts#L219-L234) - `shownOf`, the record a read answers: all but the token, endpoint and keys"
  - "[code://packages/push/src/provider.ts#L274-L309](../../packages/push/src/provider.ts#L274-L309) - `keptCommon` and `kept`, a record read back from the file"
  - "[code://packages/push/src/provider.ts#L311-L360](../../packages/push/src/provider.ts#L311-L360) - `deviceStore`, `push-devices.json` under the configuration folder"
  - "[code://packages/push/src/provider.ts#L414-L486](../../packages/push/src/provider.ts#L414-L486) - `deviceOf`, which keeps the fields it knows and drops the rest"
  - "[code://packages/push/src/provider.ts#L596-L612](../../packages/push/src/provider.ts#L596-L612) - `write`, which replaces the record whole"
  - "[code://packages/push/README.md#L84](../../packages/push/README.md#L84) - the documented `lang` and `audience`"
  - "[code://packages/push/README.md#L109-L132](../../packages/push/README.md#L109-L132) - the documented words, when a session is told, and which devices"
  - "[code://packages/sdk/src/types/events.ts#L23-L51](../../packages/sdk/src/types/events.ts#L23-L51) - the closed set of plugin events"
  - "[code://packages/sdk/src/types/events.ts#L53-L70](../../packages/sdk/src/types/events.ts#L53-L70) - `session_start`, with no `client` for a session an automation made"
  - "[code://packages/sdk/src/types/events.ts#L178-L202](../../packages/sdk/src/types/events.ts#L178-L202) - `input_needed_set` and its `kind`"
  - "[code://packages/sdk/src/types/events.ts#L298-L305](../../packages/sdk/src/types/events.ts#L298-L305) - `automation_fire`, an automation that started a run"
  - "[code://packages/sdk/src/host/lifecycle.ts#L3371-L3383](../../packages/sdk/src/host/lifecycle.ts#L3371-L3383) - `session_start` is raised where a backend session is made, a resumed one included"
  - "[code://packages/sdk/src/host/catalogue.ts#L854-L863](../../packages/sdk/src/host/catalogue.ts#L854-L863) - `sessionAdded`, a new session announced at its first message"
  - "[code://packages/sdk/src/host/catalogue.ts#L1729-L1760](../../packages/sdk/src/host/catalogue.ts#L1729-L1760) - `announceSurfacedSession`, a listed row announced with the same notification"
  - "[code://packages/sdk/src/host/automations.ts#L471-L504](../../packages/sdk/src/host/automations.ts#L471-L504) - `changed`, where a run's lifecycle move is dispatched"
  - "[code://packages/sdk/src/host/automations.ts#L792-L799](../../packages/sdk/src/host/automations.ts#L792-L799) - `fireRun`, which raises `automation_fire`"
  - "[code://packages/sdk/src/types/automations.ts#L40-L49](../../packages/sdk/src/types/automations.ts#L40-L49) - an automation's `owner`"
  - npm://@microsoft/agent-host-protocol@1.1.0 - `SessionInputRequestKind` and `AutomationRunStatus`
  - https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/sessions/contrib/sessions/browser/sessionsWindowNotifier.ts#L76-L101 - VS Code's notifier, which the plugin follows
  - https://firebase.google.com/docs/cloud-messaging/android/topic-messaging - FCM topics, where a device subscribes and the sender sends to a topic
  - file:///github/ahpapp/src/push.ts - ahpapp's `writeToken` and `usePushDevices`, which send `{ token, platform, lang }` to every host, at 9aa314bfb
  - file:///github/ahpapp/src/push-device.ts - `pushWriteCommand`, `x-ahpd/push/put` where `ahpd.methods` lists it and `resourceWrite` otherwise, at 9aa314bfb
  - file:///github/ahpapp/src/push-device.test.ts - the cases for both roads, at 9aa314bfb
  - file:///github/ahpapp/.project/plans/push/01-a-waiting-session-reaches-the-phone/plan.md - the app half of push, active, at 9aa314bfb
---

# Push is chosen per kind, per device and per session

Softov decided on 2026-12-04 that the phone chooses which events notify it.
The kinds are a question or approval waiting, a session start, a session finish, a failure, an automation start and an automation finish.
The choice is made per device, as one set of switches in ahpapp's Settings, sent with the push token to every host.
A session's menu sets a per-session override on top of it.
ahpd accepts and honours both, and ahpapp keeps working against a host that ignores them.

## What others do

- VS Code's sessions window notifier tells three status moves, needs input, completed and failed, and offers no choice per kind ([sessionsWindowNotifier.ts](https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/sessions/contrib/sessions/browser/sessionsWindowNotifier.ts#L76-L101)).
  The push plugin copies it, words and delay included.
- FCM topics let a device subscribe to named topics, and the sender sends to a topic ([topic messaging](https://firebase.google.com/docs/cloud-messaging/android/topic-messaging)).
  ahpd sends to each device's own token through Expo or Web Push, so the filter is the host's, per device.
- Neither has a per-session override, so its shape is ahpd's own.

## What ahpd has today

**Registration.**
A device registers with `x-ahpd/push/put` `{ id, record, createOnly?, ifMatch? }` and leaves with `x-ahpd/push/remove` `{ id }` ([`code://packages/push/src/channel.ts`](../../packages/push/src/channel.ts#L59-L103)).
`put` needs `push:put`, and `remove` needs `push:delete`.
The record is `push://devices/<install id>`, kept in `push-devices.json` under the daemon's configuration folder ([`code://packages/push/src/provider.ts`](../../packages/push/src/provider.ts#L311-L360)).
An Expo device holds `token` and `platform`, and a Web Push device holds `platform`, `endpoint` and `keys` ([`code://packages/push/src/provider.ts`](../../packages/push/src/provider.ts#L55-L127)).
Both may hold `lang` and `audience`, and the host adds `owner` and `client` from the connection.
A write replaces the record whole ([`code://packages/push/src/provider.ts`](../../packages/push/src/provider.ts#L596-L612)).

**Unknown fields.**
The described bodies say `additionalProperties: false` ([`code://packages/push/src/provider.ts`](../../packages/push/src/provider.ts#L135-L173)).
The write does not check that: `deviceOf` keeps the fields it knows and drops any other ([`code://packages/push/src/provider.ts`](../../packages/push/src/provider.ts#L414-L486)).
So a host of today takes a record with a new field and keeps it without that field.

**Reading back.**
`x-ahpd-push://` lists the caller's own devices as records, each `{ id, record }`, with `added`, `changed` and `removed` after it ([`code://packages/push/src/channel.ts`](../../packages/push/src/channel.ts#L6-L47)).
A record read there, or at `push://devices/<id>`, is the kept one less its token, endpoint and keys ([`code://packages/push/src/provider.ts`](../../packages/push/src/provider.ts#L219-L234)).

**What notifies.**
The plugin is a client of its own host: it subscribes to `ahp-root://` and lists sessions ([`code://packages/push/src/plugin.ts`](../../packages/push/src/plugin.ts#L416-L453)).
A status move in `root/sessionSummaryChanged` is the trigger ([`code://packages/push/src/plugin.ts`](../../packages/push/src/plugin.ts#L367-L414)).
The status is read as VS Code reads it: input needed, then in progress, then error, else completed ([`code://packages/push/src/plugin.ts`](../../packages/push/src/plugin.ts#L62-L86)).

| Move | When it is told | Body | `data.kind` | Web Push urgency |
|---|---|---|---|---|
| into needs input | at once | `Attention needed.` | `needsInput` | `high` |
| into error | at once | `Session failed.` | `idle` | `normal` |
| into completed | after `COMPLETED_DELAY_MS`, 1500 ms, if still completed | `Session completed.` | `idle` | `normal` |

The title is `Session: <title>`, and a body names the workspace when the session has one ([`code://packages/push/src/plugin.ts`](../../packages/push/src/plugin.ts#L117-L141)).
`data` is `{ uri, kind }`, and ahpapp opens `uri` on a tap ([`code://packages/push/src/plugin.ts`](../../packages/push/src/plugin.ts#L281-L341)).
Nothing tells a session start, an automation start or an automation finish today.

**Who is told.**
`session_start` and `session_opened` keep which clients created or opened each session ([`code://packages/push/src/plugin.ts`](../../packages/push/src/plugin.ts#L227-L246)).
A device hears a session its own client created or opened, and a `person` device also hears every session of its person ([`code://packages/push/src/plugin.ts`](../../packages/push/src/plugin.ts#L248-L271)).

**Events a plugin can use.**
The set is closed, and a new event is added only for a moment a plugin acts on without watching a session ([`code://packages/sdk/src/types/events.ts`](../../packages/sdk/src/types/events.ts#L23-L51)).
`input_needed_set` names the request's `kind`: `chatInput` for a question, `toolConfirmation` for an approval, `toolAuthentication` for a sign-in, and `toolClientExecution`, which waits on no person ([`code://packages/sdk/src/types/events.ts`](../../packages/sdk/src/types/events.ts#L178-L202)).
The needs-input status leaves `toolClientExecution` out, so today's needs-input notice is the three that wait on a person ([`code://packages/push/README.md`](../../packages/push/README.md#L121-L123)).
`session_start` is raised where a backend session is made, a resumed one included, and has no `client` for a session an automation made ([`code://packages/sdk/src/host/lifecycle.ts`](../../packages/sdk/src/host/lifecycle.ts#L3371-L3383)).
`root/sessionAdded` announces a new session at its first message ([`code://packages/sdk/src/host/catalogue.ts`](../../packages/sdk/src/host/catalogue.ts#L854-L863)).
It also announces a listed row this host did not have, which is not a start ([`code://packages/sdk/src/host/catalogue.ts`](../../packages/sdk/src/host/catalogue.ts#L1729-L1760)).

**Automation runs.**
`automation_fire` is raised when an automation starts a run, with `automation` and `run` ([`code://packages/sdk/src/types/events.ts`](../../packages/sdk/src/types/events.ts#L298-L305), [`code://packages/sdk/src/host/automations.ts`](../../packages/sdk/src/host/automations.ts#L792-L799)).
A run's end is only an `automationRun/lifecycleChanged` action on the run's channel, dispatched in `changed` ([`code://packages/sdk/src/host/automations.ts`](../../packages/sdk/src/host/automations.ts#L471-L504)).
Its lifecycle ends as `completed`, `failed` or `cancelled` (`AutomationRunStatus`, `npm://@microsoft/agent-host-protocol@1.1.0`).
No plugin event says a run ended.
An automation has an `owner` where somebody made it on a host with people ([`code://packages/sdk/src/types/automations.ts`](../../packages/sdk/src/types/automations.ts#L40-L49)).

**ahpapp.**
`usePushDevices` writes `{ token, platform, lang }` to every connected host that advertises `push`, on each connect and when the token changes (`src/push.ts`).
`pushWriteCommand` sends `x-ahpd/push/put` where the host's `ahpd.methods` lists it, and `resourceWrite` otherwise (`src/push-device.ts`).
Both roads end in the same `write`, so both drop a field the host does not know.
The app's push plan, `push/01` in ahpapp's `.project/plans`, is active, with the build credentials still to do.

## Who writes

- **The main checkout `/github/ahpd`** holds uncommitted `.project` work only. None touches a file this change touches.
- **`origin/main` at `e32fd1423`** is 47 commits past the commit checked here. It changes `packages/sdk/src/host/automations.ts` in `ea4b5d79d` (a plugin session is reserved before it starts).
  That commit does not touch `changed` or `fireRun`. A plan from this brief starts from `origin/main`.
- **Branches.** No branch with commits past `origin/main` touches `packages/push`, `packages/sdk/src/types/events.ts`, `packages/sdk/src/host/automations.ts` or the push idea.
- **The idea** [push reaches devices through connectors](../ideas/push-reaches-devices-through-connectors-and-topics.md) held the topics part of this change. This brief takes that part, and the idea keeps its connector part.
- **ahpapp** (`/github/ahpapp`, `9aa314bfb`): no worktree has edits to `src/push.ts` or `src/push-device.ts`.

## The change

**The kinds.**
Six names, each a string a device and the host share.

| Kind | What it tells | The host's source |
|---|---|---|
| `waiting` | A question, a tool approval or a sign-in waits on a person. | A status move into needs input, as today. |
| `sessionStarted` | A new session started. | A new session's `root/sessionAdded`, not a listed row's. |
| `sessionFinished` | A session finished its work and is idle. | A status move into completed, after the delay, as today. |
| `failed` | A session or an automation run ended in error. | A status move into error, as today, and a run's lifecycle into `failed`. |
| `automationStarted` | An automation started a run. | `automation_fire`. |
| `automationFinished` | An automation's run ended. | A run's lifecycle into `completed` or `cancelled`, from a new plugin event. |

**The device's choice.**
The device record gains `notify`, a list of kind names, on both bodies, in `put` and in `resourceWrite`.
`notify: ["waiting", "failed"]` tells only those two kinds, and `notify: []` tells nothing.
An absent `notify` means `["waiting", "sessionFinished", "failed"]`, which is what every device hears today.
The host keeps the names it knows, in its own order, and drops the rest without refusing the write.
A `put` without `notify` keeps no `notify`, so an old phone keeps today's notices.

**The per-session override.**
A new command, `x-ahpd/push/session`, sets one device's choice for one session.

| Param | Value |
|---|---|
| `id` | The device's install id, as `put` names it. |
| `session` | The session's URI. |
| `notify` | A list of kinds for this session, `[]` to mute it, or `null` to inherit the device's choice. |

It needs `push:put`, and only the device's owner may change it, as `put` checks with `mayChange`.
The host keeps overrides on the device record, as `sessions`, a map from session URI to a list of kinds.
`put` keeps the `sessions` the record held, because the app registers again on every connect.
`remove` drops the device and its overrides, and a removed session drops its entry from every device.
An override applies to `waiting`, `sessionFinished` and `failed` for that session.
It cannot apply to `sessionStarted`, because the session does not exist before it starts.

**Reading back.**
The record on `x-ahpd-push://` and at `push://devices/<id>` shows `notify` and `sessions` as the host keeps them.
The app compares what it sent with what it reads back.
A record with no `notify` after the app sent one comes from a host that ignores kinds.
The app then says that host tells the three default kinds.
A host whose `ahpd.methods` does not list `x-ahpd/push/session` takes no override, and the app's session menu offers none for it.

**Mapping events onto kinds.**
`notify` in the plugin checks the device's kinds and the session's override before it sends.
The plugin raises `sessionStarted` from `root/sessionAdded` only for a session this host made, not for a surfaced row.
A new plugin event, `automation_end` `{ automation, run, status, session? }`, is raised in `changed` when a run's lifecycle reaches an end.
`status` is `completed`, `failed` or `cancelled`, and `session` is the run's primary session where it has one.
An automation's notices go to the devices of the automation's owner, by the `audience` rules a session's notices follow.

**Words and data.**
New notices take new message keys in the plugin's catalogs, beside VS Code's three.
The English words would be `Session started.`, `Automation started.`, `Automation finished.` and `Automation failed.`, with the automation's name in the title.
`data` gains `event`, the kind name, beside today's `uri` and `kind`, so the app can tell the notices apart.
For an automation notice, `uri` is the run's primary session, and `data` adds `automation` and `run`.

**Docs and the app.**
`packages/push/README.md` documents `notify`, `sessions`, the command, the kinds and the new words.
ahpapp adds the Settings switches, sends `notify` with the token, adds the session menu entry, and reads the record back.
That is ahpapp's plan, made after this one.

## Answers

Softov answered the open points on 2026-12-04, or they are defaulted.

| Point | Answer | Source |
| --- | --- | --- |
| An absent `notify` and failed runs | `failed` covers any failure, a failed automation run included, so an old phone hears failed runs. | Softov, 2026-12-04: "Yes, any failure" |
| A session an automation made | Told by the automation's notices only; its session sends no `sessionStarted` or `sessionFinished`. | Softov, 2026-12-04: "No, automation notices only" |
| A run whose primary session failed | One failure notice, for the run. | (defaulted: one event, one notice) |
| A cancelled run | Counts as `automationFinished`. | (defaulted: a person cancelled it, so it is not a failure) |
| `audience: device` and automation notices | Such a device hears no automation notices. | (defaulted: the audience says the device follows its own client's sessions only) |
| A session the device's own client created | `sessionStarted` skips it. | (defaulted: the person just started it on that device) |
| A mute set on one phone | Applies to that device only. | (defaulted: Softov chose per device plus per session) |

