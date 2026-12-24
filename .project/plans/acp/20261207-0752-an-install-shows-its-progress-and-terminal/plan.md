---
title: An install shows its progress and its terminal
domain: acp
status: built
priority: high
created: 2026-12-07
revalidated: 2026-12-07
requires:
  - plans/acp/20261206-0346-a-missing-command-is-not-ready/plan.md
changes:
  - specs/agent-backends.md
refs:
  - git://b74ecf39c - the commit of ahpd this plan was read at
  - git://86ea97ca6 - the last commit that holds the brief `briefs/an-acp-agent-installs-and-signs-in-with-progress.md`; this plan builds its install half, and plan [an agent signs in with a link](../20261207-1713-an-agent-signs-in-with-a-link/plan.md) its sign-in half
  - "[code://packages/sdk/src/agents/channel.ts#L1419-L1470](../../../../packages/sdk/src/agents/channel.ts#L1419-L1470) - `installOne`: runs `installer.run()` once and answers only at the end"
  - "[code://packages/sdk/src/agents/channel.ts#L1535-L1551](../../../../packages/sdk/src/agents/channel.ts#L1535-L1551) - `operationsOf`: every agent operation is `idle`, also while an install runs"
  - "[code://packages/sdk/src/agents/channel.ts#L1569-L1590](../../../../packages/sdk/src/agents/channel.ts#L1569-L1590) - `run`, which gets no client id, and the empty `begin` and `settle`"
  - "[code://packages/sdk/src/types/agent.ts#L1546-L1551](../../../../packages/sdk/src/types/agent.ts#L1546-L1551) - `AgentInstaller`: the line and a `run` that spawns it"
  - "[code://packages/agent-acp/src/install.ts](../../../../packages/agent-acp/src/install.ts) - `runInstall`: the allowlist, no stdin, the 10 minute limit that ends the group, the secrets replaced"
  - "[code://packages/agent-acp/src/agent.ts#L219-L234](../../../../packages/agent-acp/src/agent.ts#L219-L234) - the `installer` agent-acp answers: the shipped line, the record's credential values"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1474-L1494](../../../../packages/sdk/src/host/sessionmethods.ts#L1474-L1494) - `createSession` sends `root/progress` per step and a last frame with `total`, the pattern this plan follows"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L1402-L1408](../../../../packages/sdk/src/host/vscodemethods.ts#L1402-L1408) - the debug logs send `root/progress` with a `_meta` mark, the pattern for naming the terminal"
  - "[code://packages/sdk/src/host/terminals.ts#L66-L100](../../../../packages/sdk/src/host/terminals.ts#L66-L100) - `HeldShellOptions`: a host terminal that runs one command"
  - "[code://packages/sdk/src/host/terminals.ts#L194-L219](../../../../packages/sdk/src/host/terminals.ts#L194-L219) - `heldShell`, which registers the terminal and hands each action to `onAction`"
  - "[code://packages/sdk/src/host/terminals.ts#L449-L468](../../../../packages/sdk/src/host/terminals.ts#L449-L468) - `terminalInfo`, the root's list of every terminal, the same for every connection"
  - "[code://packages/sdk/src/host/admission.ts#L393-L431](../../../../packages/sdk/src/host/admission.ts#L393-L431) - `ownerOfSession`: the owner rule, asked only for session and chat grants"
  - "[code://packages/sdk/src/host/actions.ts#L170-L225](../../../../packages/sdk/src/host/actions.ts#L170-L225) - the dispatch gate, and the session owner rule it applies to an action"
  - "[code://packages/sdk/src/host/actions.ts#L1224-L1250](../../../../packages/sdk/src/host/actions.ts#L1224-L1250) - `terminal/input` written to any terminal the gate lets through"
  - "[code://packages/sdk/src/host/root.ts#L800](../../../../packages/sdk/src/host/root.ts#L800) - the root snapshot carries every terminal"
  - "[code://packages/sdk/src/host/root.ts#L900-L925](../../../../packages/sdk/src/host/root.ts#L900-L925) - the root snapshot as one connection reads it, where a filter per connection already lives"
  - "[code://packages/sdk/src/host.ts#L813-L870](../../../../packages/sdk/src/host.ts#L813-L870) - `projectActionForClient`, where `root/agentsChanged` is already projected per connection"
  - "[code://packages/sdk/src/host/tooling.ts#L3080-L3085](../../../../packages/sdk/src/host/tooling.ts#L3080-L3085) - the terminals the `ahp_terminals` tool lists to an agent"
  - "[code://packages/sdk/src/machines/terminals.ts#L945-L964](../../../../packages/sdk/src/machines/terminals.ts#L945-L964) - `close`: a group `SIGKILL` on pipes, only the pty's own `kill` under a pty"
  - "[code://packages/sdk/src/types/terminals.ts#L263-L271](../../../../packages/sdk/src/types/terminals.ts#L263-L271) - `Pty`, which names no pid"
  - "[code://packages/sdk/src/host/shellcommand.ts#L51](../../../../packages/sdk/src/host/shellcommand.ts#L51) - `removeAnsiEscapeCodes`, reused to read a line out of terminal output"
  - "[code://packages/sdk/src/lists/channel.ts#L34-L40](../../../../packages/sdk/src/lists/channel.ts#L34-L40) - a list's row carries `operation`, the call running on it, the shape the agents row copies"
  - "[code://packages/server/src/commands/run.ts#L1229-L1246](../../../../packages/server/src/commands/run.ts#L1229-L1246) - where the daemon builds the agents channel"
  - "[code://packages/sdk/test/agents-missing-program.test.ts](../../../../packages/sdk/test/agents-missing-program.test.ts) - the install tests of #700, over a real users file"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostDownloadProgress.ts#L63-L127 - VS Code draws `root/progress` as one notification per token, closed by the frame with `total`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentSdkDownloader.ts#L490-L573 - VS Code sends the last frame on success and on failure alike
---

## Goal

An ACP agent's install shows while it runs. Today a person presses Install and waits up to 10 minutes for one answer. After this plan, the line runs in a host terminal the person can open and watch, a `root/progress` notification says "Installing <agent name>" with the line the install last wrote, and the agent's row says the install is running. The terminal stays after the line ends, so a failure can be read. Only the person who pressed Install, and a holder of `*:*`, may see the terminal. The sign-in half of the brief is the next plan, as [deferred.md](deferred.md) says.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note. The facts were checked at `b74ecf39c`.

### Searches performed

- `rg "root/progress|progressToken" packages/sdk/src` - `createSession` and the debug logs send it, both through `ctx.broadcast` to every root subscriber.
- `rg "heldShell\(" packages/sdk/src` - only `shells.ts` opens a held shell, for an agent's shell tool.
- `rg "terminals.get\(" packages/sdk/src` - a terminal is read by its subscribe snapshot, written by a dispatch, closed by `disposeTerminal`, and listed by the root and the `ahp_terminals` tool.
- `rg "can\('\*:\*'\)" packages/sdk/src` - `actions.ts` already lets a holder of `*:*` past an owner rule.
- `rg "kill\(-" packages/sdk/src/machines/terminals.ts` - a pipe terminal's group is killed; a pty terminal's process tree is not.
- `rg "agents/install|installer" packages/*/test` - #700's install cases are in `agents-missing-program.test.ts` and `agent-acp-install.test.ts`.

### Runtime path

```
Install (command or invokeOperation, config:change)
  -> installOne -> host.ownedTerminal(line, env, owner = caller) -> heldShell -> root/terminalsChanged (owner's connections)
  -> terminal/data -> latest line, secrets replaced -> root/progress to the connections that may see the terminal
  -> terminal/exited, or the 10 min limit ends the tree -> last frame with total -> install alert on failure
  -> record checked again -> answer { ok, exitCode, output, line, terminal, progressToken, row }
```

### Gaps

- A host terminal has no owner: any member with `terminal:output` subscribes to any one, and any member with `terminal:input` types into it.
- The root's list of terminals is the same for every connection.
- A pty terminal's `close` ends only its shell, so a limit cannot end what the shell started.
- `root/progress` goes to every root subscriber.
- An install shows nothing while it runs, and its row says nothing of it.

## Answers

| What | Source | Task |
| --- | --- | --- |
| This plan builds the install side only: progress, the install terminal and its owner rule, and the `running` status; the `login` operation, `clientCapabilities.auth.terminal` and the `antigravity` sign-in are the next plan | Softov, 2026-12-07: "we could start by steps. first doing the progress and install." | - |
| The host sends `root/progress` per install, one token per run, titled "Installing <agent name>", with the latest output line, secrets replaced, as its message; a last frame with `total` closes it on success and on failure alike, as VS Code does | Softov, 2026-12-07: "root/progress" | 03 |
| The install line runs in a host terminal a person can watch, and the progress names that terminal so a client can open it; #700's guarantees stay: only the shipped row's line, `config:change`, a confirmation, one install per record at a time, the 10 minute limit ends the whole process tree, the child environment allowlist, the `install` alert on failure, the record checked again after; what the terminal wrote is kept after it exits | Softov, 2026-12-07: "Run it in a host terminal" | 01, 03 |
| The install terminal belongs to the person who pressed Install: only they and a holder of `*:*` may list, subscribe to, read or type into it | Softov, 2026-12-07: "Only who pressed Login", which the brief's ask defaulted to the install terminal too, since it runs a script from the internet | 02, 03 |
| The install operation reads `running` for its record while it runs: the row carries `operation: { id: 'install', status: 'running' }`, as a list's row carries the call running on it, and drops it when the line ends | (defaulted: the sibling shape in `lists/channel.ts`; a failure is already the `install` alert) | 03 |
| `root/progress` and the terminal's place in the root list go only to the connections that may see the terminal: its owner's, the root connection's, and those of a holder of `*:*`; on a host with no users directory, to every connection | (defaulted: the frames carry the terminal's output, which the owner rule keeps from other members) | 02, 03 |
| The owner rule refuses every command that names the terminal as its `channel`, `subscribe` and `disposeTerminal` among them, and every dispatch on it; a host with no users directory has no owner rule, as it has no session owner rule | (defaulted: the session owner rule's own reach) | 02 |
| The `ahp_terminals` tool lists to an agent only the terminals its session's owner may see | (defaulted: a session acts for its owner) | 02 |
| The token is `x-ahpd-agents/install/<id>/<uuid>`, and each frame carries `_meta` with `x-ahpd.terminal` (the terminal's URI), `x-ahpd.agent` (the record id) and `x-ahpd.title` ("Installing <agent name>") | (defaulted: the debug logs mark their frames in `_meta`; the protocol's frame has one `message`, which carries the output line) | 03 |
| The first frame's message is "Installing <agent name>"; a frame follows when the latest line changes, at most one each 500 ms; the last frame says "Installed <agent name>" or "The install of <agent name> failed" | (defaulted: a frame per chunk floods a slow client, and VS Code closes on the last frame whatever it says) | 03 |
| The terminal is named "Install <agent name>", runs the line with `/bin/sh -c`, or PowerShell on Windows, in the daemon's folder, with the installer's environment over the store's allowlist, and is not marked non-interactive | (defaulted: #700's shell and folder; a person who watches may answer a question the script asks) | 03 |
| The limit ends the terminal's process group with `SIGKILL`: by the pty's pid under a pty, as `close` does on pipes, and with `taskkill /T /F` on Windows | (defaulted: #700's `endTree`) | 01 |
| The install terminal stays after it exits, until the next install of the same record, the record's removal, a dispose by someone the owner rule lets through, or a restart | (defaulted: a failure stays readable, and one record keeps at most one) | 03 |
| The answer keeps #700's fields and adds `terminal` and `progressToken`; `output` is the terminal's text with escape sequences removed, secrets replaced, cut to its last 8000 characters | (defaulted: a client that reads the answer of #700 keeps working) | 03 |
| Secrets replaced are the credential values of the daemon's child environment, of the installer's environment, and the record's credential values the installer names | (defaulted: #700's set) | 03 |
| A host with no terminal store runs the installer's own `run()`, as #700 does, and still sends the first and the last frame | (defaulted: an embedder with no terminals keeps its install) | 03 |

