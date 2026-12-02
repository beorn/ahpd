import { configDefaults } from 'vitest/config';
import base, { MANIFEST_PASS } from './vitest.config.ts';

/*
 * The pass that stamps the checkout's package manifests, alone.
 *
 * `scripts/fork-release.test.mjs` runs the fork packer, which writes every
 * packed manifest's version in place and restores it afterwards. Beside the
 * rest of the suite, a case that reads one of those manifests meanwhile sees
 * the stamped version (plugin-load refused `0.16.0-beorn.0badf00d`). So the
 * main run excludes these files and this pass runs them by themselves, after
 * it: `node tools/test-run.mjs --config vitest.manifests.config.ts`.
 */
export default {
  ...base,
  test: { ...base.test, include: MANIFEST_PASS, exclude: configDefaults.exclude },
};
