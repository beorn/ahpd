import { beforeEach, describe, expect, it } from 'vitest';
import { actorFields, actorOf, claimedBy, formatTurnLine, habFields, habInstanceOf, proofText, provenBy, absent, weakest } from '../src/access/actor.js';
import { parseAccessLine } from '../src/access/auditline.js';
import { resetSdk, running, settle } from './support/host.js';

/*
 * #39713, design item 6: one actor, three ids, and whether each was proven or
 * claimed.
 *
 * The record is the only place the three systems' names for one actor meet, and
 * the reason it is a record rather than a boolean is that they are worth
 * different amounts: what ahpd admitted is proven, what a caller asserted is
 * claimed, and what nobody said is absent rather than left off the line. These
 * tests pin that spelling, the ADR's derived weakest-link `proof`, and the one
 * line a turn writes.
 */

/** The claims a well-formed hab identity token carries, as the habitat mints them. */
const habToken = (claims: Record<string, unknown>): string =>
  `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;

describe('one actor, three ids', () => {
  it('names what ahpd proved, what the caller claimed, and what nobody said', () => {
    const record = actorOf('ana', {
      principal: { id: 'ana', roles: [], can: () => true },
      member: { id: 'mem_ana', proof: claimedBy('x-hightea/ask-index/sign') },
    });
    expect(actorFields(record)).toEqual({
      actor: 'ana',
      principal: 'ana',
      'principal-proof': 'proven:ahpd-auth',
      member: 'mem_ana',
      'member-proof': 'claimed:x-hightea/ask-index/sign',
    });
    // A host that has no users directory has nobody to prove, and says so.
    const nobody = actorOf('unknown', {});
    expect(actorFields(nobody)).toEqual({
      actor: 'unknown', principal: 'absent', 'principal-proof': 'absent', member: 'absent', 'member-proof': 'absent',
    });
    // The hab instance is the custody token, and custody is not proof.
    expect(habFields(actorOf('ana', { habInstance: { instance: { sid: 'sid-1', actor: 'dev-8', gen: 3 }, proof: claimedBy('custody') } })))
      .toEqual({ 'hab-sid': 'sid-1', 'hab-actor': 'dev-8', 'hab-gen': '3', 'hab-proof': 'claimed:custody' });
    expect(habFields(actorOf('ana', {}))).toEqual({ 'hab-sid': 'absent', 'hab-actor': 'absent', 'hab-gen': 'absent', 'hab-proof': 'absent' });
  });

  it('a plugin is proven by its binding, not by a person\'s auth', () => {
    const record = actorOf('plugin:hightea-host', { principal: { id: 'plugin:hightea-host', plugin: 'hightea-host', roles: [], can: () => true } });
    expect(record.kind).toBe('plugin');
    expect(actorFields(record)['principal-proof']).toBe('proven:plugin-binding');
  });

  it('writes provenance as absent, claimed:<surface>, or proven:<verifier>[:<key>]', () => {
    expect(proofText(absent)).toBe('absent');
    expect(proofText(claimedBy('x-hightea/ask-index/sign'))).toBe('claimed:x-hightea/ask-index/sign');
    expect(proofText(provenBy('ahpd-auth'))).toBe('proven:ahpd-auth');
    // The key id is spelled for the cross-system verifiers the union will grow
    // to name (Hightea's member-ask key, hab's JWT); none is writable today.
    expect(proofText(provenBy('plugin-binding', 'key-7'))).toBe('proven:plugin-binding:key-7');
  });

  it('the ADR\'s proof is the weakest link, derived and never stored', () => {
    const proved = provenBy('ahpd-auth');
    const claimed = claimedBy('caller');
    // The minimum is over the ids the actor is named by: an id nobody named is
    // not evidence against the ones that are.
    expect(weakest(actorOf('a', {})).state).toBe('absent');
    expect(weakest(actorOf('a', { principal: { id: 'a', roles: [], can: () => true } })).state).toBe('proven');
    const mixed = actorOf('a', {
      principal: { id: 'a', roles: [], can: () => true },
      member: { id: 'mem_a', proof: claimed },
      habInstance: { instance: { sid: 's', actor: 'x' }, proof: proved },
    });
    expect(weakest(mixed)).toEqual(claimed);
  });
});

describe('the turn line', () => {
  it('writes one line with all three id sets and their proof', () => {
    const record = actorOf('ana', {
      principal: { id: 'ana', roles: [], can: () => true },
      member: { id: 'mem_ana', proof: provenBy('plugin-binding', 'key-7') },
      habInstance: { instance: { sid: 'sid-1', actor: 'dev-8', gen: 2 }, proof: claimedBy('custody') },
    });
    expect(formatTurnLine(record, { turn: 't1', session: 'ahp-session:/s', channel: 'ahp-chat:/c' })).toBe(
      'turn turn=t1 session=ahp-session:/s channel=ahp-chat:/c actor=ana principal=ana principal-proof=proven:ahpd-auth '
      + 'member=mem_ana member-proof=proven:plugin-binding:key-7 hab-sid=sid-1 hab-actor=dev-8 hab-gen=2 hab-proof=claimed:custody',
    );
  });

  it('a turn line is not an access decision, and an access line with the new fields still reads', () => {
    const turn = formatTurnLine(actorOf('ana', {}), { turn: 't1' });
    expect(parseAccessLine(turn)).toBeUndefined();
    const line = 'access allow actor=ana principal=ana principal-proof=proven:ahpd-auth member=mem_ana member-proof=claimed:x action=file:get resource=/x rule=/x';
    const read = parseAccessLine(line);
    if (read === undefined || !read.ok) throw new Error('an access line with the new fields no longer reads');
    expect(read.record.decision).toBe('allow');
    expect(read.record.fields.actor).toBe('ana');
    expect(read.record.fields.member).toBe('mem_ana');
  });

  it('reads a hab identity token\'s claims without verifying it, and fails malformed ones by name', () => {
    expect(habInstanceOf(undefined)).toBeUndefined();
    expect(habInstanceOf('')).toBeUndefined();
    expect(habInstanceOf(habToken({ sid: 'sid-1', act: { sub: 'dev-8' }, gen: 4 }))).toEqual({ sid: 'sid-1', actor: 'dev-8', gen: 4 });
    expect(habInstanceOf(habToken({ sid: 'sid-1', act: { sub: 'dev-8', kind: 'service' } }))).toEqual({ sid: 'sid-1', actor: 'dev-8' });
    expect(() => habInstanceOf('not-a-jwt')).toThrow(/three-part JWT/u);
    expect(() => habInstanceOf('a.b.c')).toThrow(/JSON claims payload/u);
    expect(() => habInstanceOf(habToken({ act: { sub: 'dev-8' } }))).toThrow(/names no sid/u);
    expect(() => habInstanceOf(habToken({ sid: 'sid-1', act: { sub: 'dev-8' }, gen: 1.5 }))).toThrow(/safe integer/u);
  });
});

describe('a live turn', () => {
  beforeEach(resetSdk);

  /** A host whose lines are captured, and one turn started on its chat. */
  const oneTurn = async (over: { habIdentity?: { sid: string; actor: string; gen?: number } } = {}, turnId = 't1') => {
    const lines: { line: string; level: string | undefined }[] = [];
    const { client, chatUri } = await running({
      ...over,
      onEvent: (line, level) => { lines.push({ line, level }); },
    });
    const start = (id: string) => client.handle({
      method: 'dispatchAction',
      params: {
        channel: chatUri,
        action: { type: 'chat/turnStarted', turnId: id, startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hi' } },
      },
    });
    start(turnId);
    await settle();
    return { lines: lines.filter((one) => one.line.startsWith('turn ')), start, turnId };
  };

  it('names the actor once, with the hab instance claimed from custody', async () => {
    const { lines } = await oneTurn({ habIdentity: { sid: 'sid-1', actor: 'dev-8', gen: 2 } });
    expect(lines).toHaveLength(1);
    expect(lines[0]!.line).toContain('turn=t1');
    expect(lines[0]!.line).toContain('actor=');
    expect(lines[0]!.line).toContain('member=absent');
    expect(lines[0]!.line).toContain('hab-sid=sid-1');
    expect(lines[0]!.line).toContain('hab-actor=dev-8');
    expect(lines[0]!.line).toContain('hab-gen=2');
    // Custody is not proof: this host holds the token and never verifies it.
    expect(lines[0]!.line).toContain('hab-proof=claimed:custody');
  });

  it('says absent after a restart, and never guesses what it lost', async () => {
    const { lines } = await oneTurn({}, 't9');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.line).toContain('hab-sid=absent');
    expect(lines[0]!.line).toContain('hab-proof=absent');
  });

  it('writes one line per turn, never two for one start said twice', async () => {
    const { lines, start, turnId } = await oneTurn({}, 't3');
    start(turnId);
    await settle();
    expect(lines.filter((one) => one.line.includes(`turn=${turnId}`))).toHaveLength(1);
  });
});
