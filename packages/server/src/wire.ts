/**
 * The traffic log `--wire` writes, in the shape VS Code's agent host writes it.
 *
 * VS Code's host logs every frame in its transport: the JSON-RPC message at the
 * root of the line, and a `_ahpLog` beside it carrying what the protocol has no
 * field for - when the frame went, which way, which connection, how long it
 * was. Tools built for that read that shape, so this writes it.
 *
 * One file for every connection, as `--wire` names a file and not a folder,
 * with `connectionId` telling them apart.
 */

import { appendFileSync, chmodSync, existsSync, renameSync, writeFileSync } from 'node:fs';

/** Which way a frame went: from the client, or back to it. */
export type Direction = 'c2s' | 's2c';

/** What sits beside a message, field for field with VS Code's `_ahpLog`. */
export interface AhpLog {
  /** When the frame crossed the socket. */
  ts: string;
  dir: Direction;
  /** The connection it crossed, which is the tap's own numbering. */
  connectionId: string;
  transport: string;
  /** The frame as it went over, so a line cut short says what it cost. */
  byteLength: number;
  /** Set when the line was too long to write whole and its strings were cut. */
  truncated?: boolean;
}

/** One line of a capture: the message, and the meta beside it. */
export type Capture = { _ahpLog: AhpLog } & Record<string, unknown>;

/**
 * The line one frame is written down as.
 *
 * The message at the root where the frame is one, which is what a reader of
 * VS Code's capture opens a line expecting to find. A frame that is not a
 * message - text that did not parse, a bare number, an array - is kept whole
 * under `_raw` instead, because a client that sent one is exactly what a
 * capture is for, and the line has to stay a line of JSON either way.
 *
 * `transport` is passed rather than read, because a tap is called the same way
 * over both transports and only the run knows which one it is serving.
 */
export const lineFor = (from: 'client' | 'host', text: string, peer: number, transport: string): Capture => {
  const _ahpLog: AhpLog = {
    ts: new Date().toISOString(),
    dir: from === 'client' ? 'c2s' : 's2c',
    connectionId: String(peer),
    transport,
    byteLength: Buffer.byteLength(text, 'utf8'),
  };
  let message: unknown;
  try { message = JSON.parse(text); } catch { message = undefined; }
  if (typeof message === 'object' && message !== null && !Array.isArray(message)) {
    return { ...(message as Record<string, unknown>), _ahpLog };
  }
  return { _raw: text, _ahpLog };
};

/** The size a capture file may reach before the writer rolls it aside. */
const MAX_FILE_SIZE_BYTES = 75 * 1024 * 1024;

/** How many files a capture keeps: the one being written and the four before it. */
const MAX_FILES = 5;

/** The longest a line may be before it is written again with its strings cut. */
const MAX_LINE_LENGTH = 1024 * 1024;

/** How much of one string survives that second write. */
const MAX_STRING_LENGTH = 16 * 1024;

/** What VS Code's traffic log writes in place of a canvas's source. */
const REDACTED_CANVAS_SOURCE = '<redacted canvas source>';

/** What the replacer writes in place of a credential, unless one is there already. */
const REDACTED = '<redacted>';

/** A secret as the capture writes it: the marker when it is there, and a redaction otherwise. */
const redactedSecret = (value: unknown): unknown =>
  (value === REDACTED || value === '[REDACTED]' ? value : REDACTED);

/** A canvas state with each source key it carries redacted. */
const redactedSource = (state: Record<string, unknown>): Record<string, unknown> => ({
  ...state,
  ...(state.uri === undefined ? {} : { uri: REDACTED_CANVAS_SOURCE }),
  ...(state.url === undefined ? {} : { url: REDACTED_CANVAS_SOURCE }),
});

/**
 * A page link as the capture writes it: its origin and path, with the query
 * and the fragment replaced. A sign-in's or a verification's link holds a
 * value tied to an account there, and a capture is a log. A value that is
 * not an address is left as it is.
 */
const redactedLink = (value: string): string => {
  let url: URL;
  try { url = new URL(value); }
  catch { return value; }
  if (url.search === '' && url.hash === '') return value;
  return `${url.origin}${url.pathname}?${REDACTED}`;
};

