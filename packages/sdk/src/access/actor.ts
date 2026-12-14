/**
 * One actor, three ids, and how much each id is worth (#39713, ADR-0037 §3).
 *
 * A decision is about one actor, but three systems spell that actor: Hightea
 * names a member (`mem_…`), ahpd names a principal, and hab names the instance
 * a process runs as (`sid`, `act.sub`, `gen` from the ADR-0020 identity token).
 * The audit line says all three, and - this is the part a single boolean would
 * lose - **how each one came to be known**: proven by a named verifier, claimed
 * by the surface that asserted it, or absent because nobody said.
 *
 * Nothing here decides anything and nothing here verifies anything. Proof has
 * one home per id: hab's daemon for an identity token (ADR-0020), Hightea's
 * trusted-key check for a member ask, ahpd's own admission for a principal. A
 * value this process merely holds - the hab custody token it was started with,
 * a member id a caller put in a parameter - is claimed, and saying otherwise
 * would be the overstatement the ADR exists to stop (@cto d609fd1f).
 *
 * `Actor.proof` in the ADR is derived ({@link weakest}) and never stored: the
 * record carries the three answers, so nothing can disagree with the line.
 */
import type { Principal } from '../types/users.js';
import { bag } from '../utils/values.js';
import { spellValue } from './auditline.js';

/** What kind of thing a decision is about. */
export type ActorKind = 'person' | 'agent-instance' | 'plugin';

/**
 * The verifiers ahpd can name, as a closed union.
 *
 * `hab-id-token` is a hab identity JWT verified by hab's daemon (ADR-0020, #45113); `ahpd-auth` is a credential this
 * host issued or holds; `plugin-binding` is a plugin principal this host bound at load; `member-ask-key` is the
 * Hightea ask check that plugin runs, which this host reads off the turn's dispatch and believes only from that
 * plugin's own connection (@cto 719c511b). Adding any verifier outside this union is a type change and a review,
 * never a new string a call site can invent (@cto 96ce1d46, 810193db).
 */
export type ProvenBy = 'hab-id-token' | 'ahpd-auth' | 'plugin-binding' | 'member-ask-key';

/** How one id came to be known, and by whom. */
export type Provenance =
  /** A verifier this host runs checked it. */
  | { readonly state: 'proven'; readonly by: ProvenBy; readonly keyId?: string }
  /** A surface asserted it and this process did not verify it. */
  | { readonly state: 'claimed'; readonly by: string }
  /** Nobody said, and the line says so rather than leaving it off. */
  | { readonly state: 'absent' };

/** Maximum RFC 8693 `act` chain depth accepted on a hab identity token (#45113). */
export const MAX_HAB_ACT_DEPTH = 8;

/** Recursive RFC 8693 §4.1 `act` claim on a hab identity token: outer `act` acts now, earlier hands nest inside `act`. */
export interface HabActClaim {
  readonly sub: string;
  readonly kind?: 'service' | 'participant';
  readonly act?: HabActClaim;
}

/** What an ADR-0020 identity names: the launch, its actor, optional nested RFC 8693 `act` chain, and the generation it is. */
export interface HabInstance {
  readonly sid: string;
  readonly actor: string;
  readonly gen?: number;
  readonly sub?: string;
  readonly act?: HabActClaim;
}

/** One actor, as the audit line and the record keep it. */
export interface ActorRecord {
  readonly kind: ActorKind;
  /** The primary id, and the `actor=` value every line already carries. */
  readonly id: string;
  readonly memberId?: string;
  readonly principalId?: string;
  readonly habInstance?: HabInstance;
  readonly provenance: Readonly<{ member: Provenance; principal: Provenance; habInstance: Provenance }>;
}

/** Nobody said: one value per id, so a missing field always means "an older line", never "unknown". */
export const absent: Provenance = Object.freeze({ state: 'absent' as const });

/** A value a named verifier checked. */
export const provenBy = (by: ProvenBy, keyId?: string): Provenance =>
  ({ state: 'proven', by, ...(keyId === undefined ? {} : { keyId }) });

/** A value a surface asserted, which this process did not check. */
export const claimedBy = (by: string): Provenance => ({ state: 'claimed', by });

/** How one provenance is written on a line: `absent`, `claimed:<surface>`, `proven:<verifier>[:<key>]`. */
export const proofText = (proof: Provenance): string =>
  (proof.state === 'absent'
    ? 'absent'
    : proof.state === 'claimed'
      ? `claimed:${proof.by}`
      : proof.keyId === undefined ? `proven:${proof.by}` : `proven:${proof.by}:${proof.keyId}`);

/** How much one answer is worth, absent < claimed < proven, for the ADR's derived `proof`. */
const WORTH: Readonly<Record<Provenance['state'], number>> = { absent: 0, claimed: 1, proven: 2 };

