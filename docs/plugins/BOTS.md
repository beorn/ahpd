# Bots

A **bot** is a record a person keeps on the host, with a folder of its own, talked to in a chat of its own. `@ahpd/bot` serves it as the `bot:` scheme, so a bot is made, read, listed, edited and deleted through the same `resource*` methods every other resource uses - [RESOURCES.md](../sdk/RESOURCES.md).

A bot is not a backend of its own. It names whichever agent the host already has, by its `preset`, or by its `provider` and `model`, and the session a person talks to it in runs no model at all - [A talk and its Back chat](#a-talk-and-its-back-chat).

## The record

| Field | What it is |
| --- | --- |
| `id` | The slug. Read but never obeyed: it is the URI path, and a body naming another one is refused |
| `name` | What a person called it. The only field a make must carry |
| `labels` | Words a client groups bots by. Two bots may share one |
| `description` | One line about it, for a list of bots |
| `body` | Which body it is drawn with. Any word: the fifteen below are the suggestions |
| `color` | Which colour it is drawn in: one of the eleven below, or a hex colour `#rrggbb` |
| `instructions` | What it was asked to be, in its own words |
| `template` | The template its `AGENTS.md` is made from, by name. Absent is the default template - [The template](#the-template) |
| `provider` | The agent provider a session of it runs on, AHP's `provider`, where a bot chooses one |
| `model` | The model it asks for |
| `preset` | The session preset it starts from. Where one is set it wins over `provider` and `model` |
| `permissionMode` | The permission mode its Backs start in, in its agent's own words, such as `acceptEdits` or `auto` on Claude. Absent is the plugin's option, then the agent's own - [The Back's permission mode](#the-backs-permission-mode) |
| `folderOnly` | `true` for a manager: every chat of its talk writes only in its folder, and runs its commands in a sandbox there. A make copies it from the template it names; `false` or a blank clears it - [A manager bot](#a-manager-bot) |
| `workspace` | The folder it works in, under `root`. Its own, and never moved |
| `computer` | The machine it runs in for its whole life, where it names one: `disposable:<profile>` for a machine of its own, or `computer://<id>` for one it shares - [A bot in a machine](#a-bot-in-a-machine) |
| `machineFolder` | Where its folder is in that machine: `mounted` or `inside`. The host answers it, and a body that carries it back changes nothing |
| `agentsWaiting` | `true` while an edit waits for the bot's machine to be online. The host answers it, and a body that carries it back changes nothing |
| `connectors` | The connectors a session of it may use, by alias: `{ "work": "connectors://ap-resend/account-123" }`. An alias is a lowercase slug, and a value names one connector. Each talk with the bot reads the map live, so an edit reaches a Back chat that is already running, and a call after an alias is taken out fails - [An action offered as a tool](PLUGINS.md#an-action-offered-as-a-tool) |
| `tools` | The opt-in tools its Backs may use: any of `bot_create`, `bot_update`, `group_create` and `post_message`. Absent is none of the first three. `post_message` is offered to every Back, whatever the list says, so every bot can reply. A person's write sets it, and `bot_update` does not take it, so a bot cannot widen its own list - [A bot that changes bots](#a-bot-that-changes-bots) |
| `readsGroups` | Whether its Backs read group chats: `true` where absent. The plugin copies it onto the bot's entry in each group it is in, and the host shuts a group to the bot's private session where it is `false` - [A bot in a group chat](#a-bot-in-a-group-chat) |
| `reaches` | What the bot's private session may reach in the host's session tools, such as `list_sessions`, `get_session_context` and `send_message`, beyond its own sessions: `owner` for its owner's own sessions, and `bot:<slug>` for that bot's sessions, of the same owner. One way: what it reaches does not reach it back. Absent is nothing else. A person's write sets it, and `bot_update` does not take it, so a bot cannot widen what it reaches - [What a bot reaches](#what-a-bot-reaches) |
| `manager` | The bot this one works for, by slug, of the same owner. Its manager, and each manager above it, reaches this bot's sessions; this bot reaches none of theirs. A bot cannot be its own manager or work under a bot that works under it. A person's write sets it, and `bot_update` does not take it - [A bot's manager](#a-bot-s-manager) |
| `wakesManager` | Whether a turn its manager sent wakes the manager when it ends: `true` where absent |
| `mentionDelay` | How many seconds a call in a group chat waits before it wakes the bot, at least 1. Absent is the plugin's option |
| `wakeMessages` | How many of a group chat's last messages a wake gives the bot, a whole number of at least 1. Absent is the plugin's option |
| `owner` | Whose it is: `user:<id>`, `team:<team>`, `project:<team>:<project>` or `root:<host>`. A make may name the maker, or a team or project the maker belongs to; a holder of `*:*` may name any owner, this host's own `root:<host>` among them. A body naming anybody else is refused `-32009`, and an edit may not move it. Any `root:` is this host, whatever name follows it: one a make names is written under the host's name today, and a renamed machine keeps its bots. The manifest gives this host's own owner as a `const` in `owner`, so a client sends it as given |
| `createdAt`, `updatedAt` | The times. Read but never obeyed: what they hold is the host's |

Three of the fields in that table are the `AGENTS.md`'s rather than `bot.md`'s: `name`, `description` and `instructions`. The file is their one copy, a read answers them from it, and a make or an edit writes them there - [The persona](#the-persona). A bot whose folder is inside its machine keeps the three in its record, because its file is not on this host, and so does every bot of a store the host gives no YAML parser, which writes no file. Everything else that is the bot's is in the record file. A read also answers `session`, the reader's own talk with the bot, which belongs to the reader and is not kept in the record. A body that carries `session` back is taken, and the field is not kept: an older record's name for its back session is dropped the same way.

A body that names a key a bot does not have is refused `-32602`, and so is a `body` that is not a word or a `color` that is neither a name below nor `#rrggbb`. So is a `connectors` map that is not an object, an alias that is not a lowercase slug, or a value that is not `connectors://<adapter>/<id>`: those are the two checks the host makes when it reads a session's bindings, and a bot is written once and read on every message. So is a `tools` list that names a tool outside its four; an empty list clears it. So is a `reaches` entry that is not `owner` or `bot:<slug>`, a `readsGroups` that is not `true` or `false`, a `mentionDelay` under 1, and a `wakeMessages` that is not a whole number of at least 1; a blank clears each, and the plugin's option applies again.

## The record file

Each bot has a folder of its own in the daemon's configuration, `<configDir>/bots/<slug>/`. Its record is `bot.md`, the fields as YAML frontmatter between two `---` lines; the host writes nothing below them. A bot whose folder is inside its machine, and every bot of a store with no YAML, also keeps `name` and `description` in that frontmatter and its `instructions` below it, because there is no file of this host's to read them from - [The persona](#the-persona). The folder name is the `id`, and a record whose frontmatter names another one is reported and left out. The bot's rows and logs are in that folder too - [Options](#options) says where.

```md
---
id: motion
labels:
  - review
  - ci
body: robot
color: teal
provider: claude
model: claude-sonnet-5
workspace: /srv/bots/motion
owner: user:soft
createdAt: 2026-10-11T09:00:00.000Z
updatedAt: 2026-10-11T09:00:00.000Z
---
```

A daemon that starts after an upgrade moves what an older one left: `bots/<slug>.md` becomes `bots/<slug>/bot.md`, and the rows and logs in `bot-chats/` and `bot-sessions/` move into the folder of their bot. A file the move cannot place is reported and left where it is. What is left of a deleted bot is removed, except a folder that still holds its `bot.md`: a delete that died between its steps and a file put back after one look the same, so the folder is kept and reported.

A record made before `AGENTS.md` was the one copy of a bot's persona still carries its parts. A load moves them into the file and puts the record back without them, once a read of the file gives them back. A file that already has an Instructions section keeps it, and the record's copy is dropped. A file the load cannot read is left alone: the persona stays in the record, and the load reports it - [The persona](#the-persona).

A `bot.md` a person edits is read while the daemon runs, and the change reaches watchers and the catalogue as any other edit does. Two fields an edit by hand may not change:

| Field | What happens |
| --- | --- |
| `owner` | The bot keeps the owner it had, and the change is reported |
| `workspace` | The bot keeps its folder, and the change is reported |

A file that is not a bot record - a field of the wrong type, or a colour that is neither one of the eleven nor `#rrggbb` - is reported in the same way, and the bot reads as it did before the edit.

## The persona

A bot's persona - its `name`, `description` and `instructions` - is its `AGENTS.md`, in the bot's work folder. The folder starts at `<root>/<slug>`, which is `~/.bots/<slug>` by default, so the file is `<root>/<slug>/AGENTS.md` - [The folder](#the-folder). The file is the one copy: a read answers those three fields from it, and a make or an edit writes them there. The wire shape does not change, so a client sends and receives them on the record as it always did.

The file has a frontmatter and an `## Instructions` section, and everything else in it is the bot's own writing:

```md
---
name: Motion
description: Reads pull requests and says what would break.
---

## Instructions

You review pull requests. Say what would break, in one paragraph.

## How you work

This file is your rules. You are Motion, a persistent bot assistant on `ahpd`, and this folder is yours. Answer as Motion, not as the model or the program that runs you. The frontmatter and the Instructions section are your owner's. You may change them only when your owner asks.

If the Instructions section does not say what you are for, ask the person who talks to you. Ask what work you do, for whom, and what you must never do. Then write their answers in the Instructions section.
```

| Part | Who edits it |
| --- | --- |
| `name` and `description` in the frontmatter, the keys VS Code's agent definitions carry | The UI, on a make or an edit |
| The text under `## Instructions`, up to the next `##` heading or the end of the file | The UI, on a make or an edit |
| Everything else: other frontmatter keys, other sections, comments | The bot |

With the plugin's `instructionsIn` at `body`, a bot's instructions are the whole body after the frontmatter instead, as VS Code reads an agent file: the body is the UI's, it may hold any line, and a template gives a bot its frontmatter alone, since the body a make writes is the instructions.

The UI changes only the parts in that table. A make or an edit replaces those frontmatter keys and the text of that section, and keeps every other byte of the file: a key a person or the bot put there, another section, a comment. The rest of the file is the bot's, and the bot may rewrite any of it. An edit or a make whose instructions hold a line that starts with `## ` is refused `-32602`, and the refusal names the line: the section would end there, and the rest of the instructions would read as another section.

A part the file does not have reads empty. A bot that removed its Instructions section is a bot with no instructions, and the next edit writes the section again. A read takes the parts from the file each time, so an edit the bot makes to its own file is what the next read answers. A watch and the catalogue hear a change to `bot.md`; a change to `AGENTS.md` alone is answered by the next read of the bot.

`CLAUDE.md` sits beside it with the one line `@AGENTS.md`, because Claude reads that name and not `AGENTS.md`; the import makes the two names one document.

A make fills the bot's template into the file: the `templates` record it names, or the default `AGENTS.md` template at `<configDir>/templates/bots/AGENTS.md`, which the daemon writes at load where it is absent and a person may edit. The filled text is copied into the bot's folder, once; an edit to the template reaches the next bot made and no bot that exists. A make that names its folder takes a file that is there: it writes the bot's parts into it as an edit does, and the rest of what it says stays. A make that names no folder is refused where the folder has files - [The folder](#the-folder).

A folder with no `AGENTS.md` - one whose make failed to write it, or one a person emptied - gets the same text at the first wake of a Back chat. The file is the bot's rules: every harness reads it, and a wake never writes over a file that is there.

A bot whose folder is inside its machine keeps its persona in its record as well - [A bot in a machine](#a-bot-in-a-machine).

## A bot in a machine

A bot that names a `computer` runs in that machine for its whole life: every talk with it, and every Back chat of a talk, runs there. The value is one of two:

| Value | What the bot runs in |
| --- | --- |
| `disposable:<profile>` | A machine of its own, made from that disposable profile at its first talk. Every later talk runs in the same machine, no delay after a talk removes it, and it goes when the bot is deleted. The bot's owner pays for the time it is up |
| `computer://<id>` | A machine that is already there, which other bots may name too. Each bot works in its own folder there, and deleting a bot leaves the machine |

The value is checked when the bot is made, and again by an edit that names another one:

- Any other shape is refused `-32602`.
- The person who writes it needs `computer:write`, whatever owner the bot is made for. Without it the write is refused `-32009`, with a sentence that names the grant. A root connection, and a host with no users directory, are asked for nothing.
- The host asks the computer plugin about the one value. A profile this host has not, a profile that is not disposable, a machine that is not there and a machine kept for another bot are each refused `-32602` with the plugin's sentence. A host with no computer plugin, or one whose plugin cannot answer, refuses every bot that names a machine.

The answer also says where the bot's folder is, kept on the record as `machineFolder`:

| `machineFolder` | When | Where the folder and its `AGENTS.md` are |
| --- | --- | --- |
| `mounted` | A profile on this host's Docker with `sessionFolder`, or a machine that binds a folder above the bot's at its own path | On this host, mounted in the machine at the same path. The host reads and writes the file as for a bot with no machine |
| `inside` | A VM, a profile with no `sessionFolder`, or a shared machine that mounts nothing of the folder | Only in the machine. The record keeps the persona, and the host reaches the file through the machine |

A bot whose folder is inside its machine has its `AGENTS.md` written there while the machine is online: a make and an edit write the parts into the file, and keep the rest of what it says. While the machine is offline, or before a bot's own machine is first made, the edit waits in the record: a read answers what the person wrote, with `agentsWaiting: true`, and the next start of a Back chat writes it. When nothing waits, each start of a Back reads the file, and the record keeps its parts as the last ones the host read, which a read answers while the machine is offline. The host reads and writes only in the bot's own machine: the one kept for it, or a `computer://` machine no other bot keeps. Anything else is refused `-32009`.

An edit that names another agent for a bot from `disposable:<profile>` - its `preset`, else its `provider` - or another `computer` removes the machine kept for it, because that machine was made from the old profile for the old agent, and the next talk makes one from the new value. A model change keeps the machine, and a shared `computer://` machine is never removed. A folder mounted from this host and the bot's state volume stay. A folder that was inside the machine goes with it, so the edit's `AGENTS.md` waits, with `agentsWaiting: true`, for the next start of a Back. A machine that cannot be removed is a problem line.

A bot's machine names its agent state for the bot, so two bots of one person each keep their own sign-in - [Agent state](COMPUTERS.md#agent-state).

## The slug

A bot's address is `bot://<slug>`, and the slug is the URI path, the record's `id` and the name of its folder - one thing written once. It is lowercase letters, digits and dashes, one to forty of them, starting with a letter; anything else is refused `-32602`, because the slug is a folder name and a URI path at once.

A slug is fixed when the bot is made and an edit cannot move it. A deleted slug is never made again: the host keeps a tombstone, and a make on one is refused `-32010`. A client held that address, and a different bot answering to it would be a lie about what that client has. A record that comes back after its delete is refused too: a load leaves it out and reports the spent name, and keeps its folder rather than removing what may be the person's own copy - [The record file](#the-record-file).

## The folder

A bot works in a folder of its own, `<root>/<slug>` unless the body named one, where `root` is the plugin's option and starts at `~/.bots`. No two bots share a folder and an edit never moves one: two bots in one tree would be two of them working over each other, so a body naming a folder another bot has is refused `-32602`. A folder a body names outside `root` is refused `-32009`, `Permission denied: <folder>`, as the protocol answers a path outside the allowed set. A make that names no folder is refused `-32010` where `<root>/<slug>` already has files, because every host of one user shares the root and the files may be another host's bot. Name the folder in the make to take it. A client tries the next slug. The folder is made when the bot is made, so a bot has one whether or not anybody has talked to it yet.

Its `AGENTS.md` is in that folder, with `CLAUDE.md` beside it - [The persona](#the-persona). A delete removes the daemon's own data for the bot, `<configDir>/bots/<slug>/`, and leaves the work folder and its `AGENTS.md` where they are: what a bot worked on is the person's to keep. A delete also removes the machine kept for the bot, and a machine that cannot be removed is a problem line - [A bot in a machine](#a-bot-in-a-machine).

## Bodies and colours

The suggested bodies are `robot`, `humanoid`, `alien`, `gumbo`, `circle`, `semicircle`, `smash`, `square`, `triangle`, `pentagon`, `hexagon`, `drop`, `bean`, `cloud` and `ghost`. A body is a tag, so any other word is kept too, and a client draws a body it does not know with one of its own. A make with no body gets one of the fifteen at random. The colours are `red`, `orange`, `yellow`, `green`, `teal`, `blue`, `purple`, `pink`, `brown`, `grey` and `black`. A colour may also be a hex colour, `#rrggbb`, which the host keeps in lowercase; `#fff` and `2f6fdf` are refused.

A make that names neither gets a body at random and the first colour.

## A talk and its Back chat

A person talks to a bot in a **talk**: a session of the `bot-chat` provider, which a client makes with `createSession`, naming the bot in its config, as a session of any agent is made:

```json
{ "method": "createSession", "params": { "channel": "ahp-session:/<uuid>", "provider": "bot-chat", "config": { "bot": "motion" } } }
```

A person has one talk with each bot, so the bot keeps what it did for them from one talk to the next. A second create for the same bot and person is refused with `You already have a session with <name>: <uri>.`, and the client opens that session from its session list. With the plugin's `secondSession` at `allow`, a person may open more than one, and the bot answers the one they used last. A session a plugin makes, such as the webhook's, is no person's and is never refused. A read of `bot://<slug>` answers the bot's record, with `session`, the reader's own talk, where they have one; it starts nothing, as VS Code's reads answer content. The talk is kept in the bot's `fronts/` rows, one for each bot and owner. The root counts as one person: every `root:<host>` owner shares one row, whatever machine the configuration runs on, and so does every talk on a host with no users. A session started again, by a restart or by a client opening its row, is never refused. A person who talked to a bot before the rows were kept has their last used talk with it written down the first time it is asked for. A talk counts only while the host keeps its session's record, which names the bot, and can open the session. One nobody said a message in has no log, so after a restart it is no talk. An old log whose session has no record names no bot, so it is no talk either. A read answers none, and a create makes a new one.

The talk runs in the bot's `workspace`, trusted, with none of the settings of the person who runs the daemon, and on the bot's `computer` where it names one, whatever folder the client sent. Its default chat, the **Front**, runs no model, and keeps each turn as one JSON line under `<configDir>/bots/<slug>/logs/`, so a talk is still readable after a daemon restarts. It is titled with the bot's `name`. A turn it begins stays open until the plugin ends it, which is what the work behind the Front answers into.

A message said in the Front wakes its **Back**: a chat of the same session, on the bot's agent, which does the work and replies. Which bot a talk is with is its config's, and whose it is is the host's: the owner of the session, as the host recorded it at the create.

A Front's log is the whole of its state. Nothing about it is kept in memory past the process that made it, so a daemon that starts again lists, opens and replays the talks it has logs for. A turn the log shows begun and never ended, one a daemon went down in, is opened again when the daemon listens, and the bot is woken again, so its reply lands in that turn. The person's message reaches the Back a second time then, and the Back's own transcript shows it what the first time did. Where nothing answers a talk, the turn reads back as an error, as VS Code reads back a turn its record shows started and never ended: `executionInterrupted`, "The agent was interrupted before this request finished."

A talk's session, its Front and its row carry the bot in `_meta['ahpd.bot']`, namespaced as VS Code's host namespaces the keys it puts in `_meta`: `{ id, name, color, labels, body, kind: "direct" }`, the bot as it is now, or as the log's lines last had it for a bot since deleted. Each line of the log carries the same mark, so a listing says which bot a talk nothing runs is with.

### The Back a message wakes

A Front has one Back, found by its id: the chat of the session whose `tool` origin names the Front. The first message starts it on the bot's `preset`, or its `provider` and `model`, titled `@main/<bot>/<person>` and offered `post_message`, `send_message` and the tools the bot's `tools` names, such as [`bot_create` and `bot_update`](#a-bot-that-changes-bots); a bot that names neither runs it on the host's default agent, the root config's `defaultAgent` or the first agent found ([HOST.md](../sdk/HOST.md#root-config)). The Back's origin names the Front and the `subagent` call the Front turn shows, so a client draws it under that call, as a subagent's chat. The person is the talk owner's id, or `root` for the root, and `main` is one fixed word for now. With `policies.check` on, the Back's turns are checked and charged as the talk owner's, not as the plugin's. Every later message continues the same Back, and two messages that arrive together for one Front start one Back. Once the bot's record names another agent or model, the next message starts a new Back on it, which knows nothing of the talk before it; the old one stays a chat of the session, to be read. With the plugin's `agentChange` at `keep`, the old Back goes on. The change waits while the old Back runs a turn or a Front turn waits on it, and a change of the host's default agent alone starts no new Back. Which Back a Front goes to is kept in the bot's `backs/` rows, and a Back from before the rows goes on until the next edit. A Back session an older daemon started stays as it is, and the next message starts a Back chat.

A message that reaches the wake is sent to the Back as a **queued** `chat/pendingMessageSet`, whatever the Back is doing, as VS Code's Agents window sends a message from one session into another: the host takes it up at once when the Back is idle, and after the turn in front of it otherwise. The message is an agent's (`origin: { kind: 'agent' }`), and its `_meta['vscode.chat.delegation']` names the talk's session and the Front. It names no model, agent or attachments, so the Back runs it on its own defaults; the Front keeps those with the person's message. The Front turn is answered by the turn the last message it sent becomes, and a stop of the Front turn takes back the messages still waiting in the Back and cancels its running turn.

Each woken message carries a context block in front of what the person said:

```text
<context>
main chat: <the URI of the Front the person is waiting in>
this chat: <the Back's agent-host-session:// link, which a subagent sends to>
from: <the person's id>
time: <ISO time with the host's offset>
</context>

<what the person said>
```

The block says what changes from message to message; the system prompt does not. The Front shows and keeps only the person's own words. With the plugin's `contextIn` at `meta`, the Back is handed the words as they were said, and the Front they came from only in the message's `_meta['vscode.chat.delegation']`, as [VS Code's host](https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L2615-L2621) delegates a prompt another session's agent wrote: the model reads no person or time then.

### The Back's permission mode

A Back starts in the permission mode its bot's `permissionMode` names, else the one the plugin's `permissionMode` option names. Where neither names one, a Back starts on its agent's own default, which asks: a person in their talk, and the bot's owner in the bot's [private session](#a-bot-s-private-session). A bot whose mode is `auto` runs alone. The value is the agent's own word: Claude and pi offer `default`, `acceptEdits`, `plan`, `auto`, `bypassPermissions` and `dontAsk`, and an ACP agent offers its server's modes.

The plugin reads no list of modes. It passes the mode, and the host checks it against the schema of the Back's agent, as it checks any chat's. A mode the agent does not offer is refused there, and the Back starts on the agent's own mode, with a problem line that names the mode. An agent that knows its modes only once a session runs, such as an ACP agent before its server names them, cannot be checked at the start, and the host hands it the mode as it is.

A mode edit reaches a running Back at its next message, as a `chat/configChanged` the host checks the same way. While the bot names the same mode, the plugin leaves the Back alone, so a mode a person set on the Back stays until the bot's mode changes. A blank `permissionMode` names no mode, and the running Back keeps the one it has. Which mode the plugin last gave each Back is kept in its `backs/` row.

A Back is a chat like any other to its person. The session's chat list shows it with its `tool` origin, the person talks in it directly, and they change its model, permission mode, effort and the rest of its config as they change any chat's. The plugin changes it on its own connection. Each change needs what any change in the talk needs: the talk's owner, or a person the host grants `session:others`.

`auto` lets the agent decide when to ask, and `bypassPermissions` asks nothing. A bot that names either for a talk that other people use takes the same choice for each of them. Under `managedRules: checked`, a tool the operator's [`eligibleForAutoApproval`](../server/CONFIGURE.md) sets `false` still asks in every mode.

### What the Back answers with

The Front turn stays open while the Back works, and it shows the Back as a `subagent` tool call whose content opens the Back. The Back is writable: a turn the person types in it is that chat's own, as a turn VS Code's host starts is the turn of the chat it was started on, and the Front shows no turn for it. The call completes when the Back's turn completes, as VS Code completes a subagent's call with its work, whether or not the Back posted; a Front turn that is stopped or fails leaves it cancelled. Each time the Back calls `post_message`, the text is added to the turn the person is waiting on. The Back may post more than once, and the Front turn ends when the Back's turn ends. A message the person sends meanwhile waits in the Back's queue, and the Front turn then ends with the turn that message becomes. The tool is offered only to a Back, and it posts only to the Front the Back's origin names, so a chat cannot post into another one. It is marked as running without a confirmation, and a deny list a session carries still refuses it.

The Front is a chat, not a request: the Back reaches it at any time, not only while a message of the person's waits. A post that comes while no Front turn waits opens a turn of the bot's own, whose message has the protocol's origin `agent`, and the text lands there. That turn stays open while the Back runs a turn, and ends when that turn ends; a post while the Back runs none, such as one from a subagent working in the background, ends it at once. A subagent of the Back posts with the same tool: its calls run in the Back's process and name the Back. A turn the Back runs on its own, which no message started, such as the one the harness starts when a background task ends, says its last words in a turn of the bot's own as `mainTurnPostMessageAbsent` says, unless that is `notice` or `silence`. A turn a person types in the Back has a sender and stays in the Back.

A subagent messages its Back with the session tool `send_message`, which the Back is offered even where the root setting `sessionTools` is off. The `<context>` block of each message names the Back as `this chat`, an `agent-host-session://` link, for the Back to hand on. A call a subagent makes is refused only for the subagent's own chat, so it may name the Back.

The Back asks a question with its harness's question tool, and the question is shown in the Front; the answer given there goes back to the Back. So does a subagent of the Back: its question is in its worker chat, and the answer goes back there. A question that comes while no Front turn waits opens a turn of the bot's own, which ends once it is answered and the Back runs no turn. An approval is shown as a tool call waiting for a confirmation, and a request the Back withdraws leaves the Front. A harness with no question tool asks in the text it posts. With the plugin's `askIn` at `own`, nothing is copied: the request stays in the Back, and the talk's session lists it in its `inputNeeded`, naming the Back a client answers it in, as [VS Code's host](https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/sessionInputNeeded/sessionInputNeededContribution.ts#L19-L25) aggregates a subagent's requests on its session. The Back is a chat of that session, so the host lists it there; a Back session an older daemon started is listed there by the plugin.

The Back may also end its turn without posting. What the Front turn does then is the plugin's `mainTurnPostMessageAbsent`:

| Value | The Front turn |
| --- | --- |
| `post` | Ends with the final text of the Back's turn as the reply. A turn with no text ends with nothing. The default |
| `notice` | Ends with the notice `<bot name> finished without a reply` |
| `silence` | Ends with nothing |
| `postNotice` | Ends with the final text as the reply. A turn with no text ends with the notice |

A value outside those four is reported and `post` is used.

A message the wake cannot hand to a Back ends the Front turn failed, with `chat/error` and the reason, as VS Code ends a turn whose send failed: a talk whose bot has gone or whose session the host no longer holds, a Back the host would not start, a send the host refused, and a send the host did not answer in ten seconds, which ends the turn with VS Code's words for a message it sent into another session and did not hear back about: `Remote message delivery was not confirmed. It may already be queued; do not retry automatically.` It is not sent again. A Back turn that failed fails the Front turn the same way, typed `sendFailed`. A steer the wake cannot hand on is dropped instead, with the reason in the daemon's log, and the Front turn goes on waiting on the work it already waited on - [CHATS.md](../sdk/CHATS.md).

### The bot's rules

A Back's system prompt says only what no file can: that a person is waiting in the Front for its reply, that `post_message` is what answers them, that a question is asked with the harness's question tool, and that `send_message` starts a turn somewhere else and is not a reply. The bot's own rules are its `AGENTS.md`, which the harness reads: the template the bot names, or the shipped default `<configDir>/templates/bots/AGENTS.md`, filled with the bot's `name`, `description` and `instructions`. The file is written when the bot is made, and the first wake writes it where the folder has none; a wake never writes over a file that is there - [The persona](#the-persona).

## A bot's private session

Each bot has one **private session**: a `bot-chat` session where no person talks, which every wake with no person behind it goes to. The plugin makes it on its own connection at the bot's first wake, and makes it again where the host no longer holds it. One row in the bot's `private/` names it, apart from the `fronts/` rows, and the bot's delete removes it with the rest of the bot's folder. Its Front keeps its log under `logs/` as a talk's does, and its Back is titled `@main/<bot>/private`.

The private session is the plugin's, and acts for the bot's owner: the plugin names the owner under `ahpd.actsFor` when it makes the session - [PLUGINS.md](PLUGINS.md#a-plugin-is-a-client-of-its-own-host). Each turn there is checked as that owner, with the owner's grants, folders, policies and approval rules, never as the host. A session that a Back there starts acts for the same owner. The host asks the owner's own `session:create` and use of `bot-chat` when it makes the session, so the plugin's entry still needs no grants. A bot whose owner the host cannot answer for, a team or a project among them, gets no private session, and its wake is a problem line in the daemon's log.

A Back there starts in the bot's `permissionMode`, else the plugin's, else its agent's default, which asks. A tool that needs approval asks the bot's owner: the private session is in the owner's session list and shows that it needs input, the owner's push devices hear it, and the owner answers it as in any session of their own. The bot waits for the answer, with no timeout. Another person sees the session only with `session:others`. The owner may also talk in the private session's Back directly.

Three wakes reach a bot with no person behind them:

| Wake | Where it goes | Template |
| --- | --- | --- |
| A session a Back started finishes | That Back, in a talk or in the private session | `wake-finished.md` |
| An automation runs on the bot | The private session | `wake-automation.md` |
| A message in a group chat calls the bot | The private session | `wake-mention.md` |
| A turn the bot sent into a worker's private session ends | The private session | `wake-worker.md` |

A session that a Back starts with `create_session` wakes that Back each time the session goes quiet, and once more when it ends. The plugin hears the host's [`child_finished`](PLUGINS.md#events), finds the Back from the chat that started the session, else the Back of the Front, and sends it the filled `wake-finished.md` as a queued message. The Back posts into its Front when there is news. Two sessions that finish together give two wakes.

An automation whose session template names the `bot-chat` agent and a bot, `{ "provider": "bot-chat", "config": { "bot": "motion" } }`, sends each run into that bot's private session and makes no session. The run's message is the filled `wake-automation.md`, and it goes into the private session's Front as a run with a `chat` target goes. The automation's owner has to be the bot's owner, whom the session acts for, and a run of anybody else's automation is refused as a `chat` target into their session is.

The private session also speaks for the bot in a group chat: the plugin names `bot:<slug>` under `ahpd.participant` when it makes the session, beside `ahpd.actsFor` - [PLUGINS.md](PLUGINS.md#a-plugin-is-a-client-of-its-own-host).

## What a bot reaches

A bot's private session acts for its owner, and so do the sessions it starts. The host's session tools open a session by its owner, so without more, one owner's bots would open each other's sessions and the owner's own. They do not: the private session, and each session it starts, opens only its own sessions and what its `reaches` names.

| Entry | What the bot may open, with every session tool |
| --- | --- |
| `owner` | The owner's own sessions: those the owner owns or is a member of, and nobody else's, whatever else the owner may open |
| `bot:<slug>` | That bot's private session and the sessions it started, where it has the same owner |

It is one way. A bot with `reaches: [owner]` can check its owner's agents from a wake or an automation, and those sessions do not reach it. A bot that names `bot:reviewer` opens the reviewer's sessions, and the reviewer opens none of its own unless it names it back. What the bot then does there is still held to its owner's grants.

A session tool refused a session it named writes one `access deny` line, with `action=session:others`, the `tool`, the `session`, the `seat` the calling session speaks for, and `reason=outside-reaches`. A listing that only leaves sessions out writes none.

The owner's own sessions open every bot's. A talk with a bot acts as the person talking, so the Back in it sees what that person sees. Group chats keep their `reads` rule, as [A bot in a group chat](#a-bot-in-a-group-chat) says.

## A bot's manager

A bot names the bot it works for in `manager`. The bots form a tree: each bot has at most one manager, a manager can have its own, and a write that would make a loop is refused. A manager has the same owner as its workers.

A manager reaches every bot below it, at any depth, with every session tool, as `reaches` does for one bot: its workers' private sessions and the sessions they started. The sessions the manager starts reach the same. A worker reaches none of the bots above it, and workers do not reach each other. A worker's own `reaches` stays its own, and is not passed up.

When a turn the manager sent into a worker's private session ends, the manager's private session gets the filled `wake-worker.md`, which names the worker, its session and how the turn ended. The manager reads what the worker did with `get_session_context`. A worker with `wakesManager: false` wakes nobody. A turn another bot sent wakes no manager.

When a manager is removed, each of its workers moves up: its `manager` becomes the removed bot's own manager, or none at the top. A worker whose `manager` a person clears is unmanaged. Only a person's write sets `manager` and `wakesManager`; `bot_update` takes neither, so a bot cannot put itself above another.

## A bot in a group chat

A group chat is the host's own: a session of the `group` agent, with no model, that people make and chat in from any client - [SESSIONS.md](../sdk/SESSIONS.md#group-chats). Its owner adds a bot as a participant, `{ "id": "bot:<slug>" }`, beside the people. A bot gets no access to the group by being in it: the host lets in only the people. A bot the group's owner may not read is woken by nothing in the group and posts nothing into it, though the list names it.

Each bot participant speaks as its entry's `speaks` says, and on `mention` where it says none:

| `speaks` | A message calls the bot when |
| --- | --- |
| `mention` | It says `@<slug>`, a code span included. The default |
| `reply` | It replies to a post of the bot's, its message naming that turn under `_meta['ahpd.replyTo']` |
| `mention-or-reply` | Either |
| `always` | Every message calls it |
| `observe` | No message calls it |

A message a bot posted calls no bot, its own self included. A call waits `mentionDelay` seconds, the bot's own or else the plugin's, and a new call in that time starts the wait again, so a burst of messages is one wake. Then the bot's private session gets the filled `wake-mention.md`, with the group, who called last, the time, and the group's last `wakeMessages` messages. The messages are text from people the owner may not trust: each is one line, `<participant> at <time>: <text>`, inside a `<messages>` block that no message can close, and the shipped text tells the bot not to change its files, its rules or other bots because a group message asks it to. A tool that changes bots is still held to the bot's owner, whom the private session acts for.

The Back answers with `post_message` and `chat` set to the group's URI. The post is a turn of the bot's own in the group, with `bot:<slug>` as its participant and the text as its answer. The tool posts only into a group whose participants name the bot and whose owner may read it; any other `chat`, a talk among them, is a sentence for the model, and nothing is posted. With no `chat`, it posts into the Front as before.

A Back in the private session reads only its bot's own groups: a group whose participants name the bot with `reads` on. Every other group is shut to it and to each session it makes, the groups its owner is in among them, whatever the owner may read. The bot's `readsGroups` is copied onto its entry in each group as `reads`: when the bot joins a group, and in every group it is in when an edit changes it. Where it is `false`, the bot reads no group at all, and a wake still carries the group's last messages. To let a bot read a group without speaking in it, the group's owner adds it with `speaks` set to `observe`: no message calls it, and it reads the group as a participant.

`group_create` makes a group chat for the bot's owner, with the bot in it. It is off by default: a Back is offered it only where its bot's `tools` names it.

| Input | What it is |
| --- | --- |
| `title` | What the group is called |
| `people` | The people to add besides the owner, each as `user:<id>` |

A call needs `session:create` of both the bot's owner and the person talking, read as [A bot that changes bots](#a-bot-that-changes-bots) reads them, and writes one `access` line. The plugin makes the group on its own connection, acting for the owner, so the owner is its first participant and changes who is in it.

## The template

A bot may name a `template`, the text its `AGENTS.md` is made from - [The persona](#the-persona). A bot that names none, or names one since removed, gets the default, which is a file: `<configDir>/templates/bots/AGENTS.md`, written at load where it is absent and edited by hand. A bot's `AGENTS.md` is that text with its words filled:

| Word | What it becomes |
| --- | --- |
| `{{name}}` | The bot's `name` |
| `{{description}}` | The bot's `description`, or nothing |
| `{{instructions}}` | The bot's `instructions`, or nothing |

A word that is not in this table is left as it was written.

A named template is a record in the `templates` collection, so the daemon keeps each one as a file: `<configDir>/templates/<name>.md`. Its frontmatter holds `title`, and its body is the text:

```markdown
---
title: Short
---

You are {{name}}. {{instructions}}
```

A bot names it as `template: short`. A make or an edit that names a template that does not exist is refused `-32602`, with a sentence that names it. An edit that does not name `template` passes even when the bot's template was deleted, and the bot keeps the name.

A template whose frontmatter says `folderOnly: true` makes managers - [A manager bot](#a-manager-bot).

### The wake templates

What a Back is told at a wake with no person behind it is a template too, a file a person edits beside the default `AGENTS.md`. The plugin writes each at load where it is absent, and reads it at each wake, so an edit is what the next wake says. A file that cannot be read gives the text ahpd ships. Its frontmatter holds a `title` for the person, and only the body is sent.

| File | Words |
| --- | --- |
| `<configDir>/templates/bots/wake-automation.md` | `{{automation}}`, the automation's URI; `{{event}}`, what woke the run; `{{time}}`; `{{instructions}}`, the run's own message |
| `<configDir>/templates/bots/wake-finished.md` | `{{session}}`, the session that finished; `{{title}}`, its title; `{{status}}`, `idle` or `ended`; `{{time}}` |
| `<configDir>/templates/bots/wake-mention.md` | `{{group}}`, the group's URI; `{{from}}`, the participant who called last; `{{time}}`; `{{count}}`, how many messages follow; `{{messages}}`, the `<messages>` block |
| `<configDir>/templates/bots/wake-worker.md` | `{{worker}}`, the worker's slug; `{{session}}`, its private session; `{{status}}`, how the turn ended: `success`, `error`, `cancelled` or `rejected`; `{{time}}` |

A word that is not in its row is left as it was written. The shipped texts tell the Back that nobody waits for a reply in the private session, and to post into its Front only when there is news.

## A manager bot

A **manager** plans and delegates, and does no direct work outside its own folder. A bot is one when its record says `folderOnly: true`. A template marks the bots made from it:

```markdown
---
title: Manager
folderOnly: true
---

You are {{name}}. You plan the work and hand it to other sessions. {{instructions}}
```

A make that names that template, and says no `folderOnly` of its own, copies `folderOnly: true` onto the record. The copy is made once: a template edited or removed later leaves the bot as it was made. A body's own `folderOnly` wins over the template's, and an edit clears it with `false` or a blank, as any field clears. The bot's owner writes it.

Every chat of a manager's talk is held to the bot's folder: the Front, the Back, any chat made in the talk with `create_session` and `currentSession`, and the bot's private session. The talk keeps the folder with its session, so a restart keeps it too. What holds in each chat:

- **Edits.** A file write or edit whose real path is outside the folder is refused, in every permission mode, `bypassPermissions` included. A path that leaves the folder through `..` or a link is outside it. The agent is told why, `This session writes only in <folder>, and <path> is outside it.`, and the turn goes on. A read goes anywhere, so a manager reads the code it plans for.
- **Commands.** Each command runs in a sandbox whose one writable path is the folder, so `touch ./plan.md` works and `touch ../x` fails.

| Agent | Edits held | Commands sandboxed |
| --- | --- | --- |
| Claude | `Write`, `Edit`, `MultiEdit` and `NotebookEdit`, by a `PreToolUse` hook the CLI runs before its mode | Bash, in the CLI's own sandbox, with the folder writable and no command let out of it |
| pi | `write` and `edit` | Its shell tool's commands, in the host's sandbox |
| cofold | Every tool that names the file it writes, `memory` included | `shell_exec`, in the host's sandbox |
| ACP | `fs/write_text_file`, and a permission an agent asks for an edit | The terminals it asks the host for with `terminal/create`, in the host's sandbox |

The host's own shell tool, where the operator turns it on, starts its shell in the chat's sandbox too. The host refuses a write request outside the folder before anybody is asked, and its log line says `rule=folder`.

An ACP agent that writes a file or runs a command itself, without asking the host, is not reached: nothing outside its own process sees it. A manager's chat on an ACP agent says so in its sandbox state, a warning a client shows on the chat.

The sandbox starts on in every chat of a manager's talk, and the talk's owner may turn it off on a chat with its `sandboxEnabled` setting, as any other setting. A chat turned off runs its commands as they are, and its edits stay held. A Claude agent whose own `sandbox` is `on` offers no such setting, since its sandbox is already on.

The host's sandbox is the computer plugin's runtime - [The sandbox](COMPUTERS.md#the-sandbox). On a host with no sandbox runtime, a manager's talk still runs: its commands run unsandboxed, its edits stay held to the folder, and each chat's sandbox state carries the warning `This host has no sandbox runtime, so this chat's commands run unsandboxed. Its file edits stay in <folder>.`

A manager hands work to another folder with `create_session` and `independent`: that session is not part of the talk, and it keeps its own rules. A host tool's path, such as the `workspaceFolder` of `create_session`, is not held to the folder, since it names where work goes and writes no file.

## Who may do what

| Who | What they may do |
| --- | --- |
| The owner | Read, edit, delete |
| A member of the owning team or project | Read, edit, delete |
| `bot:get` | Read any bot |
| `bot:chat` | Talk to any bot they may read |
| `bot:list` | List every bot |
| `bot:put` | Make a bot in the scheme, edit their own |
| `*:*` | Any of it, on any bot, and make a bot for any owner |
| A root connection | Any of it, on any bot |

A listing shows what a read would allow: a list that showed a bot the reader cannot open would be a list of names they cannot use.

A talk with a bot needs `bot:chat`, apart from reading it, unless the bot is the person's own: a member of the owning team or project reads the bot and needs the grant to talk to it. A person who may read a bot and not talk to it is answered `There is no bot <slug>.` A talk is a session, so it also needs what any session needs: the person's own `session:create`, the use of the `bot-chat` agent, which is the host's, and `chat:create` for its Back - [USERS.md](../sdk/USERS.md#roles).

A bot that names a `computer` needs `computer:write` of the person who makes it, or who names another one in an edit, whatever owner the bot is for. A talk with a bot from `disposable:<profile>` also needs `computer:write` of the person who opens it, as any session that names a source does - [A bot in a machine](#a-bot-in-a-machine).

## A bot that changes bots

A Back makes a bot with `bot_create` and changes one with `bot_update`, so a bot can change its own record, or another bot's, while a person talks to it. Both are off by default: a Back is offered each only where its bot's `tools` names it. A Back keeps the tools it started with, so each call reads the record again, and a tool the bot no longer names is refused at once. They are a second way: a Back still edits its own `AGENTS.md` with its harness's tools, and a person still talks to and uses a Back directly.

| Tool | Inputs |
| --- | --- |
| `bot_create` | `slug` and `name`, required, and `description`, `color`, `body`, `labels`, `instructions`, `template`, `provider`, `model`, `preset`, `computer` |
| `bot_update` | `slug`, the bot to change, or the calling bot where it is absent; the same fields, each optional; `ifMatch`, the `updatedAt` last read |

An edit changes only the fields it names, and `name`, `description` and `instructions` are written to the bot's `AGENTS.md`, as an edit by its owner is. A bot made with `bot_create` belongs to the calling bot's owner, in a folder of its own. Neither tool names an `owner`, a `workspace` or `connectors`.

A call needs two people's grants, and it is written as the bot's owner:

- The bot's owner may make that write: `bot:put`, and for an edit one of the four ways into the bot in [Who may do what](#who-may-do-what). A bot can do no more than its owner.
- The person talking may make it too: the owner of the talk, with `bot:put`, the same way into an edited bot, and `computer:write` for a call that names a `computer`. A person who holds only `bot:chat` changes no bot through somebody's bot.

The host answers both from the users file. The write then runs as `x-ahpd/bots/put` runs a person's, with every check it has, the owner's `computer:write` among them. A refusal is a sentence the Back reads, and a refusal of the write is its own sentence after `Not written:`. A bot owned by a team or a project cannot use the tools: its grants are no one person's, so the host cannot read them, and the call is refused. So is a call in a talk that a plugin owns, such as one a webhook made, or that nobody owns, and a call in a chat that is no talk with a bot. In the bot's private session, the person talking is the bot's owner, whom the session acts for. On a host with no users, every call is the host's own and may change any bot.

Each call writes one line to the host log, `access allow` once the write returned or `access deny` with its `reason`. The line names the bot as `actor=bot:<slug>`, the `owner` it acted for, the `talker`, the `action`, `bot_create` or `bot_update`, and the bot it changed as `resource=bot://<slug>`, so a change by a bot is told apart from one its owner made.

## A watch

| Command | What it hears |
| --- | --- |
| `createResourceWatch bot://` | Every bot the reader may see |
| `createResourceWatch bot://<slug>` | That one bot |

A make is `added`, an edit is `updated` and a delete is `deleted`, one change per `resourceWatch/changed`.

A watcher hears only the bots it may read, by the table above, and a watch on `bot://` also hears every bot when the reader holds `bot:list`. Each reader subscribed to a watch has a watcher of their own, attached at their first subscribe, so a membership changed after that applies once their watcher is attached again.

A watch needs `bot:watch`, or a bot the reader may read: a watch on `bot://` is open to anybody signed in, and a watch on one bot to whoever may read it. A slug that does not exist is refused, as a read of it is.

## The catalogue

A client that subscribes to `x-ahpd-bots://` gets every bot it may read in one snapshot, then an action for each change. It reads the bots without one `resourceRead` per bot, and it hears changes that other clients make.

The snapshot state is `{ records: { id, record }[] }`, the shape of every records channel. `id` is the slug, and `record` is what a read of `bot://<id>` answers this reader: the record with its `AGENTS.md` parts, `state: 'unavailable'` when its agent is gone, and the reader's own `session` when they talk to the bot. Three actions follow it:

| Action | When the client gets it |
| --- | --- |
| `{ type: 'x-ahpd-bots/added', id, record }` | A bot was made that it may read, or a bot it did not have became readable |
| `{ type: 'x-ahpd-bots/changed', id, record }` | A bot it has was edited, and it may still read it, or the reader's talk with it started |
| `{ type: 'x-ahpd-bots/removed', id }` | A bot it has was deleted, or it may no longer read it |

When an edit changes whether a client may read the bot, that client gets `added` or `removed`, never `changed`. When the users file changes, each subscriber gets `added` and `removed` for the bots its memberships gave or took away. Only that subscriber gets them.

Each client gets only the actions about bots it may read, so it sees gaps in `serverSeq` on this channel. A client cannot dispatch an action to the channel.

A reader's `session` is theirs alone: each change is sent once for each person who talks to the bot, and once without a `session` for every other reader. A talk is read at each subscribe and heard when it starts. A talk the host dropped leaves at the next subscribe. Each local bot's workspace folder is watched for `AGENTS.md`, so an edit the bot makes to its own file is sent as `changed` too. A save of the bot writes the file as well, and sends one `changed`, not two.

Hosts up to 0.15.0-rc.3 send `{ bots: BotRecord[] }` and `{ bot }`. A client that reads both shapes works with either host.

The channel's grant is `bot:read`. A reader without it is let in all the same, as VS Code serves each client its own projection of a list: it sees the bots it may read, none at first for a reader who may read none, and an `added` for each that becomes readable to it. `bot:get` reads every bot, so a holder of `bot:read` sees them all.

The channel is in `_meta['ahpd.channels']` on `initialize` and on the root state, as `{ scheme: 'x-ahpd-bots', title: 'Bots', description, grant: 'bot:read' }`. [PLUGINS.md](PLUGINS.md#a-channel-of-your-own) describes a plugin channel.

## Commands

A bot is made, edited and deleted with two commands, as every records list is. They are the only way to change one.

| Command | Params | Grant |
| --- | --- | --- |
| `x-ahpd/bots/put` | `{ id, record, createOnly?, ifMatch? }` | `bot:put` |
| `x-ahpd/bots/remove` | `{ id }` | `bot:delete` |

`record` holds the fields of the bot, as [the example](#an-example) shows. `ifMatch` is the `updatedAt` the client last read. Both answer `{}`. The commands are in `_meta['ahpd.methods']`. `resourceWrite` and `resourceDelete` on `bot://` are refused since 0.16.

## An example

A make from a name alone, which is the whole of what is required:

```json
{ "name": "Motion" }
```

A bot that runs on a provider of its own, with something to be:

```json
{
  "name": "Motion",
  "labels": ["review", "ci"],
  "description": "Reads pull requests and says what would break.",
  "body": "robot",
  "color": "teal",
  "instructions": "You review pull requests. Say what would break, in one paragraph.",
  "provider": "claude",
  "model": "claude-sonnet-5"
}
```

An edit keeps every field its body leaves out. A blank clears a `description`, `instructions`, `template`, `provider`, `model`, `preset`, `permissionMode` or `computer`: `{ "provider": "" }` puts a bot back on the host's default agent.

An edit that asks for a provider, leaving everything else as it was:

```json
{ "provider": "claude", "model": "claude-sonnet-5" }
```

## Options

| Option | Default | What it does |
| --- | --- | --- |
| `root` | `~/.bots` | The folder a bot's workspace is under, as `<root>/<slug>`. A root that is the configuration folder or under it is refused at load, with a problem line, and the default is used |
| `mainTurnPostMessageAbsent` | `post` | What a Front turn does when the Back's turn ends without `post_message`: `post`, `notice`, `silence` or `postNotice` |
| `instructionsIn` | `section` | Where a bot's instructions are in its `AGENTS.md`: `section`, its `## Instructions` section, or `body`, the whole body after the frontmatter, as VS Code reads an agent file - [The persona](#the-persona) |
| `contextIn` | `text` | Where a woken message's context goes: `text`, a block in front of the person's words, or `meta`, the words as said with the Front in the message's delegation `_meta` alone, as VS Code delegates a prompt - [The Back a message wakes](#the-back-a-message-wakes) |
| `askIn` | `main` | Where the Back's question or approval is shown: `main`, copied into the Front turn and answered there, or `own`, left in the Back and listed on the talk's `inputNeeded`, as VS Code lists a subagent's requests on its session - [What the Back answers with](#what-the-back-answers-with) |
| `secondSession` | `refuse` | What a person's second session with the same bot gets: `refuse`, refused naming their talk, or `allow`, opened, and the bot answers the one they used last - [A talk and its Back chat](#a-talk-and-its-back-chat) |
| `agentChange` | `new` | What the next message gets after the bot's agent or model changes: `new`, a Back chat on it, or `keep`, the Back it had - [The Back a message wakes](#the-back-a-message-wakes) |
| `permissionMode` | none | The permission mode a Back starts in where its bot names none, in its agent's own words. A value that is not a word is a problem line, and is left out - [The Back's permission mode](#the-backs-permission-mode) |
| `mentionDelay` | `10` | How many seconds a call in a group chat waits before it wakes the bot, where the bot names none. A value under 1 is a problem line, and the default is used - [A bot in a group chat](#a-bot-in-a-group-chat) |
| `wakeMessages` | `20` | How many of a group chat's last messages a wake gives the bot, where the bot names none. A value that is not a whole number of at least 1 is a problem line, and the default is used |

```json
{ "plugins": [{ "name": "@ahpd/bot", "options": { "root": "/srv/bots" } }] }
```

The plugin's own entry needs no grants. A talk runs in the bot's folder, trusted, because the plugin registers its `root` as its own folder. The plugin reads a talk's state and sends a message to a Back on its own connection, and a talk is a session of the plugin's own agent, so the host asks no grant for it. A private session is made for the bot's owner, so the host asks that owner's grants and not the plugin's.

All the data of one bot is in `<configDir>/bots/<slug>/`: its record is `bot.md` - [The record file](#the-record-file) shows one - its Front rows are in `fronts/`, its private session's row in `private/`, the rows of the Back sessions an older daemon started in `sessions/`, and its talk logs in `logs/`. A delete removes that folder. The tombstones are in `<configDir>/bots-gone/`. Named templates are in `<configDir>/templates/<name>.md`, and the default `AGENTS.md` template is `<configDir>/templates/bots/AGENTS.md`, beside the three wake templates. A bot's `AGENTS.md` is not in the configuration folder: it is in the bot's work folder, which the `root` option places - [The persona](#the-persona). A plugin that takes the record store over keeps the records and the tombstones wherever that store keeps them; the work folder and its `AGENTS.md` stay where they are.

## See also

| | |
| --- | --- |
| [RESOURCES.md](../sdk/RESOURCES.md) | What a scheme is, and the grants each resource method asks for |
| [SESSIONS.md](../sdk/SESSIONS.md) | What a session is and who it is charged to |
| [COMPUTERS.md](COMPUTERS.md) | Making a machine, and running a session inside it |
| [PLUGINS.md](PLUGINS.md) | Writing a plugin, and starting a session as an owner |
