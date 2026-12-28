# Patches this fork carries over upstream

Seeded 2026-11-24 from #38158 (@dev/6, per @cto 193269b5 / b443133f); completed 2026-11-24 by
@dev/1 from the 70-patch rebase census (#38120).

This list measures the operator's "zero patches" target. Each carry row names the behavior,
its commits on beorn `main`, its issue and its upstream status. The replacement rows account for
behavior we now take from ahpio/ahpd even when our original commits remain in Git history.

Moved from `hh/integration` to `main` on 2026-11-25 by @dev/6 (@cto 882d5e88): `main` is the release line, so the
list of what we carry lives here. Every row names commits on `main`. A row whose change is still only on
`hh/integration` says `not on main: <sha>, awaiting its author's PR` and is not counted as carried. A patch that
reached `main` under a different hash names the `main` commit, with the `hh/integration` one after it.
`hh/integration` is retired by its owner under the branch-cleanup rule once no commit of it is missing from `main`.
On 2026-11-27 `bdfc82e75` merged `hh/integration` into `main` (#38983, @cto 200ee90a, 8db35be8), so it is an ancestor of `main` and
takes no further commits; new ahpd work targets `main`. A row naming an `hh/integration` commit reached `main` through that merge.

Upstream status is one of:
- `PR pending card` — upstream text is ready and is posted only on the operator's upstream card;
- `posted <url>` — an upstream PR exists;
- `not upstreamable: <reason>` — the change exists only for our fork, with the reason;
- `upstream ask not written` — checked and absent upstream, plausibly upstreamable, but nobody has
  written the ask yet (the remaining work on the zero-patch target).

## What was measured (2026-11-24, @dev/1)

- measured on `origin/hh/integration` at `adcbeece7` (the tip before #38158's `535303cf5` landed), 70 non-merge patches over `upstream/main` `41dcfaa0b`
  (merge-base `e5776651`), plus 13 merge commits. 82 commits ahead, 436 behind.
- **0 of 70 are upstream already.** `git cherry upstream/main` is `+` for all 70 (no patch-id
  match), and no upstream commit names the issues this stack carries (34599, 34945, 35117, 35154,
  37250, 37272, 37426, 37472, 37577, 37603, 37753 — zero hits).
- Each row below was also checked by symbol: the identifiers the patch introduces are absent from
  `upstream/main` (`custodyRecord`, `CustodyState`, `HAB_ACP_HOST_SERVICE_IDENTITY`, `spawnGuard`,
  `settleInitialPrompt`, `initialPromptTurns`, `tryAcquireFlock`, `serviceIdentityEnvironment`,
  `AppendJsonlOptions`, `successfulOpening`, `openedMeta`, `joinedSessionIds`, `unlistedIds`,
  `preserveProviderSession`, `heldAgentTurns`, `listedFolder`, `HOST_RETRY_FIRST_MS`,
  `stoppingChats`, `runSessionExclusive` — all absent). `createOnly` exists upstream only in the
  bot/computer packages, not in `records`.
- One behavioural twin was checked and rejected: upstream `93b232b89` "a turn the host ends settles
  its automation run" settles an *automation run*; ours (`af158c8b1`) settles the *initial prompt*
  durably and does not exist upstream.
- Rebase: `dev1/ahpd-catchup` replays all 70 plus 4 repair commits (`fix: repair three merge
  defects left by the upstream rebase`, `fix: one overrides map in pnpm-workspace.yaml…`,
  `fix(server): take @bearly/durable-file from the registry build…`, `fix(agent-acp): one
  @bearly/durable-file, 0.2.0, for the whole tree`) and `fix(acp,test): settle rebase conflicts of
  intent and two waits that raced our slower start`. The repairs are rebase artefacts, not
  behaviour; they are not counted as patches.

### Re-measured 2026-11-25 (@dev/1, #38436 first pass)

- measured on `origin/main` at `8b2925b18` over `upstream/main` `ca66aafab`: **108 non-merge
  commits carried, 0 upstream-equivalent** (`git cherry upstream/main origin/main` is `+` for all
  108), so this pass offers no drop: nothing we carry has reached upstream by patch-id.
- 100 shas were already named here. The 29 whose change had no row are added below.
- At this census, 16 named shas were outside the measured `main`. Nine were hh/integration twins
  paired on their rows. The other seven were the five #38233 commits, `c6f74e9d0` and `535303cf5`.
  `c6f74e9d0` has since landed through `bdfc82e75`.
- 3 more hh/integration-only fixups had no row and landed in this pass: `7eb7aae9a` with the #38233
  row (PR #22), `173a6ff76` and `c24cccacf` under Rebase repairs and test-only fixups (PR #24).
- The 29 newly rowed commits split 24 `upstream ask not written` and 5 `not upstreamable` (2 of them
  the users-read census harness, 3 our own process and ledger docs). No new upstream card is implied.
- Re-measured 2026-11-26 (@dev/4, #38436): 190 carried over upstream/main `1f3168c22` (origin/main `7b49d0cbb`, 0
  upstream-equivalent); 74 had no row and are now rowed, in 30 rows: 25 `upstream ask not written`, 47 `not upstreamable`
  (our customer-host install, deploy driver, release builder, the Hightea services package, our own docs), and 2 `posted`
  (plugin channel operations, ahpio/ahpd#474, which upstream carries under its own hash). A row naming a PR merge commit
  counts that merge's `^1..^2` commits as rowed.

### Re-measured 2026-12-03 (#40063)

- Fork `main` at `586b8b455` and upstream `main` at `3e0571ea7` share the `v0.16.0` release
  commit `ed9ca3252`. Git counts 392 upstream-only commits and 747 fork-only commits, including
  merges. `git cherry` finds 504 fork-only non-merge commits with one exact patch-id match.
- The first integration checkpoint takes upstream through `d64804043`, including
  [PR #563](https://github.com/ahpio/ahpd/pull/563) at `ad79ec294`. Its commit `e52ddb49b` matches
  fork `f5643b378` and supplies the same ACP image-reference diagnostics. The original fork commit
  remains in history.
- Upstream advanced during integration to `8f79f6f90` with two documentation commits in
  [PR #661](https://github.com/ahpio/ahpd/pull/661). The integration includes all 394 commits
  past the common release and preserves the prior fork tip in its first-parent history.

Small changes to verify on an upstream-only checkout before proposing:

- Keep the review snapshot's temporary Git index beside its staging directory. Use the
  staged-subdirectory review acceptance test. [Upstream PR #604](https://github.com/ahpio/ahpd/pull/604)
- Apply the credential-name filter to inherited names from both the direct SDK call and the
  default child environment families. Use the environment and shell fixtures. [Upstream PR #596](https://github.com/ahpio/ahpd/pull/596)
- Keep folder declarations out of `askRules` and use the authorized path for the final
  no-follow read. Check the users-file, full read and ranged read paths. [Upstream PR #637](https://github.com/ahpio/ahpd/pull/637)

## Patches

### Agents: a hab seat's row names the one conversation it runs

- `d8ecf04a3` · new optional engine hook `publishedSessionOf(record)` (`types/agents.ts`), read by `agents/channel.ts` `row()` off the record as stored, never the vault, and published as `session: { key, uri }`; put still drops unknown fields. agent-acp's `env` schema keeps `HAB_ACP_SESSION_URI` and `HAB_ACP_CHAT_URI` plain by name (identifiers the host already serves as `resource` and `defaultChat`); every other variable stays vaulted, `HAB_ACP_SESSION_ID` and `HAB_ACP_PID_PREFIX` included. agent-acp answers the hook for a record with `HAB_ACP_PID_PREFIX` and a plain URI; a record stored with the URI as a `$secret` reference publishes none until it is put again. Test: `agent-acp-published-session.test.ts` (real daemon over stdio, restart included). · hh #43361, hh #43311 (@cto 6449d314, f676ddfc) · the hook is upstreamable (upstream ask not written); the agent-acp half is not upstreamable: it speaks hab's `HAB_ACP_*` child protocol.

### agent-claude: a token that arrives while the CLI is spawned reaches it

- `78cbf3246`, `03052e3f8` · `session/servers.ts`: a client's token that finds no CLI query (none yet, or one still being spawned on the set before it) is put on the session's set as before and kept in `held`; `reconcileMcpServerEnablement`, which each send runs once its CLI is open and before the prompt, re-declares the set and reconnects each held server. Every case where `authenticated` takes no token now logs a warning naming the case, never the token. · hh #42590 (@cto/hightea: no silent drop; a token before the server entry is held and applied) · upstream ask not written

### agent-claude: a turn whose server holds no token says so, as the host

- `dfd1a8f7c`, `0cac0303b` · `session/servers.ts` `toolsUnavailable`, read by `session/turns.ts` after the send's reconcile: each enabled server that waits for a client's token (one marked `requiresClientToken`, or one the CLI reported `needs-auth`) and holds none on the turn gets one line, `[host] tools unavailable: <name> (<reason>)`, in the turn's host instructions, which the CLI takes through the `UserPromptSubmit` hook as context the person did not type. The reasons are the session's own facts: no token reached the server, its token ran out (`lapsed`), or the server is not using one it was given (new `unapplied` set: the running CLI did not connect again with it, or the server asked for a sign-in again after it was applied). The name is the host's configured server key, kept as written, with control characters replaced and a 64-character limit (`shownServerName`). No token, header or URL is in the line. · hh #42655 (@cto/hightea GO a7839709: one prepended block, a host marker, the three fixed reasons) · upstream ask not written (listed for hh #42657)

### agent-claude: a message or a stop in a turn's last moment

- `c8ad2a21e` · `session/query.ts`: the turn's end is written only after the CLI's context figure is there and a second look at the chat. A steering message that came meanwhile keeps the turn open and is answered in it; before, it left the queue unanswered, with no sign. A stop that came meanwhile stands; before, the turn was in the history twice. The figure is still asked after the CLI's result. Test: `agent-claude-late-steer.test.ts`, the two cases "while the CLI is asked for its context". · hh #48421 · upstream v0.18.0 has the same code; upstream ask not written

### Git in a session's folder

- `f09ada210` · `packages/server`: option `sessionChanges` (`off` by default; `git` is upstream's behaviour). Off gives the host no change source, so no `git add` or `git diff` runs in a session's folder at its start or a turn's end. Test: `session-changes.test.ts`, a real daemon with a logging git. · hh #48757 · upstream always takes the snapshots; upstream ask not written
- `7a15c9b1d` · `packages/sdk/src/repo/hardened.ts`: hooks, external diff, text conversion and the signature check are off for every git the host runs, and a folder's filter settings are replaced by the person's own of that name, or by nothing. `runGit` takes `input` and returns nothing; `gitEnvironment` is for a caller that starts its own git. A folder with git-lfs only in its own settings gets pointer files, and hooks a repository sets up for new worktrees do not run. Tests: `git-hardened.test.ts`, "a program the folder names". · hh #48757 · upstream runs them; upstream ask not written
- `f91324a9b` · the same file, `worktrees.ts` and `packages/computer`: the same for every program of a connection, a signature, a merge or housekeeping (`core.sshCommand`, `remote.*.uploadpack`, `receivepack` and `vcs`, `core.gitProxy`, `core.askPass`, `credential.*helper`, `gpg.*program`, `merge.*.driver`, `gc.recentObjectsHook`, `ext::`). A subcommand run without the look at the settings has no network, so a partial clone's missing object is not fetched by one. A new worktree made without a folder's own filter says so in the log. Tests: the same block. · hh #48757 · upstream runs them; upstream ask not written
- `d3df96180` · `packages/sdk/src/repo/hardened.ts`: the look at the folder's settings takes in every repository the index holds, before `add`, `rm`, `stash` and a read with `--ignore-submodules=none`; `checkout` is `--quiet`. Tests: the same block, "a repository … down". · hh #48757 · upstream runs a nested repository's filter; upstream ask not written

### Lists: a kind's refusal reaches the reader, never an empty list

- `8a186ca82` · `listRefusal(code, message, facts)` and `refusalOf` (`packages/sdk/src/lists/refusal.ts`, a `Symbol.for` mark so a plugin built against another sdk copy is still understood). In `lists/channel.ts` `rowsOf`, a kind's refusal refuses the subscribe with `{ refused, kind, facts }`; any other throw stays a warning beside the other kinds' rows. The live instances path still warns. · hh #42497 step 1 (hh #42481, @cto 5325c3b0 condition 4) · upstream ask not written.
- `374bec012` · a comment in `host/admission.ts` `admit`: Hightea's host plugin start probe (`<list>://?sort=`) depends on admission checking a subscribe's grant before the list channel parses its query. Keep that order, or tell hh #42481's owner. · hh #42481 (@cto 78be9026) · not upstreamable: documents a fork consumer's dependency.

### Lists: an `any` filter, and one matcher for the snapshot and each change

- `4a9cc5492` · `ListFilterType` gains `any`: a filter over a field holding several values (an `array`) matches a row when any one of them is asked, so a row listed in two places answers a query for either; single-value `enum` and `boolean` filters match as before (`types/lists.ts`, `plugins/validate.ts` `LIST_FILTER_STEPS`, `lists/channel.ts` `takesPart`/`matches`). `rowsOf` keeps only the rows `matches()` passes, the function a change is sent by, so a snapshot and a change never disagree and a kind may answer more than asked. · hh #42498 (@cto/hightea 813f6612) · upstreamable: offered with the other list changes once the operator says yes (#42657).
- `d64e39041` · a list's `ahpd.channels` entry carries `filters: [{ field, type, channel? }]`, copied from its `registerList` declaration (`channel` only on a `uri` filter), so a client draws a list's filters without asking for them; a plain channel carries no `filters` key. New optional `PluginChannel.filters()` (`types/plugin.ts`), set by `lists/channel.ts` and read by `host/root.ts` `advertisedChannels` beside `kinds()`. · hh #42498 (@cto/hightea 65f7b298) · upstreamable: offered with the other list changes once the operator says yes (#42657).

### Lists: page the merged list without losing an in-flight change

- `c2e01d98d` · The list declaration's `page` sets the maximum and default size. `limit` can request a smaller page. The host merges the existing kind reads, signs an opaque continuation for the same list, query and size, and rechecks source access on every page. Changes during the first read use the host's existing replay sequence. Exact string filters use the existing `value` type. · hh #42497 steps 2–3 and the in-read update witness · upstream ask not written.

### Lists: a missing value stays last in a descending sort

- `e090136fb`, `3390d91c8` · `packages/sdk/src/lists/channel.ts`: a missing value (`undefined` or `null`) sorts last in both directions — `compare`'s "missing goes last" answer is not multiplied by the sort direction in `positionCompare`, `afterSource` and `rowsOf`, so a list sorted `-updatedAt` keeps undated rows last and the pages and cursors agree with the unpaged order. Tests: `list-channel.test.ts` "sorts a missing Updated time last ascending and descending, unpaged", "reads every row exactly once through pages, across the step from dated to undated", "opens on the newest dated issues with 29,482 made-up issues". · hh #45584 · upstream ask not written (upstream v0.18.0 still puts a missing value first in a descending sort)

### Host: withdraw a spent inbox wake at queue admission

- `a359df7f` · written on the #40560 branch. Add one optional embedder check for local queued messages from an authenticated root client. Commit a withdrawal only against the same reserved head, using `chat/pendingMessageRemoved`. Unknown, failed, or timed-out checks preserve delivery. The embedder owns settlement and membership. · #40560 · upstream ask not written.

### ACP: stored reads, listings and deletes follow a rewritten record

- `8c55a25d9` · the host keeps the agent it opened when its record is rewritten, and only a session's turn read the record again (`presetOf`). The server of a stored read, a listing, a find or a delete on this host is now spawned from the record as it reads then (`recordNow` in `catalog.ts`), one in a machine is not; what the catalogue remembers stays with the options of the opening, which sessions share, and a read that is out during the rewrite ends on the server it began on. An hh account move rewrites the record of a stopped seat: without this the host read the conversation on the old account, where codex also appends to the copy left behind, and a delete removed that copy and left the live conversation. A record that cannot be used refuses the read, with one line that says why. · hh #43443 (@cto 66c3fc32) · upstream ask not written: small enough to offer, but an outside post is not made now.
- `290e13d06` · a record's fault is named in the log again when it returns after a repair; before, once per reason for as long as the host ran. A `session/delete` without an answer ends after the record's `startAnswerMs` (60 s where it says nothing) with an error that names the session, and the server started for it goes; before, it waited for ever, after an account move also on the old account. · hh #47836 · upstream ask not written: the first belongs to our own row above, the second gap is in upstream's 0.18.0 too

### ACP: managed seats adopt the current Codex adapter at spawn

- `2313e766` · resolve the held command and each argument against the installed trial bundle when both paths have matching managed provenance and relative file paths. Stored records and custom paths keep their original values. · #39837 · not upstreamable: the matcher names hh's Nix trial outputs. Remove when agent records store plugin-root-relative paths and resolve them at spawn (#39840).

### Host: a replacing Hab steward retains idle residency

- `7bdfe45e` · an authenticated Hab steward client retains the watches of its resident sessions during the existing disconnect grace. Its replacement takes each watch when subscribed, and expiry releases it with the affected session and elapsed gap in the log. · #39851 · fork-only while identified by Hab's managed client ID. Remove when upstream can express and preserve the same residency across an authenticated maintenance reconnect.

### Listener: a web page this host does not serve cannot open the socket
- `999769418`, `e4e77eedc` · #39719 · [upstream PR #574](https://github.com/ahpio/ahpd/pull/574) supplies the same pre-token origin refusal and removes cross-origin access to plain responses. The integration shares one configured origin policy across the HTTP API and WebSocket, including upstream's desktop-client origins and opt-in tunnel origins. The fork keeps its exported gate diagnostic.

### Server: a declared users file that is not there stops the start
- `221f1c704` · a start whose `--users` flag or configured users path does not read as an object stops before the directory is built: `@gate/host-users-missing: <path>` plus the remedy (`{"users": []}` is a valid directory that names nobody). Missing (`ENOENT`), unreadable, empty, non-JSON, array and scalar each refuse; `{"roles":{},"users":[]}` starts · #39719 · not upstreamable (the users file is our join shape, not upstream's)

### Server: a host that loads no backend, or skips a plugin, says so at error
- `b08a80d50` · each plugin refusal (start and reload, an id configured twice included) and the `No backend is loaded` line log at `error`, not `info`, so a host serving less than its configuration names is seen at start, not at its first wake (hh #43194, @cto b521d0b6). The daemon still starts without a backend (upstream's `the-daemon-bundles-no-agent-and-starts-without-one`); a skipped plugin's row on `x-ahpd-plugins` already carries its error alert. Upstream candidate: small, behaviour-only.

### SDK: revoked principals lose live access
- `04aa08292`, `c3b258baf`, `331c13ae0` · #39634 · the code is upstream's since 0.18.0 ([upstream PR #580](https://github.com/ahpio/ahpd/pull/580)). Only two tests stay ours, because upstream has no case for them: a removed person's dev-container relay ends (`container-relay.test.ts`), and a shared turn already running completes (`host-senders.test.ts`).
- `159ecd2ad`, `fb2e8b6fc`, `0c4810bb4`, `c144eb6de` · #39712 · [upstream PR #588](https://github.com/ahpio/ahpd/pull/588) uses the same standing-check request and adds configurable retries and reconnection. The integration retains the fork's backend-handoff check. It refuses an explicitly unknown sender and holds work pending when the hub cannot answer. An empty retry schedule still makes one standing check.

### SDK: one access model — actor, resource, rule, one checkpoint, one audit
- `7bc3dbe29` (PR #187), `16f258dbe`, `5939fe76f` · a role bounds its file grants with `folder:` and `file:` selectors in the same array; an `ask:` before a selector makes that place a question for a person and outranks Allow All; a rule that does not resolve keeps the host up, refuses that role's file actions by name and says so at start · #39713 · [upstream PR #637](https://github.com/ahpio/ahpd/pull/637) adds a person's folder scope. The fork applies it alongside deployment roots and per-action rules and reads with the authorized path. Folder entries do not enter tool confirmation rules.
- [Upstream PR #573](https://github.com/ahpio/ahpd/pull/573) adds `ask` to roles, people, teams and projects. The integration uses the existing path and approval checks for both spellings. The reader accepts role maps and role lists. A write emits a role list and preserves the inline selectors. Keep a compatible users-file snapshot when rolling back to a build that reads only role maps.
- `51bfc29dc` (PR #190) · #39713 · [upstream PR #587](https://github.com/ahpio/ahpd/pull/587) adds `session:others` checks to session listing, changes and tools. The integration shares the ownership check across these paths, retains authorization audit lines, and verifies that a plugin and a person with the same ID have distinct ownership.
- `3555afd4e` … `951a7280b` (12 commits, PRs #188–#197) · one actor record with provenance, per-action resource selectors, realpath containment, `resourceReach`, one audit line format, and a startup warning for a host with no access policy · #39713 · [upstream PR #644](https://github.com/ahpio/ahpd/pull/644) carries the fork's audit format and adds decision filtering and more call sites. [Upstream PR #645](https://github.com/ahpio/ahpd/pull/645) carries the startup warning and adds status readback. The fork preserves its member and Hab provenance, per-action selectors, scoped audit queries and one allow after a successful resource write.
- [Upstream PR #642](https://github.com/ahpio/ahpd/pull/642) lets host tools declare path inputs. The fork's existing `resourceInputs` and upstream `paths` both contribute to folder and per-action checks. Tool confirmation considers named paths alongside paths the backend supplies.

### SDK: upstream security fixes ported ahead of a sync
- `35daa4d2f` (test `d898d3015`) · port of upstream [`4ba33f508`](https://github.com/ahpio/ahpd/commit/4ba33f508b1e5ffda3de792f11d1a82f62d3a500) (#695): the host's session tools that name a session (`get_session_context`, `send_message`, `create_chat`, `rename_chat`, `archive_chat`, `delete_session`, `move_session`) refuse one the caller may not open with `<person> may not session:others here`, and `create_session` searches a workspace only among sessions the caller may open. `session.ts` is upstream's; in `tooling.ts` both `mayOpen` readers take upstream's `ownAgentExcused` exemption ahead of the fork's shared `ownsSession` check from `51bfc29dc` above, which stays in place of upstream's `ctx.ownsOrActsFor` · #43047 · upstream already: drop on the next upstream sync once `mayOpen` matches
- Not ported, covered: upstream [`49540dc97`](https://github.com/ahpio/ahpd/commit/49540dc9740cf376ab7761e83299287c1ae66c61) (#702, a `{ "$secret" }` reference is taken only from a host record, as `host:NAME`) is covered by our `owners.ts:587-612`, which already refuses a `$secret` in a record the host doesn't own and any non-`host:` name in one it does. Upstream's commit only rewrites agent form-field descriptions this fork doesn't carry. On the next upstream sync, take its descriptions, not its rule (#43047, @cto 91dfaa6e).
- `f68307437` · port of upstream [`ac82289d0`](https://github.com/ahpio/ahpd/commit/ac82289d02a90f1f3eadffce0277033da3754330): a stored `sandboxEnabled` of `true` reads as `on` and `false` as `off` before the check against an agent's offered switch, so an upgrade never resumes a session less sandboxed. `sessionconfig.ts` is upstream's; its test is in `host-sandbox.test.ts` (upstream's `session-folder-sandbox.test.ts` is absent here), and upstream's Claude picker test hunks are not taken · #43047 · upstream already: drop on the next upstream sync
- `feb1e691a`, `ee1cb9783` (tests `e81bad422`, `49d17e565`, `8c579f6cd`) · fork's own: in the session tools' `mayOpen` (`tooling.ts`), a call nobody is behind (`personOf` answers `'nobody'`) opens no other session, where it opened every one. That is an automation nobody owns started by a connector's run (a webhook POST), a stored wake whose owner this process has not met since a restart, and a call with no turn running. A host with no users file and a root turn still open every session (a root-connection turn under `rootOwner` `none` names no sender and is `'nobody'` to `personOf`; `mayOpen` alone answers it true, and `mayDo` still refuses it every write, as before), and the calling session stays reachable through `reaches()`; `list_sessions` now cuts through `reaches()` so it still lists the caller's own session. Writes were already refused for `'nobody'` by `mayDo` · #43060, @cto aa14b517 · upstream still answers `'nobody'` true in `mayOpen` (main, read 2026-12-09): report upstream; keep on sync until upstream matches

### Release: the pack step lists every package the pin names
- `a6005e837` · `scripts/pack-fork-release.mjs` packs `@ahpd/agent-claude` too: the list it packed from left that package out, so the `hh-39719-f61a2cfe` tag answered 404 for `ahpd-agent-claude-0.16.0-beorn.f61a2cfe.tgz` while hightea pinned it, and a consumer bumping to the new tag could not install. A test now names agent-claude beside services, the two packages hightea pins that the list once missed · #39829 · not upstreamable (the fork release builder is ours, not upstream’s)

- `547522a1` (PR #212) · `scripts/pack-fork-release.mjs` packs a dependency on a packed sibling as that sibling's release URL at the release tag, not as a bare `<x.y.z>-beorn.<sha>`: no registry holds the fork's stamped version, npm happens to reuse hightea's own URL for the name and installs, and bun asks npmjs.org, so `bunx @hallohuman/hightea@0.1.78 connect` answered 404 for services, deploy and sdk. Peers stay exact bare versions. The tag is now an explicit input (`--tag`, or `--issue` deriving `hh-<issue>-<sha8>`), and a packed tarball's sibling dependency is refused unless its URL names this release's tag · #40721 · not upstreamable: the fork's own release step

### Release: the published tarballs run on node 22
- `356bd7779` · every package's `engines.node` and the three README badges say `>=22` rather than `>=24`, because the CLI runs on the node our hosts carry (22.23.5) and the stricter gate only refused installs that work · #38500 (@dev/8, 2026-11-29) · upstream ask not written (upstream's release line declares 24)

### Host: the memory a released chat leaves behind
- `c7534e486`, `645c644be` · a session that sleeps now releases the turns its state held with it, and the adapter stops keeping every chat it has ever read. On a real host built from `b21a1cca` with stand-in agents, the two together took 20 read chats from 106 MB to 53 MB and 40 released chats from 226 MB to 74 MB (@dev/15's probe, `probe/turns-memory-measure.mjs`, `probe/acp-memory/measure.mjs`). The host's `history` map itself is untouched: a byte budget for a watched chat is a design of its own, with @cto. · #45969 · upstream ask not written (not checked against upstream from this seat: this mirror carries no upstream ref)
- `93fa41259` · pi's plug-in answers a lookup for the host's list without reading pi's whole store; before, every list pass read that store once for each chat no agent lists. On a scratch host built from `f4dc1e3c`, with 430 such chats and 0.42 MB of pi files, a pass read 184 MB and the host held about 1,040 MB; now 0 MB and 170 to 310 MB (@dev/15's probe, `/hh/var/@dev15/45374/probe/store-reads/burst-proof.ts`). · #45969 · upstream ask not written: the hint `fromListing` is ours (#45331)
- `21279b704` · the record of an ended turn keeps the parts its updates came to and none of the updates, and a replayed conversation is held the same way; before, it kept every update, raw, for the life of the process, and Codex sends a thought some ten characters at a time. With the real host and adapter and a stand-in agent that streams as Codex does, 24 turns and 120,000 updates left 52.9 MB behind, now 6.4 to 7.8 MB; a chat of 60 turns opened by `session/load` left 13 MB, now 6.4 MB (@dev/15's probes, `/hh/var/@dev15/45969/raw/run.sh` and `run-load.sh`).
- `5be7e0294` · a linked file its client cannot read is asked for once, and the message goes on as it came; before, a turn that says its sender was settled again without end, and every later action of that client waited behind it. Shown by `host-attachments.test.ts` with senders said and kept. Upstream has the same lines (hh #48350).

### Host: a cancelled turn drains the chat's queue
- `0b23f7638`, `51feab04a` · a backend cancel advances the queue when it carries `reason: 'cancelled'`. [Upstream PR #601](https://github.com/ahpio/ahpd/pull/601) adds `queueAfterOwnCancel` and tracks stops by the client or host: the reference host drains on a backend's own cancel when the option is `'start'` (`sdk/src/host/queuedrain.ts:582`), a person's stop starts nothing (`:556-566`), and the option defaults to `'wait'` (`sdk/src/host.ts:1843`; `packages/server/src/commands/options.ts:147,1754`; `host/actions.ts:736-737`). The fork differs on one default only: a stamped cancel carrying `reason: 'cancelled'` advances the queue where upstream waits. The startup forwarding the fork used to do is upstream now. · #39357

### Host: a starting service raises nothing, a stuck one pages once
- `4e92938` · a service that is still starting raises no alert, and one that stays not ready pages once, so a slow start is not an incident and a wedged one is not silence (`packages/services/src/watch.ts`, `plugin.ts`). · #45609 · upstream ask not written (not checked against upstream from this seat: this mirror carries no upstream ref)

### SDK: idle WebSocket client liveness
- `ac2ff15b4` · keep clients that answer WebSocket Ping connected and give a real heartbeat timeout a close reason · #39178 · upstream ask not written (upstream `2dda46a83` still sends a reverse JSON-RPC ping from the listener)

### Host: scoped Hightea Ask index signing
- `1f79f76`, `fea7def`, `dde2741` · sign a scoped Ask index create or withdrawal for the enrolled Hightea plugin · #39454 · not upstreamable as written (the daemon owns the Hightea alert text and the key on its host so the plugin can request a structured operation without receiving the key)

### ACP: a record is offered only the MCP servers it names
- `660c4e2` · keep ACP records that use `config.mcpServers`, including an empty list and rejection of malformed entries by position. Upstream `0f9ce0e39` handles the top-level `mcpServers`; its field does not read the ACP config. The ACP preset and catalog tests cover the retained behavior. · #39079

### ACP: a spawned server gets an allowlisted environment

The Trial package additionally applies `nix/ahpd-trial/agent-acp-host-owned-plugin-root.patch`
from the dev repository during its Nix build (#40052, dev merge `955db75ad44d`).
The host supplies `AHPD_PLUGIN_ROOT` at launch. The build checks that a record cannot
replace that value and that a missing root stops the launch. This packaging change
is outside the fork commit count.

- `bcdbf7af3`, `891ec1d90` · [upstream PR #596](https://github.com/ahpio/ahpd/pull/596) now gives ACP, Claude, Pi shells, terminals and joined hosts one child environment builder. The fork still reads `AHPD_CHILD_ENV_PASS` alongside the file setting, retains managed ACP custody, and checks every inherited name with the same credential classifier used for startup validation. ACP record references supply explicit credentials. · #39633 · rechecked on the v0.18.0 merge (2026-12-24): only the `AHPD_CHILD_ENV_PASS` reading is still ours (`config.ts`, `run.ts`, `join.ts`); the rest is upstream's builder and stays as it is.

### ACP: session status reports unshown updates
- `47af0c017` · report updates received outside a turn under `ahpd/unshownUpdateCount`. [Upstream PR #621](https://github.com/ahpio/ahpd/pull/621) adds `ahpd.droppedUpdates` for updates from a superseded connection or from another conversation. The counters describe different cases. · #38163

### MCP credential lifetime
- `03f86b0e4`, `8fc4f7dd0` · accept and stage client tokens for declared servers · #39198 · upstream #557 and upstream ACP both passed the first protected call to the Hightea HTTP fixture at `3f3f4f80`. [Upstream PR #643](https://github.com/ahpio/ahpd/pull/643) adds host-connected MCP servers to Pi. The fleet still declares `requiresClientToken` and `Hightea-Host` together to select the delivery-scoped credential contract in ACP and Pi. The distinct delivery scope is recorded in `1b3f2981c`.
- `52ddd2bba`, `08ee423a2` · targeted revocation drops the backend's copy. The HTTP proxy reads the current credential after the request body arrives · #39554 · upstream ask not written (both changes use the existing MCP credential hooks)
- `048e3fb31` · A delayed refusal on the ACP tools proxy preserves a sign-in that arrived during the read. Only the same pending call on its active turn can use it for the existing single 401 retry. The managed Hightea path stays unchanged. · #49006 · upstream ask not written (remove when upstream passes the held-call timing and cancellation checks)
- `1b3f2981c` · the configured Hightea endpoint keeps each targeted bearer in its session, forwards it during the matching delivery's prompt, and drops it when that turn ends. The advertised server address stays stable across turns. The endpoint carries no configured host authorization fallback · #39554 · not upstreamable as written (uses the fork's Hightea host declaration)

- `f22959b41` · a targeted MCP token is also revoked at its backend from the handshake (`host/handshake.ts`) · #39554 · [upstream PR #571](https://github.com/ahpio/ahpd/pull/571) calls the same expiry hook in the background. The fork still waits for that call before acknowledging revocation. The merged test checks one backend call and no extra sign-in notification.
- [Upstream PR #631](https://github.com/ahpio/ahpd/pull/631) adds per-server MCP logs. The fork keeps the existing caller rules on host endpoints and the named refusals for batched calls, and checks log subscriptions against the encoded session's grants and owner.

### Host: chat binding and conversation provenance
- `a8bc5f407`, `99935dd5b` · two ordering patches of the first chat binding; the main patch is upstream now. Upstream 0.18.0 has `keepNamedId(sessionUri, chat)` at `sdk/src/host/spawn.ts:2452-2463`, called from `onHandshake` at `:2401`, with the unconditional row write at `:2550-2557` — so `84441da3c` and `2ab6dcb47` can be dropped after retest. What stays: `a8bc5f407` writes the backend's id when an eager backend finishes its handshake before `create` returns its Session (stable's own comment at `spawn.ts:2445-2448` accepts that such a handshake "writes nothing, and the turn's end writes the id"); `99935dd5b` writes the provider and folder before the fresh-conversation save so a host killed in that tick cannot leave a folderless row (stable still saves first at `:2550` and keeps the folder after at `:2557`). Offer both as small PRs; keep them until then. · #34945 · [upstream PR #635](https://github.com/ahpio/ahpd/pull/635) starts persisting native ids even on failed first turns and restores a missing legacy placeholder. ACP only treats missing host ids as placeholders when the record lacks conversation provenance.
- `daa329f08`, `46db0cb63`, `5e9bb697c` · chat conversation provenance is persisted with the session, projected by the host at startup, and preserved across the chat lifecycle · #32996 (context; no issue names this patch) · upstream ask not written (the `sessionConversation` type is generic)

### Host: session store, owned creation and reservations
- `9ac18c25b` · retain unprompted sessions across persistence retries · #35117 · upstream ask not written
- `a49d82650`, `8356a8b47`, `1abc6c182`, `4f4b15d3d` · await the mapping callback before starting sessions, commit pending store changes strictly, preserve unreadable rows as errors, and acknowledge commits for the requested row · #35139 · upstream ask not written
- `c47099fa1`, `7ec7b5321` · read reserved ownership without restoring, and resume owned reservations on the existing session lifecycle (`runSessionExclusive`) · #35139 · upstream ask not written (largest conflict: upstream rewrote the same block into a worktree-removal queue)
- `9bc824b77`, `edc4189dd` · fence file-store writers across accepted host starts, and close them before cold-restart assertions · #35139 · upstream ask not written (wip step plus its test; ships as one patch)
- `e8f95e2e4` · opening the file store creates only the lock's folder, not `sessions/`, so a refused legacy `sessions.json` is left alone · #38634 · upstream ask not written (fixes our writer fence `9bc824b77`; goes with that row's ask)

### Host: prompt settlement, sleep and stop window
- `eb5b5e402`, `af158c8b1` · durably settle the exact initial prompt (red test plus fix) · #35139 · upstream ask not written (upstream `93b232b89` settles an automation run, not the prompt)
- `9f1716148`, `8c1632147`, `e1b7097f2`, `078786736`, `c7148ced8` · sleep an archived or never-spoken chat whose session is not resumable, and ask for the sleep on every archive offer. `078786736` restores it on the 0.16-rc2 rebase (`c7148ced8` restores its tests) as a `stop` sleep reason plus the watcher-naming refusal: that rebase dropped `8c1632147`'s hunk AND its three tests silently, so **a rebase must check `packages/sdk/test/session-sleep.test.ts` row `#37426:*`** (#37426, hh #39561) · #37426 · upstream ask not written. On 0.16.0 final an `archive` sleep follows upstream #548 too: a never-spoken chat that cannot be resumed sleeps for it, and one with turns stays awake (upstream tests restored, the 0.15-form `#37426` archive test retired; #40063)
- `e6ed9944d` · name a failed sleep instead of swallowing it · #37577 · upstream ask not written
- `2dae899b5` · an unlist drops the row and preserves the provider conversation · #37603 · upstream ask not written
- `0a4e5e621`, `2bd750451` · a row whose recorded agent is not loaded is disposed as `{ kind: 'disposed-orphan', … }`: row and chats forgotten, unlisted mark written under the host's id and the conversation's own, no backend delete · #39031 · [upstream PR #593](https://github.com/ahpio/ahpd/pull/593) adds configurable refusal and cleans up local attachments, checkpoints and scratch state. This fork retains disposal by default and its structured response. Unlisting and orphan disposal use upstream's one mark API (`mark`/`marked`/`unmark`); the fork's second pair (`unlisted`/`setUnlisted`) was removed in the #671 rework below.
- `7e3d57f33` · an unlisted id is answered from its mark in `catalogueRow`, before any backend `find` or listing, so a subscribe to a disposed or unlisted session says -32001 at once · #39031 · upstream ask not written
- `26303059d` · a throwing close still releases the session folder; restart cases release the old store · #37472 · upstream ask not written

### Host: turn, join and catalogue
- `d0e6bf9b5`, `2453628ee`, `e107907ed` · scope nested child sessions by hub and inner id, dispose joined sessions from their durable scope, with the two-host test · #37250 · upstream ask not written (`joinedSessionIds` absent upstream)
- `780688f0f` · avoid duplicate provider assignments and track fork identity honestly · #34955 · upstream ask not written
- `0c8a77d93` · one catalogue cache shares in-flight reads by record and folder, expires all entries using a monotonic clock, and distinguishes unavailable listings from empty ones · #39705 · upstream ask not written.
- `bdfc82e75` (merge; hh/integration `c6f74e9d0`) · agent-acp reports the turns an agent starts itself; an update outside every turn is counted and warned · #38159 · [#462](https://github.com/ahpio/ahpd/pull/462) closed unmerged. Keep the marks: the fleet's Claude adapter and patched Codex emit them, and managed-seat idle proof consumes them. Upstream's 30-second own-turn silence clock split the saved 32-second loopback turn. Removal needs proof that the actual producer turns and idle verdicts survive without the marks.
- `bdfc82e75` (merge; hh/integration `27f6093df`, `c46e0acf0`) · a listed row two harnesses read that no record names is nobody's; the agent its opening caller names claims it, and an open that refuses puts the row back nobody's · #38259 · upstream ask not written (the guess is the catalogue's own fallback, absent upstream only as a behaviour: no ask is prepared yet)
- `bb306e1b6` · a session id two backends list that no record names is still listed once, marked `ahpd.sessionProviderAmbiguous` with both providers; a turn that opens, resumes or attaches it with no kept provider refuses by name with the stable `SESSION_PROVIDER_AMBIGUOUS` code (-32015) and asks for one open from its own harness, while the plugin whose turn starts exactly one agent still adopts the row · #37272 (follow-up, @cto c4f9b13b) · upstream ask not written
- `bdfc82e75` (merge; hh/integration `36e74920d`, `f3e4911f1`) · each open tool call carries its own silence bound (900 s by default, per-call timers, the turn ended naming the call, its open age, its silence and the bound) · #38695 (@cto fb984750) · upstream ask not written (the disarm it replaces is fork-only, #38786 `tools.size > 0`, absent upstream; a bound on an unreported open call is plausibly upstreamable and no ask is prepared yet)
- `1472f77de`, `98bf74ea1`, `f2406a209` · a client's raw `chat/turnStarted` naming a turn other than the one the chat holds, where that held turn is a backend turn that is neither the backend's own nor a local command's and the start carries a person's message (`origin` user or absent), is queued as a pending message of the chat's own drain, which starts it under a turn id of the chat's own once the turn in front ends, so both turns are answered in order and neither is dropped (the chat shows it as queued while it waits). The start itself is answered - refused, with the reason the person reads, and a refusal's echo is not applied, so no turn is replaced. Any other start (backend, tool, automation, host notification, local command) keeps the protocol's replace, as its reducer says and its cases 324/325 require. The drain starts the head after a `turnComplete` or a host-forced `chat/error` typed `timedOut`, never after a backend `sendFailed`, which holds the queue and says `N message(s) waiting: send it or discard it` on the failure. A prompt already handed that the bridge will never send - the server went away, or a stop cleared it - is answered as a failed send on its own turn (`Not sent: …`), never dropped in silence · #41279 (@cto 2026-12-06: queue as the second head, option 2; answer a cleared prompt) · upstream ask not written (upstream's reducer replaces the active turn and drops the replaced turn's end; the per-chat start queue that answers both in order is #41279's own head)

### acp: a tool call's label is one short line
- (detached #39705 candidate) · replay upstream #554's blank-title fallback to the tool name and call ID, with the fork's existing one-line, 80-character label bound applied to either fallback.
- `716fb5714` (merge; hh/integration `1260016ef`) · keep the Unicode-safe 80-character cap when a blank title falls back to the tool name or call ID. The ready and completed messages keep the existing `Running` and `Ran` wording. Upstream #512 carries the same cap for the primary title and preserves the full tool input · #39004 (@cto 22b90b43) · upstream ask not written for the remaining differences.

### acp: openings, native identity and custody
- `bdfc82e75` (merge; hh/integration `bbf98bd01`) · the six custody and session diagnostics are said in their sink, not on the console · #38631 · upstream status not checked: added by the #38983 merge from a checkout with no upstream remote; its author checks it
- `19c3eec8a`, `37bceecb9` · reject superseded asynchronous openings before spawn, and discard obsolete native replies before changing opening state · #32996 · upstream ask not written
- `0f5066257`, `ba2b264b8`, `e6d0fde75`, `710f46432` · publish selected child custody before initialize, clear the owned stat after a partial publication, with the catalog-exclusion and cleanup tests · #34599 · not upstreamable as written: the custody record is keyed on `HAB_ACP_PID_PREFIX`/`HAB_ACP_SESSION_URI`/`HAB_ACP_CHAT_URI`, which hab sets for the child it launches; the underlying early-publication bug is upstreamable against upstream's own identity
- `3400a70d0`, `1d14f2ce8`, `322b91d98`, `e5fb82b7a` · project only the current successful native chat identity, checkpoint it per start, and preserve identity capabilities and opening failures · #32996 · not upstreamable as written: same `HAB_ACP_*` protocol (`successfulOpening` absent upstream)
- `4ec4c8a2f` · retain shared capabilities with isolated launch options · #32996 · upstream ask not written
- `accd216d6`, `e9a357c66`, `109fb842c`, `11d020247` · a host-owned custody record kept through the child's end under one per-seat lock, carrying the verified host service identity · #34599 · not upstreamable as written: `HAB_ACP_*` lock and `HAB_ACP_HOST_SERVICE_IDENTITY`; the per-seat lock is hab's seat model
- `bdfc82e75` (merge; hh/integration `4ba34f69e`) · the custody record carries `spawnedAt` and the spawning turn id from its `spawning` write through `ended`, so hab fences a hosted child's turn events without the file's mtime · #38456 · not upstreamable as written: same `HAB_ACP_*` custody record
- `9063cd7ae`, `0321cd8b1`, `ce669d44b` · retain inherited occurrence custody across host crashes, reject guard overrides and verify escaped child custody, and keep retained plugin resumes off probe authority · #34599 · not upstreamable as written: the spawn guard is `HAB_ACP_SPAWN_GUARD`, a hab-launched child protocol upstream does not have
- `8d79ff977` · [upstream PR #621](https://github.com/ahpio/ahpd/pull/621) publishes the host-tools decision as `ahpd.hostTools`. The fork supplies the existing `ahpd/hostTools` key from the same decision. · #38499

### acp / server: failure handling and retries
- `7ee8395a9`, `863a43a85` · preserve records read failures across open and watch, and keep unknown and spoken no-rollout errors · #35127 · upstream ask not written
- `920ffefcc` · recover only proven unspoken conversations before their first prompt · #35117 · upstream ask not written (`neverSpoken` absent upstream)
- `dec3c1424`, `64ddcd26b` · one bounded backoff policy for respawning a host server and for `failedOnHost` listings · #37753 · upstream ask not written

### acp: prompt and opening silence bounds
- `bdfc82e75` (merge; hh/integration `1690a1487`) · one clock is always armed (`LAST_RESORT_TURN_MS`, 60 min), so a turn whose only open thing is a tool call or a request this client owes cannot wait for ever · #38919 · upstream status not checked: added by the #38983 merge from a checkout with no upstream remote; its author checks it
- `0023153d4` (merge; PR #107) · keep the fork's 15-minute default for requests owed to the server, with the 60-minute outer clock. Upstream #518 has the per-method deadline and typed expiry, with no deadline by default. The permission and form cleanup on expiry are covered by the follow-up rows below · #39045 (@cto ruling 2026-11-27).
- `618fbb1e8` · a permission nobody answered inside its tool-request bound leaves the chat when that bound answers the server: the call is said confirmed as `skipped` and the session's entry for it goes, rather than staying drawn as a decision nothing would receive; and a session's own connection keeps the record's `toolRequestBoundMs` and `toolRequestBounds`, which it used to drop for the 15-minute default · #39441 · upstream ask not written (the bound itself is ours, #39045 above; upstream 0.16.0-rc.2 takes a withdrawn form question off the chat, and a form question's expiry comes with that merge)
- `cfb6e7da6` (on PR #143) · a form question nobody answered inside its tool-request bound leaves the chat when that bound answers the server: the question is completed as `cancel` and the session's entry for it goes, as a question the server withdraws does; the give-up signal is combined with the server's own (`AbortSignal.any`), so neither path is lost · #39441 · upstream ask not written (upstream v0.16.0-rc.2 takes a withdrawn form question off the chat; the bound that expires it is ours, #39045 above)
- `63213b86b`, `130b99603`, `84b2752b1` · a turn is the chat's running turn only once its prompt began; a server that never answers the handshake, `session/new`, `session/load` or `session/resume` fails its turn by name after `startAnswerMs` of silence (60 s; the clock restarts on every chunk) · #38705 · upstream ask not written (`startAnswerMs`, `promptBegun` absent upstream)
- (detached #39705 candidate) · authentication, catalogue listing, model, mode and configuration RPCs use the existing fork connection silence bound. Upstream #554 (`2defa8713`) names the same stalled methods at its `openingQuietMs` bound. Replayed here through `startAnswerMs` to preserve existing fork configuration and wait ownership.
- (detached #39705 candidate) · upstream #554's opt-in `turnLimitMs` measures total prompted-turn time. The fork owns it at its existing connection deadline and retains the separate reset-on-progress inactivity policy. Zero remains the default.
- `436268cd8`, `ff51a9ad7`, `ab776c51f`, `ddfddb621`, `54efa8483` · bound `session/prompt` too: a prompt the server goes quiet on ends its turn by name and frees the chat; no clock while the server waits on us or runs a tool it reported; ten times the bound once the prompt has begun to answer; a comment names the Gateway deadlines the bounds stay under (@dev/6, PR #73) · #38786 · upstream ask not written (no prompt bound upstream)
- `a12418e7c` (merge) · a stop whose server never answers the prompt it stopped ends here: `STOP_END_BOUND_MS` (30 s, a named constant - no record setting, @cto 2026-11-27) ends the turn `cancelled` with one warn line naming the session, turn, wait and pid, then lets that server go on the failed-send path so the next turn opens its own · #38889 · upstream ask not written (no stop bound upstream)

### Host: MCP server tokens and the pass-through
- `70d20178e`, `b2aa7a345` · a renewed MCP server token applies on arrival, and what a server took is recorded only once the reconnect that carries the token has taken · #38500 · PR pending card: text and tests ready on `upstream/38500-renewal-clean` = `fc8b490fa`, one commit over `upstream/main` `3bbd6d5f6` (was `f0e09da1c`), root `tsc` 29 lines unchanged and the two touched suites 10/10
- `429ab9a43`, `c09b3c80d` · an expired server token reads as that server's `authRequired` state (`Session.expired`), and stays `auth/required` on the session when the backend will not or cannot say it · #38500 · PR pending card: text and tests ready on `upstream/38500-expiry-state` = `e1a23f511`, stacked on the row above; root `tsc` 29 lines unchanged and the two touched suites 12/12
- `0dd84de8d`, `83c7da1b4`, `4d12e6f76` · agent-acp publishes its configured MCP servers as customizations, so a targeted token can name one · #38500 · the one builder for a server's customization and id is upstream's at `aae039fab` and is no longer carried (2026-12-24, @dev/15); upstream #553 and the fork both keep server identity fixed when extra fields are supplied
- `abfb33748`, `46fa719e9`, `41bf02a30` · a pass-through to an upstream MCP server on the tools listener (`openProxy`, `Start.proxyServer`), RFC 9728 `protectedResource` moved to the sdk with the named metadata URL, and agent-acp reaches configured HTTP MCP servers through it so a renewal arrives · #38500 · the interface is upstream's at `aae039fab`; what the fork keeps is the refusal as the call's own error (#38864) and the named time limit (#39585) (2026-12-24, @dev/15)
- `c52d49dc1` · #39585 · [upstream PR #586](https://github.com/ahpio/ahpd/pull/586) bounds the response through its last byte and adds a configurable event-stream limit. The integration keeps the fork's named JSON-RPC errors and batch request IDs. Ordinary GET streams wait for headers under the timeout and can stay open afterward.

### Host: plugin starts, plugin sessions and permission rules
- `e6dd2d9b5`, `d8b973dfc`, `f12b2c11e` · #38645, #38646, #40086 · [upstream PR #585](https://github.com/ahpio/ahpd/pull/585) records skipped plugins and reports them in `doctor` and `status`. The integration masks schema-marked credentials at load time and applies the fork's additional credential scrubbing to new and previously stored failure lines.
- `3939d48c6`, `f62d06fd8`, `5b52f027f` · restore what the 0.16.0-rc.2 replay lost (the plugin line's `withoutMarkedSecrets` and `secretsIn`, the update's own manifest check, the service identity); clear a marked secret at every alert level, not only `error`; keep one URL redaction marker across repeated passes · #38500, #39791 · not upstreamable as written (restores fork rows above)
- `b4bcefbca` · a plugin session without `close()` is logged once and treated as closed, so dispose and stop no longer break · #38506 · upstream ask not written
- `86d8dd111` · a permission rule that can match nothing (unparsable, or a bare MCP tool glob) is warned once by name · #38499 · upstream ask not written

### agent-pi: Streamable HTTP MCP and per-turn auth
- `073976a5a`, `a37e97a74`, `383873685`, `ba60537b5` · agent-pi gets a Streamable HTTP MCP client with per-turn auth; a malformed MCP reply throws; vault header secrets are redacted through one credential-header predicate in `access/vault.ts`; its test fixtures clear through the shared helper · no issue named in the first three commits (`ba60537b5`: #39788) · [upstream PR #643](https://github.com/ahpio/ahpd/pull/643) adds standard I/O, start/stop and log customizations. Both transports share the upstream lifecycle. The fork uses its existing HTTP client for secret redaction, typed content and stable HTTP tool names.
  On v0.18.0 the commit's fresh-record read of a new session is upstream's `currentOptions()`, so that piece is no longer ours; the HTTP client, the per-turn bearers and the tool naming stay (`mcp__<server>__<tool>` on both transports).

### Plugins: channel operations
- `682418ef5` · `invokeOperation` tells a channel's `run` who sent the command (`caller: { client, owner }`) · #38277 · upstream ask not written (`OperationCaller` absent upstream)

### Records: exclusive creation
- `9b4d713d0`, `7c8074aeb`, `d7d038c2d` · arbitrate create-only record creation on disk with an exclusive lock, with the cross-process proof · #35139 · upstream ask not written (`tryAcquireFlock` absent upstream; upstream `createOnly` is an unrelated bot option). Rechecked on the v0.18.0 merge (2026-12-24): kept in full - upstream's `put(record)` takes no options, and Hightea reads create-only at `computer-pairings.ts:137`, `records-store.ts:189/242/256` and `voice-sessions.ts:156/208`, so dropping it is a change of its own and not a sync.

### Plugins: service identity
- `88f113085`, `379acf190` · delegate plugin service identity to exact source bindings, and prove record refs cannot recover the startup credential · #35090 · not upstreamable: reads `HAB_ID_TOKEN_FILE`/`AHPD_SERVICE_TOKEN_FILE`, the token files hab writes; `serviceIdentityEnvironment` does not exist upstream

### Test infrastructure
- `0535e7929`, `bb37b23c8` · detect checkout Git mutations during ahpd tests, and isolate ahpd workspaces from ancestor Git discovery · #37182 · upstream ask not written (tests only; `AHPD_TEST_REPOSITORY` absent upstream)

### usage: inhab JSONL source
- `31d558b65`, `2a73aba1b`, `ab933f119`, `f3f3f3937`, `0ac4f15c2` · re-derive the usage JSONL append source from Ag (three provenance pins), preserve the zero-tail repair, and re-read the append boundary so a later record is never glued to a zero tail · #35067, #33944 · not upstreamable: reads hh's inhab JSONL journals and pins an Ag commit (`inhab-jsonl.provenance.json`), a format upstream does not have

### agent-acp: a record's empty variable
- `b4f5bbb04` · an empty value in a record's `env` reaches the ACP server as that value for every variable except the template's vendor key variables, which stay fields set empty for a person to fill in. Git reads an absent `GIT_CONFIG_VALUE_0` as an error, so a record that turns a credential helper off with `""` was spawning a server without the variable · #40860 · upstream ask not written (`optionsOfRecord` is upstream's, and its drop was written for the template placeholders alone)

### Host: a record's writes and a person's delegation
- `326837da6` (PR #22; hh/integration `6dc16d309`, `ef7eb440a`, `50af536bbc`, `25d15c7dec`, `d6e8b735d`, `7eb7aae9a`) · count every write on an agent record and let a write say which revision it read; keep the secrets a saved row shows; let a plugin write a `user:`-owned record only while that owner lists it in `delegates` on the record, keeping the owner, logged after the write lands · #38233 (@cto dea0a98b) · upstream ask not written (host-side owner rule and write count; no upstream issue names either)

### Services: machine-local switches
- `efd8c69ec`, `ff4d39553` · the Services driver serializes daemon and local put/remove through the file revision check and Compose reload, and can select a machine-allowed installed Ahpd wrapper for one existing row · #38276 / #39545 · fork-only: the hosted Services control plane owns its machine file.
- `d82d697ed` (hh/integration `67799d139`) · `@ahpd/services` `machineSwitches(configDir)`: allowRemoteCommands and allowRoomAsks under a `machine` key in config.json that root config does not serve · #38277 (@cto 8033ccb4) · not upstreamable: the services package, now `@hallohuman/hightea-services`; upstream has no services package (ADR-004 amendment 6)
- `9b7bd1b3f` (hh/integration `1a7e8f52b`), `4027fc96d` (hh/integration `6e6f65762`) · `@ahpd/services` process-compose driver: `listServices`/`putService`/`removeService`/`controlService`/`serviceLogs`; last `-f` file only, sha256 ifVersion, range-splice edits, read-only rules, 0600 change log, reload over the Unix socket · #38277 slice 1 (@cto) · not upstreamable: same services package
- `178dc5f65` (hh/integration `163563a48`), `540754037` (hh/integration `54e5d3de0`), `54fa98c0c` (hh/integration `5ce94713c`), `acb6a760a` (hh/integration `849057267`), `fccbe345e` (hh/integration `076967b87`) · `@ahpd/services` as a plugin: `x-ahpd/services/{list,put,remove,start,stop,restart,logs}` under the `services` grants (every caller remote: a handler is told no transport), drift alerts `services-drift:<what>` at start and every 5 minutes (names process-compose holds vs the `-f` files, file sha256 vs the hash last written or acknowledged in `services/drift.json`), a person at the machine driving services in-process, acknowledge, backup and create-only restore · #38277 slice 2 (@cto) · not upstreamable: same services package (`540754037`'s six lines of `main.ts` only load it)
- `ee31429a5`, `ea7de1c5e` · `@ahpd/services` memory cap kill: `POST /process/restart` instead of `PATCH /process/stop`, with the pid before and after on the `memory-kill` line and in the alert, the restart counted only on a new pid within 2 s; a refused restart is recorded, named in the alert, and not repeated in its episode · #39511 (process-compose does not restart an API-stopped process, so the old kill left a service down) · not upstreamable: same services package
- `8529e4ea4` · `@ahpd/services` shares process-compose restart confirmation between memory kills and landing restarts. A confirmed memory restart whose reply failed records both pids and `callFailed`. An unconfirmed failed call records the refusal and confirmation window. Periodic memory checks serialize their passes so an episode records one kill · #39511 follow-up · same fork services package
- `dd5d65172` · `@ahpd/services` memory pass forgets an alarm or kill episode whose service no `-f` file declares and process-compose no longer lists, with one `memory-forgotten` line naming its last condition; an entry still declared or still listed stays held unmeasured as before · #43127 · fork's own: the held-unmeasured episode is the fork's (#39617), and a removed test service (probe-c-mem) paged for hours with nothing able to cure it
- `52344b179` (hh/integration `4791459b9`) · `ahpd secrets exec` in `packages/server` (`commands/secrets.ts`, read in `main.ts` before the program), the wrapper process-compose starts a program through: reads `vault.json` with no daemon, values only in the child's environment, a missing value starts nothing · #38277 slice 2 (@cto) · upstream ask not written (generic server command outside the services package; split from the services row on 2026-11-26)
- `b6d2003e2` · `ahpd secrets exec` stops the whole process group a program runs in: a stop signal goes to `-pgid` with SIGKILL after `PROGRAM_STOP_GRACE_MS`, a crash stops the group's survivors before the wrapper exits, a survivor is named on stderr, and a `--child` start from a wrapper that leads no group is refused by name · #39355 (@cto) · upstream ask not written (generic server command outside the services package)
- `50e1ebd1c` · a pc-managed `ahpd secrets exec` start re-reads its supervisor (`process.ppid`) once a second and, when the starting pid is no longer its parent, stops the program group on the same ladder, removes the minted token, says it, and answers `EXIT_SUPERVISOR_GONE` (75); an unreadable supervisor never counts as gone, and a start that cannot read one says at its start that its exit is not watched · #39545 (@cto) · upstream ask not written (generic server command outside the services package)
- `bbdf4f08d` · the wrapper keeps its signal handlers installed until its own group stop answers: the group's first signal reaches the wrapper too, and removing the handlers first let the default action end it before it removed the start's minted token or named a survivor · #39545 (@cto) · upstream ask not written (generic server command outside the services package)
- `bcf5a43dc` · `ahpd secrets exec` names the 5,000 ms Hab mint timeout or the signal that terminated the mint, and preserves the signer's existing identity refusals. An external SIGKILL that lands after the wrapper sent its deadline SIGKILL is reported as a timeout · #39331 · upstream ask not written (extends the fork's Hab mint adapter)
- `d8f2ddd11` · `@ahpd/services` drift takes a replicated service (`replicas: N`, N ≥ 2) as its replicas `<name>-0` … `<name>-(N-1)`, the names process-compose 1.122.0 holds; `replicas: 1` keeps the plain name (probed), so only a missing or extra replica is drift · #38277 slice 4 (@cto 3f882428) · not upstreamable: same services package
- `ad91a9dd8` · `@ahpd/services` record equality: `same()` compares mapping keys in any order (arrays keep theirs), so an edit whose patch named a field before `name` is not refused as "did not read back as the record" · #38899 (@dev/luna6) · not upstreamable: same services package
- `d5f9e6e7d`, `0686aa13d` (merge `d2cc697a9`, PR #93) · `@ahpd/services` second driver: systemd --user units, as a `systemd-user` arm of `Machine`'s backend union beside `process-compose` (one `Driver` type, no SDK or registry); `put`, `start`/`stop` (`systemctl --user enable`/`disable --now`) and `remove`, other methods refused `NOT_SUPPORTED` by name; the customer install's Linux boot item is written, enabled, disabled and removed through it, so it is the one writer of user units · #38277 row 9 (@cto aaef896c, aed9c6e8) · not upstreamable: same services package
- `ed91080f3` (merge, PR #163) · `@ahpd/services` carries each service's declared owner (`x-hh-owner`) and its live memory episode in the services snapshot: alarm or kill, the measured RSS and limit, a kill's restart pids, and an `unmeasured` reason with no byte fields when a pass could not read the service; the episode is dropped only by a measured pass below the alarm, and `services-drift:memory:` joins the named channel prefixes · #39617 (@cto 4b173444, f6128707) · not upstreamable: same services package
- `d171c8712` · the services plugin refreshes Compose status before publishing a memory episode transition so the steward can clear a hot-added service's measured recovery · #39777 · not upstreamable: same services package

### Deploy: a customer host install and a git deploy driver
- `250b9a040`, `660c68dbd`, `e67e9ddc6`, `f4e97111d`, `b7f54963b`, `16fe9d2ed`, `1676d7a99`, `777d90ebe` · a customer host install manifest and plan, apply and uninstall from it, a step's exec modes, a resumable record, keep-vs-purge, named refusals for thrown effects, one `activateRelease` that journals the switch, an explicit install root so `$AHPD_HOME` is honoured, npm's own sha512 integrity beside sha256, and root tsc back to its 19-error baseline · #38280 (@dev/5) · not upstreamable: our customer-host install; upstream has no deploy package
- `dea9643b1`, `94828e260`, `902022937`, `8cec6324d`, `391703390` · a git deploy driver and the `ahpd deploy` verb: a step's own environment and timeout, gates before the switch, a lock that names its process, `started` answered only once the child holds the lock, the child stopped before refusing, and the driver served to a host as two AHP methods · #38276 (@dev/3) · not upstreamable: our deploy driver; upstream has no deploy package, and the `ahpd deploy` verb in `packages/server` only calls it
- `b8d267b10`, `e81d6a162`, `795e070de`, `6ecc1f9e2` · `ahpd-host-install`, the command the customer bootstrap runs: takes the pins file and plans, applies or uninstalls; runs through a symlink, needs a HOME, refuses unknown flags by name, prints a prune failure as a warning, and prepack bundles the bin after tsc so the tarball ships one runnable file · #38280 · not upstreamable: our customer-host install, run by Hightea's bootstrap
- `8d1b5829e`, `e5f55ea72`, `40f00c913` · the install writes the process-compose files its boot item runs (one per release, plus `state/services.yaml` seeded once) and ahpd's configuration as machine state at `state/config.json`, created once and kept across switches, with @cto's three S2 tests · #38277 S2 · not upstreamable: our customer-host install
- `2f7b635c7`, `21d3be851` · the deploy driver is one channel, `x-hh-deploys://`, with one `deploy` operation run by `invokeOperation`; the old methods refuse naming it; the read grant is `deploy:status`, since `read` is reserved · #38276 · not upstreamable: speaks our `x-hh-deploys://` channel, named for its owner (ADR-004 amendment 6)
- `d7985cfe8` · the deploy declaration lives on the service's own record (`x-hh-deploy`), so `deploy` takes only `{service, version}` and a caller can no longer supply commands · #38549 · not upstreamable: reads the hightea-services record
- `2170549e0`, `9fd9a4255` · when the child wins the lock after the last check, the refusal names the lock and the journal says outcome unknown, not not-started · #38276 · not upstreamable: same deploy driver
- `b68ba4282`, `455a7b859` · an unreadable services listing is a channel state and a named refusal, not a throw; a wrong deploy block is named as the deploy plugin's, not the services entry beside it · #38276, #38645 · not upstreamable: same deploy driver
- `cdd290be5` · journal every release a prune removes · no issue in the commit (its PR branch names #38276) · not upstreamable: same deploy driver
- `fe0abe9c9` · the deploy child takes its lock and journal in the plugin's state directory (`--state-dir`), where the plugin waits, and the lock keeps the resolved sha through every later step · #38276 · not upstreamable: same deploy driver
- `743a2b44b` · put and remove for deploy-only `x-hh-deploys` rows (`put-deploy`, `remove-deploy` on the services channel), checked by the reader's own `readDeployOnly`, so a host can write its deploy row the way it writes a process; an edit no longer moves an unchanged step `args` list to the end of its map, for process puts too · #38276 (@cto 82511412) · not upstreamable: our `x-hh-deploys` rows

### Deploy: release archive, prune and switch-back
- `c5f4384fd`, `21ab868e6`, `a8ba70228`, `4be215e82`, `40af6685d`, `8fcb4979a`, `b585d7651` · a newer version is a switch through `activateRelease`, pruned by one shared rule (`releasesToPrune`); prune only after a started release, recorded first; a failed start switches back and says so if that fails too; a folder that will not delete stops the prune by name; the release a switch left is kept as the way back, and a switch back is a journal flag (`back: true`), never the prune target · #38280 · not upstreamable: our customer-host install and deploy journal
- `291ba3c07`, `1496e7f84`, `9328439a8`, `d140757fc`, `028f9a360`, `4c7f82ac1`, `5bd565ed6` · the daemon arrives as one pinned archive, checked entry by entry before unpacking (read with node-tar, the safety policy ours): each link resolved from its own base, none re-entering the stripped top folder, strict extraction, a leftover staging tree refused and cleared by its own install; uninstall unlinks `current` instead of rmdir through it; docs name the pins file · #38280 · not upstreamable: our customer-host install

### Host build: customer-host release assets
- `15409ac82`, `719a45ea5`, `c3ada8fd0`, `64fffc3e8`, `72668b3b8` · `scripts/pack-host-archive.mjs` packs the reproducible daemon archive for one platform, top folder named after the archive, a required https `--source-base`, any type error refusing the release, and `--pin-base` writing the complete four-pin `pins-<platform>-<arch>.json` · #38280 · not upstreamable: builds our customer-host release assets
- `bc6890fd4` · a darwin-x64 host release target: the builder takes its bun archive by platform and arch instead of hard-coding macOS to aarch64 and no longer refuses an Intel Mac; finalize accepts a third target's pins; the deploy CLI's refusal names all three targets · #38280 (@dev/5) · not upstreamable: builds and publishes our customer-host release assets
- `5ec582a31` · `scripts/tar-writer.mjs`: the host archive is written in plain Node/Bun with a fixed order, mtime and zero ownership, so a machine with only Bun cuts its half of a release (no GNU tar, no gzip binary, no pnpm install); pnpm steps fall back to bunx at the pinned version; a test reads the archive back with node-tar, the installer's own reader · #38280 (@dev/5) · not upstreamable: builds and publishes our customer-host release assets
- `da1bea42d`, `da5b032ca`, `54301716e`, `be078ac43`, `d0196f4a2`, `7a99b3ce9` · `scripts/build-host-release.mjs` builds the six customer-host release assets (draft, append, finalize across two machines), holds their names in a test, runs the packed deploy before uploading, and the boot item's supervisor flags and quoting; docs say what a one-machine release means on the other machine · no issue in the commits (their branches name #38280) · not upstreamable: builds and publishes our customer-host release assets
- `153edb33c` · `tsconfig.base.json` loads only Node's global types (`types: ["node"]`, plus `es2024.promise`), so the build no longer depends on the folder above the checkout · #38280 · upstream ask not written (neither setting is upstream)

### Host: plugin grants reach every path
- `4b6e73552`, `bace757a9` · the daemon grants file access only under canonical declared session folders and requires an explicit network authentication policy or development mode · #39775 · exported API: SDK `fileResources({ roots })` supports canonical folder grants, an empty list denies file operations, and omitted roots preserve unrestricted SDK behavior · upstream ask not written
- `bdfc82e75` (merge; hh/integration `33683afcd`) · preserve the fork's authorization and consent behavior for a manifest's `grants` and `callerGrants`. Upstream #522 provides both declaration lists · #38459 · upstream ask not written for the remaining behavior.
- `bdfc82e75` (merge; hh/integration `c64e54bfb`) · a served install grants only what its caller holds. The existing nominal install tests pass on upstream #522 and the candidate. The fork's caller grant enforcement stays · #38618.
- `bdfc82e75` (merge; hh/integration `86b6953a3`) · plugin update reads the manifest of the version it lands · #38600 · upstream status not checked: added by the #38983 merge from a checkout with no upstream remote; its author checks it
- `fe791140b`, `3a38b2fa6`, `68a74eee8`, `dcc52429c`, `a58415897`, `bdf1b98bb` · keep the fork's grant refusal and missing transcript-excerpt diagnostics, escaped and bounded refusal text, and `principal.plugin` on a `host.connect()` connection · #38446 (@cto rulings; PRs #8–#11) · upstream ask not written (host-side grant enforcement).
- `2c18ddc14`, `e838dfb01` · keep the expanded no-users grant tests and users-read census. Upstream #505 and #517 carry the shared `heldToGrants` predicate and held plugin connection. The fork retains the separate principal, relay and refusal behavior in this section · #38446.
- `523f50534`, `e42b06de9` · the users-read census runs git through `gitSync` and counts copies of a line, so a fourth identical read is not lost · #38446 · not upstreamable: the census is our own test harness
- `ff37e12a2` · the plugins contracts table names grants · #38446 prior art (PR #9) · upstream ask not written (a generic docs table)

### Services: the grants its manifest applies
- `eac0dabf0`, `31e23c05d` · the services manifest declares the grants `apply()` registers, and a test proves no daemon method, plugin hook or pipe path reaches `localServices` · #38277 · not upstreamable: same services package

### Services: the x-hh-services channel, its owner field and its alerts
- `05f15b6f6`, `4b87c342c` · the services driver becomes the `x-hh-services://` channel, whose actions are its operations, and the package is published as `@hallohuman/hightea-services` · #38277 · not upstreamable: `@hallohuman/hightea-services` is a Hightea package that leaves this repo with the deploy plugin (ADR-004 amendment 6)
- `3548ee7cc` · a service says who put it on the machine, as `source` (`x-hh-source`) · #38278 · not upstreamable: same Hightea package
- `8c521d5d1` · alert when process-compose gives up on a program (`services-gave-up:<name>`), and make read-only a command YAML cuts at ` #` · #38120 · not upstreamable: same Hightea package
- `c9d44e702` · keep the restart-exhaustion alert quiet when the services driver's acknowledged stop belongs to the completed Process Compose run · #38222 · not upstreamable: same Hightea package
- `6019a9fcf` · trigger the services check from Process Compose state events and keep periodic checks during a stream outage · #38222 · not upstreamable: same Hightea package
- `dc9d98850`, `b88e3b509`, `f28e320f4`, `673b1aa4a`, `05563a814` (@dev/8, replayed by @dev/16 onto `ad42233c`, range-diff equal to `feat/39512-cgroup-exec` @ `e0ed3ae3`), plus a one-line test fix: a kernel memory cap for a service row. `ahpd cgroup exec` places the process in a leaf under the row's cgroup. `x-hh-memory` takes an optional `max`/`swapMax`/`oomGroup`, using the kernel's names. With `max` set, the alarm must sit below it and the poll's kill is refused (one cap wins); `swapMax`/`oomGroup` without `max` are refused. An `oom_group_kill` pages the alarm's owner with the row, the cap and `memory.peak`. Inert until a row sets `max`. The test fix adds the missing `type CgroupFs` import to `cgroup-placement.test.ts`: `e0ed3ae3` failed the root typecheck (3 × TS2304/TS7006) because the server package's own tsconfig does not include its tests · #39512 · @cto GO 7d7dc109 (option A) · not upstreamable: `@hallohuman/hightea-services` is a Hightea package

### Bots with a managed Front

Pending fork review for #40828 on `fix/40828-bot-front`. These commits are not yet counted on the release line.

- `9c36b4b33`, `a81f6a31e`, `11e33a509` · One configured bot reads and answers through its Front while the Back supplies an explicit reply. The Front handles either order of turn start and authentication, and ties cancellation to the original turn.
- `0660e7ddf` · A provider change between messages keeps the same conversation and takes effect on the next turn.

These changes use the fork's managed delivery contract for Hightea. No upstream change has been proposed.

### Webhook: one session with a bot
- `5d9f1b5da`, the commit that adds this clause · the bot target keeps one session with a bot across calls and restarts: held is `sessionOpens`, not `sessionOwner` (a plugin's own session has no person for its owner, so a host with no users file opened a session per POST), and after a restart the session a thread's record names is resumed where the host still opens it and its `config.values.bot` names the endpoint's bot (an endpoint switched to another bot gets a new session), before a new one is made · #41307 (carries the intent of @dev/11's `5ced9fb19`, which never reached `main`) · upstream status not checked: this clone has no upstream remote; its author checks it

### Our own process docs
- `0f7cde117` · the fork packer publishes the compiled entry under every consumer condition and restores the development source export in the checkout · #39477 with the Node 22 Hightea repin in #39413 · fork release packaging
- `c17289eb2`, `4c403b657` · every upstream post gets `/pro` and an independent Fable critique first, and prior art is checked before any ahpd change · #38236 · not upstreamable: our review process
- `594b14cc8` · this file moves to `main`, since `main` is the release line · #463 · not upstreamable: the fork's own ledger
- `f79cad01a`, `0cbb6e169` · the first #38436 pass rows 29 unrowed patches, and names where the #38233 row and its fixups landed · #38436 · not upstreamable: the fork's own ledger
- `463beda51` · an upstream post leaves out how our work is made (no review process, models, agents, seats or beads) · no issue (operator rule 2026-11-25) · not upstreamable: our own posting rule
- `b16e4361e`, `3ab1bedf2`, `2edac8f53` (hh/integration `51ada35c0`, `c85cf2030`) · the fork release packs with `scripts/pack-fork-release.mjs`: every packed manifest is stamped to `<x.y.z>-<suffix>` before anything is packed (a sibling's `workspace:*` resolves from its manifest, so one-at-a-time stamping shipped deploy naming an unstamped services), every manifest is restored in one `finally` even when a refusal unwinds through it, a peer on a packed sibling is packed as its exact stamped version (a base range excludes the fork's prerelease, and npm then swaps in the registry release), and each tarball's sibling dependencies and peers and the lock's importer entries are read back and refused unless they name the packed version · #38983 (@cto a76b1ed6, fd4b9906; @dev/6 review) · not upstreamable: the fork's own release step

### Rebase repairs and test-only fixups
- `8240385ba` · classify the existing queued-relay grant check in the exact SDK users-read census · #39787 · not upstreamable: records the fork's joined-node relay change `159ecd2ad`.
- `492047737`, `37a0595ae` · [upstream PR #622](https://github.com/ahpio/ahpd/pull/622) now declares `builtinTools` and tests it in the manifest and at startup. The fork retains its exact active-tool allowlist and existing configured MCP tooling, and applies upstream's rule for a host tool that replaces a built-in name. · #39783
- `dae7f13d4` (PR #24; hh/integration `173a6ff76`, `c24cccacf`) · `@bearly/durable-file` from the registry, and each plugin-route daemon with its own `XDG_CONFIG_HOME` so the store's one-writer fence does not refuse the other three · #38185 · upstream ask not written (test-only; the durable-file change is a rebase repair named under Rebase below)

### Superseded
- `d17130bbf` · remove per-turn git checkpoint capture, keeping `removeCheckpoints` · #35139 (@cto ruling C 1e5710d0) · superseded by `535303cf5` (#38158, PR pending card: an unreferenced in-memory baseline tree; no baseline reads unknown, never 0); on `main` through `bdfc82e75` (hh/integration `535303cf5`). Upstream's test "shows a file a shell command wrote in the session's own changeset" (packages/sdk/test/changes-refresh.test.ts) needs these checkpoints and is skipped on `main` with this reason (#463 sync, `0f92e1c41`), so the next sync shows it again
- [Upstream PR #604](https://github.com/ahpio/ahpd/pull/604) adds Working Set operations and one repository ref for the contents a person expressly accepts. The fork continues to hold the baseline and latest turn trees in memory without creating per-turn refs. A restart keeps the accepted text and loses the transient checkpoint pair. The accepted-content writer keeps its temporary index outside the staged tree, so the ref contains only the accepted files.
- [Upstream PR #630](https://github.com/ahpio/ahpd/pull/630) adds submodule changes to the session and branch views. The fork captures each submodule with a separate temporary index and keeps its tree names in memory. The view updates when only a submodule's tree changes, and turn capture leaves both repositories' refs untouched.

## Not carried from the 0.16.0-rc.2 merge (2026-11-29, @dev/7, #38500)

`1e7de111f` (upstream 0.16.0-rc.2) came with three test files that are not carried, because each drives a
scripted-fixture mode this fork's `agent-acp` test server does not have. The two fixtures diverged before this
merge: upstream's `acp-server.mjs` grew `--silent=`, `--own-after`, `scriptgate` and the `owed` permission
script, and ours is the fork's own scripted server, which took the merge as it was.

| upstream test | why not carried, and what covers it |
|---|---|
| `agent-acp-quiet.test.ts` | drives `openingQuietMs`/`promptQuietMs`/`stopGraceMs`, which the fork binds as `startAnswerMs`/`toolCallSilenceMs`/`lastResortMs` plus `STOP_END_BOUND_MS`. Covered by `agent-acp-failure.test.ts` (a handshake the server never answers, `session/new`, the prompt, and a bound of 0 waiting for ever) and `agent-acp-turn.test.ts` ("ends a stopped turn here when the server never answers the prompt it stopped", #38889). |
| `agent-acp-own-turn.test.ts` | drives `ownTurnQuietMs`, a quiet clock on unmarked updates. The fork's own turns are mark-driven (`_meta['ahpd/agentTurn']`), covered by `agent-acp-agent-turn.test.ts`. |
| `agent-acp-owed.test.ts` | drives the `owed` permission script. Connection-level tool-request bounds are covered by `agent-acp-failure.test.ts` (`toolRequestBoundMs`, `toolRequestBounds`, and an answer inside the bound). |

`agent-acp-ports.test.ts` covers both follow-ups from #38500. The global and per-method permission-bound cases
check the same typed error on the ACP wire, the `skipped` confirmation, and the removal of the pending question
(#39441, #39442). The per-method case sets a longer global bound to prove the override reaches the host session.

Two upstream behaviours were adopted rather than kept as fork patches:

- `glossOf` finds the first line that says anything and cuts it at `ROW_GLOSS_MAX` with the ellipsis counted
  (eighty characters, was eighty-one), so a leading blank line in a title no longer draws an empty row.
- A question the server withdraws with `$/cancel_request` is taken off the chat with `chat/inputCompleted`
  `response: 'cancel'`, where the fork left it standing until the turn ended. The session's entry goes with it,
  from the chat's own state.

## PR prepared (not carried)

Upstream fixes written straight against `upstream/main` and never carried on `hh/integration`. They
are not in the patch count. None is waiting now.

- `92afb94db` on `fix/acp-backend-start-fails-creation` (base `upstream/main` `7d927326c`) · a
  backend that cannot start fails session creation: opt-in `Session.sendBringsUp`, agent-acp's send
  resolves once its server holds the session and rejects naming the command, its PATH and a capped
  stderr tail · #38139 (@cto b1d6a0cf, amendment OK 491ba7d9) · posted
  https://github.com/ahpio/ahpd/pull/463 (merged 2026-11-25; `sendBringsUp` is on `upstream/main`)

## Accounts plugin, replayed onto the #40641 replay (2026-12-04, @dev/16, #40639)

- `7ae8b6d15`, `ad64f5d19`, `ea5c5c628`, `8a526bb0d`, `ba9e0e925` (@dev/2, `task/40639-accounts-caller` @ `e4359ced`; replayed by @dev/16 from `2c261484..e4359ced` onto `32f980ae`, @dev/6's #40641 replay on `ad42233c`). Three parts:
  - `@hallohuman/hightea-accounts` takes a confirmed Codex limit from an ACP turn and hands the agent to the next profile through Ag. It works under its own plugin grants (`agent:list`, `agent:put`, `agent:host`).
  - ACP retries a confirmed quota failure on the same turn and records that the retry was explicit.
  - The declared profile is resolved through the host vault.
- The range-diff shows commits 2 and 4 equal and commits 3 and 5 differing only by a hunk header. Commit 1 (`test(sdk): verify account handoff under plugin authority`) conflicted in `agents-channel.test.ts`. @dev/6's case is parameterised at exit and at resume with `refuseHandoff`, and @dev/2's case drives the handoff through the accounts plugin's `caller`. The resolution keeps both: one `it.each(['exit', 'resume'])` case called through `caller`.
- Witnesses: `agents-channel.test.ts` "lets an authorized plugin retain the paused queue and native session when profile handoff fails at exit|resume and is retried", and "hands a confirmed ACP limit to the accounts plugin and resumes its turn before the queue". Plus `agent-acp-turn.test.ts` and `plugin-events-fire.test.ts`: 3 files, 171 tests pass. Typecheck exit 0.
- Not upstreamable: `@hallohuman/hightea-accounts` is a Hightea package. The ACP retry disposition has no upstream ask written yet.

## Rework onto upstream #671's creation phases (2026-12-04, @dev/16, #38120)

@cpo/host 84f6f87d and d0099dd5: "list-kinds" is #671's creation phase list (`reserved | admitted | complete`), and the fork keeps its own store only where upstream lacks a capability. Method for each item: swap upstream `ebcee539`'s file in, run the fork's witnesses, then census the source callers. The censuses include optional calls (`?.(`), because the first pass missed those. Evidence is in `/hh/var/@dev16/ahpd-208/rework/`. The pin candidate `2c3c0596`/`d52ed3d8` is untouched.

**Dropped** (upstream's code back):
- The fork's `unlisted`/`setUnlisted` (`cc33167fe`). It was a second API over the same id set as upstream's `mark`/`marked`/`unmark`. Its callers (`catalogue.ts`, `history.ts`, `lifecycle.ts`, `spawn.ts`, two tests) now use the marks. The phase list never needed to say "created but not listed", because upstream already keeps an unlist as a mark beside the rows.

**Kept**, each because upstream lacks the capability, with the witness that fails when upstream's file is swapped in:
- **The stored-shape checks in `creationOf`** on upstream's placement and phases. Dropped in `cc33167fe`, then restored after @dev/6's exact-head REVISE (adc64b0b): with upstream's checks, a stored malformed plugin capture, or a model config holding a nested object, loads as valid. `resumeReserved` then hands both to the launch, and the plugin capture reaches presence and retool unchecked. Now either one damages the row. Witness: `sessions.test.ts` "reads a creation with a malformed captured plugin or a nested model config value as damaged" (red on `7de961c8f`, green after).
- **Mark storage behind the writer fence.** The file store writes the marks through `owned()` and throws on a failed write, where upstream reports the failure and carries on. A crash between the mark and the forget must not bring the row back.
- **Store `flush()` and strict `close`** (#37472). A failed row stays waiting, and `flush`/`close` write every waiting row or throw. Callers: `localturns.ts` and `spawn.ts` flush before a reported prompt start, so the `neverSpoken` it consumes is on disk first. Witness: `sessions.test.ts` "keeps failed native-binding and provenance writes pending until a strict flush commits them".
- **Cross-process writer flock with `owned()` identity, and a refused write on a closed store** (#35139, #38634). Witnesses: "holds the file-store writer across OS processes until close" and "rejects a closed file-store setter before changing its retained row".
- **Joined and nested store scope** (`2453628ee`, @dev/3). Upstream has no join. Witnesses: three `sessions.test.ts` joined cases and nine `server/test/join.test.ts` cases.
- **An unreadable store folder stops the start.** Upstream starts empty and only says so; this is the fork's fail-loud rule.
- **The backend chat id is written at once on a binding change**, because a lazy backend's handshake can be the last callback before its first prompt.
- **The chat provenance `sessionConversation`/`neverSpoken`.** Read by ACP's proven-unspoken recovery (`920ffefcc`), by spawn and by localturns. Witnesses: the three provenance retention cases and "moves a chat to another session…".
- **automations:** (7) the typed `OWNED_CREATION_NOT_FOUND`/`RESUME_METADATA_MISSING` refusals (#39008), (8) refusing a resume from its own session lifecycle, and (10) the settle write tracked in `ctx.starting`. Witnesses: the three `plugin-start-session.test.ts` cases that fail under upstream's `automations.ts`.
- **(9) Reopen a complete session that is not open on resume** (#39008, Hab restore). First dropped (`62f581649`), then restored (`fa89a4ee4`). Witness: `agent-acp-custody.test.ts` "refuses six retained plugin conversations when only the managed probe has process authority" passes with the fork's line and fails with upstream's.
- **The missing-URI owner refusal in `plugins.ts`, and the reaper carry**, as in the rows above (@cto bad34ee7).

**Kept as position only:** the `damaged` map's declaration sits higher in `fileSessions` than upstream's. It carries no behaviour.

Verification on `fa89a4ee4`: typecheck exit 0; 78 test files, 1,335 tests pass (every sdk session, catalogue, history, dispose and unlist file plus all of agent-acp; `vt-wide-fa89.log`).

## Merge-forward onto upstream `ebcee539` (2026-12-04, @dev/16, #38120)

Merge, not replay, of upstream `8f79f6f9..ebcee539` into fork `e372484b`. 17 files, 35 hunks. Upstream [#671](https://github.com/ahpio/ahpd/pull/671) (`ea4b5d79d`, a plugin session is reserved before it starts) rewrote the block "Host: session store, owned creation and reservations" and "Host: prompt settlement" carried. Upstream's structure is taken whole. Only these residuals stay as carries, each with its regression:

- `9ac18c25b`..`4f4b15d3d` (#35139, #37472) **rework** · `sessions.ts` takes upstream's `writeOne`/`save(keep)`/`commit`; the fork keeps `saveAll` for `flush`/`close` (write every waiting row or throw), a failed background row stays waiting, and the one-writer fence (`sessions.test.ts` "keeps failed native-binding…", "reports background write failure…", "keeps a creation in the row…" closes before its reopen).
- `22a3b0bcd`, `5b1bdc0e7`, `c47099fa1` **drop** · upstream #671 reserves, commits before `named`, and answers a reserved owner from the row (`plugins.ts`, `automations.ts` `beginSession`).
- `7ec7b5321` (@dev/12) **rework** · upstream `resumeReserved` replaces `runSessionExclusive`; the fork keeps (1) the typed `OWNED_CREATION_NOT_FOUND`/`RESUME_METADATA_MISSING` refusals (#39008) where upstream answers `-32009`, (2) a door that resumes its own reservation is refused (an `AsyncLocalStorage`), not deadlocked, (3) a resume of a complete session that is not open rebuilds it now, skipping `unheld` for the row it matched (Hab restore; `agent-acp-custody.test.ts`). Upstream's own refusal test asserts `-32013`.
- `eb5b5e402`, `af158c8b1` (@dev/12) **rework** · the exact-turn settle (`initialPromptTurns`, `settleInitialPrompt`) is retired for upstream's `settleRun` settle: one path. The fork keeps that write tracked in `ctx.starting`, so a close waits for it ("durably settles the initial prompt…").
- `901b7f88`, `69bc7603` (@dev/16) **drop** · upstream supplies `resume` in `SESSION_REQUEST_FIELDS` and the foreign-`parent` fixture (@dev/4 review `/hh/var/@dev4/ahpd-208-custody/review.md`).
- **@cto abaf913d: neither (a) nor (b).** The strict hold-back with no trusted list stays. Revisit only if we ever load the gateway-in-machine path, and then through custody (a vault-issued, scoped token), never an environment-name pass-through.
- **Fork keeps strict credential hold-back; upstream [#678](https://github.com/ahpio/ahpd/pull/678) gateway-in-machine forwarding is unsupported until @cto/custody approves a launch-provenance rule; we do not load `@ahpd/computer`** (@cpo/host 7a7237d5, @chief 22a284cc, after @dev/6 REVISE 58f99735/73353c31) · fork `a94f0a94d` holds back every credential-looking variable, a provider's whole namespace included. Nothing in a host's start proves an outer host's gateway made it (`--stdio` is a generic transport, `join.ts` uses it too), so no source can mark a name trusted and the gateway's token stays held back. What the merge keeps: `run.ts` reads `gatewayInside` before it builds the one effective `childEnvPass`, so the gateway's other names reach every consumer (host options, plugins' base, terminals' base, warnings); the first cut added them to a later copy no consumer read. Regressions: `server/test/gateway-child-env.test.ts` starts the real daemon over stdio with synthetic values (the gateway URL reaches the child, red at `dd97c381`; the gateway token and an ambient credential do not; a configured entry for the credential stops the start, in either spelling), and `server/test/gateway-relay.test.ts` asserts the hold-back where upstream asserts forwarding, a documented divergence. Our build loads no `@ahpd/computer` (hh `flake.nix`) and `hh.hab.tsx` sets no `AHPD_GATEWAY_*`.
- @dev/4's independent review of 14 carried changes (`/hh/var/@dev4/ahpd-208-custody/review.md`, authors in `pr-custody.tsv`):
  - **Keep:** `4f1b68fc` (@dev/19, fork PR 82), the ACP pass-through fallback in `agent-acp/src/session/opening.ts`. It is unchanged by this merge.
  - **Drop:** `dcbc7beb` (@dev/19, PR 83), `901b7f88`, `30d51878`, `69bc7603`, `44d6302c` and `d51edaca`. Upstream `ff44af32`/`7f600404` (acknowledged expiry), #671 (`resume`, foreign-`parent`) and `agent-acp-own` timeouts supply them; the last two are docs. The separate 15-minute timeout default stays its own question.
  - **Rework:** `af19d780`. Upstream's refusal path stands, and the fork's witness that a refused action cannot end somebody else's turn stays (`users-gate-commands.test.ts` 23/23 on the merge).
  - **Rework, folded here:**
    - `8363a146` (@dev/luna6, PR 114; owner set by `c40ca84f`): the `deploy/src/index.ts` comment on the Nix-profile rollback stays with the fork deploy driver (absent upstream). It moves to the owner's runbook with the deploy extraction, and no core patch follows.
    - `b4a1df01`: the `Bag` annotation at `agent-acp/src/session/opening.ts` belongs to the delivery-scoped MCP adapter row (`1b3f2981c` above), not a row of its own. Its declared-resource and delivery-scoped credential witnesses stay.
    - `f340701a`: the `RequestInit` annotation belongs to the revoke-during-body-read witness (`52ddd2bba`, `08ee423a2` above). Upstream's tools-proxy test lacks that witness, so it stays while the credential carry does.
    - `60ecac2b`: on `618fbb1e8`, upstream at `ebcee539` has per-method bounds, abort on timeout and the permission-removal witness, so those use upstream. The fork's default-policy difference (a session keeps the record's `toolRequestBoundMs`, not the 15-minute default) stays until its owner (#39441) resolves it.
    - `ef21e0c6`: its four old references no longer resolve. The current rows `52ddd2bba`, `08ee423a2` and `1b3f2981c` stand. The delivery-scope and revoke-during-body witnesses stay until there is exact replacement evidence; upstream's general MCP support alone does not prove them.
    - `4135ebc4`: its 18 IDs all resolve and are ancestors of `e372484b`. They are reconciled by family in this ledger and counted by the census block. The December 1 upstream claims below are rechecked by this merge, which kept those files unconflicted.
- `326837da6` **keep, re-proved** · `agents/channel.ts` merged without conflict and keeps `revision`/`ifRevision` and `delegates` (@dev/2 audit `/hh/var/@dev2/40639-plugin-seam-audit.md`).
- **TEMPORARY carry on upstream `54a07b2d7`** (@chief 68405e6d, @cpo/host 729e92dd; accepted as temporary by @cto bad34ee7) · upstream removes an unused new session 30 s after its owner's last watcher leaves, or 90 s after create where none watched. `host/sessiongc.ts` `unusedDraft` answers no for a session with a durable creation reservation (a plugin's `startSession`), on both timers; a client's `createSession`, which reserves nothing, keeps upstream's cleanup. Regression `sdk/test/session-gc-plugin-start.test.ts`: plugin start with and without a first prompt both outlive the grace unwatched, and a client-made session still goes. Without the carry the no-prompt case was removed (`/hh/var/@dev16/ahpd-208/gc-trial-0118.log`). Callers: Hightea `ahpd-plugin-hightea` starts through `startSession` with no prompt (covered); Hightea `ahp-gateway` creates by client `createSession` and sends the wake's turn next (upstream's timer applies until that first message). **Drop when** a plugin-owned keepalive or an upstream opt-out exists (@cto bad34ee7), or every caller provably sends a first prompt or keeps a watcher. Candidate upstream ask (@cpo/host drafts; nothing posted without the operator's yes).

## Upstream replacements verified on the December 1 main rebase

- `e0dab3d69`, `b30a23839` · plugin channel operations use the reviewed registration, dispatch and validation merged upstream in [#476](https://github.com/ahpio/ahpd/pull/476) (`e06dbc28f`), which rebuilt [#474](https://github.com/ahpio/ahpd/pull/474). The rebased candidate passed the channel operation suite. The fork caller identity above remains a separate extension.
- `0c3dab582` · the host tool run uses the same `within()` timeout helper as upstream [#510](https://github.com/ahpio/ahpd/pull/510). The exact upstream passed an early throw and a rejection after the timeout answer under strict unhandled rejection handling. The fork's upstream HTTP reply and ACP open-tool clocks cover separate waits.
- `adcbeece7` · upstream [#511](https://github.com/ahpio/ahpd/pull/511) filters the host listing for the record's absolute folder and searches a known session at its recorded folder when needed. The candidate passed both catalogue suites. Cache expiry and unavailable-result handling stay on the separate carry row above.
- `5325323da` · upstream [#515](https://github.com/ahpio/ahpd/pull/515) and [#521](https://github.com/ahpio/ahpd/pull/521) replace the Inhab launcher. The launcher, reaper and tests match upstream main byte for byte. All 14 launcher and reaper tests passed, including detached grandchildren and signal exits. Docker cleanup remains unverified on this host because the daemon socket denied access.
- Dropped 2026-12-01: `8d1835282` (a refused turn start ended the turn it named). Upstream settled on #558 that a refused start echo is terminal and the client rolls its own start back; the host-side end let a reader without `chat:send` end another person's running turn by naming its id. Hightea's gateway and plugin roll back on `rejectionReason` (#39961). Test: `users-gate-commands.test.ts` "lets no refused start end a running turn by naming it" (#40066).

## Dropped in the v0.18.0 sync (2026-12-24, #45703)

- `steer`/`steers` on the ACP engine (#37367) · upstream 0.18.0 replaces the call path with `sendSteeringMessage` inside its loop over logins, and the fork's time limit now wraps that request (`src/connection.ts`, `src/session/turn.ts`). Before, a server that could not steer had the message logged and run as the next turn; now it is sent as a steering message and the chat's queue takes it. Not one of the 19 drop-after-retest rows: it went with upstream's structure in @dev/15's join, and the fork's cases for it give way to upstream's six in `agent-acp-turn.test.ts`.

The counts describe candidate `00f7bb90` before this ledger update.

## The 0.18.0 merge keeps the fork's own workflows (2026-12-24, @dev/24, #45703)

`.github/workflows/parts-bump.yml` and `.github/workflows/release.yml` stay exactly as on the pin line
`bfe7db3bbf0d`; upstream 0.18.0's versions are not taken. Upstream's parts-bump job now opens a pull request of its own
for the ahpd part every Monday (`scripts/parts-bump.mjs --only ahpd`, a branch written by `github-actions[bot]`), with
the release job following it. Two reasons, the first @chief's (877294f2): the fork runs neither workflow — its releases
are built with nix — and a branch that changes a workflow file cannot be published at all with the Hallo App, because
GitHub answers "refusing to allow a GitHub App to create or update workflow … without `workflows` permission" (seen on
`35dec3389c2f`, nothing created, no ref moved). Keeping the folder as ours also keeps the fork's own Actions from
opening parts-bump pull requests against itself every Monday. Undo: drop this row and take upstream's two files.

<!-- ahpd-census:begin (generated by tools/ahpd-census.ts; edit the rows, never this block) -->
Measured 2026-12-04T09:21:31.086Z against `origin/main`: 514 carried non-merge commits, 0 upstream commits we lack.
Content presence: 10 present upstream (≥90% of added lines), 41 partial (50–90%), 463 not present (<50%).
<!-- ahpd-census:end -->

## Historical zero-patch census

Measured 2026-11-26 (@dev/4, #38436) over the 190 commits `main` (`7b49d0cbb`) carries over `upstream/main`
(`1f3168c22`), counting each commit under its row's upstream status (a row naming a PR merge commit counts that
merge's `^1..^2` commits):

- 89 are absent upstream with no ask written — the real remaining work on the zero-patch target;
- 97 are not upstreamable: 17 speak hab's `HAB_ACP_*` / `HAB_ID_TOKEN_FILE` child protocol, 5 read hh's inhab JSONL
  journals pinned to an Ag commit, 53 are our customer-host install, deploy driver and release builder, 14 are the
  `@hallohuman/hightea-services` package, 2 are the users-read census harness, and 6 are our own process docs and
  this ledger (the older deploy and services rows moved here from `upstream ask not written` on 2026-11-26, @cto
  f8fac5d6: upstream has no deploy or services package, and their channels are ours by ADR-004 amendment 6;
  `ahpd secrets exec`, generic server code, stays an ask in its own row);
- 2 are posted (plugin channel operations, ahpio/ahpd#474): upstream carries its own version, so they leave the
  count when a sync takes upstream's;
- 2 are superseded (`d17130bbf` and the test skip `0f92e1c41` it needs), replaced by #38158's `535303cf5`, which is
  not on `main` yet.

This census excluded `c6f74e9d0` and `535303cf5`. `c6f74e9d0` has since landed on the fork's `main` through
`bdfc82e75`. The one PR prepared (#38139) was posted and merged upstream (ahpio/ahpd#463, 2026-11-25), so none
was waiting at this census.

Added after this census: the `#39004` tool-call label change (`716fb5714`, merged 2026-11-27)
brought the then-measured open-ask count to 90.

The honest shape of the target is therefore: 89 upstream asks, and a decision on the 17 hab-protocol patches, which
stay ours unless upstream grows hab's protocol. The other 80 fork-only commits are ours by nature.