/**
 * The ADR's `Actor.proof`: the weakest of the ids this actor is **named by**.
 *
 * Derived on every read rather than stored, because a stored copy is one more
 * thing that can disagree with the three answers it summarises. An absent id is
 * not a weaker proof of the same actor - it is an id nobody named, and most
 * hosts name one or two of the three - so the minimum is taken over the ids
 * that are there; a record that names none of them is `absent`, which is the
 * `none` ADR-0037 §3 refuses for every grant except one explicitly public.
 *
 * A claimed id counts, and being claimed makes the answer no better than
 * claimed: an extra name a caller asserted cannot strengthen an actor.
 */
export const weakest = (record: ActorRecord): Provenance => {
  const named = [record.provenance.member, record.provenance.principal, record.provenance.habInstance]
    .filter((one) => one.state !== 'absent');
  return named.length === 0 ? absent : named.reduce((low, one) => (WORTH[one.state] < WORTH[low.state] ? one : low));
};

/** The principal's kind, as ADR-0037 names it: only the `plugin` field says a principal is one. */
export const kindOf = (principal: Principal | undefined): ActorKind =>
  (principal?.plugin === undefined ? 'person' : 'plugin');

/**
 * One actor from what this host knows, with every unknown spelled `absent`.
 *
 * `principal` is what ahpd itself admitted, so it is `proven: ahpd-auth` (or
 * `plugin-binding` for a plugin) whenever there is one. `member` is a caller's
 * assertion unless the surface that verified it says otherwise. `habInstance`
 * is the custody token this process was started with, which is claimed: ahpd
 * holds it and never checks its signature (@cto d609fd1f).
 */
export const actorOf = (
  id: string,
  known: Readonly<{
    principal?: Principal;
    member?: Readonly<{ id: string; proof: Provenance }>;
    habInstance?: Readonly<{ instance: HabInstance; proof: Provenance }>;
    kind?: ActorKind;
  }> = {},
): ActorRecord => ({
  kind: known.kind ?? (id === 'root' ? 'agent-instance' : kindOf(known.principal)),
  id,
  ...(known.member === undefined ? {} : { memberId: known.member.id }),
  ...(known.principal === undefined ? {} : { principalId: known.principal.id }),
  ...(known.habInstance === undefined ? {} : { habInstance: known.habInstance.instance }),
  provenance: {
    member: known.member?.proof ?? absent,
    principal: known.principal === undefined
      ? absent
      : provenBy(known.principal.plugin === undefined ? 'ahpd-auth' : 'plugin-binding'),
    habInstance: known.habInstance?.proof ?? absent,
  },
});

/** The ids every access line carries: who, what ahpd proved about them, and the member they assert. */
export const actorFields = (record: ActorRecord): Readonly<Record<string, string>> => ({
  actor: record.id,
  principal: record.principalId ?? 'absent',
  'principal-proof': proofText(record.provenance.principal),
  member: record.memberId ?? 'absent',
  'member-proof': proofText(record.provenance.member),
});

/** The hab instance fields, for the one line that names the instance a turn ran as. */
export const habFields = (record: ActorRecord): Readonly<Record<string, string>> => ({
  'hab-sid': record.habInstance?.sid ?? 'absent',
  'hab-actor': record.habInstance?.actor ?? 'absent',
  'hab-gen': record.habInstance?.gen === undefined ? 'absent' : String(record.habInstance.gen),
  'hab-proof': proofText(record.provenance.habInstance),
});

/**
 * Where a turn's dispatch says whose ask it answers, and who may say it.
 *
 * Hightea's pipe verifies every triggering ask's signature before it starts a
 * turn and writes the one it answered in `action._meta['hh/asker']` on the
 * `chat/turnStarted` it dispatches (`packages/ahp-host/src/pipe.ts`). This host
 * cannot repeat that check - the key is Hightea's - so the value is proof only
 * from that plugin's own connection, bound at load: `proven:member-ask-key:<keyId>`.
 * From any other connection it is what a caller asserted, `claimed:meta`, and
 * it decides nothing either way. A wake whose triggers name several askers has
 * one honest answer - absent - because picking one would be the overstatement
 * this record exists to stop (@cto 719c511b).
 */
export const MEMBER_ASK_META_KEY = 'hh/asker';

/**
 * The plugin whose connection may speak `hh/asker`: the one that runs the check.
 * Bound by name, so this trusts whatever is installed as hightea-host; install
 * is plugin:write, and that permission is where the trust is granted.
 */
export const MEMBER_ASK_PLUGIN = 'hightea-host';

/** What one dispatch said about a turn's asker: one member, or why there is none. */
export interface AskerClaim {
  readonly member?: Readonly<{ id: string; proof: Provenance }>;
  /** Said on the line when a value was there and could not be used. */
  readonly reason?: string;
}

/** One usable entry of `hh/asker`, either shape. */
type AskerEntry = Readonly<{ memberId: string; askKeyId: string }>;

const askerEntry = (value: unknown): AskerEntry | undefined => {
  const row = bag(value);
  return typeof row.memberId === 'string' && row.memberId !== ''
    && typeof row.askKeyId === 'string' && row.askKeyId !== ''
    ? { memberId: row.memberId, askKeyId: row.askKeyId }
    : undefined;
};

