/**
 * The host's own tools, for a person's MCP client, at `/mcp`.
 *
 * A session's backend is handed its tools at `/ahp-mcp/<uuid>`, under a token
 * only that session holds. This is the other door: a person points VS Code,
 * Claude Code or any MCP client at the host with their own token, and lists and
 * runs the tools that need no session - the session tools, first of all, so a
 * client can see the sessions here and start one without being one.
 *
 * It offers what the host says a caller may run with no session behind the
 * call, which is `sessionlessTools`: a tool says `sessionless: true`, and its
 * grant decides whether this caller is offered it. The grant on the door is
 * `mcp:call`, and a team's key cannot hold it - a team key opens the proxy and
 * nothing else.
 *
 * Nothing is kept between requests. Every one names its caller again, so a
 * token taken away stops the next call, and the list a person sees is the list
 * their grants allow at that moment. No stream is opened: a client finds a
 * changed list on its next `tools/list`.
 */

import type { RequestHandler } from '@cofold/remote';
import { actorOf, answerTools, bearerChallenge, reachOfCaller, type BoundTool, type ToolCaller } from '@ahpd/sdk';
import { guarded, isUnder, json } from './http.js';
import { callerOf, type CallerOptions } from './proxy/caller.js';
import type { Refusal } from './proxy/dialects.js';

/** The path the host's tools are served to a person under, beside `/v1`. */
export const MCP_PREFIX = '/mcp';

/** What `/mcp` serves, as the daemon's `mcpTools` key says it. */
export type McpTools = 'none' | 'all';

/** What the door is built from. */
export interface McpOptions {
  /** What `/mcp` serves: nothing, the default, or every sessionless tool the caller's grants allow. */
  setting: McpTools;
  /**
   * The deployment's own token and the people who may call.
   *
   * No `whose`, deliberately: a session's token has its own endpoint, and a
   * token this host cannot place is told to sign in rather than answered with
   * the tools a person holds.
   */
  caller: CallerOptions;
  /** The tools a caller may run with no session, read for each request. */
  tools(caller: ToolCaller): BoundTool[];
  /** What answers a path that is not `/mcp`: the proxy, and then the API. */
  otherwise(request: Request): Promise<Response>;
  /** What `initialize` answers as this server's version. */
  version: string;
  /** How long a tool may run before its call is failed, in milliseconds: unset is ten minutes, zero is no limit. */
  timeoutMs?: number;
  /** Where a call that ran out is said, once. */
  onProblem?: (message: string) => void;
  /**
   * Where a rule decision is written down, as the session tool server's
   * `onDecision` does (#39713): an allow and a refusal each write one line, so
   * a person's door is in the same audit as a session's.
   */
  onDecision?: ((line: string) => void) | undefined;
}

/**
 * One refusal, in the shape an MCP client reads: a JSON-RPC error rather than a
 * message, and a 401 with its challenge as the `WWW-Authenticate` HTTP has
 * every 401 carry.
 */
const refused = (refusal: Refusal): Response => {
  const answer = json(refusal.status, { jsonrpc: '2.0', id: null, error: { code: -32001, message: refusal.message } });
  if (refusal.challenge !== undefined) answer.headers.set('www-authenticate', refusal.challenge);
  return answer;
};

/**
 * The door at `/mcp`.
 *
 * A request that is not `/mcp` is handed on untouched, so this sits in front of
 * the proxy and the API as one more mount rather than a replacement for them.
 * Everything `/mcp` answers is decided per request: the setting first, because
 * a door that is off exists for nobody, and then the caller, before the body is
 * read - a caller refused the door learns nothing about the tools behind it.
 */
export function mcpHandler(options: McpOptions): RequestHandler {
  return guarded(async (request, path) => {
    if (!isUnder(path, MCP_PREFIX)) return options.otherwise(request);
    if (options.setting !== 'all') return refused({ status: 404, message: `No MCP server at ${path}` });
    // Nothing here is charged, so a person in no team is not refused.
    const called = await callerOf(request, options.caller, 'mcp:call', { scoped: false });
    if ('refusal' in called) return refused(called.refusal);
    /*
     * A session has an endpoint of its own, which is where its tools live. One
     * reaching here is a caller options mistake as much as a caller's: the door
     * is a person's, and it says so instead of serving a session's list.
     */
    if (called.caller.kind === 'session') {
      return refused({
        status: 401,
        message: 'A session\'s token is served at its own tools endpoint; /mcp answers a person',
        challenge: bearerChallenge(true),
      });
    }
    const bound = {
      timeoutMs: options.timeoutMs,
      onProblem: options.onProblem,
      onDecision: options.onDecision,
      // A person's tools are held to their file rules exactly as a session's are
      // (#39713 slice 2): the grant on the door is what they may call, and a rule
      // on a role is what a call may touch. Root reaches everything, as it does
      // on the wire, and each decision names the caller it was made about.
      //
      // The callers this door can have, all through reachOfCaller (#41798): root
      // (the connection token) acts as the host; every other credential is a
      // principal the users directory verified, held to that principal's own
      // file answer, and one with no answer is refused loud, never widened. A
      // session's token was refused above, and a plugin's own connection is in
      // process, never an HTTP caller here.
      caller: () => (called.caller.kind === 'root'
        ? { who: 'root', actor: actorOf('root', {}), reach: reachOfCaller({ root: true }, options.caller.users !== undefined) }
        : {
            who: called.caller.principal?.id ?? 'unknown',
            actor: actorOf(called.caller.principal?.id ?? 'unknown',
              called.caller.principal === undefined ? {} : { principal: called.caller.principal }),
            reach: reachOfCaller(called.caller.principal === undefined ? undefined : { principal: called.caller.principal }, options.caller.users !== undefined),
          }),
    };
    if (called.caller.kind === 'root') {
      return answerTools(request, { tools: options.tools({ root: true }), toolsChanged: 'list', ...bound }, { name: 'ahpd', version: options.version });
    }
    return answerTools(request, {
      tools: options.tools({ principal: called.caller.principal }),
      toolsChanged: 'list',
      ...bound,
    }, { name: 'ahpd', version: options.version });
  });
}
