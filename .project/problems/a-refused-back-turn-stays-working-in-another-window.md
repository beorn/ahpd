---
title: A refused back turn stays working in another window
status: open
date: 2026-11-03
severity: minor
refs:
  - "[code://packages/sdk/src/types/session.ts#L25-L40](../../packages/sdk/src/types/session.ts#L25-L40) - `Handed`: a backend refuses a client's action to the client that sent it"
  - "[code://packages/agent-claude/src/session/turns.ts#L620-L633](../../packages/agent-claude/src/session/turns.ts#L620-L633) - Claude refuses a turn while one is still starting"
  - git://97b0ca4f - the commit of ahpd it was seen at
  - https://github.com/ahpio/ahpw/blob/d452be486c23b45d81faa96b77ad76ab7099a872/src/bridges/data.ts#L761-L788 - ahpw's data bridge reduces every action envelope, a rejected one included
  - https://github.com/ahpio/ahpc/blob/cd2faea198252638dbf3098894d808b6fd66e11c/src/ahp/channels.ts#L268-L297 - ahpc drops a rejected envelope, as AHP's reconciliation says
---

## Symptom

On 2026-11-03 at 10:54 UTC, the bot sent "then reply" to the back session `claude:/032ec6cb` as a turn.
Claude refused it with "A turn is running in this chat".
ahpw showed the message in that back session with a "Working" spinner, and the spinner stayed.
After a reload, the spinner was gone and the chat showed the turns that ran.

## Cause

ahpw's data bridge reduces every action envelope it is sent, a rejected one included ([`data.ts`](https://github.com/ahpio/ahpw/blob/d452be486c23b45d81faa96b77ad76ab7099a872/src/bridges/data.ts#L761-L788)).
The host refused the bot's start to the bot plugin's connection, and the refusal went to every other client of the chat, ahpw among them, as an envelope with `rejectionReason` and no `chat/error`.
ahpw reduced that start into its own state and never got an end for it: the host kept no turn, and a refusal is not state.

## Impact

A person who watches a back session sees a turn that never runs, and the spinner stays until a reload.

## Workaround

Reload the window.

## Fix

- ahpw drops a rejected envelope before its reducer, as ahpc does ([`data.ts`](https://github.com/ahpio/ahpw/blob/d452be486c23b45d81faa96b77ad76ab7099a872/src/bridges/data.ts#L761-L788), [`channels.ts`](https://github.com/ahpio/ahpc/blob/cd2faea198252638dbf3098894d808b6fd66e11c/src/ahp/channels.ts#L268-L297)).
  An envelope carrying `rejectionReason` is not state: a client that did not send it applies nothing of it, and the refusal is only the sender's to put its own state back with.