/**
 * What one dispatch's `_meta` says about the turn it starts.
 *
 * `hh/asker` is one `{memberId, askKeyId}` - the shape the pipe writes - and may
 * be a `members` list instead, so this side checks the honesty rule rather than
 * trusting the pipe to have applied it: exactly one distinct member and one key
 * id, or nothing. `trusted` is whether the dispatching connection is the bound
 * Hightea plugin; it decides the proof and never the shape, so a malformed
 * value says why whether or not it came from a connection this host believes.
 */
export const askerOf = (meta: unknown, trusted: boolean): AskerClaim => {
  const value = bag(meta)[MEMBER_ASK_META_KEY];
  if (value === undefined) return {};
  const listed = bag(value).members;
  const entries = Array.isArray(listed) ? listed.map(askerEntry) : [askerEntry(value)];
  if (entries.some((one) => one === undefined)) return { reason: 'malformed' };
  const distinct = new Map<string, AskerEntry>();
  for (const one of entries as AskerEntry[]) distinct.set(`${one.memberId}\n${one.askKeyId}`, one);
  if (distinct.size > 1) return { reason: 'several' };
  const only = distinct.values().next().value;
  if (only === undefined) return { reason: 'malformed' };
  return {
    member: {
      id: only.memberId,
      proof: trusted ? provenBy('member-ask-key', only.askKeyId) : claimedBy('meta'),
    },
  };
};

/**
 * One turn, as `turn <id> session=… channel=… actor=… …`.
 *
 * The one line that says all three ids for the actor a turn ran as, written
 * where the turn starts. It is not an `access` line: a turn start is not a
 * decision, and `ahpd audit` reads decisions only, so this line neither counts
 * as unreadable there nor pretends to be one.
 */
export const formatTurnLine = (
  record: ActorRecord,
  fields: Readonly<Record<string, string | undefined>>,
): string => {
  const said = Object.entries({ ...fields, ...actorFields(record), ...habFields(record) })
    .filter((entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== '')
    .map(([name, value]) => `${name}=${spellValue(value)}`)
    .join(' ');
  return said === '' ? 'turn' : `turn ${said}`;
};

/**
 * The hab instance one identity token names, read WITHOUT verifying it.
 *
 * Verification has one home, hab's daemon (ADR-0020); this only names what the
 * token says so a line can carry it, and a token that does not say it fails by
 * name rather than contributing a silent `undefined`. The reference reader is
 * `readUnverifiedTokenClaims` in the wire package (`vendor/tribe`, one copy of
 * the claim-shape rules per `hab-session-env.ts`); this host does not depend on
 * that package, so the shape is checked here, once, for both ends.
 */
const parseHabActClaim = (raw: unknown, depth = 0): HabActClaim => {
  if (depth >= MAX_HAB_ACT_DEPTH) {
    throw new Error(`the hab identity token act chain exceeds maximum nesting depth of ${String(MAX_HAB_ACT_DEPTH)}`);
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('the hab identity token names no sid or no act.sub');
  }
  const obj = raw as { readonly sub?: unknown; readonly kind?: unknown; readonly act?: unknown };
  if (typeof obj.sub !== 'string' || obj.sub === '') {
    throw new Error('the hab identity token names no sid or no act.sub');
  }
  if (obj.kind !== undefined && obj.kind !== 'service' && obj.kind !== 'participant') {
    throw new Error(`the hab identity token has unsupported act.kind "${String(obj.kind)}"`);
  }
  const nested = obj.act === undefined ? undefined : parseHabActClaim(obj.act, depth + 1);
  return {
    sub: obj.sub,
    ...(obj.kind === undefined ? {} : { kind: obj.kind }),
    ...(nested === undefined ? {} : { act: nested }),
  };
};

export const habInstanceOf = (token: string | undefined): HabInstance | undefined => {
  if (token === undefined || token === '') return undefined;
  const payload = token.split('.')[1];
  if (payload === undefined) throw new Error('the hab identity token is not a three-part JWT');
  let claims: { readonly sub?: unknown; readonly sid?: unknown; readonly gen?: unknown; readonly act?: unknown };
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as typeof claims;
  } catch {
    throw new Error('the hab identity token has no readable JSON claims payload');
  }
  const { sub, sid, gen, act } = claims ?? {};
  if (typeof sid !== 'string' || sid === '') {
    throw new Error('the hab identity token names no sid or no act.sub');
  }
  const parsedAct = parseHabActClaim(act);
  if (gen !== undefined && (typeof gen !== 'number' || !Number.isSafeInteger(gen))) {
    throw new Error('the hab identity token names a generation that is not a safe integer');
  }
  if (sub !== undefined && (typeof sub !== 'string' || sub === '')) {
    throw new Error('the hab identity token names a non-string or empty sub');
  }
  return {
    sid,
    actor: parsedAct.sub,
    ...(gen === undefined ? {} : { gen }),
    ...(sub === undefined ? {} : { sub }),
    ...(parsedAct.act === undefined ? {} : { act: parsedAct }),
  };
};
