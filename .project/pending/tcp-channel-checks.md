---
title: Check the session browser reaches a dev server through ahpd
plans:
  - plans/host/20261202-0142-the-host-serves-tcp-channels/plan.md
---

# Check the session browser reaches a dev server through ahpd

This is the hand check for host/20261202-0142. A VS Code 1.148 window's session browser reaches a dev server by asking its agent host to open TCP connections, so what is checked is that ahpd opens them on its own network: the outer daemon's network, and then the nested daemon's network inside a relayed dev container. The window may run on another machine, which is the case that proves the point: a page served only on the daemon's `127.0.0.1` cannot come from the window's own machine.

## Set up

1. Run this branch's daemon where you can watch its log, and connect a VS Code 1.148 window to it.
2. Have a session on the host with a folder you can serve, and one whose folder is a dev container on this host.

## The session browser reaches a dev server on the ahpd host

1. On the ahpd host, make a folder with a page that says which host served it:

```bash
mkdir -p /tmp/tcp-check-host
printf 'from the ahpd host\n' > /tmp/tcp-check-host/index.html
cd /tmp/tcp-check-host && python3 -m http.server 8765 --bind 127.0.0.1
```

2. In the window, open the session browser at `http://localhost:8765/`.
   - Pass: the page says `from the ahpd host`, and the server on the ahpd host logs the GET.
   - Fail: the page does not load, shows another server's text, or the server logs nothing. The window is not reaching the destination through ahpd's network: stop and ask Softov, and do not work around it by serving on another interface or from the window's machine.

## The session browser reaches a dev server inside a relayed dev container

1. Open the dev container session and wait for it to be running, so the window is talking to the nested ahpd in the container.
2. In the container, find its name with `docker ps`, start a dev server on port 8765 whose page is unique to the container, and keep it in the foreground:

```bash
docker exec <container> sh -c "mkdir -p /tmp/tcp-check-container && printf 'from the dev container\n' > /tmp/tcp-check-container/index.html && cd /tmp/tcp-check-container && python3 -m http.server 8765 --bind 127.0.0.1"
```

Use whatever server the image has if it has no Python; what matters is that it answers on `127.0.0.1:8765` inside the container and says so in its page.

3. In the window, open the session browser at `http://localhost:8765/`.
   - Pass: the page says `from the dev container`, and the server inside the container logs the GET.
   - Fail: the page says `from the ahpd host`, does not load, or the server logs nothing. The nested host is not resolving the destination in the container: stop and ask Softov, and do not work around it.

## If a step fails

1. Copy the window's Agent Host output log, and the `createTcpConnection`, `tcp/data` and `tcp/reset` lines from the daemon's terminal.
2. Say which of the two pages answered, if either.
3. Stop and ask Softov; nothing about the destination is changed by hand.

## Reply

Write "pass" for each section, or what you saw.
