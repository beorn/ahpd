---
title: Check client forwarding in a 1.148 window over the Tunnel route
plans:
  - plans/container/20261202-0142-a-client-forwards-git-into-a-dev-container/plan.md
  - plans/container/02-vscode-offers-our-dev-container/plan.md
---

# Check client forwarding in a 1.148 window over the Tunnel route

Run this with container/02 task 01, once its Dev Tunnel route reaches a dev container from VS Code on Windows. The window is VS Code 1.148 or later, which offers `vscode.clientForwarding`.

## Set up

1. On the Linux host, start the daemon with `@ahpd/computer` and a backend under the computer plugin's `devcontainer.plugins`. Put it behind a Dev Tunnel the window can reach.
2. Turn the root config key `clientForwarding` on. Use the window's Agent Host root settings, or write `{"version": 1, "values": {"clientForwarding": true}}` to `root-config.json` beside the daemon's `config.json` before the daemon starts.
3. In the 1.148 window, connect to this host through the Tunnel. Open a folder with a `devcontainer.json` and pick "Use Dev Container". Send one turn so the container starts.

## The window offers forwarding

1. Open the window's Agent Host output log for the dev container connection.
2. Check that the `initialize` it sends to the nested host says `vscode.clientForwarding`, and that the nested host answers it.
3. When the window does not say `vscode.clientForwarding`, stop and ask Softov, with the log lines you copied.

## Git over HTTPS uses the window's credential

1. In a terminal in the container, run `git remote -v` and check the remote is an HTTPS URL.
2. Run `git push` and check that it succeeds.
3. Check that the token is the window's: no password was typed in the container, and `~/.git-credentials` and the container's global Git configuration hold no token.

## The SSH agent is the window's

1. In the container, run `ssh-add -l`.
2. Check that it lists the keys the window has loaded. With no client offering an SSH agent, it lists the keys of this host's own agent instead.

## A commit is signed

1. In the container, stage a change and run `git commit -S`.
2. Run `git log --show-signature -1` and check the signature is good and from the window's key.
3. When the commit is refused, check that the window's GPG agent is running, and copy the container's error.

## If a step fails

1. Copy the window's Agent Host output log.
2. Copy the lines with `vscode/forwarding/describe`, `vscode/forwarding/gitConfig` and `vscode/forwarding/gitCredential` from the daemon's terminal.
3. Add both to your reply.

## Reply

Write "pass" for each section, or what you saw.
