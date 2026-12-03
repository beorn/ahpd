import { actorFields, actorOf } from '../access/actor.js';
import type { ActorRecord } from '../access/actor.js';
import { formatAccessLine } from '../access/auditline.js';
import type { AccessDecision } from '../access/auditline.js';
import type { Logger } from '../log.js';
import type { Connection } from '../types/host.js';

export { actorOf, formatTurnLine } from '../access/actor.js';
export { formatAccessLine, parseAccessLine } from '../access/auditline.js';

/** The authenticated actor of a connection, including root and unnamed callers. */
export const actorOfConnection = (who: Pick<Connection, 'root' | 'principal'> | undefined): ActorRecord => {
  if (who?.root === true) return actorOf('root', {});
  if (who?.principal === undefined) return actorOf('nobody', {});
  return actorOf(who.principal.id, { principal: who.principal });
};

/** Write an access decision without changing the caller's outcome if logging fails. */
export const accessLine = (
  log: Logger | undefined,
  decision: AccessDecision,
  who: ActorRecord,
  fields: Readonly<Record<string, string | undefined>>,
): void => {
  if (log === undefined) return;
  try { log(formatAccessLine(decision, { ...actorFields(who), ...fields }), decision === 'deny' ? 'warn' : 'info'); }
  catch { /* access decisions do not depend on the log sink */ }
};