/** VS Code's test for a value the replacer can look into: any object, an array too. */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/**
 * The replacer VS Code's traffic log writes every line through, which keeps a
 * credential or a payload out of the file wherever in the line it sits: an
 * `authorization` string, any `password` string, the data of a `channel/frame`,
 * a `tcp/data` or a `vscode/forwarding/data`, the `certificates` of a result,
 * the `token` and the ID token of an `authenticate` (one already written as a
 * redaction marker is left as it is), the `answer` of a
 * `vscode/answerShellAuthentication`, the code of an ahpd sign-in, sent with
 * `x-ahpd/agents/loginCode` or as the input of an `x-ahpd/invokeOperation` of
 * `loginCode`, the `input` of a
 * `vscode/forwarding/gitCredential` and its and a
 * `vscode/forwarding/gitConfig` result, and a canvas's source URL, in a
 * `canvas/stateChanged` action and in the state of an `ahp-canvas:` resource,
 * and the query of a page link under a `link` or `x-ahpd.link` key, which a
 * sign-in, a verification and a turn's error carry.
 *
 * VS Code's replacer also writes a URI object back as its string, which an
 * in-process message carries; a line here is parsed from the frame's text,
 * where every URI is a string already.
 *
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/ahpJsonlLogger.ts#L426-L460
 */
const redacted = (_key: string, value: unknown): unknown => {
  // Any string field named `password`, wherever in the line it sits.
  if (_key === 'password' && typeof value === 'string') return redactedSecret(value);
  if ((_key === 'link' || _key === 'x-ahpd.link') && typeof value === 'string') return redactedLink(value);
  if (!isRecord(value)) return value;
  if (typeof value.authorization === 'string') return { ...value, authorization: '<redacted>' };
  if ((value.method === 'channel/frame' || value.method === 'tcp/data' || value.method === 'vscode/forwarding/data')
    && isRecord(value.params)) {
    return { ...value, params: { ...value.params, data: '<redacted channel payload>' } };
  }
  if (isRecord(value.result) && Array.isArray(value.result.certificates)) {
    return { ...value, result: { ...value.result, certificates: '<redacted>' } };
  }
  if (value.method === 'authenticate' && isRecord(value.params)
    && (value.params.token !== undefined || value.params.idToken !== undefined)) {
    const params = value.params;
    return {
      ...value,
      params: {
        ...params,
        ...(params.token === undefined ? {} : { token: redactedSecret(params.token) }),
        ...(params.idToken === undefined ? {} : { idToken: redactedSecret(params.idToken) }),
      },
    };
  }
  // A command's answer, which never belongs in a capture.
  if (value.method === 'vscode/answerShellAuthentication' && isRecord(value.params) && value.params.answer !== undefined) {
    return { ...value, params: { ...value.params, answer: '<redacted>' } };
  }
  // A sign-in code a person pastes, which nothing keeps: by its command, and as an operation's input.
  if (value.method === 'x-ahpd/agents/loginCode' && isRecord(value.params) && value.params.code !== undefined) {
    return { ...value, params: { ...value.params, code: '<redacted>' } };
  }
  if (value.method === 'x-ahpd/invokeOperation' && isRecord(value.params) && value.params.operationId === 'loginCode'
    && value.params.input !== undefined) {
    return { ...value, params: { ...value.params, input: '<redacted>' } };
  }
  // Git credentials and configuration forwarded to an agent host, which can hold tokens.
  if (value.method === 'vscode/forwarding/gitCredential' && isRecord(value.params)
    && value.params.input !== undefined && value.params.input !== '<redacted>') {
    return { ...value, params: { ...value.params, input: '<redacted>' } };
  }
  if (isRecord(value.result) && value.result.gitCredential !== undefined && value.result.gitCredential !== '<redacted>') {
    return { ...value, result: { ...value.result, gitCredential: '<redacted>' } };
  }
  if (isRecord(value.result) && value.result.gitGlobalConfig !== undefined && value.result.gitGlobalConfig !== '<redacted>') {
    return { ...value, result: { ...value.result, gitGlobalConfig: '<redacted>' } };
  }
  // A canvas's source as AHP 1.1.0's `uri` and as the old `url` the host sends beside it.
  if (value.type === 'canvas/stateChanged' && isRecord(value.canvas) && (value.canvas.uri !== undefined || value.canvas.url !== undefined)) {
    return { ...value, canvas: redactedSource(value.canvas) };
  }
  if (typeof value.resource === 'string' && value.resource.toLowerCase().startsWith('ahp-canvas:')
    && isRecord(value.state) && (value.state.uri !== undefined || value.state.url !== undefined)) {
    return { ...value, state: redactedSource(value.state) };
  }
  return value;
};