## Proposed architecture

- **Data flow** - agent-acp's `installer()` answers the shipped line, the environment it runs with and the record's secrets. The agents channel hands them to the host's `ownedTerminal`, reads `terminal/data` from it, and sends frames through the host's `progress`.
- **Event flow** - a frame on the first output, on a new latest line at most each 500 ms, and on the exit or the limit. `root/terminalsChanged` when the terminal opens, exits or goes.
- **State flow** - the host keeps an owner per owned terminal URI, in memory. The channel keeps the ids installing and the last terminal of each record, in memory.
- **Layer responsibilities** - the layers split the work this way:
  - sdk host: the owned terminal, its owner rule on every road, the progress audience, the tree kill.
  - sdk agents channel: the run, the frames, the row's `operation`, the alert, the answer.
  - agent-acp: the installer's environment and secrets.
  - server: wiring the two host seams into the channel.
  - docs: the row, the answer, the frames and the owner rule.
- **Source-of-truth files** - [`code://packages/sdk/src/agents/channel.ts`](../../../../packages/sdk/src/agents/channel.ts), [`code://packages/sdk/src/host/terminals.ts`](../../../../packages/sdk/src/host/terminals.ts), [`code://packages/sdk/src/host/admission.ts`](../../../../packages/sdk/src/host/admission.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-terminal-ends-its-whole-tree](task-01-a-terminal-ends-its-whole-tree.md) | done | - |
| [02 - a-host-terminal-belongs-to-who-asked](task-02-a-host-terminal-belongs-to-who-asked.md) | done | - |
| [03 - an-install-runs-in-its-own-terminal](task-03-an-install-runs-in-its-own-terminal.md) | done | 01, 02 |
| [04 - the-docs-say-it](task-04-the-docs-say-it.md) | done | 01, 02, 03 |

## Risks and tradeoffs

- The terminal shows the install's output as it is written, secrets included, to its owner. Only the frames, the alert and the answer have secrets replaced. The owner holds `config:change`, which already runs the line.
- A person who watches can type into the terminal, so a vendor script that asks a question gets an answer. A script nobody answers still ends at the limit.
- A process that leaves its group, such as a daemon a script starts with `setsid`, outlives the limit, as it does in #700.
- A client that does not know `_meta` still draws the frames from `message`; it cannot open the terminal from them.
- ahpw draws nothing of this until its own change, as [deferred.md](deferred.md) says.

## Resume state

- **Done so far:** tasks 01 to 04, 2026-12-07. `implemented.md` was written when Softov accepted the plan as built on 2026-12-11.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **Watch out for:** a host with no users directory has no owner rule; a root connection has no principal and is the host's own.

## Final verification checklist

- [ ] `pnpm typecheck` passes.
- [ ] `pnpm boundary` passes.
- [ ] `node tools/test-run.mjs packages/<pkg>` passes for `sdk`, `server`, `agent-acp`, `computer` and `bot`.
- [ ] `scripts/lint-prose.mjs` passes on this plan's folder, or each finding is kept on purpose.
