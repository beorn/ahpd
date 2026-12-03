---
title: Check the origins the desktop clients send
plans:
  - plans/host/20261202-0142-a-web-page-cannot-open-a-socket/plan.md
---

# Check the origins the desktop clients send

Task 02 admits three origins by default: `vscode-file://vscode-app`, `ahpw://localhost` and `http://ahpw.localhost`. None was read from a running client, so check each one by hand. If one differs, change `clientOrigins` in [`code://packages/server/src/commands/run.ts`](../../packages/server/src/commands/run.ts), which is what `apiOrigins` adds to the allow list.

## What you need

- A daemon built from this branch, started with a connection token and `--wire <file>` to record every frame.
- VS Code desktop, connected to the daemon as a remote agent host.
- ahp-desk on Linux, macOS and Windows where you can reach one.

## Check

1. Start the daemon with `--wire <file>`.
2. Connect VS Code desktop, and record the `Origin` its handshake sends.
3. Connect ahp-desk on each system you can, and record the `Origin` each sends.
4. Compare each value to the three above.
5. If one differs, change `clientOrigins` in `apiOrigins`, and say so here.

## Reply

Write "pass" for each client, with the `Origin` it sent. A value that differs from the three becomes a change to `clientOrigins`.
