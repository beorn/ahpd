---
title: The agent view shows the program
status: done
depends: [task-01-the-row-declares-its-usage-read.md, task-02-the-probe-reads-initialize.md]
layer: agent-acp
refs:
  - "[code://packages/agent-acp/src/views.ts](../../../../packages/agent-acp/src/views.ts) - `AGENT_VIEW` and `agentDataOf`"
  - "[code://packages/agent-acp/src/logins.ts#L376-L407](../../../../packages/agent-acp/src/logins.ts#L376-L407) - the agent views `OpenLogins` keeps"
  - "[code://packages/agent-acp/src/plugin.ts#L654-L667](../../../../packages/agent-acp/src/plugin.ts#L654-L667) - the engine's view capability and `open`"
  - "[code://packages/agent-acp/src/session/logins.ts#L187-L197](../../../../packages/agent-acp/src/session/logins.ts#L187-L197) - where a session's account is noted"
  - "[code://packages/agent-claude/src/views.ts](../../../../packages/agent-claude/src/views.ts) - the shape the view keeps"
---

## Objective

An ACP agent's `main` view shows its program's facts, its sign-in methods and state, its account and plan, and its usage windows.
It also shows how its row reads usage and models, above its logins. The data moves when a read or a session moves a fact, never at a page open.

## Files

- `UPDATE: packages/agent-acp/src/facts.ts` - the account kept per program.
- `UPDATE: packages/agent-acp/src/session/logins.ts` - a session on the daemon user's sign-in notes its account.
- `UPDATE: packages/agent-acp/src/views.ts` - `ProgramData`, the lines, `agentDataOf` and `AGENT_VIEW`.
- `UPDATE: packages/agent-acp/src/logins.ts` - an agent's data takes its program's facts, and `refreshAgents` is public.
- `UPDATE: packages/agent-acp/src/plugin.ts` - the facts of a record, and the watches that refresh the views.
- `CREATE: packages/agent-acp/test/agent-acp-agent-view.test.ts` - the view's cases.

## Steps

1. Add `noteAccount(program, { email?, plan? })` to `facts.ts`, with the email masked by `maskedEmail`.
2. Note the account in `noteLoginAccount` when the session runs on no connector, for the row's own program.
3. Add `programDataOf(input)` to `views.ts`, which turns the facts, the sign-in state and the row's words into lines.
4. Write one line per known fact, in the order of the plan's *Answers*, and none for an unknown one.
5. Write the capabilities in words, such as "load, list, resume, fork and close" for sessions.
6. Write the sign-in methods as lines of name and description, with a title only when there is a method.
7. Write the usage windows with the login view's `windowsOf`, with a title only when there is a window.
8. Keep the structured facts in the data as `program`, beside the drawn lines.
9. Make `AGENT_VIEW` a column of the lines, the methods, the windows, then the logins list as it is.
10. Give `OpenLogins` a `programOf(record)` hook, and build each agent's data from it and the logins.
11. Set the whole data with `setViewData('/', ...)` when it moves, and make `refreshAgents` public.
12. Wire `programOf` in `plugin.ts` from the record's options, the kept facts and the sign-in state.
13. Refresh the agent views from `watchFacts` and `watchSignIn` in `apply`, never from a page open.
14. Rename the engine's view capability to "Agent", with a description of what it now shows.
15. Write the cases in *Validation*.

## Validation

- `packages/agent-acp/test/agent-acp-agent-view.test.ts` holds these cases:
  - an `antigravity` record's view shows the program's lines, its methods and its windows from agy's shape;
  - a record before any read shows no program line and the logins as before;
  - a record on its own command shows no line of the row's reads;
  - the usage line reads "Read with agy usage --json", and models "Read with agy models" or "From a session";
  - a read that moves a fact sets the view's data once more, and opening the view reads nothing;
  - the sign-in state's move sets the view's data again;
  - a session on the daemon user's sign-in shows its plan and its masked email; a connector session does not;
  - a name or description holding markup reaches the data as the same text, bound only to `Text` or `KeyValue`;
  - no value of the record's `env` is anywhere in the data;
  - every component kind is one ahpw draws, and the view is under 200 components and 64 KiB.
- `node tools/test-run.mjs packages/agent-acp` passes.

## Resume

Done 2026-12-08. Departures and findings:

- A login's move still sets `/logins` alone, as before, so a connector's case reads the same; a program's move sets the whole data at `/`.
- `OpenLogins` asks `watchPrograms` once, when its first agent view opens, since a plugin load has no hook to stop a watch. A load that opens no view adds no listener.
- `programInputOf` in `plugin.ts` answers nothing for a record whose `rowArgs` is absent, so a record on its own command shows no line of a row.
- The account is noted only on this host, `machineAsked(start)` undefined, for a record that runs its row's own command, and on no connector.
- `maskedEmail` keeps one character of a local part of three or fewer, so the fixture's `ana@example.test` shows as `a****@example.test`.
- The lines read "Sessions", "Prompts", "MCP servers" and "Sign-out" for the capabilities, and "Sign-in", "Account", "Plan", "Usage" and "Models" after them.
- The connector case was checked to fail with the session's guard removed.
- Before this task, `pnpm typecheck` found three type errors in the cases and `initialize.ts` of tasks 01 and 02; they are fixed in their own commit.
