---
title: A bot runs in a machine
domain: bots
status: built
priority: high
created: 2026-10-13
revalidated: 2026-12-04
requires:
  - plans/plugin/37-a-bot-is-a-record-with-a-session/plan.md
  - plans/plugin/52-p8-agents-md-is-the-bots-one-copy/plan.md
changes:
  - specs/bots.md
creates: []
refs:
  - "[code://packages/bot/src/record.ts#L86-L87](../../../../packages/bot/src/record.ts#L86-L87) - `computer`, kept on the record and never checked"
  - "[code://packages/bot/src/provider.ts#L272](../../../../packages/bot/src/provider.ts#L272) - the make schema, where `computer` is any string"
  - "[code://packages/bot/src/provider.ts#L504-L523](../../../../packages/bot/src/provider.ts#L504-L523) - `workspaceFor`, which skips the folder check for a bot on a computer"
  - "[code://packages/bot/src/provider.ts#L725-L742](../../../../packages/bot/src/provider.ts#L725-L742) - a make writes no folder for a bot on a computer"
  - "[code://packages/bot/src/provider.ts#L761-L782](../../../../packages/bot/src/provider.ts#L761-L782) - `delete`, which leaves the bot's machine"
  - "[code://packages/bot/src/chat.ts#L1421-L1434](../../../../packages/bot/src/chat.ts#L1421-L1434) - `placeSession`, which puts a talk in the bot's folder on the bot's computer"
  - "[code://packages/bot/src/wake.ts#L499-L507](../../../../packages/bot/src/wake.ts#L499-L507) - a Back start makes no folder for a bot on a computer, because the folder is the machine's"
  - "[code://packages/bot/src/folder.ts#L210-L230](../../../../packages/bot/src/folder.ts#L210-L230) - `withAgents` and `fromAgents`, which answer the record's parts for a bot on a computer"
  - "[code://packages/bot/src/store.ts#L254-L256](../../../../packages/bot/src/store.ts#L254-L256) - `older`, which keeps the parts of a bot on a computer in its record"
  - "[code://packages/bot/src/agentswatch.ts#L56-L59](../../../../packages/bot/src/agentswatch.ts#L56-L59) - no watch on the `AGENTS.md` of a bot on a computer"
  - "[code://packages/sdk/src/types/computers.ts#L171-L239](../../../../packages/sdk/src/types/computers.ts#L171-L239) - `MachineSource`, what the host hands a port that makes a machine"
  - "[code://packages/sdk/src/types/computers.ts#L303-L598](../../../../packages/sdk/src/types/computers.ts#L303-L598) - `ComputerPort`, where the new optional members go"
  - "[code://packages/sdk/src/types/agent.ts#L279-L288](../../../../packages/sdk/src/types/agent.ts#L279-L288) - `SessionPlace`, what `placeSession` answers"
  - "[code://packages/sdk/src/types/plugin.ts#L1159](../../../../packages/sdk/src/types/plugin.ts#L1159) - `machineNeeds`, the host reader the new readers copy"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1781-L1784](../../../../packages/sdk/src/plugins/plugins.ts#L1781-L1784) - `machineNeeds` served from a live reader of the host"
  - "[code://packages/server/src/plugins.ts#L2534](../../../../packages/server/src/plugins.ts#L2534) - the daemon hands a plugin the folded `usage` port the same way"
  - "[code://packages/sdk/src/machines/computers.ts#L43-L85](../../../../packages/sdk/src/machines/computers.ts#L43-L85) - `computerSource`, `computerId` and `openComputer`, the shared readers of a `computer` value"
  - "[code://packages/sdk/src/host/machines.ts#L555-L603](../../../../packages/sdk/src/host/machines.ts#L555-L603) - `placedIn`, which makes a machine from a source and marks it to go with its session"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1584-L1597](../../../../packages/sdk/src/host/sessionmethods.ts#L1584-L1597) - a talk that names a source asks `computer:write` of the person who opens it"
  - "[code://packages/computer/src/plugin.ts#L1559-L1606](../../../../packages/computer/src/plugin.ts#L1559-L1606) - `arm` and `watch`, the delay that removes a disposable machine after its session"
  - "[code://packages/computer/src/plugin.ts#L2143](../../../../packages/computer/src/plugin.ts#L2143) - the plugin registers its `computers` port"
  - "[code://packages/computer/src/plugin.ts#L2355-L2472](../../../../packages/computer/src/plugin.ts#L2355-L2472) - a machine made from `disposable:<profile>`"
  - "[code://packages/computer/src/plugin.ts#L1365-L1380](../../../../packages/computer/src/plugin.ts#L1365-L1380) - each state volume named at make"
  - "[code://packages/computer/src/runtime.ts#L133-L157](../../../../packages/computer/src/runtime.ts#L133-L157) - `stateVolumeOf`, the state volume name by profile, owner and provider"
  - "[code://packages/computer/src/runtime.ts#L1140-L1190](../../../../packages/computer/src/runtime.ts#L1140-L1190) - the labels a machine keeps, which a new `ahpd.keeper` joins"
  - "[code://packages/computer/src/manifest.ts#L159](../../../../packages/computer/src/manifest.ts#L159) - `sessionFolder`, which mounts the working folder at the same path"
  - "[code://.project/plans/plugin/52-p8-agents-md-is-the-bots-one-copy/task-03-an-edit-to-a-computer-bot-waits.md](../../../../.project/plans/plugin/52-p8-agents-md-is-the-bots-one-copy/task-03-an-edit-to-a-computer-bot-waits.md) - the dropped task that task 04 of this plan replaces"
  - "git://d9d4f950^ - the deleted decisions `a-bot-owns-one-folder`, `a-bot-from-a-profile-gets-its-own-machine-and-a-named-machine-is-shared` and `a-bot-keeps-its-own-agent-state`"
  - "[code://.project/plans/plugin/47-a-bot-runs-in-a-machine/plan.md](../../../../.project/plans/plugin/47-a-bot-runs-in-a-machine/plan.md) - the draft this plan replaces"
---

## Goal

A bot that names a machine runs there for its whole life.
The host checks the machine when the bot is made, and refuses a value it cannot use with a sentence.
A bot from a profile gets a machine of its own that stays while the bot stays.
Bots that name one `computer://` machine share it, and each works in its own folder there.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The refs were checked again against main `078619c9f` on 2026-12-04.

### What moved since 2026-10-28

- `sessionFor` is gone from `wake.ts`. A talk is now placed by `placeSession` in `chat.ts`, which answers the bot's folder and its `computer`.
- The host asks `computer:write` of the person who opens a talk on a source, and only for a source. Nothing asks it of the person who makes the bot.
- The disposal timer is `arm` and `watch` in the computer plugin.
- The host marks each machine made from `disposable:` to go with its session, in `placedIn`.
- The computer plugin's host tools from #670 are off unless the operator sets `tools`, and they are tools for a model. A plugin cannot call them.
- A plugin reaches no port of another plugin. Its `host.connect()` is a client with only the grants of its entry, and `@ahpd/computer` is outside the bot plugin's declared imports.

### Searches performed

- `git grep -n "computer" -- packages/bot/src` - the bot keeps `computer` and passes it on. It checks nothing, and it makes no folder on this host for a bot on a computer.
- `git grep -n "computer:write" -- packages/sdk/src` - the grant is asked for a session that names a source, and for an automation run.
- `git grep -n "disposableDelay\|const arm\|const watch" -- packages/computer/src` - one timer removes a disposable machine after its last session.
- `git grep -n "ahpd-state" -- packages/computer/src` - the state volume is named by profile, owner and provider.
- `git grep -n "machineNeeds\|usage: () =>" -- packages/sdk/src packages/server/src` - the host serves a plugin a live reader of what other plugins registered.

### Runtime path

```
resourceWrite bot://<slug> -> botProvider.write -> host.placeMachine -> ComputerPort.place -> record -> placeSession -> placedIn with the keeper -> ComputerPort.create finds or makes the kept machine -> Back start syncs AGENTS.md -> agent runs in the bot's folder
```

### Gaps

- A bot's `computer` is not checked, so a bad value fails only when the session starts.
- A disposable machine goes after `disposableDelay`, and the bot's transcript goes with it.
- A bot's state volume is its owner's, so two bots of one person share one sign-in.
- A shared machine has no rule that it holds the bots' folders.
- Deleting a bot leaves its machine.
- The host has no way to read or write a file in a machine for a plugin.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A bot owns one folder, and every session the host starts for it runs there | [specs/bots.md](../../../specs/bots.md), "A bot owns one folder" | 01 |
| A bot from a profile gets its own machine, and a named machine is shared | Softov, 2026-10-13, "Profile: own; machine: shared" | 02 |
| A bot keeps its own agent state, and its owner pays for the machine | Softov, 2026-10-13, "The bot's own" | 03 |
| `computer` is `disposable:<profile>` or `computer://<id>`, checked at make for shape, for existence, and for `computer:write` for every owner kind | Softov, 2026-10-13, "Either, checked at make" | 01 |
| The place of the bot's folder depends on the kind of machine | Softov, 2026-10-28, "it will depends on the kind of machine right? Docker can be mounted. while vm/microvm on the future need another approach." | 01, 04 |
| On a machine that can mount a folder, such as Docker, the bot's folder on this host is mounted at the same path | Softov, 2026-10-13, "Mounted, same path", and Softov, 2026-10-28 | 01 |
| On a machine that cannot mount a folder, such as a VM, the bot's folder is on the machine, and the host reads and writes `AGENTS.md` through the machine | Softov, 2026-10-28 | 04 |
| A shared `computer://` machine that does not mount the bots' root is used as a VM is: each bot's folder is on the machine, and the bot is not refused | Softov, 2026-10-28, "treating it like a VM instead" per now | 01, 04 |
| An edit to a bot whose folder is on a machine waits while the machine is offline, and the next back session start writes it | Softov, 2026-10-17, "Its possible to make like a pending sync? For when offline?" | 04 |
| A local Docker profile with no `sessionFolder` is used as a VM is: the bot's folder is on the machine | Softov, 2026-10-28, "we can use it as a vm now... when validating we can maybe change" | 01, 04 |
| A bot's machine stays as long as the bot, and goes with it | A bot from a profile gets its own machine | 02 |
| The state volume of a bot is named for `bot:<slug>` | A bot keeps its own agent state | 03 |
| The bot plugin asks about a machine through host readers over optional `ComputerPort` members, with no new grant | Softov, 2026-12-04, "Host readers over the port" | 01, 02, 04 |
| Every new member of `ComputerPort`, `SessionPlace`, `MachineSource` and `PluginHost` is optional, and a port without `place` refuses a bot that names a machine with a sentence | The reviewer's condition on Softov's "Host readers over the port", 2026-12-04 | 01 |
| The bot plugin learns only about its own value: no reader lists machines | The reviewer's condition on Softov's "Host readers over the port", 2026-12-04 | 01, 04 |
| The host's file read and write in a machine checks that the machine is the bot's own, written once in the sdk | The reviewer's condition on Softov's "Host readers over the port", 2026-12-04 | 04 |
| The maker is asked `computer:write` for both kinds of value, at a make and at an edit that names another computer | `(defaulted: "a bot that names a machine" covers both kinds)` | 01 |
| A bot's machine is labelled `ahpd.keeper=bot:<slug>` and carries no disposable label, so no delay removes it | `(defaulted: the delay is read from the disposable label alone)` | 02 |
| A profile whose `stateScope` is `shared` keeps one volume for every owner, a bot among them | `(defaulted: the operator chose shared for that profile)` | 03 |
| An edit that changes the agent of a bot with a `disposable:` value releases the machine kept for it, and the next talk makes one for the new agent; a shared `computer://` machine is never released, and the folder this host mounts and the state volume stay | Softov, 2026-12-04, "Remake the machine on change" | 02 |
| An edit that names another `computer` for a bot whose value was `disposable:` releases its machine too, since `create` reuses the machine kept for the bot whatever its profile | `(defaulted: the reviewer, 2026-12-04, a profile change kept the old profile's machine)` | 02 |

## Proposed architecture

- **Data flow** - A make carries `computer`. The bot plugin checks its shape and the maker's `computer:write`, then asks `host.placeMachine` whether the value is usable and where the bot's folder is. The record keeps that place.
- **State flow** - `placeSession` answers the keeper `bot:<slug>` and the bot's owner. The host hands both to `ComputerPort.create`, which finds or makes the kept machine and names its state volume for the keeper. A delete asks `host.releaseMachine`.
- **File flow** - For a folder inside the machine, the bot plugin reads and writes `AGENTS.md` through `host.readMachineFile` and `host.writeMachineFile`. Both resolve the bot's machine with one sdk function, which refuses a machine kept for another bot.
- **Layer responsibilities** - The sdk has the optional port members, the host readers and the one machine check. The computer plugin has `place`, the kept machine, the keeper label, the state owner, and the file read and write. The bot plugin has the check at make, the record's place, the waiting edit and the delete. The docs are `docs/plugins/BOTS.md` and `docs/plugins/COMPUTER.md`.
- **Source-of-truth files** - [`code://packages/sdk/src/types/computers.ts`](../../../../packages/sdk/src/types/computers.ts), [`code://packages/bot/src/provider.ts`](../../../../packages/bot/src/provider.ts), [`code://packages/computer/src/plugin.ts`](../../../../packages/computer/src/plugin.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - A bot's machine is checked when the bot is made](task-01-a-bots-machine-is-checked-at-make.md) | done | - |
| [02 - A bot's machine lives as long as the bot](task-02-a-bots-machine-lives-as-long-as-the-bot.md) | done | 01 |
| [03 - A bot's state volume is its own](task-03-a-bots-state-volume-is-its-own.md) | done | 02 |
| [04 - An edit to a bot on a machine waits for the machine](task-04-an-edit-to-a-bot-on-a-machine-waits.md) | done | 02 |

## Risks and tradeoffs

- A host can run without the computer plugin. Then the host refuses a bot that names a machine, with a sentence.
- A kept machine costs up-time for as long as the bot exists. The delete answer says that the machine goes too.
- A machine made before the keeper label is not a bot's machine. A bot made before this plan keeps its value, and its next talk makes a kept machine.
- The container/05 p8 plan has no row for a bot with no folder. Ask p8 again after this plan settles.

## Resume state

- **Done so far:** moved from plugin/47 on 2026-10-28, when Softov made the `bots` domain. The plan and its answers were written 2026-10-13. The refs were checked against main `078619c9f` on 2026-12-04, and the task files 01 to 03 were written then. Tasks 01 to 04 were done on 2026-12-04, with the docs, the release notes and the spec. After the review on PR #676, task 02 also releases a bot's own machine when an edit changes its agent.
- **Built:** `implemented.md` was written when Softov accepted the plan as built on 2026-12-11.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **Watch out for:** `placeSession` must keep `workingDirectory` as the bot's folder, also in a machine. The bot plugin never imports `@ahpd/computer`. A bot whose folder is inside a machine keeps its parts in its record, as a bot on a computer does today.

## Final verification checklist

- [ ] `node tools/test-run.mjs packages/bot`, `packages/computer`, `packages/sdk` and `packages/server` pass.
- [ ] `pnpm exec tsc -p tsconfig.json --noEmit` passes.
- [ ] `pnpm boundary` passes.
