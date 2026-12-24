import { join } from 'node:path';
import { expect, it } from 'vitest';
import { gitSync } from '../../../tools/git.ts';

/*
 * Every place the SDK reads whether the host has a users directory.
 *
 * A host with no directory trusts whoever reaches it, except a plugin's own
 * connection, which is held to its entry's grants. A grant check that reads
 * `options.users` itself trusts a plugin there; each one asks `heldToGrants`
 * (host/gate.ts) instead. This census is what catches the next one: a new
 * read, or a changed one, fails here until it is classified.
 *
 *   grant    - decides whether a caller may do something. Goes through
 *              heldToGrants, or through seesConfig, seesAccount or
 *              mayUseAgent, which take the same `directory` flag and ask
 *              heldToGrants, or asks about an owner rather than a connection.
 *   identity - who somebody is, who owns or holds what, how to sign in, or
 *              wiring the directory up; no grant is decided.
 *
 * Keyed by file and the line's text, so moving a line keeps its entry and
 * editing one asks for it to be looked at again. One entry per read: two
 * reads with the same text in one file are two entries, so a copy of a line
 * is a new read too.
 */
type Kind = 'grant' | 'identity';
const ALLOWED: readonly (readonly [file: string, line: string, kind: Kind, why: string])[] = [
  ['access/personrules.ts', 'const folder = options.users === undefined ? undefined : options.personPermissionsDir;', 'identity', "where a person's own approval settings are kept"],
  ['host.ts', 'const directory = options.users !== undefined;', 'grant', 'fed to seesConfig, which asks heldToGrants'],
  ['host.ts', '? options.users?.watch?.(() => {', 'identity', 'watches the directory file for sign-in changes'],
  ['host/actions.ts', 'if (heldToGrants(connection, options.users !== undefined)) {', 'grant', 'the action gate, through heldToGrants'],
  ['host/actions.ts', "if (options.users !== undefined && !onRoot && channelKind(channel) === 'session'", 'grant', 'the session-owner rule for an action, a directory rule'],
  ['host/actions.ts', 'if (options.users !== undefined && connection.root !== true', 'grant', "who changes a session's member list, an owner rule; with no directory there is no second person"],
  ['host/actions.ts', 'const pusher = options.users !== undefined && connection.root !== true && action.replace !== true ? connection.principal?.id : undefined;', 'identity', 'whose approval keys a pushed config carries'],
  ['host/admission.ts', 'if (!heldToGrants(connection, ctx.options.users !== undefined)) return;', 'grant', 'the command gate, through heldToGrants'],
  ['host/admission.ts', 'if (ctx.options.users === undefined) return;', 'grant', "the session-owner rule is a directory rule; with no directory there is no second person"],
  ['host/admission.ts', 'const signIn = (): Record<string, unknown> => (ctx.options.users === undefined ? {} : { resources: [ctx.options.users.resource] });', 'identity', 'where to sign in'],
  ['host/auth.ts', "const authenticationResource = (): string => String(options.users?.resource.resource ?? '');", 'identity', 'the sign-in resource'],
  ['host/auth.ts', 'if (options.users === undefined) return list;', 'identity', 'which auth resources to advertise'],
  ['host/auth.ts', 'if (options.users !== undefined && resource === authenticationResource()) return undefined;', 'identity', 'the sign-in resource is not an agent credential'],
  ['host/auth.ts', 'if (options.users !== undefined) out.add(authenticationResource());', 'identity', 'advertises the sign-in resource'],
  ['host/automations.ts', "if (options.users !== undefined && computerSource(config.computer) !== undefined && owner?.startsWith('user:') === true) {", 'grant', "an automation's `user:` owner and its computer:write, not a connection"],
  ['host/automations.ts', "if (options.users !== undefined && owner?.startsWith('user:') === true) {", 'grant', "the `user:` owner a plugin's session is for and its session:create; the plugin is asked through its starts"],
  ['host/automations.ts', "if (options.users !== undefined && owner?.startsWith('user:') === true) {", 'grant', "the `user:` owner a plugin's chat is for and its chat:create; the plugin is asked through its starts"],
  ['host/automations.ts', 'if (owner === undefined && options.users !== undefined) return [];', 'identity', "which connections an owner's work may be asked of"],
  ['host/automations.ts', "if (!mayUseAgentFor(acting, ownershipOf(options.agentOwners?.(), wanted.provider), { hasDirectory: options.users !== undefined })) {", 'grant', "mayUseAgent for a run an agent's runsIn sends into its own session, which asks heldToGrants"],
  ['host/chatactions.ts', 'const keeps = store !== undefined && (!heldToGrants(connection, ctx.options.users !== undefined)', 'grant', 'keeping a decision, through heldToGrants'],
  ['host/chatactions.ts', "if (allowsAll && heldToGrants(connection, ctx.options.users !== undefined) && connection.principal?.can('session:configure') !== true", 'grant', 'Allow All, through heldToGrants'],
  ['host/chatactions.ts', 'if (ctx.options.users === undefined || folder === undefined || person === undefined) break;', 'identity', "where a person's rules are kept"],
  ['host/chatactions.ts', 'const writesHost = !heldToGrants(connection, ctx.options.users !== undefined)', 'grant', "writing the host's rules, through heldToGrants"],
  ['host/defaultagent.ts', 'mayUseAgentFor(acting, ownershipOf(ctx.options.agentOwners?.(), provider), { hasDirectory: ctx.options.users !== undefined });', 'grant', 'mayUseAgent, which asks heldToGrants'],
  ['host/forwarding.ts', 'if (ctx.options.users === undefined) return true;', 'grant', "whose clients serve a session's forwarding, an owner rule; with no directory there is no second person"],
  ['host/forwarding.ts', 'if (ctx.options.users === undefined) return true;', 'grant', "whether a chat's owner has a client to forward from, an owner rule"],
  ['host/forwarding.ts', 'if (ctx.options.users === undefined) return true;', 'grant', 'whether a client owns a live session, an owner rule'],
  ['host/forwarding.ts', 'if (ctx.options.users === undefined) {', 'grant', 'which client serves a request, an owner rule; with no directory the newest offering one'],
  ['host/reach.ts', "): boolean => options.users !== undefined && options.fileAccess !== 'full'", 'grant', "whether a connection's file access is held to its person's folders; a plugin's own connection is exempted by name, as heldToGrants exempts it"],
  ['host/handshake.ts', 'if (!heldToGrants(connection, options.users !== undefined)) return true;', 'grant', 'whether initialize may turn multipleChatProviders on, through heldToGrants'],
  ['host/handshake.ts', 'if (options.users !== undefined && connection.root !== true && connection.principal !== undefined', 'identity', 'who holds a client id on resume'],
  ['host/handshake.ts', 'if (options.users !== undefined && connection.principal !== undefined && holder === undefined && ownId(clientId)) {', 'identity', 'who holds a client id on resume'],
  ['host/handshake.ts', 'const signedOut = target === undefined && options.users !== undefined && resource === authenticationResource()', 'identity', 'sign-out'],
  ['host/handshake.ts', 'if (target === undefined && connection.root === true && options.users !== undefined && resource === authenticationResource()) return {};', 'identity', 'sign-in on the root'],
  ['host/handshake.ts', 'if (target === undefined && options.users !== undefined && resource === authenticationResource()) {', 'identity', 'sign-in'],
  ['host/handshake.ts', 'const held = await options.users.verify(token);', 'identity', 'sign-in'],
  ['host/handshake.ts', 'resources: [options.users.resource],', 'identity', 'where to sign in, for a token the directory does not know'],
  ['host/handshake.ts', 'resources: [options.users.resource],', 'identity', 'where to sign in, for a local token where the issuer is required'],
  ['host/handshake.ts', 'const lendsTo = (session: string): boolean => options.users === undefined || connection.root === true', 'grant', "who may lend a token to a session's MCP server, an owner rule; with no directory there is no second person"],
  ['host/lifecycle.ts', 'if (!heldToGrants(sender, options.users !== undefined)) return true;', 'grant', 'a transcript excerpt, through heldToGrants'],
  ['host/lifecycle.ts', 'const checked = { hasDirectory: ctx.options.users !== undefined };', 'grant', 'mayUseAgent, which asks heldToGrants'],
  ['host/owners.ts', 'if (options.users === undefined) return undefined;', 'identity', 'a session records no owner with no directory'],
  ['host/owners.ts', 'const nobody = answer === undefined && principal === undefined && options.users !== undefined;', 'identity', 'an owner nobody signed in as'],
  ['host/owners.ts', 'if (options.users === undefined) return { owner: named };', 'identity', "the owner a plugin's session acts for; with no directory every owner is the host"],
  ['host/sessionmethods.ts', 'if (options.users !== undefined) actsFor = checked;', 'identity', "whether a plugin's session keeps the owner it acts for; with no directory it acts as the host"],
  ['host/chatactions.ts', ": connection.principal ?? (heldToGrants(connection, ctx.options.users !== undefined) ? undefined : 'host');", 'grant', 'whose standing a relayed queued message waits on, through heldToGrants'],
  ['host/relay.ts', 'if (ctx.options.users === undefined || one.root === true) return true;', 'identity', 'claimsId: who answers for a client id'],
  ['host/root.ts', '(options.users !== undefined && connection !== undefined && connection.root !== true ? connection.principal?.id : undefined);', 'identity', 'the person a connection is'],
  ['host/root.ts', 'const directory = options.users !== undefined;', 'grant', 'fed to seesConfig and seesAccount, which ask heldToGrants'],
  ['host/routing.ts', 'if (ctx.options.users !== undefined', 'grant', 'the session-owner rule for visibility, a directory rule'],
  ['host/sessionmethods.ts', 'hasDirectory: options.users !== undefined,', 'grant', 'mayUseAgent for the default agent, which asks heldToGrants'],
  ['host/sessionmethods.ts', 'hasDirectory: options.users !== undefined,', 'grant', 'mayUseAgent for a new session, which asks heldToGrants'],
  ['host/sessionmethods.ts', 'hasDirectory: options.users !== undefined,', 'grant', 'mayUseAgent for a chat with its own agent, which asks heldToGrants'],
  ['host/sessionmethods.ts', 'if (heldToGrants(connection, options.users !== undefined) && computerSource(placed.computer) !== undefined', 'grant', 'placing a session on a computer, through heldToGrants'],
  ['host/spawn.ts', 'const personRules = options.users === undefined || options.personPermissionsDir === undefined ? undefined : filePersonRules(options.personPermissionsDir);', 'identity', "where a person's rules are kept"],
  ['host/spawn.ts', 'if (options.users === undefined) return true;', 'grant', "writesHostRules: a session's owner, which a host with no directory does not record"],
  ['host/spawn.ts', 'if (options.users === undefined) return true;', 'grant', "approvesFor: a turn's sender against the session's owner, which a host with no directory does not record"],
  ['host/spawn.ts', 'if (options.users === undefined) return true;', 'grant', "startTrusts: a start's sender against the session's owner, which a host with no directory does not record"],
  ['host/spawn.ts', 'people: options.users !== undefined,', 'identity', 'whether the host has people'],
  ['host/tooling.ts', 'if (options.users === undefined) return undefined;', 'identity', "the person a chat's turn acts for"],
  ['host/terminals.ts', 'if (options.users === undefined || who.root === true) return true;', 'grant', "who may see a terminal the host opened for one person, an owner rule; with no directory there is no second person"],
  ['host/terminals.ts', 'if (options.users === undefined || connection.root === true) return true;', 'grant', "who is sent the progress of one person's terminal, the same owner rule"],
  ['host/tooling.ts', 'const hasDirectory = options.users !== undefined;', 'grant', 'mayUseAgent, which asks heldToGrants'],
  ['host/tooling.ts', 'if (!heldToGrants(caller, options.users !== undefined)) return true;', 'grant', 'callerMay, a sessionless tool call, through heldToGrants'],
  ['host/owners.ts', "const known = principalFor(owner) ?? (owner.startsWith('user:') ? await options.users?.principalOf?.(owner.slice('user:'.length)) : undefined);", 'identity', "who work on a session acts for - a host tool call, a model gateway token - when this process has not met the session's owner since a restart"],
  ['host/spawn.ts', 'if (acting === undefined && options.users !== undefined) {', 'identity', "a model gateway token for a session whose owner the users file does not name"],
];

