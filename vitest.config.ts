import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';
import TimedSequencer from './tools/shard-sequencer.ts';

/*
 * The packages, as their source rather than their build.
 *
 * `@ahpd/agent-claude` imports `@ahpd/sdk` the way anything else would, and
 * that specifier resolves through the package's `exports` to `dist` - which is
 * a test suite that passes against whatever was last built rather than against
 * what is written. These three aliases are the same mapping `tsconfig.json`
 * makes with `paths`, so the checker and the runner agree.
 */
/** The cases that write the checkout's manifests, run alone by `vitest.manifests.config.ts`. */
export const MANIFEST_PASS = ['scripts/fork-release.test.mjs'];

export default defineConfig({
  resolve: {
    alias: {
      '@ahpd/sdk': fileURLToPath(new URL('./packages/sdk/src/index.ts', import.meta.url)),
      '@ahpd/agent-claude': fileURLToPath(new URL('./packages/agent-claude/src/index.ts', import.meta.url)),
      '@ahpd/agent-cofold': fileURLToPath(new URL('./packages/agent-cofold/src/index.ts', import.meta.url)),
      '@ahpd/agent-acp': fileURLToPath(new URL('./packages/agent-acp/src/index.ts', import.meta.url)),
      '@ahpd/agent-pi': fileURLToPath(new URL('./packages/agent-pi/src/index.ts', import.meta.url)),
    },
  },
  test: {
    globalSetup: ['./tools/test-tmpdir.ts'],
    /*
     * The fork-release cases stamp the checkout's package manifests in place
     * while they pack (the packer restores them after), so a case running
     * beside them reads a stamped version - plugin-load saw
     * "@ahpd/sdk 0.16.0-beorn.0badf00d" and refused its plugin. They run in a
     * pass of their own, after this one: `vitest.manifests.config.ts`.
     */
    exclude: [...configDefaults.exclude, ...MANIFEST_PASS],
    /*
     * A file that holds its worker for more than 30 s fails with its name,
     * rather than a `Timeout calling "onTaskUpdate"` that names nothing.
     */
    setupFiles: ['./tools/test-held.ts'],
    // Shards by how long each file took, so no shard is given all the slow ones.
    sequence: { sequencer: TimedSequencer },
    /*
     * Twenty seconds on every system.
     *
     * Starting a process on a busy runner takes several times what it takes on
     * an idle one, and the suite starts thousands - git, shells, fixture
     * servers. A case that starts them can cross five seconds on Windows, and
     * a stalled Linux runner spent more than four seconds on a single `git
     * init`, failing a case it did not touch. One limit covers both, with no
     * branch per platform, so a slow case passes wherever it runs. See
     * `.project/decisions/a-test-has-twenty-seconds-on-every-system.md`.
     */
    testTimeout: 20_000,
    /*
     * cofold's packages, through this runner rather than node's own loader.
     *
     * An externalized dependency keeps node's module cache, which `vi.resetModules()`
     * cannot clear, so a fresh module load would hand back the same instance and
     * the same process-wide state. A case that restarts a cofold run needs a
     * second copy of that state, and only a module this runner owns can be
     * reset. The packages are built `dist`, so inlining costs a transform.
     */
    server: { deps: { inline: [/@cofold\//] } },
  },
});
