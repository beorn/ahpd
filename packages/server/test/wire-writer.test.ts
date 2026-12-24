/**
 * What a capture does when it outgrows the room it was given.
 *
 * Both caps are VS Code's, and a test that waited for 75 MiB would be a test
 * nobody runs, so the writer takes them as options and the cases below lower
 * them to a few bytes. What is under test is the arithmetic, not the numbers:
 * that a file over its cap is rolled and an oversized line is cut, and that
 * neither of them loses the shape a reader of the capture depends on.
 */

import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { filesOf, lineFor, writerFor } from '../src/wire.js';
import type { Capture } from '../src/wire.js';
import { posix } from '../../../tools/posix.ts';
import { clearFolder } from '../../../tools/holders.ts';

let home: string;
let at: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-wire-writer-'));
  at = join(home, 'wire.jsonl');
});

afterEach(() => { clearFolder(home); });

/** A capture file, and every one it has rolled into. */
const files = (): string[] => readdirSync(home).sort();

/** One line of a capture, read back as it was written. */
const lines = (of: string): Record<string, unknown>[] =>
  readFileSync(of, 'utf8').split('\n').filter((one) => one.trim() !== '').map((one) => JSON.parse(one) as Record<string, unknown>);

const said = (text: string, peer = 1): Capture => lineFor('client', text, peer, 'websocket');

describe('a capture that outgrows its file', () => {
  it('rolls past the cap, and keeps five files however many rolls go by', () => {
    // Two of these lines fit in 400 bytes and a third does not, so a roll
    // happens every other frame and thirty frames are fifteen rolls. The
    // arithmetic is the thing under test; the cap is only here because a test
    // that waited for 75 MiB would be a test nobody runs.
    const write = writerFor(at, { maxFileSizeBytes: 400 });
    for (let frame = 0; frame < 30; frame++) write(said(JSON.stringify({ jsonrpc: '2.0', id: frame, method: 'ping' })));

    // Five files, never six: the live one and four rolls, and the fifth roll
    // drops the oldest rather than opening a `.5`. A capture that grows past
    // the count is the thing the count is for.
    expect(files()).toEqual(['wire.jsonl', 'wire.jsonl.1', 'wire.jsonl.2', 'wire.jsonl.3', 'wire.jsonl.4']);
    // Every one of them is a whole number of lines, and the newest is the one
    // being written - the last frame, not the first.
    for (const one of files()) expect(lines(join(home, one)).length).toBeGreaterThan(0);
    expect(lines(at).at(-1)?.id).toBe(29);
  }, 20000);

  it('is written whole, so the rolled files read oldest first', () => {
    const write = writerFor(at, { maxFileSizeBytes: 400 });
    for (let frame = 0; frame < 8; frame++) write(said(JSON.stringify({ jsonrpc: '2.0', id: frame, method: 'ping' })));

    // What a client collecting `diagnostics.logs` gets, in the order it has to
    // read them: the oldest roll first and the live file last, with nothing
    // named that was never written.
    expect(filesOf(at)).toEqual([`${at}.3`, `${at}.2`, `${at}.1`, at]);
    const collected = filesOf(at).flatMap(lines).map((one) => one.id);
    expect(collected).toEqual([...collected].sort((a, b) => Number(a) - Number(b)));
    expect(collected).toHaveLength(8);
  }, 20000);

  it('never rolls a file it has not written to, so the first frame is never lost', () => {
    // A cap below a single line: rolling on the first frame would open a file,
    // throw it away unread and write the frame anyway, every time.
    const write = writerFor(at, { maxFileSizeBytes: 1 });
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })));
    expect(files()).toEqual(['wire.jsonl']);
    expect(lines(at)).toHaveLength(1);
  });
});

describe('a capture line that outgrows its line', () => {
  it('is written again with its strings cut, and says that it was', () => {
    // A payload bigger than the cap, which is what a `resourceRead` carrying a
    // file looks like. The cap is lowered; the string cut is VS Code's 16 KiB.
    const big = 'x'.repeat(64 * 1024);
    const write = writerFor(at, { maxLineLength: 4096 });
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'resourceRead', params: { text: big } })));

    const [line] = lines(at);
    // Still a line of JSON, and still the message, which is what a capture is
    // read as. A reader that only wants to know a `resourceRead` happened
    // still can.
    expect(line?.method).toBe('resourceRead');
    expect((line?._ahpLog as { truncated?: boolean }).truncated).toBe(true);
    // The payload is cut, and the cut says how much is missing rather than
    // pretending the message ended there.
    const text = line?.params as { text: string };
    expect(text.text.length).toBeLessThan(big.length);
    expect(text.text).toContain('more chars elided');
    // And the file stayed inside the cap, which is the point of writing it
    // again.
    expect(readFileSync(at, 'utf8').length).toBeLessThan(big.length);
  });

  it('leaves a line inside the cap alone, with nothing to say', () => {
    const write = writerFor(at, { maxLineLength: 4096 });
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { text: 'short' } })));
    const [line] = lines(at);
    expect((line?._ahpLog as { truncated?: boolean }).truncated).toBeUndefined();
    expect((line?.params as { text: string }).text).toBe('short');
  });
});

