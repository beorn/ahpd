import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { RpcError, type PluginMethod } from '@ahpd/sdk';

export const ASK_INDEX_SIGN_METHOD = 'x-hightea/ask-index/sign';

const highteaHost = 'hightea-host';
const roomId = /^r_[A-Za-z0-9_-]{1,64}$/u;
const memberId = /^mem_[A-Za-z0-9_-]{1,64}$/u;
const scopeFields = ['alertRoomId', 'agentMemberId', 'cureMemberId'] as const;
const fields = ['workspaceId', 'roomId', ...scopeFields, 'firstFailureAt', 'key', 'operation'];

function refuse(field: string, reason: string): never {
  throw new RpcError(-32009, `@gate/host-signer-scope ${field}: ${reason}`);
}

function text(value: unknown, pattern: RegExp, field: string): string {
  if (typeof value !== 'string' || !pattern.test(value)) refuse(field, 'invalid identifier');
  return value;
}

function integer(value: unknown, minimum: number, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) refuse(field, 'invalid number');
  return value;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The real reply goes only to the authorized Hightea peer. A local debugging capture redacts its proofs. */
export function redactAskIndexSignerReply(text: string): string {
  if (!text.includes('"operationSignature"')) return text;
  let frame: unknown;
  try { frame = JSON.parse(text); } catch { return text; }
  if (!record(frame) || !record(frame.result) || typeof frame.result.operationSignature !== 'string') return text;
  const { operationSignature: _operation, postSignature: _post, ...metadata } = frame.result;
  return JSON.stringify({ ...frame, result: { ...metadata, signatures: '[redacted]' } });
}

async function readPrivateFile(path: string, field: string): Promise<string> {
  try {
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await handle.stat();
      if (!info.isFile() || (info.mode & 0o777) !== 0o600 || info.uid !== process.getuid?.() || info.size > 32_768) {
        refuse(field, 'expected an owner-only regular file');
      }
      return await handle.readFile('utf8');
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error instanceof RpcError) throw error;
    const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
    refuse(field, `the local watcher file is unavailable${code === undefined ? '' : ` (${code})`}`);
  }
}

export function askIndexSigner(configDir: string, log: (message: string) => void): PluginMethod {
  return {
    grant: 'agent:host',
    // Admit this operation on the enrolled plugin's existing connection without granting host-record writes.
    authorize: async (_params, reader) => reader.plugin === highteaHost,
    async handle(params, _reader, _client, owner) {
      if (owner !== `plugin:${highteaHost}`) refuse('caller', 'only the enrolled Hightea host plugin can request signatures');
      const { operation } = params;
      if (operation !== 'create' && operation !== 'withdraw') refuse('operation', 'expected create or withdraw');
      const allowedFields = operation === 'create' ? fields : [...fields, 'askId', 'ifVersion'];
      if (Object.keys(params).some(field => !allowedFields.includes(field))) refuse('shape', 'unexpected request field');
      const workspaceId = text(params.workspaceId, /^ws_[A-Za-z0-9_-]{1,64}$/u, 'workspaceId');
      const sourceRoomId = text(params.roomId, roomId, 'roomId');
      const alertRoomId = text(params.alertRoomId, roomId, 'alertRoomId');
      const agentMemberId = text(params.agentMemberId, memberId, 'agentMemberId');
      const cureMemberId = text(params.cureMemberId, memberId, 'cureMemberId');
      const firstFailureAt = integer(params.firstFailureAt, 0, 'firstFailureAt');
      const key = `ask-index-send:${sourceRoomId}`;
      if (params.key !== key) refuse('key', 'the key must name the source room');
      const askId = operation === 'withdraw' ? text(params.askId, /^[A-Za-z0-9_-]{1,128}$/u, 'askId') : null;
      const ifVersion = operation === 'withdraw' ? integer(params.ifVersion, 1, 'ifVersion') : null;

      const directory = join(configDir, 'member-ask');
      const info = await lstat(directory).catch(() => null);
      if (info === null || !info.isDirectory() || (info.mode & 0o777) !== 0o700 || info.uid !== process.getuid?.()) {
        refuse('configuration', 'expected the owner-only member-ask directory');
      }
      const configured = await readPrivateFile(join(directory, 'ask-index-watchers.json'), 'configuration');
      let local: unknown;
      try { local = JSON.parse(configured); } catch { refuse('configuration', 'expected valid JSON'); }
      const scope = record(local) ? local[workspaceId] : undefined;
      if (!record(scope)) refuse('workspaceId', 'this workspace has no local watcher scope');
      for (const field of scopeFields) {
        if (params[field] !== scope[field]) refuse(field, 'outside the local watcher scope');
      }
      const label = text(scope.keyLabel, /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/u, 'keyLabel');
      const pem = await readPrivateFile(join(directory, `${label}.key`), 'watcher key');
      const privateKey = (() => {
        try { return createPrivateKey({ key: pem, format: 'pem' }); }
        catch { return refuse('watcher key', 'expected the enrolled Ed25519 private key'); }
      })();
      if (privateKey.asymmetricKeyType !== 'ed25519') refuse('watcher key', 'expected the enrolled Ed25519 private key');
      const publicKey = createPublicKey(privateKey).export({ format: 'jwk' }).x;
      if (publicKey === undefined) refuse('watcher key', 'the enrolled key has no public half');
      const keyId = createHash('sha256').update(Buffer.from(publicKey, 'base64url')).digest('base64url');
      if (keyId !== scope.keyId) refuse('watcher key', 'the local key changed since watcher enrollment');
      const bytes = Buffer.from(JSON.stringify([
        'hightea.ask-index-incident.v1', workspaceId, sourceRoomId, alertRoomId, agentMemberId,
        cureMemberId, key, firstFailureAt, operation, askId, ifVersion,
      ]));
      log(`Ask index watcher ${agentMemberId} in room ${alertRoomId}: ${operation} ${key}`);
      const operationSignature = sign(null, bytes, privateKey).toString('base64url');
      if (operation === 'withdraw') return { keyId, operationSignature };

      // Same version-1 signed-post fields as a member-ask post. The daemon supplies the text and reply id.
      // The signed text is part of hightea.ask-index-incident.v1 and matches Hightea's
      // packages/ahp/src/ask-index-incident.ts byte for byte. Any wording change bumps the version in both repos together.
      const createdAt = new Date().toISOString();
      const post = Buffer.from(JSON.stringify({
        v: 1,
        workspaceId,
        roomId: alertRoomId,
        rootMessageId: null,
        authorMemberId: agentMemberId,
        clientId: `ask:${key}:${firstFailureAt}`,
        body: `@[Alert owner](${cureMemberId}) The Ask list for room ${sourceRoomId} has not updated for at least 15 minutes.`,
        attachmentIds: [],
        createdAt,
      }));
      return { keyId, operationSignature, postSignature: { keyId, createdAt, signature: sign(null, post, privateKey).toString('base64url') } };
    },
  };
}
