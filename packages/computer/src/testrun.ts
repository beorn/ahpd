/**
 * The test run a container or volume was made in.
 *
 * A test run names itself in `AHPD_TEST_RUN`, which `tools/test-tmpdir.ts`
 * sets before any worker starts, and every process the run starts inherits it.
 * Each container and volume ahpd makes while it is set carries the run's label,
 * so the run's teardown removes what its cases made and nothing else: a case
 * that failed, or a run stopped half way, leaves no Docker object behind. Outside
 * a test run the variable is not set and nothing is added.
 */

/** The label naming the test run a container or volume was made in. */
export const TEST_RUN_LABEL = 'ahpd.test-run';

/** The test run this process belongs to, if any. */
export const testRunOf = (): string | undefined => {
  const run = process.env.AHPD_TEST_RUN;
  return run === undefined || run === '' ? undefined : run;
};

/** The run's label as a map, empty outside a test run. */
export const testRunLabels = (): Record<string, string> => {
  const run = testRunOf();
  return run === undefined ? {} : { [TEST_RUN_LABEL]: run };
};

/** The run's label as `docker` flags, none outside a test run. */
export const testRunFlags = (): string[] => {
  const run = testRunOf();
  return run === undefined ? [] : ['--label', `${TEST_RUN_LABEL}=${run}`];
};
