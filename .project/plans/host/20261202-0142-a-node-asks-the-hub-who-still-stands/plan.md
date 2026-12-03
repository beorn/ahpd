---
title: A node asks the hub who still stands
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261202-0142-a-removed-person-loses-live-access/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-removed-person-loses-live-access.md
  - "git://159ecd2ad - beorn's fork: a joined node asks the hub whether the person who queued work still stands"
  - "git://fb2e8b6fc - beorn's fork holds pending work while the hub's answer is unconfirmed, and checks steering too"
  - "git://0c4810bb4 - beorn's fork retries held work on a bounded clock and shows a waiting status"
  - "git://c144eb6de - beorn's fork refuses queued work that a hub without the check relays"
  - "[code://packages/sdk/src/sessions/nested.ts#L543](../../../../packages/sdk/src/sessions/nested.ts#L543) - the hub's client id on the node, `ahpd-nested-<id>`"
  - "[code://packages/sdk/src/sessions/nested.ts#L1322-L1330](../../../../packages/sdk/src/sessions/nested.ts#L1322-L1330) - the hub answers no request of the node"
  - "[code://packages/sdk/src/sessions/nested.ts#L1693-L1702](../../../../packages/sdk/src/sessions/nested.ts#L1693-L1702) - the hub carries a steering message to the node"
  - "[code://packages/sdk/src/host/queuedrain.ts#L268-L275](../../../../packages/sdk/src/host/queuedrain.ts#L268-L275) - `enqueue` relays a queued message to the node"
  - "[code://packages/sdk/src/host/queuedrain.ts#L162-L164](../../../../packages/sdk/src/host/queuedrain.ts#L162-L164) - the hub does not drain a relayed chat"
  - "[code://packages/sdk/src/host/handshake.ts#L570-L580](../../../../packages/sdk/src/host/handshake.ts#L570-L580) - the `_meta` of the host's `initialize` answer"
  - "[code://packages/sdk/src/listen.ts#L736](../../../../packages/sdk/src/listen.ts#L736) - a `--stdio` host takes its one connection as root"
  - "[code://packages/server/src/commands/join.ts#L222](../../../../packages/server/src/commands/join.ts#L222) - a joined node starts its host with `--stdio`"
  - "[code://packages/server/src/commands/options.ts#L640-L646](../../../../packages/server/src/commands/options.ts#L640-L646) - a daemon option, the shape to copy"
---

## Goal

A joined node runs a queued or steering message only once the hub says its sender still stands.
The hub keeps where each relayed message came from, and the node holds the message while the answer is unknown.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`. The brief this plan covers is in the first `git://` ref.

### Searches performed

- `rg "standing" packages/sdk/src/sessions` - the nested host never reads it.
- `rg "x-ahpd/" packages/sdk/src` - the host's own request names, the spelling to follow.

### Runtime path

```
person queues on the hub -> hub relays to the node, keeps the message's source -> node drain
-> x-ahpd/standing-check to the hub -> admit: start; principal-removed / queued-origin-unknown: rejected; no answer: hold and retry
```

### Gaps

- On the node, every relayed message's sender is the hub, as root.
- The hub answers no request of the node.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The node asks the hub whether the sender of a queued or steering message still stands, before it starts | Softov, 2026-12-01, in the brief | 02 |
| The hub answers from the source it kept: admitted, removed or unknown | Softov, 2026-12-01, in the brief | 01 |
| Work the hub has not confirmed stays pending, with a waiting status and a bounded number of retries | Softov, 2026-12-01, in the brief | 02 |
| A node refuses queued work from a hub that lacks the check, as `hub-no-standing-capability` | Softov, 2026-12-01: "Refuse it (Recommended)" | 03 |
| The retry and hold times are a daemon setting, with beorn's values as defaults: asks at 0 ms, 250 ms and 1 s, 2 s each; drains again after 30 s and 120 s, and on the hub's next `initialize` | Softov, 2026-12-01: "beorn's values as a daemon setting's defaults" | 02 |
| The request is `x-ahpd/standing-check`, offered in the `_meta` of `initialize`, with the session and the queued message's id | (defaulted: as `git://159ecd2ad`) | 01 |
| The answers are `admit`, `principal-removed` and `queued-origin-unknown` | (defaulted: as `git://159ecd2ad`) | 01 |
| A reopened session starts with no sources from its old transport | (defaulted: as `git://159ecd2ad`) | 01 |
| The waiting activity reads "Waiting for the hub to confirm standing" | (defaulted: as `git://0c4810bb4`) | 02 |
| The setting is `standingCheck`, with `askAfterMs`, `askLimitMs` and `drainAfterMs` | (defaulted: the name of the setting Softov asked for) | 02 |

## Proposed architecture

- **Data flow** - the hub keeps a map from a relayed message's id to its source principal, per session.
- **Event flow** - the node's drain asks the hub before it starts a relayed message, and a steering message before it reaches a running turn.
- **State flow** - the map lives with the hub's transport to the node; a new transport starts empty.
- **Layer responsibilities** - sdk sessions: the nested transport, both sides. · sdk host: the drain's hold. · server: the setting.
- **Source-of-truth files** - [`code://packages/sdk/src/sessions/nested.ts`](../../../../packages/sdk/src/sessions/nested.ts), [`code://packages/sdk/src/host/queuedrain.ts`](../../../../packages/sdk/src/host/queuedrain.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-hub-answers-a-standing-check](task-01-the-hub-answers-a-standing-check.md) | done | - |
| [02 - a-node-asks-before-a-message-starts](task-02-a-node-asks-before-a-message-starts.md) | done | 01 |
| [03 - an-older-hub-is-refused](task-03-an-older-hub-is-refused.md) | done | 02 |

## Risks and tradeoffs

- A hub and its nodes must update together, or queued messages stop on the nodes. The release notes say so.

## Resume state

- **Done so far:** tasks 01, 02 and 03. The hub offers the check in `initialize` and answers it from the source it kept; the node asks before a relayed queued or steering message starts, starts it on `admit`, ends it `rejected` on a named refusal, holds it with the waiting activity until the hub answers or a drain time comes, and refuses queued work from a hub that did not offer the check. `packages/sdk/test/nested-standing.test.ts` passes, and v0.17's notes name the update-together rule.
- **Next action:** Softov's review. The reviewer ran the sdk, server and computer suites on 2026-12-02, and all pass; the review classified the new read of `options.users` in `users-read-census.test.ts`. Merged as #588; main's `check-windows` then failed at `93186faff` on "the hub introducing itself again drains work it held", whose wait counted 600 tries of 5 ms and ran out after 8.9 s. The file's wait is now `WAIT_MS`, 15 s on every system. It failed again at 15 s on #590's run: the case's one ask had a 20 ms limit, the answer from the hub that came back arrived after it on Windows, and the message was held for the 60 s drain. The case's ask now has 1 s.
- **Open questions:** none.
- **Watch out for:** a computer's nested host runs the same transport as a joined node; both get the check.

## Final verification checklist

- [ ] A message queued on the hub by a person removed before it starts ends `rejected` on the node.
- [ ] With the hub unreachable, the message waits with the activity and starts once the hub answers `admit`.
- [ ] A hub without the check gets `hub-no-standing-capability` for queued work.
