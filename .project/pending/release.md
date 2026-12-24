---
title: What a release needs before its tag
---

# What a release needs before its tag

`v0.17.1` is released, and npm serves the 13 packages at `latest: 0.17.1`, and `next: 0.18.0-rc.1`. Status at 2026-12-20.

A pushed `v*` tag runs [release.yml](../../.github/workflows/release.yml) and stages every package. The tag comes last, and only on Softov's word.

## 0.18.0

A new minor, from main at `74ccb3f41`, with an rc first and ahpw's rc after the sdk's.

Status on 2026-12-23: steps 1 to 4 are done. `v0.18.0-rc.1` (run 50570987189) and ahpw's `v0.12.0-rc.1` (run 50582854713) are approved and on npm under `next`. Softov chose on 2026-12-23 to release 0.18.0 with no rc.2, though #777 to #791 merged after rc.1, among them the first `@ahpd/messaging`, `@ahpd/whatsapp` and `@ahpd/flow`, which no rc has carried. Step 5's bump is on the branch `release/0.18.0`.

1. What is in it, from #752 to #773: shared account plan usage and `Session.watched` (#757), ACP usage keys (#758) and Codex quota (#759), the DeepSeek and OpenRouter templates (#761), a pull request for each session and `ahp_resource` through plugin providers (#763), `clientToolTimeoutMs` at `0` and `ask_user` cancelled on abort (#764), the refused restart as `-32009` (#769), the minute limit under a plugin usage store (#770), `ahpd join` and a 5xx (#771), `@` without ripgrep (#773), the Windows update's plugin root (#766), and `@ahpio/sandbox-runtime` 0.0.84 (#765, #767).
2. The rc.1 bump to `0.18.0-rc.1`: every package, the sdk peer `>=0.18.0-rc.1 <0.19.0-0`, the compose file's tag and default and DOCKER.md's tag URLs on `0.18.0-rc.1`, a new page `docs/updates/v0_18.md`, and a dated `## 0.18.0-rc.1` section.
   A dry run of `release.yml` passes on its branch.
3. The tag `v0.18.0-rc.1` on main after the PR merges, on Softov's word, then his approval of the 13 packages, `sdk` first.
   Pass: `npm view @ahpd/sdk dist-tags` gives `next: 0.18.0-rc.1`.
4. ahpw `0.12.0-rc.1` follows the sdk rc: `@ahpd/sdk` at `0.18.0-rc.1`, its peer `>=0.16.0 <0.19.0-0`, and `v0.12.0-rc.1` on Softov's word.
5. 0.18.0 after a working day on the rc, as 0.17.0 did: the bump to `0.18.0`, the compose default on `0.18`, the notes' sections folded into one `## 0.18.0`, the tag on his word, and ahpw `0.12.0` right after.
   The notes add #781, #782, #783, #786 to #789 and #791, with the bots' reach in Upgrading. #777, #778 and #790 are notes only.
   Pass: `npm view @ahpd/sdk dist-tags` gives `latest: 0.18.0`, and the release says 16 packages.

## The first release of messaging, whatsapp and flow

Softov chose on 2026-12-21 to publish `@ahpd/messaging`, `@ahpd/whatsapp` and `@ahpd/flow` in the next release, and `PUBLISHED` in [release.yml](../../.github/workflows/release.yml) names them.
npm stages only a package that has a trusted publisher, and a package gets one only after it is on npm.
On 2026-12-22 Softov published a placeholder of each, so the names exist and their trusted publishers could be added: npm serves `0.0.0-stage` and `0.0.1`, with `latest: 0.0.1`.

1. Each placeholder is deprecated, so an install of `latest` before 0.18.0 says to take `@next`: `npm deprecate "@ahpd/<name>@<=0.0.1" "Placeholder, not a working package. Install @ahpd/<name>@next."`.
   Pass: `npm view @ahpd/flow@0.0.1 deprecated` prints the message. On 2026-12-22 it printed nothing.
2. The release run stages the three with the others. A run that fails on one of them for its trusted publisher needs `npm trust github @ahpd/<name> --file release.yml --repo ahpio/ahpd --allow-stage-publish -y` again.
   Pass: the release says 16 packages where it said 13, and `npm view @ahpd/flow dist-tags` gives `next` at the release's version.
