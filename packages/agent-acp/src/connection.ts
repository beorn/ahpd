/**
 * The ACP connection: one command spawned, and one client over its stdio.
 *
 * `@agentclientprotocol/sdk` owns the JSON-RPC framing, the request ids and
 * the notification routing, so all this file does is spawn the program, hand
 * the SDK its two byte streams, and name the calls a session makes on a
 * connection. The client app is the server's way in: every `session/update` it
 * sends arrives at the handler registered for it, and every permission it asks
 * for arrives at the one for that.
 */

import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { Readable, Writable } from 'node:stream';
import { childEnvironment, heldBackLog, notInstalled } from '@ahpd/sdk';
import { PROTOCOL_VERSION, RequestError, client, methods, ndJsonStream } from '@agentclientprotocol/sdk';
import type {
  AuthenticateRequest,
  AuthenticateResponse,
  ClientCapabilities,
  ContentBlock,
  CreateElicitationRequest,
  CreateElicitationResponse,
  ForkSessionRequest,
  ForkSessionResponse,
  InitializeRequest,
  InitializeResponse,
  ListSessionsRequest,
  ListSessionsResponse,
  LoadSessionRequest,
  LoadSessionResponse,
  LogoutResponse,
  NewSessionRequest,
  NewSessionResponse,
  PromptResponse,
  RequestPermissionResponse,
  ResumeSessionRequest,
  ResumeSessionResponse,
  SetSessionConfigOptionRequest,
  SetSessionConfigOptionResponse,
  SetSessionModeRequest,
  SetSessionModeResponse,
} from '@agentclientprotocol/sdk';
import { bag, isRecord, levelIn, sdkVersion, str } from '@ahpd/sdk';
import type { Account, QuotaSnapshots } from '@ahpd/sdk';
import {
  AUTH_STATUS_METHOD,
  AUTH_STATUS_UPDATE_METHOD,
  QUOTA_STATUS_METHOD,
  QUOTA_STATUS_UPDATE_METHOD,
  codexAccountOf,
  codexSnapshotsOf,
} from './codex.js';
import type { AcpConnection, AcpConnectionOptions, SteerResponse } from './types.js';

/**
 * What this bridge answers a permission request with when nobody can be asked.
 *
 * `cancelled` is the protocol's refusal, and refusing is the honest answer: a
 * client that allowed a tool silently would be a client deciding policy.
 */
const REFUSED: RequestPermissionResponse = { outcome: { outcome: 'cancelled' } };

/**
 * What this bridge reports in the handshake; it names the AHP package rather
 * than a harness.
 *
 * The version is read from the manifest rather than written down here, because
 * a `clientInfo` that names a build this process is not is the one number in
 * the handshake nobody can act on.
 */
const CLIENT_INFO = { name: 'ahpd', version: sdkVersion() };

/**
 * How long a call that failed because the stream closed waits to hear why,
 * unless the record's `exitGraceMs` says otherwise.
 *
 * The child's stdout can end a moment before its `exit` arrives, and the exit
 * code is the sentence a person needs; a server that closed its stdout and
 * kept running is never heard, so the wait is bounded.
 */
const EXIT_GRACE_MS = 1000;

/**
 * How much of the child's stderr is kept, unless the record's `stderrBytes`
 * says otherwise.
 *
 * Enough for the stack trace a server prints before it dies, and bounded so a
 * server that talks all day costs a fixed amount per session.
 */
const STDERR_BYTES = 8 * 1024;

/**
 * How long a server has to act on the SIGTERM before it is killed outright,
 * unless the record's `killGraceMs` says otherwise.
 *
 * A server that flushes what it wrote and unwinds its own work needs a moment;
 * one that took none of the SIGTERM must not hold the daemon's close open for
 * ever, which is what the SIGKILL is for.
 */
const KILL_GRACE_MS = 5000;