/**
 * The mode every file of a capture is made at and left at: `0600`.
 *
 * A capture holds everything a session said and every root config write a
 * client sent, with the credentials such a write carries, so it belongs to
 * the person running the daemon and to nobody else. The process umask decides
 * what a file created without a mode gets, and that is not this decision to
 * leave to it.
 */
const OWNER_ONLY = 0o600;

/**
 * VS Code's caps, which a test lowers so a roll happens in a few bytes.
 *
 * `maxFiles` is not one of them: five is what the shape promises whoever reads
 * the capture, and a test that needs six rolls can have them at any size.
 */
export interface WriterOptions {
  maxFileSizeBytes?: number;
  maxLineLength?: number;
}

/**
 * Every file of a capture, oldest first, and then the one being written.
 *
 * A collected capture that stops at the last roll is missing its start, so
 * `diagnostics.logs` names all of them. Only the ones that are there are named:
 * the writer rolls lazily, and a daemon that has never filled a file has no
 * `.3` to hand anybody.
 */
export const filesOf = (at: string): string[] => {
  const rolled: string[] = [];
  for (let older = 1; older < MAX_FILES; older++) {
    if (existsSync(`${at}.${String(older)}`)) rolled.unshift(`${at}.${String(older)}`);
  }
  return [...rolled, at];
};

/**
 * The one function a tap hands each line to.
 *
 * Serialises through VS Code's redactions, and cuts a line that has outgrown
 * the cap; appends, and rolls a file that has outgrown its cap. Both caps are
 * VS Code's, and both are here
 * for the same reason it has them: a single `resourceRead` carrying a whole
 * file would otherwise be one line nobody can open, and a capture with no bound
 * eventually stops the daemon writing the thing it was capturing.
 *
 * The line is cut rather than dropped, so the capture stays JSONL and the cut
 * is visible - `_ahpLog.truncated` says the payload is not all there.
 *
 * The size is counted here rather than read back, because this is the only
 * thing that appends to a file it created and a `stat` per frame is a cost the
 * socket path should not pay. Bytes for the file, characters for the line, as
 * VS Code counts them.
 */
export const writerFor = (at: string, options: WriterOptions = {}): ((line: Capture) => void) => {
  const maxFileSize = options.maxFileSizeBytes ?? MAX_FILE_SIZE_BYTES;
  const maxLineLength = options.maxLineLength ?? MAX_LINE_LENGTH;
  let size = 0;
  /**
   * Make `<at>` the file this run appends to: empty, and owner-only.
   *
   * The mode is set twice because a mode on create says nothing about a file
   * that was already there, and a capture left at whatever a previous run or a
   * umask gave it is somebody's traffic at the wrong mode. After a roll the
   * file is not there at all, so it is made rather than trimmed.
   */
  const start = (): void => {
    writeFileSync(at, '', { mode: OWNER_ONLY });
    chmodSync(at, OWNER_ONLY);
    size = 0;
  };
  start();

  return (line) => {
    let body = JSON.stringify(line, redacted);
    if (body.length > maxLineLength) {
      line._ahpLog.truncated = true;
      body = JSON.stringify(line, (key, value: unknown) => {
        const kept = redacted(key, value);
        return typeof kept === 'string' && kept.length > MAX_STRING_LENGTH
          ? `${kept.slice(0, MAX_STRING_LENGTH)}…[${String(kept.length - MAX_STRING_LENGTH)} more chars elided]`
          : kept;
      });
    }
    const bytes = Buffer.byteLength(body) + 1;
    // An empty file is never rolled, or the first frame of a capture over a
    // very small cap would be a file that is then thrown away unread.
    if (size > 0 && size + bytes > maxFileSize) {
      // From the oldest down, so nothing is renamed onto a file still to come.
      for (let older = MAX_FILES - 2; older >= 0; older--) {
        try { renameSync(`${at}${older === 0 ? '' : `.${String(older)}`}`, `${at}.${String(older + 1)}`); }
        catch { /* that one was never written */ }
      }
      start();
    }
    appendFileSync(at, `${body}\n`);
    size += bytes;
  };
};