3. `latest` stays on the placeholder until 0.18.0 stable moves it.

## 0.17.1

ahp-desk's host list was refused by 0.17.0's origin rule, so the desk showed every host as unreachable.

1. #749: `clientOrigins` admits `ahpio://localhost` and `http://ahpio.localhost`, the origin of ahp-desk's own pages from 0.4.0.
2. The bump to `0.17.1`: every package, the sdk peer `>=0.17.1 <0.18.0-0`, the compose file's and DOCKER.md's tag URLs on `v0.17.1`, and a dated `## 0.17.1` section in the notes.
   The compose default stays `0.17`.
   A dry run of `release.yml` passes on its branch.
3. The tag `v0.17.1` on main after both merge, on Softov's word, then his approval of the 13 packages.
   Pass: `npm view @ahpd/sdk dist-tags` gives `latest: 0.17.1`.
4. ahp-desk 0.4.0 right after, with ahpw 0.11.0 and its pages on `ahpio`.

## Before 0.17.0

The order: an rc from main, a working day on it with ahpw's rc, then 0.17.0, and ahpw 0.11.0 right after it.

1. The rc.1 bump, as `e8e521820` did for 0.16.0-rc.4: every package at `0.17.0-rc.1`, the sdk peer `>=0.17.0-rc.1 <0.18.0-0`, the compose file and DOCKER.md on `0.17.0-rc.1`, and a dated `## 0.17.0-rc.1` section in `docs/updates/v0_17.md`. A dry run of `release.yml` passes `parts`, `release` and `image` on its branch.
2. The tag `v0.17.0-rc.1` on Softov's word, then his approval of the 13 packages, `sdk` first. Pass: `npm view @ahpd/sdk dist-tags` gives `next: 0.17.0-rc.1`.
3. [The ahpd part check](the-ahpd-part-of-a-release.md) on rc.1. The part's locks resolve fresh from npm at the release run: [the-ahpd-part-runs-dependencies-ci-did-not-test.md](../problems/the-ahpd-part-runs-dependencies-ci-did-not-test.md).
4. ahpw on the rc: `@ahpd/sdk` at `0.17.0-rc.1`, its peer `>=0.17.0-rc.1 <0.18.0-0`, and `v0.11.0-rc.1` on Softov's word.
5. The rc.2 bump, as the rc.1 bump did, with the notes for #730 to #741. A dry run of `release.yml` passes on its branch. The tag `v0.17.0-rc.2` goes on Softov's word, then his approval of the 13 packages. Pass: `npm view @ahpd/sdk dist-tags` gives `next: 0.17.0-rc.2`. ahpw's rc.1 peer `>=0.17.0-rc.1 <0.18.0-0` takes rc.2, so ahpw needs no rc of its own.
6. The rc.3 bump, with #743 and #745: a client sees a newer ahpd, which ahpw 0.11 shows with Update. A dry run passes on its branch. The tag `v0.17.0-rc.3` goes on Softov's word, then his approval of the 13 packages. ahpw `0.11.0-rc.3` follows, built against sdk rc.3.
7. Softov runs his daemon on `0.17.0-rc.3` with ahpw's rc for a working day: VS Code, ahpc, ahpapp, bots, the ACP sign-in and install, and a plugin's grants. Pass: he says the day covers the release. Fail: a problem he names, which gets a problem file and a fix, then rc.4.
8. ahpapp main is checked on his daemon against the GitHub MCP sign-in, and [a-github-mcp-sign-in-covers-ahpapps-composer.md](../problems/a-github-mcp-sign-in-covers-ahpapps-composer.md) closes when it passes.
9. The bump to `0.17.0`: every package, the sdk peer `>=0.17.0 <0.18.0-0`, the compose file and DOCKER.md on `0.17`, the page's `date`, and a dated `## 0.17.0` section in the notes. A dry run of `release.yml` passes on its branch.
10. The tag `v0.17.0`, on Softov's word, then his approval of the 13 packages. Pass: `npm view @ahpd/sdk dist-tags` gives `latest: 0.17.0`.
11. ahpw `0.11.0` right after: ahpw 0.10.0's peer stops below 0.17, and the image installs `@ahpd/web` by default.