/**
 * How long a request the server sends this client may stay unanswered before
 * the request itself is answered with an error, unless a per-method bound or
 * the record's `toolRequestBoundMs` says otherwise.
 *
 * Zero, no bound: a permission nobody decides waits for as long as the server
 * does. A record that sets one turns a wedged request into one tool's failure,
 * which the agent goes on from, rather than a turn held until a person comes
 * back.
 */
const TOOL_REQUEST_BOUND_MS = 0;

/**
 * Windows, which has no process group to signal and no SIGTERM to send: a
 * negative pid there throws, and the server and what it started were never
 * stopped. Its tree is ended with `taskkill` instead.
 */
const windows = process.platform === 'win32';

/**
 * End what a server left running on Windows, once it has exited.
 *
 * A server that exits when its stdin closes leaves what it started running:
 * there is no group, and `taskkill /T` follows a living parent. Windows keeps a
 * process's parent id after the parent has gone, so the server's descendants
 * are found by it afterwards, kept to those started since the server was, so a
 * pid the system has since handed to another program is never one of them.
 * One read of the process list, and only after the server is gone.
 */
const endLeftovers = (root: number, since: number): void => {
  execFile(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command',
      'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $(([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds())" }'],
    { windowsHide: true, timeout: 10_000 },
    (error, out) => {
      // A list that could not be read leaves nothing to end, as before.
      if (error !== null) return;
      const all: { pid: number; parent: number; started: number }[] = [];
      for (const line of out.split(/\r?\n/)) {
        const [pid, parent, started] = line.trim().split(' ').map(Number);
        if (pid !== undefined && parent !== undefined && started !== undefined && !Number.isNaN(started)) {
          all.push({ pid, parent, started });
        }
      }
      const left: number[] = [];
      const next = [root];
      while (next.length > 0) {
        const parent = next.pop() as number;
        for (const one of all) {
          if (one.parent === parent && one.started >= since && one.pid !== root && !left.includes(one.pid)) {
            left.push(one.pid);
            next.push(one.pid);
          }
        }
      }
      for (const pid of left) {
        execFile('taskkill', ['/pid', String(pid), '/F'], { windowsHide: true }, () => {});
      }
    },
  );
};

/**
 * Where a server says it reports its sign-in at all.
 *
 * ACP reserves `_meta` for extensions of its own, and this key is
 * `@agentclientprotocol/codex-acp`'s: the empty object under it is a presence
 * flag rather than a shape, so all it says is that the server reports its
 * sign-in at all.
 */
const AUTH_STATUS = 'authStatus';

/** The notification a server that advertises `authStatus` reports its sign-in with. */
const AUTH_STATUS_UPDATE = '_auth/status_update';

/** Pre-standard ACP v1 extension method for steering a running turn. */
const SESSION_STEERING = '_session/steering';

/**
 * The sentence for a server that could not be started at all.
 *
 * A program not found is said as the agents channel says it on the record's
 * row, with what installs it where the spawn was told.
 */
const unstarted = (command: string, cwd: string | undefined, error: NodeJS.ErrnoException, hint: string | undefined): Error => {
  if (error.code === 'ENOENT' && cwd !== undefined && !existsSync(cwd)) {
    return new Error(`${command} could not be started in ${cwd}, which does not exist`);
  }
  if (error.code === 'ENOENT') return new Error(notInstalled(command, hint));
  return new Error(`${command} could not be started: ${error.message}`);
};

/**
 * What a server's `authStatus` says about the account, as the host publishes it.
 *
 * The kinds and the fields they carry are `@agentclientprotocol/codex-acp`'s:
 * an `account` names the email and the plan of the sign-in it is, and the other
 * three are sign-ins that are not an account of the operator's - a key, a
 * gateway, and a provider's own identity, which is what Bedrock and an agent's
 * own name are. None of those is a sign-out, so each is `unavailable`, and
 * none of them names an email; nor does a kind this bridge does not know, as
 * VS Code's Codex reads any account that is not a ChatGPT sign-in.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAccountState.ts#L22-L31
 */
