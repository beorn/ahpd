---
title: Single sign-on links its page
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/repo/github.ts#L287-L300](../../../../packages/sdk/src/repo/github.ts#L287-L300) - `readByApi`"
  - "[code://packages/sdk/src/repo/github.ts#L303-L315](../../../../packages/sdk/src/repo/github.ts#L303-L315) - `ghApi`"
  - "[code://packages/sdk/src/host/agentmerge.ts#L607-L636](../../../../packages/sdk/src/host/agentmerge.ts#L607-L636) - where a refused read is logged"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/githubTransport.ts#L1255-L1285 - the header read
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentMergeController.ts#L2054-L2075 - the notice
---

## Objective

A GitHub read that single sign-on refuses carries the page GitHub names.
Agent Merge posts a notice that links it, once an hour at most.

## Files

- `UPDATE: packages/sdk/src/repo/github.ts:287-300` - a refusal error carries the `X-GitHub-SSO` page.
- `UPDATE: packages/sdk/src/repo/github.ts:303-315` - `gh api -i` reads the same header on the route with no token.
- `UPDATE: packages/sdk/src/host/agentmerge.ts:607-636` - post the notice in VS Code's words, per organization, again after an hour.
- `UPDATE: packages/sdk/test/` - the Agent Merge suite, with a faked header.

## Steps

1. Parse `X-GitHub-SSO` as VS Code does: the `url=` part, else nothing.
2. For `gh`, add `-i` to each read GitHub can refuse, and split the headers from the body.
3. Throw an error that names the page and the organization.
4. Post the notice when finding or reading the pull request fails so.
5. Keep the time per organization, and post again only after an hour.
6. Ask no client to sign in again.

## Validation

- A faked 403 with the header posts one notice with the link.
- A second refusal within the hour posts nothing; one after the hour posts again.
- No `auth/required` reaches a client.

## Resume

Built. `github.ts` parses the `url=` part of `X-GitHub-SSO` on the REST route, and `gh api -i` reads it on the no-token route. Each throws `GitHubSsoRefusal`, naming the page and organization. `agentmerge.ts` posts a notice with the link once per organization per hour, and asks no client to sign in again. Tests: `github.test.ts` pins the header parse; `agentmerge-watch.test.ts` pins the notice and its hourly repeat.
Softov, 2026-12-02: the notice goes into the chat as an `agentMergeBlocked` system notification, in VS Code's words, alongside the log line.