## Done for 0.17

- **rc.1 and ahpw's rc.1.** #729 merged on 2026-12-12, and `v0.17.0-rc.1` was pushed on Softov's word. Softov approved the 13 packages, and npm serves them under `next`. ahpw #194 merged, and `@ahpd/web 0.11.0-rc.1` is on npm under `next`.
- **rc.3 and ahpw's rc.3.** #746 merged on 2026-12-15, and Softov approved `v0.17.0-rc.3`. ahpw #198 merged, and `@ahpd/web 0.11.0-rc.3` is on npm under `next`.
- **The notes for 0.17.0.** #747 folds the rc sections into one 0.17.0 section, with the good stuff and Upgrading.
- **Softov's call on 2026-12-16.** He asked for 0.17.0 after rc.3: "lets publish 0.17". Steps 7 and 8 and the part check's steps 2 and 3 were not run on a 0.17 rc.
- **rc.2 and ahpw's rc.2.** #742 merged and `v0.17.0-rc.2` was pushed on 2026-12-14. Softov approved the 13 packages. ahpw #196 merged, and `@ahpd/web 0.11.0-rc.2` is on npm under `next`.
- **After rc.1.** #730 to #741 merged on 2026-12-13 and 2026-12-14. The rc.2 notes hold each one a person would see. #741 fixes #740: a spent key falls through to the next connector.
- **The notes and the built plans.** #726 merged on 2026-12-12: the notes for the PRs that had none, 15 plans closed as built, and Softov's answers on three problems.
- **Dependencies.** #727 merged on 2026-12-12: the agent packages, the security floors, the parts, Node 24.24.0, and `@ahpio/sandbox-runtime` `0.0.83-ahpio.1`. `pnpm audit` finds nothing.

## Done

- **0.15.0 and ahpw 0.9.0.** Softov chose the order on 2026-11-20.
  - The notes PR #389, the fixes #393 and #396 and the release PR #394 merged on 2026-11-20. Dry run 44842989304 passed `parts`, `release` and `image` on the release branch.
  - Softov's working day on ahpw and ahpd since 2026-11-19 stood for the checks by hand in *Before 0.15.0*. His words on 2026-11-20: "No, the working day covers it".
  - `v0.15.0` is on `3bf557618`, pushed on Softov's word. Release run 44846720007 passed `parts`, `release` and `image`, and Softov approved the 13 staged packages. `npm i @ahpd/server@latest` in an empty folder says `0.15.0`, and `ghcr.io/ahpio/ahpd` has `0.15.0`, `0.15` and `latest`.
  - The ahpw PR #107 set `@ahpd/sdk` to `^0.15.0`, with the peer `>=0.15.0 <0.16.0-0`, and merged as `d968e1f`. `v0.9.0` was pushed on Softov's word, and release run 44852565143 passed. Softov approved the staged package, and `ahpd plugin install @ahpd/web` installs 0.9.0 beside sdk 0.15.0.

- **The check by hand.** Softov made `compclau` again on 2026-11-19. Its first failure was the sign-in, and a session with a connector worked.
- **The fixes before 0.15.0.** Nine problems were fixed by seven plans, merged on 2026-11-18 as #377 to #383. Each plan is `built`, and its `implemented.md` holds the checks: host/20261118-1043, plugin/20261118-1103, host/20261118-1104, daemon/20261118-1105, plugin/20261118-1106, container/20261118-1107 and container/20261118-1108.
- **The built plans closed** on 2026-11-18, on Softov's word: the three tunnel plans, daemon/20261118-0603, host/20261118-0603, host/20261116-1714 and plugin/20261116-1816. The tunnel plans' checks by hand passed on 2026-11-18.
- **The rc.4 release.** #376 sets `0.15.0-rc.4` and holds the notes for #321 to #375. Dry run 44258114344 passed on its branch. Its PR's `image` failed only because npm did not serve `@ahpd/sdk@0.15.0-rc.4` yet. After the update, npm warns of one zod advisory in `@vscode/sandbox-runtime`: its fix is [plans/container/20261121-2250-the-sandbox-runtime-is-ahpios-fork](../plans/container/20261121-2250-the-sandbox-runtime-is-ahpios-fork/plan.md).
- **After rc.3.** Four PRs merged on 2026-11-13:
  - PR #321 makes a bot talk one session, with a Back chat for each bot and person.
  - PR #322 lets a bot answer on a host with no users.
  - PR #323 sends each operation's text plain, in the client's language.
  - PR #324 fixes three dev container cases that failed at random on Windows.
