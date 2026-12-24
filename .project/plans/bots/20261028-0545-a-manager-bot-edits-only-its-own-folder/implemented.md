---
title: A manager bot edits only its own folder - implemented
date: 2026-12-11
refs:
  - git://2aca51fde - the merge of #699
  - "[code://packages/sdk/src/host/folderlimit.ts](../../../../packages/sdk/src/host/folderlimit.ts) - the one check of a write against the folder, and its sentence"
  - "[code://packages/bot/src/chat.ts](../../../../packages/bot/src/chat.ts) - `placeSession` answers the folder as the talk's limit"
  - "[code://packages/sdk/src/host/sandbox.ts](../../../../packages/sdk/src/host/sandbox.ts) - a limited chat's sandbox, on with its folder the one writable path"
---

A bot made from a template that says `folderOnly: true` is a manager. Every chat of its talk is refused an edit or a write outside the bot's folder, in every permission mode and on every agent. Its commands run in the chat sandbox with the folder as the one writable path. The talk's owner may turn the sandbox off on a chat. On a host with no sandbox runtime the talk runs with a warning, and the edit limit still holds. A manager delegates through `independent` sessions, which keep their own rules.

## What was built

- [`code://packages/bot/src/provider.ts#L808-L817`](../../../../packages/bot/src/provider.ts#L808-L817) - a make copies `folderOnly` from the template's frontmatter where the body says none.
- [`code://packages/bot/src/record.ts#L491`](../../../../packages/bot/src/record.ts#L491) - `folderOnly` is kept on the record, and an edit may clear it.
- [`code://packages/bot/src/chat.ts#L1440-L1441`](../../../../packages/bot/src/chat.ts#L1440-L1441) - `placeSession` answers `writesOnlyIn: bot.workspace` for a manager.
- [`code://packages/sdk/src/host/folderlimit.ts#L37-L52`](../../../../packages/sdk/src/host/folderlimit.ts#L37-L52) - `outsideFolder`, `folderRefusal` and `refusesWriteIn`, which read a path's real place.
- [`code://packages/sdk/src/types/agent.ts#L481-L496`](../../../../packages/sdk/src/types/agent.ts#L481-L496) - `Start.refusesWrite` and `Start.writesOnlyIn`, which each backend asks before its own mode.
- [`code://packages/sdk/src/host/spawn.ts#L812-L820`](../../../../packages/sdk/src/host/spawn.ts#L812-L820) - a write request outside the folder is refused with `host_policy`, whatever `managedRules` says.
- [`code://packages/sdk/src/sessions/sessions.ts#L138-L139`](../../../../packages/sdk/src/sessions/sessions.ts#L138-L139) - the store keeps `writesOnlyIn` beside `trustedFolder`, so a restart reads it back.
- [`code://packages/agent-claude/src/session/asking.ts#L22-L30`](../../../../packages/agent-claude/src/session/asking.ts#L22-L30) - `folderFirst`, Claude's `PreToolUse` hook for a limited session.
- [`code://packages/agent-claude/src/options.ts#L57-L73`](../../../../packages/agent-claude/src/options.ts#L57-L73) - Claude's own sandbox, on with the folder writable and `allowUnsandboxedCommands: false`.
- [`code://packages/agent-pi/src/session.ts#L589`](../../../../packages/agent-pi/src/session.ts#L589) - pi's `decide` refuses `write` and `edit` by their path.
- [`code://packages/agent-pi/src/backend.ts#L178-L196`](../../../../packages/agent-pi/src/backend.ts#L178-L196) - pi's `spawnHook` sends each command through the chat's sandbox.
- [`code://packages/agent-cofold/src/turnagent.ts#L467-L468`](../../../../packages/agent-cofold/src/turnagent.ts#L467-L468) - cofold's `beforeTool` refuses a call whose `tool.writes` is outside.
- [`code://packages/agent-acp/src/session/handlers.ts#L530`](../../../../packages/agent-acp/src/session/handlers.ts#L530) - ACP refuses `fs/write_text_file` outside the folder.
- [`code://packages/sdk/src/machines/sandboxshell.ts#L39-L58`](../../../../packages/sdk/src/machines/sandboxshell.ts#L39-L58) - `prepareSandboxShell`, which pi and cofold run their shell through.
- [`code://packages/sdk/src/host/shells.ts#L244-L305`](../../../../packages/sdk/src/host/shells.ts#L244-L305) - the host's shell tool starts its shell inside the chat's sandbox.
- `docs/plugins/BOTS.md`, `docs/plugins/COMPUTERS.md`, `docs/sdk/AHP.md`, `.project/specs/bots.md` and `docs/updates/v0_17.md` - the `folderOnly` field, *A manager bot*, the picker and the release notes.

## Verified

- Accepted as built by Softov on 2026-12-11.
- PR #699, merged 2026-12-06; all 18 CI checks passed.
- `packages/sdk/test/session-folder-limit.test.ts`, 5 cases: the kept limit, the refusal in every mode, a link out of the folder, and an `independent` session left free.
- `packages/sdk/test/session-folder-sandbox.test.ts`, 7 cases: the sandbox on for a limited chat, turned off by the owner, and the warning with no runtime.
- `packages/agent-claude/test/agent-claude-folder-limit.test.ts`, 7 cases; `packages/agent-pi/test/agent-pi-folder-limit.test.ts`, 4; `packages/agent-cofold/test/agent-cofold-folder-limit.test.ts`, 4; `packages/agent-acp/test/agent-acp-folder-limit.test.ts`, 4.
- `packages/agent-pi/test/agent-pi-folder-sandbox.test.ts`, 3 cases; `packages/agent-cofold/test/agent-cofold-folder-sandbox.test.ts`, 2; `packages/agent-acp/test/agent-acp-folder-sandbox.test.ts`, 3. They run the real runtime and skip with the reason where it cannot run.
- `packages/bot/test/bot-provider.test.ts` and `packages/bot/test/bot-chat.test.ts`, one new case each: the make from a manager template, and the talk's kept limit.
- `packages/sdk/test/host-sessionconfig.test.ts`, 3 new cases for the `sandboxEnabled` picker.

## Departures from the plan

- Task 03 step 4 was not built. No host tool writes a file at a path it declares, and `create_session` must reach the project, as *Answers* says.
- Claude had no `PreToolUse` hook left after `6ad6c36d3`, so `folderFirst` is a new hook, named in the query only for a limited session.
- `Agent.commandSandbox` says where an agent's commands are sandboxed: `host` for pi and cofold, `own` for Claude, `hostTerminals` for ACP. The plan named no such field.
- The warning with no runtime goes in `vscode.sandboxState`, which a client reads on the session.
- A `session/fork` copy does not keep the limit, as it does not keep `trustedFolder`.

## Left for later

- An ACP agent's own writes and commands, which ask nothing, are not reached; the docs name them in *A manager bot*.
- A session in a machine does not read host/101's rule yet, as its `deferred.md` says.
