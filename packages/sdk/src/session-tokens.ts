/**
 * The tokens this host hands a session in a machine off this host, so its
 * agent can call this host's model gateway instead of carrying a key.
 *
 * One token per chat, because each chat starts its own host inside the
 * machine: a second start for the same chat - a resume, a restart - replaces
 * that chat's token, and the old one opens nothing from then on. A token is
 * 32 random bytes, and only its SHA-256 is kept, so a heap dump holds nothing
 * a caller could present. Looking a hash up in a map is not a comparison an
 * attacker can time: the hash of a guess says nothing about the hash of the
 * token.
 *
 * Kept in memory and nowhere else, as decided for now: a daemon that restarts
 * has no tokens, and a session that resumes is minted a new one at its start.
 * This file is the one place tokens are kept, so a stored form can replace it.
 *
 * Nothing here logs, and nothing here puts a token in an error: what a token
 * is never leaves the caller that minted it and the machine it was handed to.
 */

import { createHash, randomBytes } from 'node:crypto';
import type { Owner } from './types/usage.js';
import type { Principal } from './types/users.js';
import type { Scope } from './usage/scopes.js';

/**
 * Who a token was minted for, as the gateway asks it.
 *
 * The same shape as the gateway's `SessionCaller`: the session and chat the
 * token was handed to, who the session's work belongs to, the person whose
 * policies a call is held to, and the team and project it is charged to.
 */
export interface SessionTokenHolder {
  /** The session the token belongs to. */
  session: string;
  /** The chat within it whose host inside holds the token. */
  chat?: string;
  /** Who the session's work belongs to. */
  owner?: Owner;
  /** The person the session runs for. Absent: nobody to check. */
  principal?: Principal;
  /** The team and project the session is charged to. */
  scope?: Scope;
}

/** The tokens of the sessions this host placed off itself. */
export interface SessionTokens {
  /**
   * A new token for one chat, replacing any it held.
   *
   * `holder` is read at each `whose`, so the owner and the scope a call is
   * charged to are the session's as they are then.
   */
  mint(chat: string, holder: () => SessionTokenHolder): string;
  /** Who a presented token belongs to, or nothing for a token this host does not hold. */
  whose(token: string): SessionTokenHolder | undefined;
  /**
   * Forget one chat's token. With `token`, only while that is still the
   * chat's token, so the end of an old host never drops its successor's.
   */
  drop(chat: string, token?: string): void;
  /** Forget every token of one session's chats. */
  dropSession(session: string): void;
  /** How many tokens are held, for a test. */
  size(): number;
}

/** The bytes of one token. */
const TOKEN_BYTES = 32;

/** The key a token is kept under. */
const hashOf = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

/** An empty table. */
export const sessionTokens = (): SessionTokens => {
  /** Each token's hash, to the chat it belongs to and how to read its holder. */
  const byHash = new Map<string, { chat: string; session: string; holder: () => SessionTokenHolder }>();
  /** Each chat, to its token's hash. */
  const byChat = new Map<string, string>();

  const forget = (chat: string): void => {
    const hash = byChat.get(chat);
    if (hash === undefined) return;
    byChat.delete(chat);
    byHash.delete(hash);
  };

  return {
    mint: (chat, holder) => {
      forget(chat);
      const token = randomBytes(TOKEN_BYTES).toString('base64url');
      const hash = hashOf(token);
      byHash.set(hash, { chat, session: holder().session, holder });
      byChat.set(chat, hash);
      return token;
    },
    whose: (token) => {
      if (token === '') return undefined;
      const held = byHash.get(hashOf(token));
      if (held === undefined) return undefined;
      return { ...held.holder(), session: held.session, chat: held.chat };
    },
    drop: (chat, token) => {
      if (token !== undefined && byChat.get(chat) !== hashOf(token)) return;
      forget(chat);
    },
    dropSession: (session) => {
      for (const one of [...byHash.values()]) if (one.session === session) forget(one.chat);
    },
    size: () => byHash.size,
  };
};