- **The rc.3 approval.** Softov approved the 13 staged packages on 2026-11-13, and npm serves `0.15.0-rc.3` under `next`. Main's CI run 43442023450 passed `image` on its second rerun after that.
- **The rc.3 release run.** Run 43394827388 passed `parts`, `release` and `image` on 2026-11-13. It passed 9697 tests and staged the 13 packages under `next`. The staged `@ahpd/computer` holds `images/digests.json` with 17 entries, the first tag run of the digest pin of #315 ([container/20261113-0408](../plans/container/20261113-0408-a-part-is-pulled-by-its-digest/plan.md)).
- **The rc.3 bump.** #320 sets `0.15.0-rc.3` and holds the notes for #315 to #319. Dry run 43389493385 passed `parts`, `release` and `image`. Its PR's `image` job failed only on `@ahpd/sdk@0.15.0-rc.3`, which npm does not serve yet.
- **After rc.2.** Five PRs merged on 2026-11-13:
  - PR #315 pulls a part by its digest.
  - PR #316 moves the ahpd part to the last release on npm.
  - PR #317 puts back the Activepieces marks.
  - PR #318 bumps ten parts, the ahpd part to `0.15.0-rc.2`.
  - PR #319 lets a part on a prerelease take a newer one.
- **The image and the parts are public.** Softov made `ghcr.io/ahpio/ahpd` and the 17 part packages public on 2026-11-12. An anonymous read of each answers 200.
- **0.15.0-rc.2 on npm.** Softov approved the 13 staged packages on 2026-11-12. `npm view` gives `next: 0.15.0-rc.2` and `latest: 0.14.0` for each. `@ahpd/server@next` installs in an empty folder and says `0.15.0-rc.2`.
- **Main's CI after the approval.** The `image` job of run 43357606552 passed on its rerun, so `check`, `check-windows` and `image` are green at `150983cbe`.
- **The 0.15.0-rc.2 tag run.** Four PRs merged on 2026-11-12. PR #311 is the release notes, #312 the downgrade check read as semver, #313 the bump and #314 a flaky case. Dry run 43347391118 passed on the tree of `8db0b85b5`. Release run 43354150219 passed 9679 tests, staged the 13 packages under `next`, and pushed `ghcr.io/ahpio/ahpd:0.15.0-rc.2` and `:next`.
- **The release run's limits.** #313 runs the tests under `timeout 1500` and the job under 45 minutes. The first rc.2 dry run, 43336912861, reached the old limit of 600 s.
- **The ahpd part at 0.15.0-rc.1.** #313 moves it from 0.8.0, so the release pushed `ghcr.io/ahpio/ahpd-part/ahpd:0.15.0-rc.1-<hash>`.
- **npm trusts `ahpio/ahpd`.** Softov ran the 13 `npm trust github <package> --file release.yml --repo ahpio/ahpd --allow-stage-publish -y` commands, one for each package of `PUBLISHED`, on 2026-11-12. `-y` answers the command's confirmation.
- **The move to `ahpio/ahpd`.** #290 merged on 2026-11-11: each package's `repository` names `ahpio/ahpd`, and the machine parts come from `ghcr.io/ahpio`.
- **ahpw on the release candidate.** ahpw `aec9fd3` sets `@ahpd/sdk` to `^0.15.0-rc.1`, and `@ahpd/web 0.9.0-rc.1` is on npm.

