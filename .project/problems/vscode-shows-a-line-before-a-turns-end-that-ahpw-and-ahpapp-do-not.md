---
title: VS Code shows a line before a turn's end that ahpw and ahpapp do not
status: open
date: 2026-12-07
severity: minor
refs:
  - git://5ec92ea8f - the commit of ahpd the facts were checked at
  - git://9f04a0193e28 - VS Code at the commit checked
---

## Symptom

Softov compared one turn of this Claude session in three clients on 2026-12-07.
In VS Code, a line sits right before the turn's end, under the last text.
It shows a `</>` mark and the start of the prompt the turn gave to `create_session`, with the whole prompt as its tooltip.
The turn's time, the changed files, `#705` and "1 Background Shell" follow it.
ahpw and ahpapp show no such line.

## Cause

Unknown. The line names the prompt of a `create_session` call that made an independent session.
It may be how VS Code draws a session the turn made, or how it draws a tool call it still counts as running.
What ahpd sends for that call, and what VS Code reads from it, were not checked.

## Impact

A person in ahpw or ahpapp does not see, at the turn's end, the session the turn started.

## Workaround

None needed: the session is in the session list.

## Fix

Find which part of the wire VS Code draws as that line, then decide whether ahpw and ahpapp draw it too.
Softov, 2026-12-11: the research waits until after 0.17.0, and the problem does not block it.
