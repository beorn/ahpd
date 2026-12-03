/**
 * The grant check every registry runs before a command body.
 *
 * The terminal's caller is the process owner, who already holds the files and
 * the process, so nothing is checked there. A request's caller is what
 * `authorizeOverHttp` resolved and `serve()` passed on as
 * `context.request.actor`: the deployment's token, which is root, or a person
 * whose grants are held to the command's scopes.
 */

import type { AuthorizeRequest } from '@cofold/commands';
import { HttpError } from '@cofold/remote';
import { accessLine, actorOf, refusalReason, type Grant, type Logger, type Principal } from '@ahpd/sdk';
import { isRoot, SIGN_IN } from './authorize.js';

declare module '@cofold/commands' {
  interface CommandMeta {
    /**
     * A command only the deployment's own token may run over HTTP, as what it
     * does in the sentence that refuses a person.
     *
     * What it changes is code the daemon's process runs, or what that code is
     * given: updating a plugin, writing its options, turning it on or off, and
     * a restart, which runs it all again. No grant a person may hold should
     * confer that.
     *
     * Installing and removing a plugin are not here. They run code the daemon
     * then runs with its own permissions, so they take the grant
     * `plugin:install`, which no role receives with `plugin:write` and which
     * only a role that names it holds.
     */
    deploymentTokenOnly?: string;
  }
}

/**
 * What a person is told when a command belongs to the deployment alone.
 *
 * Shared with the commands that are served over AHP as well as over HTTP, whose
 * method checks the owner itself and says the same sentence this does.
 */
export const deploymentOnly = (id: string, what: string): string =>
  `${id} may not ${what} here; only the deployment token may`;

/** Where a refused command is written as an access line: the daemon's log, once it is running. */
let refusals: Logger | undefined;

/** Hands the daemon's log to the checks below, so each refusal over HTTP is one line in it. */
export const writeRefusalsTo = (log: Logger | undefined): void => { refusals = log; };

/** A command refused to `actor`, written as one access line, and the error that says so. */
export const refusedCommand = (actor: Principal, command: string, grant: string | undefined, reason: string, status = 403): HttpError => {
  accessLine(refusals, 'deny', actorOf(actor.id, { principal: actor }), { action: 'command', method: command, rule: grant === undefined ? 'deployment-only' : 'grant', grant, reason });
  return new HttpError(status, reason);
};

export function checkScopes(request: AuthorizeRequest): void {
  if (request.context.surface === 'cli') return;
  const actor = request.context.request?.actor as Principal | undefined;
  // A request that reached a command with nobody behind it is refused where a
  // credential would have been asked for, rather than served as a stranger.
  if (actor === undefined) throw new HttpError(401, SIGN_IN);
  const only = request.command.meta?.deploymentTokenOnly;
  if (only !== undefined && !isRoot(actor)) throw refusedCommand(actor, request.command.id, undefined, deploymentOnly(actor.id, only));
  const missing = request.scopes.find((one) => !actor.can(one as Grant));
  if (missing !== undefined) throw refusedCommand(actor, request.command.id, missing, refusalReason(actor.id, missing as Grant));
}
