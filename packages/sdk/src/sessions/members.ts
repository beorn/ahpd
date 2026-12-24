/**
 * A session's member list: the `members` config key of a session whose agent
 * declares `members: true`.
 *
 * Each entry is an owner reference. A `user:<id>` entry is a person the host
 * lets see the session and write in it as its owner does; any other entry,
 * such as a bot plugin's `bot:<slug>`, is the agent's own to read, and the
 * host lets nobody in for it. Only the session's owner changes the list.
 */
export const MEMBERS_KEY = 'members';

/** The property a session of a members agent offers, beside its agent's own. */
export const MEMBERS_PROPERTY: Record<string, unknown> = {
  type: 'array',
  title: 'Members',
  description: 'Who else is in this session: people as user:<id>, and what the agent itself names. Only the owner changes it.',
  items: { type: 'string', title: 'Member' },
  sessionMutable: true,
};

/**
 * A list as it was sent, checked: each entry a `<kind>:<id>` string, or the
 * sentence it is refused with.
 */
export const checkMembers = (value: unknown): string[] | string => {
  if (!Array.isArray(value)) return `${MEMBERS_KEY} takes a list of members, such as user:<id>`;
  const out: string[] = [];
  for (const one of value) {
    if (typeof one !== 'string' || !/^[a-z]+:[^\s:][^\s]*$/.test(one)) return `${MEMBERS_KEY} takes entries such as user:<id>, not ${JSON.stringify(one)}`;
    if (!out.includes(one)) out.push(one);
  }
  return out;
};

/** The members a session's config holds, or none where it holds no list. */
export const membersIn = (config: Readonly<Record<string, unknown>> | undefined): string[] => {
  const held = config?.[MEMBERS_KEY];
  return Array.isArray(held) ? held.filter((one): one is string => typeof one === 'string') : [];
};