const SRC = join(import.meta.dirname, '..', 'src');

/** Every line under packages/sdk/src that reads `options.users`, as `file relative to src`, NUL, `trimmed text`. */
const reads = (): string[] => gitSync(['grep', '-n', '-E', String.raw`options\.users\b`, '--', '.'], { cwd: SRC })
  .split('\n')
  .filter((one) => one !== '')
  .map((one) => {
    const [file, , ...text] = one.split(':');
    return `${file ?? ''}\u0000${text.join(':').trim()}`;
  });

/** The keys of `from` that `less` does not account for, one for each time a key is left over. */
const leftOver = (from: readonly string[], less: readonly string[]): string[] => {
  const counts = new Map<string, number>();
  for (const one of less) counts.set(one, (counts.get(one) ?? 0) + 1);
  return from.filter((one) => {
    const left = counts.get(one) ?? 0;
    counts.set(one, left - 1);
    return left <= 0;
  }).map((one) => one.replace('\u0000', ': '));
};

const allowed = (): string[] => ALLOWED.map(([file, line]) => `${file}\u0000${line}`);

it('every read of options.users in the SDK is classified as a grant check or an identity read', () => {
  // A new read of whether the host has a users directory: if it decides what a caller may do, ask
  // heldToGrants(connection, directory) instead, so a plugin's connection is held to its grants;
  // then add the line here, tagged with its kind and why.
  expect(leftOver(reads(), allowed())).toEqual([]);
});

it('every allowlist entry still names a read, so the list shrinks as reads go', () => {
  expect(leftOver(allowed(), reads())).toEqual([]);
});
