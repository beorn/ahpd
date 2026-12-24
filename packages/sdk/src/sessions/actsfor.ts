/**
 * The key on a plugin's `createSession` `_meta` that names the owner the new
 * session acts for, a `user:` or `root:` owner.
 *
 * The session stays the plugin's, and each of its turns is checked as that
 * owner rather than as the host: a bot's private session acts for the bot's
 * owner. Only a plugin's own connection may name one, and only an owner the
 * host can answer for; anything else refuses the create.
 */
export const ACTS_FOR_META = 'ahpd.actsFor';
