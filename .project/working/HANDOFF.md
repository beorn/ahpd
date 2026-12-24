---
title: "Handoff: where ahpd stands, and what is pending"
---

# Handoff: where `ahpd` stands, and what is pending

Current progress and pending items only, as of 2026-12-20. *Outside this repository* was last checked on 2026-11-04.
`node .agents/skills/do-spec/scripts/plans.mjs` lists the backlog, and each plan's Resume state is its detail. What merged is in `git log`, and what was released is in [docs/updates/](../../docs/updates/).

## The release

- 0.17.0 is released, from the tag `v0.17.0` on 2026-12-16. npm serves the 13 packages at `0.17.0` under `latest`, and `@ahpd/web` at `0.11.0`. Its notes are [v0_17.md](../../docs/updates/v0_17.md), with the good stuff and *Upgrading* at the top.
- Three rcs came before it: rc.1 on 2026-12-12, rc.2 on 2026-12-14 and rc.3 on 2026-12-15, each with an ahpw rc.
- Softov tagged 0.17.0 after rc.3 without the working day, the ahpapp check or the part check's steps 2 and 3. The first 0.18 rc runs them.
- Release runs: 49748625709 for `v0.17.0`, and 49755582654 for ahpw's `v0.11.0`. Softov approved both on npm on 2026-12-16.
- 0.17.1 is released, from the tag `v0.17.1` on 2026-12-17 (run 50042264990). npm serves it at `latest`. #749 admitted ahp-desk's own origin, which 0.17.0's origin rule had refused. Whether ahp-desk 0.4.0 followed is not recorded here.
- **0.18.0-rc.1 is on npm under `next`**, from the tag `v0.18.0-rc.1` on 2026-12-20 at `84a5a0d78` (run 50570987189, all jobs green). Softov approved the 13 packages. `latest` stays `0.17.1`. The bump was #775, with its dry run 50566016820. Its notes are [v0_18.md](../../docs/updates/v0_18.md): account plan usage, the ACP usage keys and Codex quota, DeepSeek and OpenRouter templates for Claude, a pull request for each session, `@` without ripgrep in git folders with `ripgrepPath` and a doctor check, and the Windows update's plugin root.
- **ahpw `0.12.0-rc.1` is on npm under `next`**, from the tag `v0.12.0-rc.1` on 2026-12-20 (run 50582854713), built against `@ahpd/sdk 0.18.0-rc.1`. Its peer range is `>=0.16.0 <0.19.0-0`. The notes are in ahpw's `CHANGELOG.md` (#207), and the bump was #208.
- **Next: the working day on the rc, then 0.18.0 and ahpw 0.12.0.** The rc is not installed on Softov's daemon yet (`npm i -g @ahpd/server@next`). The rc day also runs the two checks 0.17.0 skipped: ahpapp `b794b3d` against the GitHub MCP sign-in, and the part check's steps 2 and 3. The stable steps are in [pending/release.md](../pending/release.md): the bump to `0.18.0`, the compose default on `0.18`, the rc sections folded into one, a dry run, the tag on his word, his approval, and ahpw right after.
- Softov moved the drop of `advancedTools` and `--advanced-tools` from 0.18 to 0.19 on 2026-12-20 (#776). Both still work in 0.18. The messages, docs, spec and the 0.18 notes say 0.19. The released 0.17 notes still say 0.18, as they were.
- The fork `@ahpio/sandbox-runtime` took upstream v0.0.84 on 2026-12-19 and is `0.0.84` under `latest` (ahpio/sandbox-runtime pass 2, in its `UPSTREAM.md`). ahpd pins it in `packages/computer` (#765, #767). Upstream issue anthropics/sandbox-runtime#921 is a flaky proxy test seen once on macOS, not ours to fix.
- The ahpd part runs pi 1.10.0, where CI ran 1.9.1, as [the-ahpd-part-runs-dependencies-ci-did-not-test.md](../problems/the-ahpd-part-runs-dependencies-ci-did-not-test.md) says. Softov kept it for 0.17 to see its effect.

## Next: VS Code after 0.17

The last comparison with VS Code's agent host was VS Code main at `9f04a0193e28`, from 2026-11-30. It gave the 35 briefs of `ab6a7eda9` and the 60 plans of `8f2d14ff2`, which 0.17 shipped.

- VS Code main was at `dcaeb1065f91` on 2026-12-16. 274 commits under `src/vs/platform/agentHost` landed after `9f04a0193e28`. The newest are perf work on Copilot sessions and transcripts.
- The next comparison reads those commits from `9f04a0193e28` to main. It looks at `node/agentService`, `node/protocolServerHandler`, `common/agentHostExtensionProtocol.ts`, `node/claude/` and `node/chatContributions/`, as the last one did.
- It writes one brief per change ahpd should follow, as `ab6a7eda9` did, and lists what it leaves out and why. Softov answers the briefs before any plan.
- [briefs/vscode-methods-ahpd-does-not-serve.md](../briefs/vscode-methods-ahpd-does-not-serve.md) counts the `vscode/*` methods at `ddbdd50a9ed1`. The comparison counts them again at main.
- [problems/vscode-shows-a-line-before-a-turns-end-that-ahpw-and-ahpapp-do-not.md](../problems/vscode-shows-a-line-before-a-turns-end-that-ahpw-and-ahpapp-do-not.md) waits for research after 0.17.0, and fits this comparison.

## 2026-12-17 to 2026-12-20

- #752 to #777 merged, among them the account plan usage work (#757 to #759), the Claude provider templates (#761), the per-session pull request attachment (#763), `clientToolTimeoutMs` defaulting to `0` (#764), and the sandbox runtime pins (#765, #767).
- Fixes from the problem triage: #769 (a refused restart answers an ahp caller `-32009`, not `-32603`), #770 (a minute limit counts usage under a plugin store, through `meteredUsage`; the test is at the store, and the wiring in `run.ts` has none), #771 (`ahpd join` backs off on a proxy's 5xx), #772 (the resume check reads `'read-only'`, which changed no behaviour because an earlier check already refused such a chat), #766 (the Windows update moves the plugins in the configuration folder).
- #773: `@` lists files where `rg` is not on the PATH, through `git ls-files` in a git folder. A folder that is not a git repository lists nothing and logs one message that names the fix. The daemon key `ripgrepPath` names the program, and `ahpd doctor` warns when `rg` is missing. A bundled or downloaded `rg` (way 3 of the brief) is open, to be built if non-git folders need `@`.
- #768 deleted 13 CI-flake problem notes, with no failure in the 32 failed `ci.yml` runs from 2026-12-02 to 2026-12-18, apart from two cases that failed before their fixes. That is 17 days without a failure, not a proof of a fix. The held catalogue and machine commands cases were never fixed, so a sighting needs a new note.
- #774 deleted the session picker note (`formOrdered` puts `computer`, `isolation` and `branch` first) and rewrote [an-absolute-path-after-at-is-read-as-relative.md](../problems/an-absolute-path-after-at-is-read-as-relative.md), whose code `02465e19d` had replaced. Nobody has typed an absolute path after `@` since that change, so the symptom is not known to be gone.
- #777 recorded the idea [the root config keys are audited](../ideas/the-root-config-keys-are-audited-for-keys-that-do-nothing.md): keys the root lacks, and keys that exist and do nothing.
- A triage of all 47 notes against main on 2026-12-19 found several "still open" verdicts stale (the absolute path and read-only notes were). Verify a note's claim in the code before building a fix from it.

## 2026-12-14 to 2026-12-16

- #741 fixed #740: a key that spent its credit sends a gateway call to the next connector, and the spent connector rests. The Claude logins pool moves on at `billing_error`.
- #745 added `x-ahpd/version`, which any connection may ask. ahpw #197 shows a newer ahpd on connect and on the host page. Update is offered to the host's own connection, and everyone else is shown `ahpd update`.
- #743, the Activepieces plugin with no pieces, merged on 2026-12-15.
- #744, the bot's parts bump, was closed on Softov's word. It dropped the Copilot lock's `libc` fields, so `npm ci` would install both 250 MB binaries. The next bump keeps them.
- #627 and #728 got comments from Softov that 0.17.0 ships their fixes. #627 is to be closed, and #728 waits for its reporter's rerun.
- A session worked in the shared checkout `/github/ahpd` on 2026-12-13 to 2026-12-15. It switched its branches, and one commit took two briefs Softov had not committed. They were taken out of #745 before it merged. They are kept on the local branch `wip/briefs-from-working-tree`, and a copy of the patch is at `~/briefs-wip-20261215.patch`. The files are `a-rule-runs-operations-on-things.md` and `a-thing-has-an-id-and-a-tree-of-values.md`. Work in a worktree, and add files by name.

## 2026-12-13

- Commit author emails were rewritten to drop a former employer address, and every branch was force-pushed. Every commit id before 2026-12-13 changed, tags included. An old `git://` ref in `.project/` may name an id main no longer has. Of those, #731 and #732 fixed the ones they touched, and the rest are not checked. Match an old id by its date and patch id.
- Commit only as `Softov <lfs@softov.dev>`, with no Claude co-author trailer.
- 468 merged or obsolete branches are deleted from GitHub. Left on origin: `main`, and the parked `container/20261121-2250-a-chat-sandbox-trusts-a-host-ca`. The deleted branch heads are listed in [deleted-2026-12-13.txt](file:///home/softov/ahpd-branch-backup/deleted-2026-12-13.txt), outside the repository.
- #731 brought notes from the old machine: the briefs [a-refused-socket-handshake-writes-a-log-line.md](../briefs/a-refused-socket-handshake-writes-a-log-line.md) and [a-thing-has-an-id-and-a-tree-of-values.md](../briefs/a-thing-has-an-id-and-a-tree-of-values.md), and the DeepSeek problem below.
- The problem of a DeepSeek session whose tools change is gone. #727 brought the Claude Agent SDK 0.3.346, whose CLI is 2.1.346. Two sessions on `claude-deepseek` were checked on 2026-12-13: two client tools set between turns, and a ToolSearch that loads one. The CLI now announces added tools as text, and ToolSearch answers with `tool_reference`, which DeepSeek takes. Every turn ended. The problem file is deleted.
- The agents `claude-deepseek` and `claude-deepseek-build` are on Softov's daemon, copied from the old machine. Each reads its key from the vault as `host:deepseek`, which Softov set. The build agent's allow list no longer names `/home/softov/tmp/ahpd-test`. Each leaves `ANTHROPIC_AUTH_TOKEN` out, since rc.1 refuses `null` for a key variable. #737 fixes that for rc.2. The daemon holds no such variable to pass on.
- #732: the [host CA plan](../plans/container/20261121-2250-a-chat-sandbox-trusts-a-host-ca/plan.md)'s Resume state says tasks 01 to 03 are built on the parked branch, not on main. It stays parked until a feature turns TLS termination on, likely [a-machine-never-holds-the-git-token.md](../briefs/a-machine-never-holds-the-git-token.md).
- #733 and #734 merged, green.

## Waiting for Softov

- Each tag and each npm approval is his. The 0.17 checks that were skipped wait for the rc day on 0.18.0-rc.1.
- His two brief edits on `wip/briefs-from-working-tree`, above, wait for him.
- His answers of 2026-12-11 on three problems (#726):
  - [The lost Claude turn](../problems/a-running-claude-turn-is-lost-while-the-cli-keeps-working.md) stays open and does not block 0.17.0.
  - [The GitHub MCP sign-in over ahpapp's composer](../problems/a-github-mcp-sign-in-covers-ahpapps-composer.md) closes once ahpapp `b794b3d` is checked on his daemon. 0.17.0 went out without that check.
  - [VS Code's line before a turn's end](../problems/vscode-shows-a-line-before-a-turns-end-that-ahpw-and-ahpapp-do-not.md) is researched after 0.17.0, with the comparison above.
- `@agentclientprotocol/sdk` stays on `^1.9.0`. 2.x is a major version with a new peer, and needs a migration plan (#727).
- Plans that wait on him:
  - [host/20261202-0142-a-host-tool-words-its-own-question](../plans/host/20261202-0142-a-host-tool-words-its-own-question/plan.md): task 03 waits for his recording of what Claude Code's ACP adapter and Codex send for a host tool call.
  - [container/05-p12-off-host-machine-reaches-models-via-proxy](../plans/container/05-p12-off-host-machine-reaches-models-via-proxy/plan.md): built, and waits for a VM session by hand with `modelGateway: true` and a real provider.
  - [container/20261030-1141-a-vm-is-made-on-a-server](../plans/container/20261030-1141-a-vm-is-made-on-a-server/plan.md): task 01 waits for [pending/vm-01-dev02-libvirt.md](../pending/vm-01-dev02-libvirt.md).
  - [container/20261202-0142-an-environment-without-an-owner](../plans/container/20261202-0142-an-environment-without-an-owner/plan.md), `draft`: task 01 ends by asking him.
  - [host/20261031-1200-the-sdk-text-is-plain](../plans/host/20261031-1200-the-sdk-text-is-plain/plan.md), `draft`: he answers the *Choices to check* of [research/sdk-plain-text-strings.md](../research/sdk-plain-text-strings.md).
  - container/02 has three tasks `blocked`. container/05 is the parent of p12.
- Waiting on others: [claude/20261202-0142-a-hook-shows-its-outcome](../plans/claude/20261202-0142-a-hook-shows-its-outcome/plan.md) task 02 waits for the Claude Agent SDK. [pending/ahp-1-2-0-package.md](../pending/ahp-1-2-0-package.md) waits for AHP 1.2.0 on npm; npm serves 1.1.0 on 2026-12-13.
- Other open plans: host/100 and claude/20261109-2012 are `active`, and plugin/52 is `draft`. `plans.mjs` lists them.
- Briefs that wait for his word to plan:
  - [plugins-are-a-sessions-extensions.md](../briefs/plugins-are-a-sessions-extensions.md), [a-todo-app-is-the-first-agent-app.md](../briefs/a-todo-app-is-the-first-agent-app.md) and [a-crm-is-the-second-example-kind.md](../briefs/a-crm-is-the-second-example-kind.md). Plan 2 of the CRM waits for his word.
  - [agent-extensions-are-a-sessions-plugins.md](../briefs/agent-extensions-are-a-sessions-plugins.md) and [artifact-integrations.md](../briefs/artifact-integrations.md). The later integration plans wait in the brief: actions, automation and consent, Autopilot on Create PR, a window's own integrations.
  - [vs-code-shows-the-claude-context-figure.md](../briefs/vs-code-shows-the-claude-context-figure.md) waits for "plan it".
  - [the-terminal-tool-runs-on-windows-when-set.md](../briefs/the-terminal-tool-runs-on-windows-when-set.md): where the setting lives, and its name.
  - [a-bot-session-is-made-where-the-bot-is-offered.md](../briefs/a-bot-session-is-made-where-the-bot-is-offered.md), [plugin-runtimes-external.md](../briefs/plugin-runtimes-external.md), [the-change-counters-agree.md](../briefs/the-change-counters-agree.md), [the-text-a-person-reads-is-plain.md](../briefs/the-text-a-person-reads-is-plain.md), [a-tunnel-token-that-lasts.md](../briefs/a-tunnel-token-that-lasts.md), [the-policy-check-is-a-server-setting.md](../briefs/the-policy-check-is-a-server-setting.md) and [ideas/acp-resumable-doubt.md](../ideas/acp-resumable-doubt.md).
- [briefs/a-claude-login-shows-its-account-and-plan.md](../briefs/a-claude-login-shows-its-account-and-plan.md) is covered by the built plugin/20261106-0438. Delete it on his word, with a `git://` ref in the plan.
- [problems/a-client-completes-a-call-it-does-not-run.md](../problems/a-client-completes-a-call-it-does-not-run.md): `d0e1e492d` refuses a call the agent did not start, but a call the chat does not hold is still dispatched, and `pending-confirmation` was not checked. Narrow the note or close it.
- [problems/the-image-of-a-version-not-on-npm-cannot-install-a-plugin.md](../problems/the-image-of-a-version-not-on-npm-cannot-install-a-plugin.md): `8b7a85c9d` installs the sdk from the image's tarball. The `image` job passed on 0.18.0-rc.1, but whether it passed before the packages were approved is not known. Delete the note once a bump PR's `image` job is green.
- [problems/a-refused-back-turn-stays-working-in-another-window.md](../problems/a-refused-back-turn-stays-working-in-another-window.md): check it after a daemon restart.
- The API keys in his private env file were shown in a chat on 2026-11-11. Whether he rotated them is not recorded.

## Open problems

29 problem files are `open`. Two are major:

- [a-running-claude-turn-is-lost-while-the-cli-keeps-working.md](../problems/a-running-claude-turn-is-lost-while-the-cli-keeps-working.md): no sighting since 2026-10-07, held open on Softov's word.
- [a-github-mcp-sign-in-covers-ahpapps-composer.md](../problems/a-github-mcp-sign-in-covers-ahpapps-composer.md): fixed in ahpapp `b794b3d`, closes when he checks it on his daemon.

The other 27 are minor. Some wait on a choice of his: the askpass caller check, the bad meta header, a plugin option key from the environment, a plugin id with a slash, a run whose sessions run no turn, a model price on a pi row. The Windows CI flakes are gone from the list. Two test-hygiene notes remain: steering test cases that exempt whole keys, and nested-process cases that write checkpoints into the repository.

## The dev daemon

- Softov's dev daemon runs from `/github/ahpd` with `~/.config/ahpd/config-dev.json`, on ports 5180 and 37537. It runs from `src`, so a restart is all a merge needs. Never restart it or use its ports yourself. Check `git -C /github/ahpd log -1` before you ask for a restart.
- `/github/ahpd` is a shared checkout, and may hold Softov's uncommitted work. Work in a worktree from `origin/main`. Never use a bare `git stash` there: the stack is shared, and an agent's `git stash pop` once applied someone else's entry on 2026-12-19.
- An agent record that signed in from the daemon's environment needs `{ "fromEnv": "NAME" }` under its `env` since #596. Which of his records still lack it was not checked on 2026-12-13.
- A test daemon for checks: `source .project/pending/test-daemon.sh`, on port 39200. Check `ss -ltnp` before you start one, and stop it by pid.

## Tests

- Run one vitest suite at a time through the launcher: `node tools/test-run.mjs <package>`. It gives the run its own `TMPDIR` and home, as [DEVELOPER.md](../../DEVELOPER.md) says. A fresh worktree needs `node tools/schema.mjs` before the sdk suite.
- `packages/sdk/test/fixtures/wire.jsonl` is rewritten by every run and is not tracked. Never print it.
- An sdk host change is gated by the computer suite too. A change to the host's permissions or approval options is gated by every agent package's suite.
- A case that fails at random gets a problem file, to be fixed. A rerun is not the fix. A test that answers a bounded ask gives it room for Windows timers, about 15 ms a tick.
- `release.yml` runs the whole `pnpm test` before it publishes, so a flaky case can fail a tag run. After a bump, the `image` job fails until npm serves the new version.
- A PR that changes only `.project/` runs one `changes` job and skips the tests (#657). A push to main that changes only `.project/` starts no CI run (#560). Edge builds once a night at 06:00 UTC, and by hand.

## Merging

- Code goes through a PR on `ahpio/ahpd`. Show a PR's text in chat before opening it. Merge with `gh pr merge <n> -R ahpio/ahpd --admin --merge`, only on Softov's word.
- `check` and `check-windows` must both be green before a merge. No ruleset requires them.
- `gh pr checks` has no `--json` here, and `gh pr edit` fails. Read a job's log with `gh api repos/ahpio/ahpd/actions/jobs/<id>/logs`, and set a PR body with `gh api repos/ahpio/ahpd/pulls/<n> -X PATCH -F body=@<file>`.

## Builders

- Builders run as ahpd sessions over the MCP tools, each in a worktree. Since 2026-12-05 they run on the `claude` agent with `opus`, `worktree: false`, and `config: { "permissionMode": "dontAsk", "permissions": { "allow": ["Read", "Edit", "Write", "Bash", "Grep", "Glob"], "deny": [] } }`. Without `dontAsk` a session stops on permission prompts. A builder commits each task and stops on any fork its answers do not decide.
- A builder on DeepSeek no longer fails when its tools change between turns, since CLI 2.1.346. DeepSeek's `402 Insufficient Balance` stops a builder, which goes on after a top-up with `continue`.
- A builder's notice of a finished background command can be lost. Builders run the final suites in the foreground.
- A turn that a background notice started once failed to ask a question with `No turn is running to ask in`. Park the question and ask at Softov's next message.
- `list_agents` drops an agent that failed to open, with no reason. `get_session_context` once answered an empty transcript for a finished turn; the CLI transcript on disk had it.

## Open findings with no brief yet

- Each read of the session list starts one server per ACP preset that has `session/list`. A fix would answer from the record and ask the servers only on a refresh.
- A restored ACP session shows the host's added first-prompt text as the person's own words, in Codex and Gemini.
- `/mcp` keeps no session, so an MCP client is not a row in `x-ahpd-clients`. Softov likes an `Mcp-Session-Id` for it.
- The policy form saves a row that can do nothing: a `deny` with limits, or an empty `match`. A row's `pool` and a limit's `pool` are two things under one word.
- `@` lists files in a git folder, and nothing elsewhere, on a daemon whose PATH has no `rg`. A bundled `rg` and a notice to the client are open: [briefs/at-lists-files-without-rg-on-the-path.md](../briefs/at-lists-files-without-rg-on-the-path.md).
- An ACP server's stderr line with no level, such as gemini's, is logged at info.
- A Copy button beside a view's link needs a client-side copy action across ahpd's view checker, ahpw and ahpc.
- Two comments in `packages/sdk/src/host/tooling.ts` still name `heldAs`, which #191 removed.

## Outside this repository

- ahpc's `cli/20261112-0821-create-session-waits-on-progress` is `planned` and can be built. A create that makes no machine sends no progress, so ahpc keeps its timeout for it.
- ahp-review has no remote. Its tree has edits that are not committed, among them `briefs/ahpd-merge-notes.md`. What ahpc lacks against ahpd is in `ahp-review/briefs/ahpc-catch-up.md`.
- ahpw's brief for the alert list and the switch needs a mockup before its plan. Until then ahpw's pages read `health`, which ahpd no longer sends.

## By Softov's hand

The checks in [pending/](../pending/), 44 files. [triage.md](../pending/triage.md) orders them, as checked on 2026-11-09. A check's file is deleted when it passes, so each file there still waits.