- **The daemon on main.** Softov restarted the dev daemon on `4b5e1290` with `httpApi` and `modelApi` set, on 2026-11-04, and it works.
- **The release.** Run 41892315275 staged all 13 packages under `next`, and Softov approved them on 2026-11-04. `npm view` gives `next: 0.15.0-rc.1` and `latest: 0.14.0` for each. `@ahpd/server@next` installs in an empty folder and says `0.15.0-rc.1`.

- **The bump.** #231 sets `0.15.0-rc.1` in every published package. The update test takes a pre-release version.
- **A dry run.** Run 41876504603 on the bump branch: tests, build, pack and ranges pass, and the channel is `next`.
- **ahpw on the packed candidate.** ahpw at `acdcdb1`, with the packed `@ahpd/sdk 0.15.0-rc.1`, passes its typecheck and 756 tests.
- **The release notes.** [v0_15.md](../../docs/updates/v0_15.md) holds 0.15.0-rc.1, dated 2026-11-04 in #233, with the unreleased 0.14.1 section moved into it, and #149 to #229. Set the page's `date` when 0.15.0 is tagged.
- **The restart flag in ahpw.** ahpw #46, merged on 2026-11-04, reads `ahpd.restartNeeded` from the root config values.
- **The seven open problems** of the reviews of 2026-11-03 and 2026-10-20, fixed in #225 to #228.

## Before 0.15.0

- **A working day.** Softov uses the daemon on main for one working day: ahpw, VS Code, ahpc, bots, sessions and the tunnel. A fault is a problem file or a fix before 0.15.0.
- **The Compose tag.** The bump sets the default `AHPD_TAG` in [docker/compose.yaml](../../docker/compose.yaml). A stable version takes its `X.Y`, such as `0.15`, and a pre-release takes the full version. The tag check in `release.yml` refuses a tag that the file does not name. The image and the parts on `ghcr.io/ahpio` are public since 2026-11-12.
- **The checks by hand.** [triage.md](triage.md) orders them. The ones for features a user meets first:
  - [cofold-resume-checks.md](cofold-resume-checks.md). The Claude resume passed on 2026-11-09, and the pi resume on 2026-11-10.
  - [host-1347-mcp-checks.md](host-1347-mcp-checks.md), the tools at `/mcp`.
  - [update-checks.md](update-checks.md).
  - [macos-checks.md](macos-checks.md) and [daemon-41-windows-checks.md](daemon-41-windows-checks.md), for the install on macOS and Windows. The install on Linux passed on 2026-11-09.
  - The grant role editor in ahpw: the subjects of #205, such as `operation`, `tunnel` and `client`, show and save. No file yet.

## Not in this release

- Six major problems wait for 0.16, by Softov's choice for 0.15.0, and each says so in its *Fix*. `globalAutoApproveEnabled` keeps VS Code's meaning: [global-auto-approve-keeps-vs-codes-meaning.md](../decisions/global-auto-approve-keeps-vs-codes-meaning.md).
- **AHP 1.1.0.** 0.15.0 speaks AHP 1.0.0, as rc.2 does, and AHP 1.1.0 goes in 0.16 (Softov, 2026-11-13). `@microsoft/agent-host-protocol@1.1.0` is on npm since 2026-11-13. Plan host/117 covers four of its changes and was read against the protocol on 2026-10-22, so 0.16 starts with a new read of it.
- **The ahpd part as the release's own build.** [container/20261125-0130](../plans/container/20261125-0130-the-ahpd-part-is-the-releases-own/plan.md) and [container/20261125-0131](../plans/container/20261125-0131-a-box-with-no-internet-gets-a-copy/plan.md) are planned for 0.16.
- MayCXC's `host/124-an-agents-shell-is-a-terminal-the-person-sees` is not merged. Main has its features from the four host/20261103-1620 plans.
- `plans.mjs` lists the `active` and `draft` plans. None is needed for the release.

## When npm rejects a release

The image and the parts are pushed before the packages are approved on npm, so the image can offer a version that npm does not.
Remove the tags from the image by hand on its package page when the release is refused there.
Then `docker pull` and `npm i` name the same versions.
`latest` is the one tag that a pre-release must never carry, as npm refuses a pre-release under it.
