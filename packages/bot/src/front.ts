import { createMcpHttpClient, managedTurnOf, mcpServerCustomization, reason } from '@ahpd/sdk';
import type { Bag, Start } from '@ahpd/sdk';
import type { ChatMessage, TurnHandle } from './chat.js';

/** Only the host can choose the destination and tools. Never read them from a bot or a message. */
export function frontTools(value: unknown) {
  if (value === undefined) return undefined;
  const { bot, server, read, reply } = (value ?? {}) as Bag;
  if (typeof bot !== 'string' || !bot || typeof server !== 'string' || !server ||
      typeof read !== 'string' || !read || typeof reply !== 'string' || !reply || read === reply) {
    throw new Error('frontTools needs a bot, a server and distinct read and reply tools');
  }
  return { bot, server, read, reply };
}

/** A target belongs to the Front. Each delivery gets a separate client which dies with its turn. */
export function frontService(start: Start, tools: NonNullable<ReturnType<typeof frontTools>>, used: (id: string) => boolean) {
  const { server, read, reply } = tools;
  const configured = start.mcpServers?.[server];
  if (configured?.type !== 'http' || new URL(configured.url).hostname !== '127.0.0.1') {
    throw new Error(`Front needs its configured loopback server ${server}`);
  }
  const url = configured.url;
  const target = mcpServerCustomization(`bot-internal:/mcp/${encodeURIComponent(server)}`, server, {
    kind: 'authRequired', reason: 'required', resource: { resource: url, resource_name: server },
  });
  const pending = new Map<string, { deliveryId: string; token: string; expiresAt: number }>();
  let active: { id: string; close(): void; revoke(): void } | undefined;
  let waiting: { id: string; resume(): void } | undefined;
  let closed = false;

  return {
    target,
    authenticated: async (resource: string, token: string, id?: string) => {
      if (closed || resource !== url || id !== target.id) return false;
      const turn = managedTurnOf(token, start.chatUri);
      if (!turn || used(turn.turnId) || active?.id === turn.turnId) return false;
      for (const [key, held] of pending) if (held.expiresAt <= Date.now()) pending.delete(key);
      const held = pending.get(turn.turnId);
      if (held && held.deliveryId !== turn.deliveryId) return false;
      pending.set(turn.turnId, { ...turn, token });
      if (waiting?.id === turn.turnId) waiting.resume();
      return true;
    },
    expired: async (resource: string, id: string) => {
      if (id !== target.id || resource !== url) return false;
      // The host also sends this on explicit revocation, before the JWT expires.
      pending.clear();
      waiting?.resume();
      active?.revoke();
      return true;
    },
    end(id: string) {
      if (waiting?.id === id) waiting.resume();
      pending.delete(id);
      if (active?.id !== id) return;
      active.close();
      active = undefined;
    },
    close() {
      closed = true;
      waiting?.resume();
      active?.close();
      pending.clear();
    },
    async wake(message: ChatMessage, current: () => boolean, handle: TurnHandle,
      heard: (message: ChatMessage, handle: TurnHandle) => void) {
      const id = message.turnId;
      // A newly opened session can receive its targeted authentication after turnStarted.
      // Wait only on the original turn and leave time for the host to report a refusal.
      if (!closed && !active && !pending.has(id) && !used(id)) {
        await new Promise<void>(resolve => {
          const resume = () => {
            clearTimeout(timer);
            waiting = undefined;
            resolve();
          };
          const timer = setTimeout(resume, 9_000);
          waiting = { id, resume };
        });
      }
      if (closed || !current()) return;
      const key = pending.get(id);
      pending.delete(id);
      if (!key || key.expiresAt <= Date.now() || active || used(id) || message.bot !== tools.bot ||
          message.chat !== start.chatUri || message.session !== start.uri) {
        handle.fail?.('No authenticated delivery for this Front turn');
        return;
      }
      const abort = new AbortController();
      const live = () => !closed && !abort.signal.aborted && active?.id === id && current();
      const authorized = () => live() && key.expiresAt > Date.now();
      const client = createMcpHttpClient({
        name: server, url, requiresClientToken: true,
        tokenNow: () => authorized() ? key.token : undefined,
        fetch: (input, init) => fetch(input, { ...init, redirect: 'error',
          signal: init?.signal ? AbortSignal.any([init.signal, abort.signal]) : abort.signal }),
      });
      const revoke = () => {
        if (!live()) return;
        handle.fail?.('Front authority expired or revoked');
        handle.onCancel?.(start.uri, id);
      };
      const timer = setTimeout(revoke, Math.min(key.expiresAt - Date.now(), 2_147_483_647));
      active = { id, revoke, close: () => {
        clearTimeout(timer);
        abort.abort();
        client.close();
      } };
      let claimed = false;
      const managed = {
        current: live,
        reply: async (text: string) => {
          if (claimed || !authorized() || !text.trim()) throw new Error('Ineligible Front reply');
          claimed = true;
          const sent = await client.callTool(reply, { text });
          if (sent.isError) throw new Error('Front reply refused');
        },
      };
      try {
        const result = await client.callTool(read, {});
        if (!live()) return;
        const [part] = result.content;
        if (!authorized() || result.isError || result.content.length !== 1 ||
            part?.type !== 'text' || typeof part.text !== 'string' || !part.text.trim()) {
          throw new Error('Front read returned no authorized text');
        }
        heard({ ...message, text: part.text }, { ...handle, managed });
      } catch (error) {
        if (live()) handle.fail?.(reason(error));
      }
    },
  };
}
