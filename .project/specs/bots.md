---
title: Bots
status: current
covers:
  - packages/bot/src/**
decisions:
  - decisions/a-bot-record-stays-in-config.md
refs:
  - "[code://packages/bot/src/plugin.ts#L47-L82](../../packages/bot/src/plugin.ts#L47-L82) - `apply`, where the store, the preamble, the catalogue and the `bot` provider are wired"
  - "[code://packages/bot/src/record.ts#L172-L175](../../packages/bot/src/record.ts#L172-L175) - `colour`, a name from the list or a six-digit hex"
  - "[code://packages/bot/src/record.ts#L204-L255](../../packages/bot/src/record.ts#L204-L255) - `checkRecord`, the checks on a bot record"
  - "[code://packages/bot/src/provider.ts#L176-L204](../../packages/bot/src/provider.ts#L176-L204) - `manifest`, the schema that names this host as an owner"
  - "[code://packages/bot/src/provider.ts#L213-L253](../../packages/bot/src/provider.ts#L213-L253) - `mayRead` and `mayWrite`"
  - "[code://packages/bot/src/provider.ts#L318-L358](../../packages/bot/src/provider.ts#L318-L358) - `ownerFor`, the owner a write gives a bot"
  - "[code://packages/bot/src/provider.ts#L372-L391](../../packages/bot/src/provider.ts#L372-L391) - `mayLink` and `workspaceFor`"
  - "[code://packages/bot/src/provider.ts#L471-L547](../../packages/bot/src/provider.ts#L471-L547) - `write`, make and edit of a bot"
  - "[code://packages/bot/src/provider.ts#L562-L574](../../packages/bot/src/provider.ts#L562-L574) - `remove`, which leaves a tombstone"
  - "[code://packages/bot/src/wake.ts](../../packages/bot/src/wake.ts) - `backOf`, the Back chat of a Front, found by its origin or started, and the mode it starts in"
  - "[code://packages/sdk/src/host/chatactions.ts](../../packages/sdk/src/host/chatactions.ts) - `chat/configChanged`, which a chat a plugin started takes"
  - "[code://packages/bot/src/talks.ts](../../packages/bot/src/talks.ts) - `botTalks`, the one talk for each bot and person"
  - "[code://packages/bot/src/private.ts](../../packages/bot/src/private.ts) - `privateSessions`, the one private session for each bot"
  - "[code://packages/sdk/src/sessions/actsfor.ts](../../packages/sdk/src/sessions/actsfor.ts) - `ACTS_FOR_META`, the owner a plugin's session acts for"
  - "[code://packages/bot/src/template.ts](../../packages/bot/src/template.ts) - the default `AGENTS.md` and the two wake templates"
  - "[code://packages/bot/src/bottools.ts](../../packages/bot/src/bottools.ts) - `bot_create`, `bot_update` and `group_create`, the tools a Back changes bots and makes groups with"
  - "[code://packages/bot/src/mention.ts](../../packages/bot/src/mention.ts) - `botMentions`, the wait and the wake of a call in a group chat"
  - "[code://packages/bot/src/groups.ts](../../packages/bot/src/groups.ts) - `groupReads`, a bot's `readsGroups` on its entries"
  - "[code://packages/sdk/src/host/tooling.ts](../../packages/sdk/src/host/tooling.ts) - `seatShut`, where the session tools hold a bot to what it reaches"
  - "[code://packages/bot/src/managers.ts](../../packages/bot/src/managers.ts) - `managers`, each bot's reach with its subtree, and the manager's wake"
  - "[code://packages/bot/src/chat.ts](../../packages/bot/src/chat.ts) - `botChatAgent`: `placeSession`, the one-talk refusal, the turn a restart left open, and a manager's folder limit"
  - "[code://packages/sdk/src/host/folderlimit.ts](../../packages/sdk/src/host/folderlimit.ts) - the check that holds a manager's writes to its folder"
  - "[code://packages/sdk/src/host/sandbox.ts](../../packages/sdk/src/host/sandbox.ts) - a manager's chat sandbox, on with its folder the one writable path"
  - "[code://packages/bot/src/template.ts#L59-L67](../../packages/bot/src/template.ts#L59-L67) - `firstTurn`, the filled template for each new chat"
  - "[code://packages/bot/src/catalogue.ts#L68-L193](../../packages/bot/src/catalogue.ts#L68-L193) - `botCatalogue`, the `x-ahpd-bots://` channel"
  - "[code://packages/bot/src/store.ts#L97-L244](../../packages/bot/src/store.ts#L97-L244) - `botStore`, the cache over the host record store"
  - git://d9d4f950^ - the deleted decisions this spec was written from: a-bot-colour-is-a-name-or-a-hex, a-bot-from-a-profile-gets-its-own-machine-and-a-named-machine-is-shared, a-bot-gets-its-session-by-a-link-or-at-make, a-bot-keeps-its-own-agent-state, a-bot-owns-one-folder, bot-records-live-in-the-bot-plugin, bots-are-watched-and-catalogued, the-bot-manifest-names-the-host-owner
---

The bot plugin `@ahpd/bot` (plugin id `bot`) gives a named agent a record, an owner, one folder and one session.
It serves the `bot:` scheme for each record and the `x-ahpd-bots://` channel for the list of bots a reader may read.
A record is a Markdown file in the host record store, at `<configDir>/bots/<slug>.md`: YAML frontmatter, with the instructions as the body.
A removed bot leaves a tombstone in the `bots-gone` collection, so its slug is not used again.
Each new chat of a bot's session opens with the bot's template, filled again from the record and the last chats.
The code is in [`code://packages/bot/src/provider.ts`](../../packages/bot/src/provider.ts) and the files next to it.

## Scenarios

### A person makes a bot

WHEN a person writes `bot://<slug>` with a name
AND the slug is a lowercase slug of at most 40 characters that no bot or tombstone holds
THEN the plugin makes the bot's folder, when the bot names no computer
AND starts no session.
The record has no `session` field. A body that has one is accepted, and the plugin does not keep the field.

### A bot in a machine

WHEN a make, or an edit, names a `computer` the bot did not have
THEN the value is `disposable:<profile>` or `computer://<id>`, or the write is refused with -32602
AND the writer holds `computer:write`, whatever the owner, or the write is refused with -32009
AND the host's `placeMachine` answers the place of the bot's folder, or its refusal is answered with -32602.
The record keeps the place as `machineFolder`: `mounted` is the folder on this host, and `inside` is a folder only the machine holds.
WHEN a talk starts with a bot from `disposable:<profile>`
THEN the session runs in the machine kept for `bot:<slug>`, which the bot's owner pays for and which no delay removes
AND the machine names its state volumes for `bot:<slug>`.
WHEN a person removes that bot
THEN the plugin asks the host to release the machine.
WHEN a person edits a bot whose folder is inside an offline machine
THEN the record keeps the edit with `agentsWaiting`, and the next start of a Back writes it into the machine.

### A person talks to a bot

WHEN a client creates a `bot-chat` session that names the bot
AND the reader owns the bot or holds `bot:chat`
THEN the session runs in the bot's folder, trusted, with no user settings, on the bot's computer
AND the plugin writes the session in the bot's `fronts` rows, one row for each bot and person.
WHEN the same person creates a second session with that bot
THEN the plugin refuses it and names the first session, unless the option `secondSession` is `allow`.
A session that a plugin creates is not refused.
WHEN a person reads `bot://<slug>`
THEN the answer has `session`, the person's own talk, when the host still holds it.

### A managed Front

WHEN the host sets `frontTools` for one bot and a configured loopback server
THEN the original Front advertises that server and accepts a credential for one turn and delivery.
The Front calls the configured read tool with no arguments. It hands only the returned text to the Back.

WHEN the turn starts before its credential arrives
THEN the Front waits up to nine seconds for that turn's credential before failing.
It does no protected work while waiting. A revoked or expired credential cannot authorize a reply.

WHEN the bot changes during a protected read
THEN the original turn fails without handing its text to the replacement.
Late work from a cancelled turn cannot open a spontaneous turn or cancel the next occupant of a reused Back.

WHEN the same bot changes provider between turns
THEN the next message continues in the same Front using the current bot record.

WHEN the root Back takes that wake and makes one explicit `post_message` call
AND the backend supplies the executing call id and the host confirms one matching live call on that turn
AND the Back finishes successfully while the grant still holds
THEN the Front calls the configured reply tool once with the text before releasing the turn.
It refuses worker calls, steering, missing evidence and duplicate answers. Display text cannot authorize a reply.

See [`code://packages/bot/src/front.ts`](../../packages/bot/src/front.ts) for the target and [`code://packages/bot/src/wake.ts`](../../packages/bot/src/wake.ts) for the caller checks.

### The Back of a talk

WHEN a message arrives in the Front, which is the default chat of a talk
THEN the plugin sends it to the Back: the chat of the same session whose `tool` origin names the Front
AND starts the Back with `startChat` when there is none, on the preset, or on the provider and the model.
The origin of a new Back names the `subagent` call that the Front turn shows.
The Back gets the tools `post_message` and `send_message`, and the opt-in tools that the bot's `tools` names. With no `chat`, `post_message` posts only into the Front that the origin of the Back names.

### The agent of a bot changes

WHEN the bot's record names another agent or model than the Back of a Front was started on
AND no turn runs in that Back, and no Front turn waits on it
THEN the next message starts a new Back, unless the option `agentChange` is `keep`
AND the old Back stays a chat of the session.
A row for each Front, in the bot's `backs/`, names its current Back and what it was started on.
A Back with no row is taken as one that the record names now.

### The mode of a Back

WHEN the plugin starts a Back
THEN it passes the bot's `permissionMode`, else the plugin option `permissionMode`, in the config of `startChat`
AND a Back with no mode named starts on its agent's own default, which asks.
A Back in a person's talk asks that person, and a Back in the private session asks the bot's owner.
A bot whose mode is `auto` runs alone.
The host checks the mode against the schema of the Back's agent, and refuses a mode that the agent does not offer.
On that refusal, the Back starts with no mode, and the plugin reports a problem.
At the next message, a running Back takes the bot's mode as a `chat/configChanged` where the mode changed since the plugin last set it.
While the mode of the bot stays the same, the plugin leaves the Back alone, so a mode that a person set stays.
The row of each Front keeps the mode that the plugin last set.

### A person changes a Back's config

WHEN the owner of a talk, or a person with `session:others`, sends `chat/configChanged` on a Back
THEN the host takes it as it takes a change on any chat, checked against the schema of the Back's agent
AND the plugin's own connection changes the Back the same way.
The chat list of the session shows the Back with its `tool` origin, and the person talks in the Back directly.
A worker chat and a chat that a harness's own tool call made still refuse a config change.

### An edit clears a field

WHEN an edit carries a blank `description`, `instructions`, `template`, `provider`, `model`, `preset`, `permissionMode`, `folderOnly` or `computer`
THEN the bot has that field no more.
A field that the edit leaves out stays.

### The Back reaches the Front at any time

WHEN the Back, or a subagent of the Back, posts or asks a question
AND no Front turn waits
THEN the plugin opens a Front turn of the bot's own, with message origin `agent`
AND the post or the question lands in that turn.
WHEN the Back runs a turn of its own that no message started
THEN its last words land in a Front turn of the bot's own.
A turn that a person types in the Back stays in the Back.
A bot that names no agent gets a Back on the default agent of the host.

### A restart during a reply

WHEN the daemon starts and a Front log ends with a turn that has no end
THEN the plugin opens the session again when the daemon listens
AND the Front opens that turn again, and the Back gets the message again.

### A bot's connectors

WHEN a bot's record names `connectors`
THEN the plugin keeps the map a session's `connectors` config key holds.
A body that names an alias that is not a lowercase slug, or a value that is not `connectors://<adapter>/<id>`, is refused with -32602.
AND each talk with the bot answers that map through the plugin's `registerBindings` reader.
A Back session that an older daemon started also answers that map.
An edit is what the next tool list and the next call read.
WHEN the bot's record goes
THEN its talks are answered nothing.
A session no bot started is answered nothing too.

### The first turn of each chat is the template

WHEN a new chat opens in a bot's session
THEN the plugin fills the bot's template with `{{name}}`, `{{description}}`, `{{instructions}}` and `{{chats}}`
AND `{{chats}}` lists the last chats, newest first, or "None."
AND the `lastChats` option sets how many chats, with 10 as the default
AND a word not in that list stays as written.

### A template that is gone

WHEN a bot names a template that `<configDir>/templates/` does not hold
THEN the new chat gets the default template
AND the host shows a problem line that names the bot and the template.

### A manager bot edits only its own folder

WHEN a make names a template whose frontmatter says `folderOnly: true`
AND the body says no `folderOnly` of its own
THEN the record keeps `folderOnly: true`, and an edit of the template later leaves it
AND an edit with `false` or a blank clears it.
WHEN a chat of a `folderOnly` bot's talk writes or edits a file whose real path is outside the bot's folder
THEN the write is refused in every permission mode, on Claude, pi, cofold and an ACP agent's writes through the host
AND the agent is told why, and the turn goes on.
A path through `..` or a link out of the folder is outside it, and a read goes anywhere.
WHEN that chat runs a command
THEN the command runs in a sandbox whose one writable path is the folder, which starts on
AND the talk's owner may turn it off on a chat with `sandboxEnabled`.
A Claude agent whose own `sandbox` is `on` offers no `sandboxEnabled`, since its sandbox is on.
WHEN the host has no sandbox runtime, or a chat runs on an ACP agent
THEN the talk runs, and the chat's sandbox state carries a warning that names what is not sandboxed.
A session the manager starts with `independent` is not held.

### A bot owns one folder

WHEN a make names no workspace
THEN the bot folder is `<root>/<slug>`, with `~/.bots` as the default root
AND a named folder is accepted only under the root
AND a folder that another bot holds is refused with -32602
AND a make that names no folder is refused with -32010 where the folder has files
AND a make that names the folder takes it, and writes its parts into an `AGENTS.md` there.

### The owner of a new bot

WHEN a make names no owner
THEN the bot's owner is the writer, or `root:<host name>` when there is no writer
AND a team or project owner is accepted only when the writer is a member of it
AND an admin that names a `root:` owner gets `root:<host name>` of this host.

### An edit keeps the owner and the folder

WHEN a write edits a bot that exists
THEN the owner and the workspace stay as they are, and a body that changes them is refused.

### A colour is a name or a hex

WHEN a write names a colour
THEN the plugin accepts one of 11 colour names, or a `#` followed by six hex digits
AND keeps a hex colour in lowercase
AND refuses a short hex such as `#fff`.
A bot made with no colour is red.

### The manifest names this host as an owner

WHEN a client reads the manifest of the `bot` scheme
THEN the owner schema has one choice titled "This host", with the constant value `root:<host name>`
AND the colour schema accepts a colour name or the hex pattern.
This is so that a client can draw an owner picker from the manifest, with no rule of its own.

### Who reads and who writes a bot

WHEN a person reads a bot
THEN the plugin allows it with `bot:get`, as the owner, or as a member of the owner team or project
AND a write is allowed for the owner, a member, a root writer, or a holder of `*:*`.
A `bot:put` grant alone does not let a person edit the bot of somebody else.

### A write that conflicts

WHEN a write names a slug that has a tombstone
THEN the plugin refuses it with -32010
AND a make-only write to a slug that exists is refused with -32010
AND a write whose `ifMatch` differs from the record's `updatedAt` is refused with -32011.

### A bot changes a bot

WHEN a Back calls `bot_create` or `bot_update`
AND the bot's `tools` names that tool now, or the call is refused
THEN the plugin checks the bot's owner and the owner of the talk, both read with the host's `ownerGrants`
AND each needs `bot:put`, an edit also one of the ways into the edited bot, and a `computer` also `computer:write` of the talker
AND the plugin writes through the provider's `write` as the bot's owner, so a made bot is the owner's
AND the plugin refuses a bot of a team or a project, and a talk that a plugin or nobody owns
AND each call writes one `access` line that names the bot, its owner, the talker and the changed bot.
A bot can do no more than its owner, and a talk can do no more than the person whose talk it is.
In the private session the talker is the bot's owner.
A Back still edits its own `AGENTS.md` with its harness's tools, and a person still uses a Back directly.

### A bot names its tools

WHEN a write names `tools`
THEN each name is one of `bot_create`, `bot_update`, `group_create` and `post_message`, or the write is refused with -32602
AND an empty list clears the field.
A bot that names none gets none of `bot_create`, `bot_update` and `group_create`, and every Back gets `post_message`.
`bot_update` takes no `tools`, so a bot cannot widen its own list.
A running Back keeps the tools it started with, and a new Back gets the list as it is then.

### A bot's group settings

WHEN a write names `readsGroups`, `mentionDelay` or `wakeMessages`
THEN `readsGroups` is `true` or `false`, or the write is refused with -32602
AND `mentionDelay` is a number of at least 1, and `wakeMessages` a whole number of at least 1, or the write is refused with -32602
AND a blank clears each, so the plugin's option applies again.
WHEN a bot joins a group chat, or an edit changes its `readsGroups`
THEN the plugin copies it onto the bot's entry in each group it is in as `reads`, where the entry says otherwise.
The private session reads only the bot's own groups with `reads` on, and no group its owner is in that the bot is not.
A bot the owner adds with `speaks: observe` reads its group, and no message calls it.

### What a bot reaches

All the sessions of one owner's bots act for that owner, so every other check reads them as one person.
`reaches` says what a bot's private session opens beyond its own sessions.

WHEN a session that speaks for a participant calls a session tool on another session
AND that session speaks for another participant, or for nobody
THEN the tool does not list it and refuses to read it, send into it or change it, whatever the owner may open
AND `owner` in the bot's `reaches` opens the owner's own sessions
AND `bot:<slug>` in it opens the sessions of that bot, where it has the same owner.
`reaches` is one way: what a bot reaches does not reach it back.
WHEN a session tool names a session and is refused it
THEN the host writes one `access deny` line with the tool, the session, the calling seat and the reason
AND a listing that only leaves sessions out writes none.
A session the private session starts speaks for the same participant, so the bot reads and messages it.
A session that speaks for nobody, such as the owner's own or a talk, is not held by this rule.
Group chats keep the rule of *A bot's group settings*.
WHEN a write names `reaches`
THEN each entry is `owner` or `bot:<slug>`, or the write is refused with -32602
AND an empty list clears it.
`bot_update` takes no `reaches`, so a bot cannot widen what it reaches.
WHEN the plugin loads, a bot is made with `reaches`, or an edit changes it
THEN the plugin sets it on the host with `seatReaches`
AND a removed bot is set back to nothing.

### A bot's manager

A bot names the bot it works for in `manager`, and the bots form a tree.

WHEN a write names `manager`
THEN it is another bot of this host, of the same owner, and not one below this bot, or the write is refused
AND a blank clears it.
`bot_update` takes neither `manager` nor `wakesManager`.
WHEN the plugin loads, or a bot's `manager` or `reaches` changes
THEN each bot's reach on the host is its own `reaches` and every bot below it, at any depth.
A worker reaches none of the bots above it, and its `reaches` is not passed up.
WHEN a manager is removed
THEN each of its workers takes the removed bot's own manager, or none at the top.
A worker whose `manager` a person clears is unmanaged.
WHEN a turn ends in a worker's private session
AND the turn's message was sent from its manager's session, and the worker's `wakesManager` is not `false`
THEN the manager's private session gets the filled `wake-worker.md`.

### A mention wakes a bot

WHEN a person's message in a group chat calls a bot participant, as its entry's `speaks` says, `mention` where it names none
AND the group's owner may read the bot
THEN the plugin waits the bot's `mentionDelay`, else the option's 10 s, and a new call in that time starts the wait again
AND sends the bot's private session the filled `wake-mention.md`, with the group's last `wakeMessages` messages, else the option's 20.
A bot's post calls no bot, its own self included.
Each message is one line inside a `<messages>` block that no message can close.
The private session speaks for `bot:<slug>` in a group, named under `ahpd.participant` when the plugin makes it.

### A bot posts into a group

WHEN a Back calls `post_message` with `chat` naming a group chat
AND the group's participants name the calling session's bot, and its owner may read it
THEN the host posts the text as a turn of `bot:<slug>` in the group.
Any other `chat`, a talk among them, is a sentence for the model, and nothing is posted.

### A bot makes a group

WHEN a Back calls `group_create`
AND the bot's `tools` names it, and both the bot's owner and the person talking hold `session:create`
THEN the plugin makes a group chat on its own connection, acting for the bot's owner, with the bot and the people the call names
AND writes one `access` line, as the bot tools do.

### A bot's private session

WHEN a wake with no person behind it reaches a bot
THEN the plugin sends it into the bot's private session, a `bot-chat` session on its own connection
AND makes the session at the first wake, and again where the host no longer holds it
AND keeps it in the bot's `private/` row, apart from the `fronts` rows.
The session names the bot's owner under `ahpd.actsFor`, so each of its turns is checked as that owner and never as the host.
The host asks that owner's `session:create` and use of `bot-chat`, so the plugin's entry needs no grants.
A bot whose owner the host cannot answer for gets no private session, and the wake is a problem line.
A team or a project owner is such an owner.
The owner lists the private session, sees that it needs input, hears it on their push devices and answers its approvals. Another person sees it only with `session:others`.

### A finished session wakes its Back

WHEN a session that a Back started with `create_session` goes quiet or ends
THEN the host fires `child_finished` with the parent, the child, the chat that started it, the child's title and whether it ended
AND the plugin sends the filled `wake-finished.md` to that Back as a queued message, in a talk or in the private session.
The Back is the chat that started the child, walked up from a worker, else the Back of the session's Front.
Each event is one wake, and a parent that is no bot's session wakes nothing.

### An automation wakes a bot

WHEN an automation's session template names the `bot-chat` agent and a bot
AND its target is a new session
THEN the host asks the agent's `runsIn`, and the plugin answers the bot's private session and the filled `wake-automation.md`
AND the run goes into the private session's Front as a `chat` target's run goes, and makes no session.
The automation's owner has to own the session or be the owner it acts for, and may use the agent, or the run is refused.

### The wake templates

WHEN the plugin loads
THEN it writes `wake-automation.md`, `wake-finished.md` and `wake-mention.md` under `<configDir>/templates/bots/` where each is absent
AND it reads each at every wake, so an edit is what the next wake says.
A file that cannot be read gives the text ahpd ships, and only the body after the frontmatter is sent.

### A bot is removed

WHEN a person removes a bot
THEN the plugin deletes the record and writes a tombstone for its slug
AND the bot folder and its talks stay.

### A hand edit of the file

WHEN a person edits a bot file on disk
THEN the plugin sends the change to the watchers of that bot and to the catalogue
AND a hand edit that changes the owner or the workspace is reported and ignored
AND a hand delete leaves a tombstone, and a malformed file is reported.

### The catalogue of bots

WHEN a client subscribes to `x-ahpd-bots://`
THEN it gets a snapshot of the bots it may read, then `added`, `changed` and `removed` actions
AND each subscriber gets only the bots it may read.
The catalogue computes the lists again when the users of the host change, because a change of membership changes what a person may read.

### A watch on one bot

WHEN a client subscribes to `bot://<slug>`
THEN the host asks for `bot:watch` or a bot the reader may read
AND the plugin sends each change to that bot to the watcher.

## Known gaps

A bot made before [A bot runs in a machine](../plans/bots/20261028-0545-a-bot-runs-in-a-machine/plan.md) keeps a `computer` that nothing checked, and its folder counts as inside the machine.