const accountOf = (status: unknown, at: number): Account | undefined => {
  if (!isRecord(status)) return undefined;
  const kind = str(status.kind);
  if (kind === 'none') return { status: 'signedOut', observedAt: at };
  if (kind !== 'account') return { status: 'unavailable', observedAt: at };
  // The nested object is left out entirely by a server that names neither, so
  // an account with no email is a sign-in this host can only say it has.
  const held = isRecord(status.account) ? status.account : {};
  const email = str(held.email);
  const plan = str(held.plan);
  return {
    status: 'signedIn',
    ...(email === undefined ? {} : { email }),
    ...(plan === undefined ? {} : { planType: plan }),
    observedAt: at,
  };
};

/** The sentence for a server that exited, by its code or the signal that ended it. */
const exited = (command: string, code: number | null, signal: NodeJS.Signals | null): Error =>
  new Error(code !== null ? `${command} exited with code ${code}` : `${command} exited on ${signal ?? 'an unknown signal'}`);

/**
 * Spawn one ACP server and speak the protocol to it.
 *
 * The environment is the base the host built - an allowlist of the names a
 * program needs to run, with the operator's `childEnvPass` over it - with the
 * server's own over the top. It is never the daemon's whole environment: a
 * provider key the daemon holds does not reach a server whose tool calls can
 * print their environment, and a key the server needs is named by its record
 * (`{ "fromEnv": "NAME" }` moves one). A connection handed no base takes the
 * default list, so a caller that built none is held to the same rule. The names
 * held back are logged once per command, names only.
 */
