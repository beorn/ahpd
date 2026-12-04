import { expect, it } from 'vitest';
import { sessionTokens } from '../src/session-tokens.js';

/*
 * The tokens a session off this host calls the model gateway with: one per
 * chat, answered by `whose` while held, and nothing once dropped.
 */

const holder = (session: string, owner = 'user:ana' as const) => () => ({ session, owner });

it('answers a minted token with its session, chat and owner, and nothing for another', () => {
  const tokens = sessionTokens();
  const token = tokens.mint('ahp-chat:/a', holder('ahp-session:/s'));
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(tokens.whose(token)).toEqual({ session: 'ahp-session:/s', chat: 'ahp-chat:/a', owner: 'user:ana' });
  expect(tokens.whose(`${token}x`)).toBeUndefined();
  expect(tokens.whose('')).toBeUndefined();
});

it('reads the holder at each call, so the owner is the session\'s as it is then', () => {
  const tokens = sessionTokens();
  let owner: 'user:ana' | 'user:bo' = 'user:ana';
  const token = tokens.mint('ahp-chat:/a', () => ({ session: 'ahp-session:/s', owner }));
  owner = 'user:bo';
  expect(tokens.whose(token)?.owner).toBe('user:bo');
});

it('replaces a chat\'s token on a second mint, and keeps another chat\'s', () => {
  const tokens = sessionTokens();
  const first = tokens.mint('ahp-chat:/a', holder('ahp-session:/s'));
  const other = tokens.mint('ahp-chat:/b', holder('ahp-session:/s'));
  const second = tokens.mint('ahp-chat:/a', holder('ahp-session:/s'));
  expect(second).not.toBe(first);
  expect(tokens.whose(first)).toBeUndefined();
  expect(tokens.whose(second)?.chat).toBe('ahp-chat:/a');
  expect(tokens.whose(other)?.chat).toBe('ahp-chat:/b');
  expect(tokens.size()).toBe(2);
});

it('drops an old token only while it is still the chat\'s', () => {
  const tokens = sessionTokens();
  const old = tokens.mint('ahp-chat:/a', holder('ahp-session:/s'));
  const now = tokens.mint('ahp-chat:/a', holder('ahp-session:/s'));
  // The end of the old host must not take its successor's token with it.
  tokens.drop('ahp-chat:/a', old);
  expect(tokens.whose(now)?.chat).toBe('ahp-chat:/a');
  tokens.drop('ahp-chat:/a', now);
  expect(tokens.whose(now)).toBeUndefined();
  expect(tokens.size()).toBe(0);
});

it('drops every chat of a removed session, and no other session\'s', () => {
  const tokens = sessionTokens();
  const one = tokens.mint('ahp-chat:/a', holder('ahp-session:/s'));
  const two = tokens.mint('ahp-chat:/b', holder('ahp-session:/s'));
  const kept = tokens.mint('ahp-chat:/c', holder('ahp-session:/t'));
  tokens.dropSession('ahp-session:/s');
  expect(tokens.whose(one)).toBeUndefined();
  expect(tokens.whose(two)).toBeUndefined();
  expect(tokens.whose(kept)?.session).toBe('ahp-session:/t');
});
