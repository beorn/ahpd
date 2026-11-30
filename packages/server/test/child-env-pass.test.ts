/*
 * #39633: the names a deployment hands down to a spawned server.
 *
 * A spawn gets a portable set of names and nothing else, so a deployment's own
 * pointers travel only because it names them. One list, refused at startup when
 * an entry is not a name or when an entry is a credential in disguise.
 */

import { describe, expect, it } from 'vitest';
import { CHILD_ENV_PASS_VARIABLE, childEnvPassOf, childEnvPassProblems } from '../src/config.js';

describe('the pass list as a deployment spells it', () => {
  it('reads names separated by whitespace or commas, each once, in order', () => {
    expect(childEnvPassOf(' HAB_*  XDG_*, NIX_*\tHAB_* ')).toEqual(['HAB_*', 'XDG_*', 'NIX_*']);
  });

  it('reads nothing from a variable that is not set or is empty', () => {
    expect(childEnvPassOf(undefined)).toEqual([]);
    expect(childEnvPassOf('')).toEqual([]);
    expect(childEnvPassOf('  ,  ')).toEqual([]);
  });
});

describe('what a pass list may not name', () => {
  it('accepts the list this deployment needs', () => {
    // Measured on ahpd-codex-trial at 19:22 PST: the 66 names a hosted seat's
    // child holds that the portable allowlist does not carry, grouped as the
    // deployment declares them. `PWD`, `OLDPWD`, `SHLVL` and `_` are the
    // shell's own and are not passed.
    expect(childEnvPassProblems([
      'HAB_*', 'XDG_*', 'NIX_*', 'AHPD_*', 'CODEX_*', 'TRIBE_*', 'KM_*', 'YRD_*', 'GITOMIC_*',
      'GIT_AUTHOR_*', 'GIT_COMMITTER_*', 'RECALL_*',
      'AG_HOST_LAUNCH_GENERATION', 'HERDR_SOCKET_PATH', 'GH_CONFIG_DIR', 'GH_PAGER', 'GIT_PAGER',
      'PAGER', 'RUST_LOG', 'SILVERCODE_ROSTER_ENRICHMENT', 'INITIAL_AGENT_MODE',
      'CLAUDE_CODE_AUTO_COMPACT_WINDOW', '__ETC_PROFILE_NIX_SOURCED',
    ])).toEqual([]);
  });

  it('keeps every TRIBE_* name this host holds out of the credential rule', () => {
    const measured = [
      'TRIBE_NAME', 'TRIBE_ACCOUNT', 'TRIBE_DELIVERY', 'TRIBE_DELIVERY_FALLBACKS', 'TRIBE_FILTER_MODE',
      'TRIBE_HOSTED_WAKE_ARGV', 'TRIBE_LLM_DIR', 'TRIBE_REQUIRE_JOIN', 'TRIBE_TAKEOVER',
    ];
    expect(childEnvPassProblems(measured)).toEqual([]);
  });

  it('refuses a provider key by name, under the gate that says why', () => {
    const problems = childEnvPassProblems(['ANTHROPIC_API_KEY', 'LUNAROUTE_*']);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('@gate/child-env-pass-credential');
    expect(problems[0]).toContain('ANTHROPIC_API_KEY');
    expect(problems[1]).toContain('@gate/child-env-pass-credential');
  });

  it('refuses a name whose last word is a credential, whatever namespace it is in', () => {
    for (const entry of ['DEPLOY_TOKEN', 'SERVICE_SECRET', 'DB_PASSWORD', 'APP_CREDENTIALS', 'MY_APIKEY']) {
      const problems = childEnvPassProblems([entry]);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('@gate/child-env-pass-credential');
    }
  });

  it('refuses an entry that is neither a name nor a prefix, because nothing could read it', () => {
    const problems = childEnvPassProblems(['not-a-name*', '*']);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain(CHILD_ENV_PASS_VARIABLE);
    expect(problems[0]).not.toContain('@gate/child-env-pass-credential');
  });
});