describe('a capture that has rolled', () => {
  it('names only the files that are there', () => {
    // A daemon that has never filled a file has no `.3` to hand anybody, and
    // naming one that is not there collects a capture nobody is keeping.
    writerFor(at)(said(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })));
    expect(filesOf(at)).toEqual([at]);
  });

  it('names the rolls too, and they are whole', () => {
    const write = writerFor(at, { maxFileSizeBytes: 400 });
    for (let frame = 0; frame < 3; frame++) write(said(JSON.stringify({ jsonrpc: '2.0', id: frame, method: 'ping' })));
    expect(filesOf(at)).toEqual([`${at}.1`, at]);
    expect(existsSync(`${at}.1`)).toBe(true);
    // The two frames that filled the first file are in the roll, not lost.
    expect(lines(`${at}.1`).map((one) => one.id)).toEqual([0, 1]);
  }, 20000);
});

/*
 * VS Code's traffic log keeps a credential or a payload out of the file, so a
 * capture is written through the same replacer:
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/ahpJsonlLogger.ts#L426-L460
 */
describe('a capture line that carries a credential', () => {
  const answered = (text: string): Capture => lineFor('host', text, 1, 'websocket');
  const url = 'https://canvas.example/board?key=sesame';

  it('writes the token of an authenticate as VS Code redacts it, and a marker already there as it came', () => {
    const write = writerFor(at);
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'authenticate', params: { resource: 'https://ahpd.local', token: 'sesame' } })));
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'authenticate', params: { resource: 'https://ahpd.local', token: '[REDACTED]' } })));
    const [first, second] = lines(at);
    expect(first?.params).toEqual({ resource: 'https://ahpd.local', token: '<redacted>' });
    expect(second?.params).toEqual({ resource: 'https://ahpd.local', token: '[REDACTED]' });
    expect(readFileSync(at, 'utf8')).not.toContain('sesame');
  });

  it('writes the token and the ID token of an authenticate as VS Code redacts them, and a marker already there as it came', () => {
    const write = writerFor(at);
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'authenticate', params: { resource: 'https://ahpd.local', token: 'sesame', idToken: 'id-sesame' } })));
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'authenticate', params: { resource: 'https://ahpd.local', token: 'sesame', idToken: '[REDACTED]' } })));
    const [first, second] = lines(at);
    expect(first?.params).toEqual({ resource: 'https://ahpd.local', token: '<redacted>', idToken: '<redacted>' });
    expect(second?.params).toEqual({ resource: 'https://ahpd.local', token: '<redacted>', idToken: '[REDACTED]' });
    expect(readFileSync(at, 'utf8')).not.toContain('sesame');
  });

  it('writes any string field named password as VS Code redacts it, and a password that is not a string as it came', () => {
    const write = writerFor(at);
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 1, params: { a: { password: 'sesame' } } })));
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 2, params: { password: 3 } })));
    const [nested, number] = lines(at);
    expect(nested?.params).toEqual({ a: { password: '<redacted>' } });
    expect(number?.params).toEqual({ password: 3 });
    expect(readFileSync(at, 'utf8')).not.toContain('sesame');
  });

  it('writes the answer of a shell authentication as VS Code redacts it, and a refusal as it came', () => {
    const write = writerFor(at);
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'vscode/answerShellAuthentication', params: { chat: 'ahp-chat:/one', requestId: 'host-ask:one', answer: 'sesame' } })));
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'vscode/answerShellAuthentication', params: { chat: 'ahp-chat:/one', requestId: 'host-ask:two' } })));
    const [given, refused] = lines(at);
    expect(given?.params).toEqual({ chat: 'ahp-chat:/one', requestId: 'host-ask:one', answer: '<redacted>' });
    expect(refused?.params).toEqual({ chat: 'ahp-chat:/one', requestId: 'host-ask:two' });
    expect(readFileSync(at, 'utf8')).not.toContain('sesame');
  });

  it('writes a sign-in code as redacted, sent by its command or as an operation\'s input, and another operation\'s input as it came', () => {
    const write = writerFor(at);
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'x-ahpd/agents/loginCode', params: { id: 'mine', code: '4/0Ab-sesame' } })));
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'x-ahpd/invokeOperation', params: { channel: 'x-ahpd-agents://', operationId: 'loginCode', target: { id: 'mine' }, input: { code: '4/0Ab-sesame' } } })));
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'x-ahpd/invokeOperation', params: { channel: 'x-ahpd-agents://', operationId: 'check', target: { id: 'mine' }, input: { note: 'kept' } } })));
    const [command, operation, other] = lines(at);
    expect(command?.params).toEqual({ id: 'mine', code: '<redacted>' });
    expect(operation?.params).toEqual({ channel: 'x-ahpd-agents://', operationId: 'loginCode', target: { id: 'mine' }, input: '<redacted>' });
    expect(other?.params).toMatchObject({ input: { note: 'kept' } });
    expect(readFileSync(at, 'utf8')).not.toContain('sesame');
  });

  it('writes the query of a verification or sign-in link as redacted, in an answer, a turn\'s error and a frame', () => {
    const write = writerFor(at);
    const link = 'https://accounts.google.com/v3/signin/continue?plt=FAKEplt-sesame&continue=https%3A%2F%2Fdevelopers.google.com%2F&authuser=0';
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 11, result: { verified: false, link, row: { id: 'mine' } } })));
    write(said(JSON.stringify({ jsonrpc: '2.0', method: 'action', params: { action: { type: 'chat/error', turnId: 't1', part: { kind: 'error', error: { errorType: 'authRequired', message: 'Mine cannot answer.', _meta: { 'x-ahpd.link': link } } } } } })));
    write(said(JSON.stringify({ jsonrpc: '2.0', method: 'root/progress', params: { progressToken: 'p', progress: 2, _meta: { 'x-ahpd.link': link } } })));
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 12, result: { link: 'not an address', other: link } })));
    const [answer, error, frame, plain] = lines(at);
    const kept = 'https://accounts.google.com/v3/signin/continue?<redacted>';
    expect((answer?.result as Record<string, unknown>)['link']).toBe(kept);
    expect(JSON.stringify(error)).toContain(`"x-ahpd.link":"${kept}"`);
    expect(JSON.stringify(frame)).toContain(`"x-ahpd.link":"${kept}"`);
    // A value that is not an address is left as it is; the rule is the key's.
    expect((plain?.result as Record<string, unknown>)['link']).toBe('not an address');
    expect(readFileSync(at, 'utf8').split('\n').slice(0, 3).join('\n')).not.toContain('sesame');
  });

  it('writes an authorization, a channel payload and a list of certificates as VS Code redacts them', () => {
    const write = writerFor(at);
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { authorization: 'Negotiate sesame' } })));
    write(said(JSON.stringify({ jsonrpc: '2.0', method: 'channel/frame', params: { channel: 'one', data: 'sesame' } })));
    write(said(JSON.stringify({ jsonrpc: '2.0', method: 'tcp/data', params: { stream: 'one', data: 'sesame' } })));
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 4, result: { certificates: ['sesame'] } })));
    const [authorization, frame, tcp, certificates] = lines(at);
    expect(authorization).toMatchObject({ result: { authorization: '<redacted>' } });
    expect(frame).toMatchObject({ params: { channel: 'one', data: '<redacted channel payload>' } });
    expect(tcp).toMatchObject({ params: { stream: 'one', data: '<redacted channel payload>' } });
    expect(certificates).toMatchObject({ result: { certificates: '<redacted>' } });
    expect(readFileSync(at, 'utf8')).not.toContain('sesame');
  });

  it('writes the data of a forwarded agent connection as VS Code redacts it, both ways', () => {
    const write = writerFor(at);
    write(said(JSON.stringify({ jsonrpc: '2.0', method: 'vscode/forwarding/data', params: { connection: 1, data: 'c2VzYW1l' } })));
    write(answered(JSON.stringify({ jsonrpc: '2.0', method: 'vscode/forwarding/data', params: { connection: 1, data: 'c2VzYW1l' } })));
    const [toHost, toClient] = lines(at);
    expect(toHost).toMatchObject({ method: 'vscode/forwarding/data', params: { connection: 1, data: '<redacted channel payload>' } });
    expect(toClient).toMatchObject({ method: 'vscode/forwarding/data', params: { connection: 1, data: '<redacted channel payload>' } });
    expect(readFileSync(at, 'utf8')).not.toContain('c2VzYW1l');
  });

  it('writes the input of a Git credential request as VS Code redacts it, and keeps the operation', () => {
    const write = writerFor(at);
    write(said(JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'vscode/forwarding/gitCredential', params: { operation: 'get', input: 'protocol=https\npassword=sesame\n' } })));
    const [asked] = lines(at);
    expect(asked).toMatchObject({ method: 'vscode/forwarding/gitCredential', params: { operation: 'get', input: '<redacted>' } });
    expect(readFileSync(at, 'utf8')).not.toContain('sesame');
  });

  it('writes the Git credential of a result as VS Code redacts it', () => {
    const write = writerFor(at);
    write(answered(JSON.stringify({ jsonrpc: '2.0', id: 9, result: { gitCredential: 'username=me\npassword=sesame\n' } })));
    const [answer] = lines(at);
    expect(answer?.result).toEqual({ gitCredential: '<redacted>' });
    expect(readFileSync(at, 'utf8')).not.toContain('sesame');
  });

  it('writes the client Git configuration of a result as VS Code redacts it, and keeps the identity', () => {
    const write = writerFor(at);
    write(answered(JSON.stringify({ jsonrpc: '2.0', id: 10, result: { user: { name: 'Me' }, gitGlobalConfig: { config: 'c2VzYW1l' } } })));
    const [answer] = lines(at);
    expect(answer?.result).toEqual({ user: { name: 'Me' }, gitGlobalConfig: '<redacted>' });
    expect(readFileSync(at, 'utf8')).not.toContain('c2VzYW1l');
  });

  it('writes a canvas source as VS Code redacts it, in an action and in a canvas snapshot', () => {
    const write = writerFor(at);
    const canvas = 'ahp-canvas:/Y2hhdA/board';
    write(answered(JSON.stringify({ jsonrpc: '2.0', method: 'action', params: { channel: canvas, serverSeq: 1, action: { type: 'canvas/stateChanged', canvas: { title: 'Board', uri: url, url } } } })));
    write(answered(JSON.stringify({ jsonrpc: '2.0', id: 5, result: { snapshot: { resource: canvas, state: { title: 'Board', uri: url, url }, fromSeq: 1 } } })));
    const [action, snapshot] = lines(at);
    expect(action).toMatchObject({ params: { action: { canvas: { title: 'Board', uri: '<redacted canvas source>', url: '<redacted canvas source>' } } } });
    expect(snapshot).toMatchObject({ result: { snapshot: { state: { title: 'Board', uri: '<redacted canvas source>', url: '<redacted canvas source>' } } } });
    expect(readFileSync(at, 'utf8')).not.toContain('sesame');
  });

  it('redacts a line it writes again with its strings cut', () => {
    const write = writerFor(at, { maxLineLength: 4096 });
    const big = 'x'.repeat(64 * 1024);
    write(answered(JSON.stringify({ jsonrpc: '2.0', method: 'action', params: { channel: 'ahp-canvas:/Y2hhdA/board', serverSeq: 2, action: { type: 'canvas/stateChanged', canvas: { title: big, uri: url } } } })));
    const [line] = lines(at);
    expect((line?._ahpLog as { truncated?: boolean }).truncated).toBe(true);
    expect(line).toMatchObject({ params: { action: { canvas: { uri: '<redacted canvas source>' } } } });
    expect(readFileSync(at, 'utf8')).not.toContain('sesame');
  });
});

