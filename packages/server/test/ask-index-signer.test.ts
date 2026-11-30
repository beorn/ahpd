import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { askIndexSigner } from '../src/ask-index-signer.js';

const payload = {
  workspaceId: 'ws_acme', roomId: 'r_source', alertRoomId: 'r_alerts', agentMemberId: 'mem_watcher',
  cureMemberId: 'mem_owner', key: 'ask-index-send:r_source', operation: 'create', firstFailureAt: 1796011000000,
};

test('the owner-enrolled host signs only its configured Ask incident operation', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'ask-index-signer-'));
  const memberAsk = join(configDir, 'member-ask');
  await mkdir(memberAsk, { mode: 0o700 });
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const keyId = createHash('sha256').update(Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url')).digest('base64url');
  const file = join(memberAsk, 'watcher.key');
  await writeFile(file, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
  await writeFile(join(memberAsk, 'ask-index-watchers.json'), JSON.stringify({
    ws_acme: { alertRoomId: 'r_alerts', agentMemberId: 'mem_watcher', cureMemberId: 'mem_owner', keyLabel: 'watcher', keyId },
  }), { mode: 0o600 });
  const logs: string[] = [];
  const method = askIndexSigner(configDir, line => logs.push(line));
  const call = (input: Record<string, unknown>, owner: 'plugin:hightea-host' | 'user:other' = 'plugin:hightea-host') =>
    method.handle(input, undefined, 'fixture', owner) as Promise<{ keyId: string; operationSignature: string }>;
  const signed = await call(payload);
  expect(signed.keyId).toBe(keyId);
  const canonical = '["hightea.ask-index-incident.v1","ws_acme","r_source","r_alerts","mem_watcher","mem_owner","ask-index-send:r_source",1796011000000,"create",null,null]';
  expect(verify(null, Buffer.from(canonical), publicKey, Buffer.from(signed.operationSignature, 'base64url'))).toBe(true);
  expect(logs).toEqual(['Ask index watcher mem_watcher in room r_alerts: create ask-index-send:r_source']);
  expect(logs.join('')).not.toContain(signed.operationSignature);

  for (const [field, value] of Object.entries({ workspaceId: 'ws_other', alertRoomId: 'r_other', cureMemberId: 'mem_other', agentMemberId: 'mem_other', key: 'other', operation: 'read' })) {
    await expect(call({ ...payload, [field]: value })).rejects.toThrow(`@gate/host-signer-scope ${field}:`);
  }
  await expect(call({ ...payload, bytes: 'arbitrary text' })).rejects.toThrow('@gate/host-signer-scope shape:');
  await expect(call(payload, 'user:other')).rejects.toThrow('@gate/host-signer-scope caller:');
  const withdrew = await call({ ...payload, operation: 'withdraw', askId: 'ask_one', ifVersion: 2 });
  expect(verify(null, Buffer.from(canonical.replace('"create",null,null]', '"withdraw","ask_one",2]')), publicKey,
    Buffer.from(withdrew.operationSignature, 'base64url'))).toBe(true);
  await chmod(file, 0o644);
  await expect(call(payload)).rejects.toThrow('@gate/host-signer-scope watcher key:');
});
