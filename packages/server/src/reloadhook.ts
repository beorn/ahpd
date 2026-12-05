/**
 * The resolve hook that makes a reimport run a plugin's own files again.
 *
 * A reimport names the entry by a URL of its own, `<url>?reload=<count>`,
 * because the runtime answers a URL it already imported with the module it
 * holds. A relative import inside that entry resolves to its target's URL with
 * no query, so without this hook it answers the copy the first load made, and
 * a plugin whose `index.ts` re-exports `./plugin.js` runs none of its new code.
 * The hook gives each relative import of a reimported module the same
 * `reload` count, so the plugin's own files load again in turn.
 *
 * Only relative imports that land on a `file:` URL outside `node_modules` are
 * marked: a package the plugin depends on keeps the one copy every plugin
 * shares. The price is the one plan 59 took for the entry: the runtime never
 * lets go of an imported URL, so each reimport keeps one more copy of the
 * plugin's own files until the daemon restarts.
 *
 * A test runner that resolves modules itself, as vitest does, never calls a
 * Node hook, so the hook is tested in a process of its own.
 */

import * as nodeModule from 'node:module';
import type { ResolveHookSync } from 'node:module';

/** The search parameter a reimport names its URL by; `namePlugin` writes it. */
export const RELOAD_PARAM = 'reload';

/** The `reload` count in a parent's URL, or `undefined` for a first import or a parent that is not a URL. */
const countOf = (parentURL: string | undefined): string | undefined => {
  if (parentURL === undefined) return undefined;
  try {
    return new URL(parentURL).searchParams.get(RELOAD_PARAM) ?? undefined;
  }
  catch {
    return undefined;
  }
};

/** Resolves as the next hook does, then gives a reimported module's relative imports its `reload` count. */
export const reloadHook: ResolveHookSync = (specifier, context, next) => {
  const answer = next(specifier, context);
  if (!specifier.startsWith('.')) return answer;
  const count = countOf(context.parentURL);
  if (count === undefined) return answer;
  const url = new URL(answer.url);
  if (url.protocol !== 'file:' || url.pathname.includes('/node_modules/')) return answer;
  url.searchParams.set(RELOAD_PARAM, count);
  return { ...answer, url: url.href };
};

let registered = false;

/**
 * Registers the hook once, in this thread. Called before the first reimport
 * rather than at start, so a process that never reimports pays nothing on its
 * resolves, and every process that does reimport has it.
 */
export function registerReloadHook(): void {
  if (registered) return;
  const { registerHooks } = nodeModule;
  /*
   * Bun answers this module without `registerHooks`, and a static named import
   * of it makes the whole server package fail to load there. A reimport on such
   * a runtime is refused by name instead: serving the module the runtime
   * already holds would run none of the plugin's new code, the very bug this
   * hook exists to prevent.
   */
  if (typeof registerHooks !== 'function')
    throw new Error('a plugin reimport needs `module.registerHooks` (Node 22.15+ or 23.5+); this runtime does not provide it');
  registerHooks({ resolve: reloadHook });
  registered = true;
}