describe('the capture file itself', () => {
  it('starts empty, whatever a previous run left in it', () => {
    writeFileSync(at, 'a line from a daemon that is gone\n');
    writerFor(at)(said(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })));
    expect(lines(at)).toHaveLength(1);
  });

  /*
   * A capture holds every root config write a client sent, with the
   * credentials such a write carries, so it is nobody else's to read.
   */
  // A POSIX mode, which Windows has none of.
  it.skipIf(!posix)('is readable only by its owner when it is new', () => {
    writerFor(at)(said(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'authenticate', params: { token: 'sesame' } })));
    expect(statSync(at).mode & 0o777).toBe(0o600);
  });

  // A POSIX mode, which Windows has none of.

  it.skipIf(!posix)('is readable only by its owner when a previous run left it 0644', () => {
    // The mode on create says nothing about a file that is already there, so
    // a capture left at the umask's mode is one this has to put right itself.
    writeFileSync(at, '', { mode: 0o644 });
    chmodSync(at, 0o644);
    writerFor(at)(said(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })));
    expect(statSync(at).mode & 0o777).toBe(0o600);
  });

  // A POSIX mode, which Windows has none of.

  it.skipIf(!posix)('is readable only by its owner after a roll', () => {
    // The rolled-into file is a new one, made by the umask rather than by the
    // writer, and it holds the same traffic as the one before it.
    const write = writerFor(at, { maxFileSizeBytes: 400 });
    for (let frame = 0; frame < 3; frame++) write(said(JSON.stringify({ jsonrpc: '2.0', id: frame, method: 'ping' })));
    for (const one of files()) expect(statSync(join(home, one)).mode & 0o777).toBe(0o600);
  }, 20000);
});
