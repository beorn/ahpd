import { existsSync } from 'node:fs';

/**
 * Resolves the `.js` specifiers TypeScript source writes to the `.ts` on disk.
 *
 * Node strips types from a `.ts` file, but resolves what that file imports
 * literally - and `nodenext` source spells its own imports `./host.js`,
 * because that is what will be there after a build. So running the source
 * directly looks for a file that only exists once it has been compiled, which
 * is the one thing running the source directly is meant to avoid.
 *
 * Only relative specifiers from a TypeScript parent, and only when the `.ts`
 * is really there: a package that ships `.js` beside a same-named `.ts` should
 * still get its `.js`, and anything under `node_modules` is already built.
 *
 * The parent is read by its path alone: a plugin imported again is
 * `index.ts?reload=1`, and its imports are still a TypeScript file's.
 *
 * Answers the specifier to hand the next resolver, rewritten or as given.
 */
export function rewrite(specifier, parentURL) {
  const parent = parentURL ?? '';
  const path = pathOf(parent);
  if (
    specifier.startsWith('.')
    && specifier.endsWith('.js')
    && (path.endsWith('.ts') || path.endsWith('.tsx'))
    && !path.includes('/node_modules/')
  ) {
    const asTs = specifier.slice(0, -3);
    for (const ext of ['.ts', '.tsx']) {
      if (existsSync(new URL(asTs + ext, parent))) {
        return asTs + ext;
      }
    }
  }
  return specifier;
}

/** A parent URL's path, without its query or hash; a parent that is not a URL as it is. */
function pathOf(parent) {
  try {
    return new URL(parent).pathname;
  }
  catch {
    return parent;
  }
}

/** The resolve hook for `module.registerHooks`, synchronous and in-thread. */
export function resolveSync(specifier, context, next) {
  return next(rewrite(specifier, context.parentURL), context);
}

/** The resolve hook for `module.register`, run on the hooks thread. */
export async function resolve(specifier, context, next) {
  return next(rewrite(specifier, context.parentURL), context);
}