export function connectAcp(options: AcpConnectionOptions): AcpConnection {
  const exitGraceMs = options.exitGraceMs ?? EXIT_GRACE_MS;
  const stderrBytes = options.stderrBytes ?? STDERR_BYTES;
  const toolRequestBoundMs = options.toolRequestBoundMs ?? TOOL_REQUEST_BOUND_MS;
  const toolRequestBounds = options.toolRequestBounds ?? {};
  // A second early, as a process's own start time is read back to the
  // millisecond and the two clocks need not agree on the last one.
  const spawnedAt = Date.now() - 1000;
  const base = options.base ?? childEnvironment(process.env).env;
  const environment = { ...base, ...options.env };
  heldBackLog(
    options.command,
    Object.keys(process.env).filter((name) => environment[name] === undefined).sort(),
    options.log,
  );
  const child = spawn(options.command, options.args ?? [], {
    env: environment,
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    /*
     * A group of its own, led by the server.
     *
     * Detached is what makes the close reach what the server started rather
     * than the one process: everything it spawns inherits this group, and a
     * signal to the group reaches all of it. It also keeps a signal meant for
     * this server off the daemon's own group. On Windows `detached` is a
     * console of its own instead, so it is left off, as a terminal leaves it.
     */
    ...(windows ? {} : { detached: true }),
    // A daemon on Windows has no console, and a console program it starts
    // opens a window of its own without this.
    windowsHide: true,
  });
  /*
   * Drained rather than inherited: a server that chatters on stderr must not
   * block on a full pipe, and it must not write into the daemon's own output.
   * Each line goes to the log as it arrives, as VS Code's agents log a
   * runtime's stderr, and the last of it is kept, because a server that dies
   * says why on stderr and the exit code alone is rarely the sentence a person
   * on a client needs: a failure carries it.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L2716
   */
  let partial = '';
  /**
   * One line of the server's stderr, in this host's log at the level the line
   * says it is, without the time the server put on it, and at info when it
   * says none.
   */
  const said = (line: string): void => {
    const read = levelIn(line);
    options.log?.(`${options.command} stderr: ${read?.text ?? line}`, read?.level ?? 'info');
  };
  let stderr = Buffer.alloc(0);
  /** Whether the ring has dropped bytes, and so may hold half a line. */
  let stderrCut = false;
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    const held = Buffer.concat([stderr, Buffer.from(chunk, 'utf8')]);
    stderrCut ||= held.length > stderrBytes;
    stderr = held.length > stderrBytes ? held.subarray(held.length - stderrBytes) : held;
    const lines = `${partial}${chunk}`.split('\n');
    partial = lines.pop() ?? '';
    for (const line of lines) if (line.trim() !== '') said(line);
  });
  /** Settles when the server's stderr has been read to its end. */
  let readStderr: () => void = () => {};
  const drained = new Promise<void>((resolve) => { readStderr = resolve; });
  child.stderr.on('end', () => {
    if (partial.trim() !== '') said(partial);
    partial = '';
    readStderr();
  });

  /** Why the server is gone, once it is; undefined while it runs. */
  let death: Error | undefined;
  /** How the server ended, once it has; undefined while it runs and for one that never started. */
  let exitState: { code: number | null; signal: NodeJS.Signals | null } | undefined;
  /** Whether the server was told to go. */
  let closing = false;
  let heardDeath: (why: Error) => void = () => {};
  const ended = new Promise<Error>((resolve) => { heardDeath = resolve; });
  const die = (why: Error): void => {
    if (death !== undefined) return;
    death = why;
    heardDeath(why);
  };
  /*
   * An `error` with no pid is a program that never started. One after a start
   * is a failed kill or write, which the exit that follows reports; it is
   * listened for either way, because an unheard `error` ends the daemon.
   */
  child.on('error', (error: NodeJS.ErrnoException) => {
    if (child.pid === undefined) die(unstarted(options.command, options.cwd, error, options.installHint));
  });
  child.on('exit', (code, signal) => {
    exitState = { code, signal };
    die(exited(options.command, code, signal));
  });

  /*
   * When the server last wrote on stdout. A second listener sees the same
   * chunks the stream below reads, so nothing is taken from it.
   */
  let heardAt = performance.now();
  child.stdout.on('data', () => { heardAt = performance.now(); });

  const stream = ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout));

  const handlers = options.handlers;
  const {
    readTextFile, writeTextFile, createTerminal, terminalOutput,
    waitForTerminalExit, killTerminal, releaseTerminal, elicitation, elicitationComplete, account, quota,
  } = handlers;

  /*
   * The handshake says what this client can answer, and only that.
   *
   * A capability advertised without an implementation is a server request
   * nobody answers, and one left unadvertised is a request a conformant server
   * never makes - so both are derived from the same handlers rather than
   * written twice.
   */
  const clientCapabilities: ClientCapabilities = {
    ...(readTextFile !== undefined || writeTextFile !== undefined
      ? {
          fs: {
            ...(readTextFile !== undefined ? { readTextFile: true } : {}),
            ...(writeTextFile !== undefined ? { writeTextFile: true } : {}),
          },
        }
      : {}),
    ...(createTerminal !== undefined ? { terminal: true } : {}),
    // Both shapes are told, because this bridge draws a form as a question and
    // a page as a link, which are two different things to answer.
    ...(elicitation !== undefined ? { elicitation: { form: {}, url: {} } } : {}),
    // A boolean option is set by the same request a select is, and the bridge
    // draws it as a control and sets it, so a server is free to offer one.
    session: { configOptions: { boolean: {} } },
  };

  /*
   * The client this bridge is, one registration per method a server may call.
   *
   * The same handlers the handshake advertises answer what it calls, so a
   * method this bridge has nothing for is one no server is told about - and a
   * server that calls it anyway gets the protocol's own "method not found"
   * rather than a request that never answers.
   */
  const app = client({ name: CLIENT_INFO.name });
  app.onNotification(methods.client.session.update, (context) => {
    /*
     * One update, routed by the session id the server named.
     *
     * A connection is opened per AHP session, so there is one conversation
     * here; the id is still passed through, because a server is free to send
     * an update for a session this bridge did not open and dropping it is
     * better than writing it into the wrong turn.
     */
    handlers.update(context.params.sessionId, context.params.update);
  });
  /**
   * One request the server sent this client, raced against its bound.
   *
   * The bound is armed where the request opens and cleared by its answer. At
   * the bound the request is answered with an error naming the method and the
   * wait, and the agent goes on from it: nothing here ends the turn. The error
   * is the SDK's `RequestError`, because a plain Error reaches the server as
   * -32603 "Internal error" and the method with it is lost.
   *
   * The handler is handed one signal, aborted by the server's own
   * `$/cancel_request` or by the bound, so a question shown to a person is
   * taken off the chat either way. A bound of 0 is no bound.
   */
  const owed = <T>(method: string, withdrawn: AbortSignal, answer: (signal: AbortSignal) => T | Promise<T>): Promise<T> => {
    const bound = toolRequestBounds[method] ?? toolRequestBoundMs;
    if (!(bound > 0)) return Promise.resolve(answer(withdrawn));
    const openedAt = Date.now();
    const expiry = new AbortController();
    let expire!: (why: Error) => void;
    // Read only through the race below; caught here so a handler that answers
    // after the bound is not an unhandled rejection on a daemon nobody watches.
    const expired = new Promise<never>((_settle, no) => { expire = no; });
    expired.catch(() => {});
    const timer = setTimeout(() => {
      const waited = Date.now() - openedAt;
      options.log?.(`${options.command}: tool request ${method} got no reply in ${waited} ms, so that error is its answer`, 'warn');
      const why = new RequestError(-32603, `tool request ${method} got no reply in ${waited} ms`, { method, waitedMs: waited });
      // The error first, so the race has settled before the abort lets the
      // handler answer the request its own way.
      expire(why);
      expiry.abort(why);
    }, bound);
    timer.unref();
    let result: T | Promise<T>;
    try {
      result = answer(AbortSignal.any([withdrawn, expiry.signal]));
    }
    catch (why) {
      clearTimeout(timer);
      return Promise.reject(why);
    }
    return Promise.race([Promise.resolve(result), expired]).finally(() => { clearTimeout(timer); });
  };
  /*
   * A person's answer, or the protocol's refusal.
   */
  app.onRequest(methods.client.session.requestPermission, async (context): Promise<RequestPermissionResponse> => {
    const answer = await owed(methods.client.session.requestPermission, context.signal, (signal) => handlers.permission?.(context.params, signal));
    if (answer === undefined || answer === 'cancelled') return REFUSED;
    return { outcome: { outcome: 'selected', optionId: answer.optionId } };
  });
  /*
   * The server's own question, and the server saying its page is done.
   *
   * The completion is a notification rather than a response, because a URL
   * elicitation is answered by whoever opened the page rather than by this
   * client: the server's own flow ends it, and this is how it says so.
   *
   * The request's own signal goes with the question, because a server that no
   * longer wants an answer says so with `$/cancel_request` and the SDK has
   * already read it: the signal is aborted, and the handler is what takes the
   * question off the chat before the server's own waiting ends. The bound
   * aborts the same signal.
   */
  if (elicitation !== undefined) {
    app.onRequest(methods.client.elicitation.create, (context): Promise<CreateElicitationResponse> =>
      owed(methods.client.elicitation.create, context.signal, (signal) => elicitation(context.params, signal)));
  }
  if (elicitationComplete !== undefined) {
    app.onNotification(methods.client.elicitation.complete, (context) => elicitationComplete(context.params));
  }
  if (readTextFile !== undefined) app.onRequest(methods.client.fs.readTextFile, (context) => owed(methods.client.fs.readTextFile, context.signal, () => readTextFile(context.params)));
  if (writeTextFile !== undefined) app.onRequest(methods.client.fs.writeTextFile, (context) => owed(methods.client.fs.writeTextFile, context.signal, () => writeTextFile(context.params)));
  if (createTerminal !== undefined) app.onRequest(methods.client.terminal.create, (context) => owed(methods.client.terminal.create, context.signal, () => createTerminal(context.params)));
  if (terminalOutput !== undefined) app.onRequest(methods.client.terminal.output, (context) => owed(methods.client.terminal.output, context.signal, () => terminalOutput(context.params)));
  if (waitForTerminalExit !== undefined) app.onRequest(methods.client.terminal.waitForExit, (context) => owed(methods.client.terminal.waitForExit, context.signal, () => waitForTerminalExit(context.params)));
  if (killTerminal !== undefined) app.onRequest(methods.client.terminal.kill, (context) => owed(methods.client.terminal.kill, context.signal, () => killTerminal(context.params)));
  if (releaseTerminal !== undefined) app.onRequest(methods.client.terminal.release, (context) => owed(methods.client.terminal.release, context.signal, () => releaseTerminal(context.params)));

  /*
   * The account the server is signed in as, which a harness that signs in out
   * of band states with a notification of its own.
   *
   * `authStatus` in the handshake is what a server says it will do this with,
   * and that reply is read after this registration - so a status that arrived
   * first is kept and handed over once the handshake has said the server means
   * it, rather than an account being dropped for the order it arrived in.
   *
   * A current Codex also answers `auth/status` and sends `auth/status_update`
   * when the handshake carries `auth.status`. That report wins: once one has
   * arrived, a legacy update on the same connection is dropped, as an older
   * client is the only one it is still sent for.
   */
  let held: Account | undefined;
  /** The last account the current `auth/status` report gave. */
  let current: Account | undefined;
  /** Whether the handshake advertised the legacy `authStatus` report. */
  let announces = false;
  /** Whether the handshake advertised the current `auth.status` report. */
  let reports = false;
  const handOver = (): void => {
    if (reports && current !== undefined) account?.(current);
    else if (announces && held !== undefined && current === undefined) account?.(held);
  };
  /** Take one current report, an answer or an update, and hand it over. */
  const heardStatus = (status: unknown): void => {
    const read = codexAccountOf(status, Date.now());
    if (read === undefined) return;
    current = read;
    handOver();
  };
  if (account !== undefined) {
    app.onNotification<{ authStatus?: unknown }>(
      AUTH_STATUS_UPDATE,
      (params) => bag(params) as { authStatus?: unknown },
      (context) => {
        if (current !== undefined) return;
        const read = accountOf(bag(context.params).authStatus, Date.now());
        if (read === undefined) return;
        held = read;
        handOver();
      },
    );
    app.onNotification<Record<string, unknown>>(
      AUTH_STATUS_UPDATE_METHOD,
      (params) => bag(params),
      (context) => { heardStatus(context.params); },
    );
  }

  /*
   * The account's quota windows, which a server that advertises `quota` in its
   * handshake answers `quota/status` with and sends again as
   * `quota/status_update`. Held as the account is until the handshake says the
   * server reports them, and each snapshot replaces the last one whole.
   */
  let limits: QuotaSnapshots | undefined;
  /** Whether the handshake advertised `quota`. */
  let measures = false;
  const handOverWindows = (): void => {
    if (measures && limits !== undefined) quota?.(limits);
  };
  /** Take one quota snapshot, an answer or an update, and hand it over. */
  const heardQuota = (raw: unknown): void => {
    const read = codexSnapshotsOf(raw);
    if (read === undefined) return;
    limits = read;
    handOverWindows();
  };
  if (quota !== undefined) {
    app.onNotification<Record<string, unknown>>(
      QUOTA_STATUS_UPDATE_METHOD,
      (params) => bag(params),
      (context) => { heardQuota(context.params); },
    );
  }

  const connection = app.connect(stream);

  /**
   * The server's `initialize` answer, kept so it is asked for once.
   *
   * A server is told what a client can do at the start of a connection and
   * never again, so `initialize` answers the held reply on a second call
   * rather than negotiating twice.
   */
  let initializeResponse: InitializeResponse | undefined;

  /**
   * One call, failed with the server's death rather than the SDK's closed stream.
   *
   * A call made after the server is gone fails at once, and one in flight fails
   * when it goes even if the stream is still held open by something the server
   * started.
   */
  const heard = <T>(call: () => Promise<T>): Promise<T> => {
    if (death !== undefined) return Promise.reject(death);
    const answered = call().catch(async (why: unknown) => {
      if (death === undefined && connection.signal.aborted) {
        await Promise.race([ended, new Promise((resolve) => { setTimeout(resolve, exitGraceMs).unref(); })]);
      }
      throw death ?? why;
    });
    return Promise.race([answered, ended.then((why): never => { throw why; })]);
  };

  /**
   * A signal to the server's whole group, which is the server and everything it
   * started.
   *
   * The negative pid is the group the server leads, because it was spawned
   * detached. A group that has already gone is not a failure to report: the
   * point of the signal was that the process is over.
   *
   * On Windows the closed stdin is the only polite ask, so a SIGTERM sends
   * nothing more, and a SIGKILL ends the server's tree with `taskkill`: `/T`
   * for what it started, `/F` because a process with no window ignores a
   * request to close.
   */
  const signal = (how: NodeJS.Signals): void => {
    if (child.pid === undefined) return;
    if (windows) {
      if (how === 'SIGKILL') {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => {});
      }
      return;
    }
    try {
      process.kill(-child.pid, how);
    }
    catch {
      // Nothing left to signal.
    }
  };

  /**
   * What the server wrote on stderr, for a failure to say out loud.
   *
   * A dead server's exit can be heard before its last words have been read off
   * the pipe, and one being closed may have them in it still, so the tail
   * waits for the stream to end, bounded, because a grandchild that inherited
   * the pipe keeps it open long after the server that spawned it is gone. A ring that has dropped bytes may have kept the middle
   * of a line, so that line goes; a ring that has dropped nothing keeps every
   * byte it was given.
   */
  const stderrTail = async (): Promise<string> => {
    if (death !== undefined || closing) {
      await Promise.race([
        drained,
        new Promise((resolve) => { setTimeout(resolve, exitGraceMs).unref(); }),
      ]);
    }
    const held = stderr.toString('utf8');
    return (stderrCut ? held.slice(held.indexOf('\n') + 1) : held).trim();
  };

  return {
    stderrTail,
    heardAt: () => heardAt,
    initialize: (): Promise<InitializeResponse> => {
      if (initializeResponse !== undefined) return Promise.resolve(initializeResponse);
      const greeting: InitializeRequest = {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities,
        clientInfo: CLIENT_INFO,
      };
      return heard(() => connection.agent.request(methods.agent.initialize, greeting)).then((reply) => {
        initializeResponse = reply;
        const says = reply.agentCapabilities?._meta?.[AUTH_STATUS];
        announces = says !== undefined && says !== null;
        // The SDK keeps capabilities it has no type for, so `auth.status` is
        // read off the reply as it came.
        const auth = bag(bag(reply.agentCapabilities).auth);
        reports = account !== undefined && isRecord(auth.status);
        handOver();
        // Asked once and not waited on: a Codex whose check is slow answers
        // `unknown` and sends the result as an update, and a failed read only
        // leaves the account to the legacy report.
        if (reports) {
          heard(() => connection.agent.request(AUTH_STATUS_METHOD, {}) as Promise<unknown>)
            .then(heardStatus, () => undefined);
        }
        measures = quota !== undefined && isRecord(bag(reply.agentCapabilities).quota);
        handOverWindows();
        // A failed read is quota this host does not know, and the connection
        // goes on without it.
        if (measures) {
          heard(() => connection.agent.request(QUOTA_STATUS_METHOD, {}) as Promise<unknown>)
            .then(heardQuota, () => undefined);
        }
        return reply;
      });
    },
    authenticate: (request: AuthenticateRequest): Promise<AuthenticateResponse> =>
      heard(() => connection.agent.request(methods.agent.authenticate, request)),
    logout: (): Promise<LogoutResponse> => heard(() => connection.agent.request(methods.agent.logout, {})),
    newSession: (request: NewSessionRequest): Promise<NewSessionResponse> =>
      heard(() => connection.agent.request(methods.agent.session.new, request)),
    loadSession: (request: LoadSessionRequest): Promise<LoadSessionResponse> =>
      heard(() => connection.agent.request(methods.agent.session.load, request)),
    resumeSession: (request: ResumeSessionRequest): Promise<ResumeSessionResponse> =>
      heard(() => connection.agent.request(methods.agent.session.resume, request)),
    /*
     * `session/fork`, which the SDK calls unstable.
     *
     * Sent through the SDK's own method rather than as a name, because the
     * request and the answer are typed and a fork's whole point is the id that
     * comes back. A server that never advertised the capability is never asked
     * - the session decides - so what is unstable here is only ever reached on
     * a server that has opted into it.
     */
    forkSession: (request: ForkSessionRequest): Promise<ForkSessionResponse> =>
      heard(() => connection.agent.request(methods.agent.session.fork, request)),
    listSessions: (request: ListSessionsRequest): Promise<ListSessionsResponse> =>
      heard(() => connection.agent.request(methods.agent.session.list, request)),
    setSessionMode: (request: SetSessionModeRequest): Promise<SetSessionModeResponse> =>
      heard(() => connection.agent.request(methods.agent.session.setMode, request)),
    setSessionConfigOption: (request: SetSessionConfigOptionRequest): Promise<SetSessionConfigOptionResponse> =>
      heard(() => connection.agent.request(methods.agent.session.setConfigOption, request)),
    /*
     * `session/set_model`, which the SDK's agent no longer names.
     *
     * Sent as a method named rather than as a typed call, because that is all
     * the connection is left with, and a server that takes it is a server from
     * before the config options - which is the only kind this is asked of.
     */
    setModel: (request): Promise<unknown> => heard(() => connection.agent.request('session/set_model', request)),
    prompt: (sessionId: string, prompt: ContentBlock[]): Promise<PromptResponse> => heard(() => connection.agent.request(methods.agent.session.prompt, {
      sessionId,
      prompt,
    })),
    steer: (sessionId: string, prompt: ContentBlock[]): Promise<SteerResponse> => heard(() => connection.agent.request(SESSION_STEERING, {
      sessionId,
      prompt,
      _meta: { steering: { idleBehavior: 'promptRequired' } },
    }) as Promise<SteerResponse>),
    cancel: (sessionId: string): Promise<void> =>
      heard(() => connection.agent.notify(methods.agent.session.cancel, { sessionId })),
    closeSession: (sessionId: string): Promise<void> =>
      heard(() => connection.agent.request(methods.agent.session.close, { sessionId })).then(() => {}),
    deleteSession: (sessionId: string): Promise<void> =>
      heard(() => connection.agent.request(methods.agent.session.delete, { sessionId })).then(() => {}),
    ended,
    exit: () => exitState,
    close: async (): Promise<void> => {
      // The stdin end is what a well-behaved server reads as a shutdown; the
      // kill is for one that does not, and it goes to the whole group so what
      // the server started goes with it.
      closing = true;
      child.stdin.end();
      signal('SIGTERM');
      // Armed only while the server is still there, and disarmed by the wait
      // below settling: a server that took the SIGTERM is not SIGKILLed after
      // a process id that has since been reused.
      const kill = setTimeout(() => {
        if (death === undefined) signal('SIGKILL');
      }, options.killGraceMs ?? KILL_GRACE_MS);
      kill.unref();
      try {
        await ended;
      }
      finally {
        clearTimeout(kill);
      }
      // In the background: the close is over once the server is, and what it
      // left is ended a moment later.
      if (windows && child.pid !== undefined) endLeftovers(child.pid, spawnedAt);
    },
  };
}
