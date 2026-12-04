/**
 * The fork release cannot ship a package whose manifest version disagrees with the version its filename and the pinned
 * URLs that copy it name (#38983: hh-38499's services tarball said 0.16.0 inside a name that said
 * 0.16.0-beorn.dc5a62e1, so hightea 0.1.34 could not install).
 */
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import {
  PACKED,
  lockDisagreements,
  packedManifest,
  packedVersion,
  releaseUrl,
  siblingDisagreements,
  stampManifestText,
  stampedVersion,
  tagFromUrl,
} from './pack-fork-release.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const tag = 'hh-40721-0badf00d'

test('a package carries its own base version and the release suffix, never two suffixes', () => {
  expect(stampedVersion('0.16.0', 'beorn.dc5a62e1')).toBe('0.16.0-beorn.dc5a62e1')
  expect(stampedVersion('0.15.0-beorn.old12345', 'beorn.dc5a62e1')).toBe('0.15.0-beorn.dc5a62e1')
  expect(() => stampedVersion('latest', 'beorn.dc5a62e1')).toThrow(/no x\.y\.z base/)
  expect(() => stampedVersion('0.16.0', '')).toThrow(/not a usable version suffix/)
  expect(() => stampedVersion('0.16.0', 'beorn..x')).toThrow(/not a usable version suffix/)
})

test('hightea pins services, so the pack step must list it', () => {
  expect(PACKED).toContain('services')
})

// #39829: hightea pins @ahpd/agent-claude from the same release tag; a cut that omitted it answered 404 for that
// one URL while every other pinned package resolved, so the consumer that pinned the new tag could not install.
test('hightea pins agent-claude, so the pack step must list it', () => {
  expect(PACKED).toContain('agent-claude')
})

test('the packed tarball carries the stamped version and compiled entry, and restores the checkout manifest', async () => {
  const manifest = join(root, 'packages/services/package.json')
  const before = await readFile(manifest, 'utf8')
  const out = await mkdtemp(join(tmpdir(), 'ahpd-fork-release-test-'))
  execFileSync(process.execPath, ['scripts/pack-fork-release.mjs', '--only', 'services', '--suffix', 'beorn.0badf00d', '--tag', tag, '--out', out], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const tarball = join(out, 'hallohuman-hightea-services-0.16.0-beorn.0badf00d.tgz')
  const packed = packedManifest(tarball)
  expect(packed.version).toBe('0.16.0-beorn.0badf00d')
  expect(packed.engines.node).toBe('>=22')
  expect(packed.exports['.']).toEqual({ types: './dist/index.d.ts', default: './dist/index.js' })
  expect(JSON.parse(before).exports['.'].development).toBe('./src/index.ts')
  expect(await readFile(manifest, 'utf8')).toBe(before)
}, 120_000)

// The bug one layer in: `deploy` names `services` with `workspace:*`, so a pack that stamps one package at a time gives
// deploy's tarball the unstamped 0.16.0 while the services tarball says 0.16.0-<suffix> - uninstallable, and exactly
// what @cto's fd4b9906 refused. Both manifests are stamped before either is packed, and both are restored after.
test('a packed sibling dependency names the version this release packed, and the checkout is left as it was', async () => {
  const manifests = ['services', 'deploy'].map((name) => join(root, `packages/${name}/package.json`))
  const before = await Promise.all(manifests.map((path) => readFile(path, 'utf8')))
  const out = await mkdtemp(join(tmpdir(), 'ahpd-fork-release-test-'))
  execFileSync(
    process.execPath,
    ['scripts/pack-fork-release.mjs', '--only', 'services', '--only', 'deploy', '--suffix', 'beorn.0badf00d', '--tag', tag, '--out', out],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  const deploy = packedManifest(join(out, 'ahpd-deploy-0.15.0-beorn.0badf00d.tgz'))
  expect(deploy.dependencies['@hallohuman/hightea-services']).toBe(
    releaseUrl(tag, '@hallohuman/hightea-services', '0.16.0-beorn.0badf00d'),
  )
  expect(packedVersion(join(out, 'hallohuman-hightea-services-0.16.0-beorn.0badf00d.tgz'))).toBe('0.16.0-beorn.0badf00d')
  expect(await Promise.all(manifests.map((path) => readFile(path, 'utf8')))).toEqual(before)
}, 180_000)

test('a tarball whose sibling dependency disagrees with what was packed is refused', () => {
  const versions = new Map([['@hallohuman/hightea-services', '0.16.0-beorn.0badf00d']])
  const url = releaseUrl('hh-40721-0badf00d', '@hallohuman/hightea-services', '0.16.0-beorn.0badf00d')
  const deploy = (range) => [{ packageName: 'deploy', manifest: { dependencies: { '@hallohuman/hightea-services': range } } }]
  expect(siblingDisagreements(deploy(url), versions, 'hh-40721-0badf00d')).toEqual([])
  expect(siblingDisagreements(deploy('0.16.0-beorn.0badf00d'), versions)).toHaveLength(1)
  expect(siblingDisagreements(deploy('0.16.0'), versions)).toHaveLength(1)
  expect(siblingDisagreements(deploy('workspace:*'), versions)).toHaveLength(1)
  // The URL names a file at one tag; packed into another release it would 404 on install.
  expect(siblingDisagreements(deploy(url), versions, 'hh-40721-0ddf00ba')).toHaveLength(1)
})

// #40721: a bare `<x.y.z>-beorn.<sha>` sibling dependency is resolved by bun against npmjs.org — no such version, three
// 404s for `bunx @hallohuman/hightea@0.1.78 connect`. npm happens to reuse hightea's own URL for the name, so only bun
// exposed it. Packing the URL makes every manager fetch the fork release.
test('a dependency on a packed sibling is packed as its release URL, at the release tag', () => {
  const versions = new Map([
    ['@hallohuman/hightea-services', '0.16.0-beorn.0badf00d'],
    ['@ahpd/sdk', '0.15.0-beorn.0badf00d'],
  ])
  const text = '{\n  "name": "@ahpd/deploy",\n  "version": "0.15.0",\n  "dependencies": {\n    "@hallohuman/hightea-services": "workspace:*",\n    "tar": "^7.5.23"\n  },\n  "optionalDependencies": {\n    "@ahpd/sdk": "0.15.0"\n  }\n}\n'
  const manifest = JSON.parse(stampManifestText(text, '0.15.0-beorn.0badf00d', versions, tag))
  expect(manifest.dependencies).toEqual({
    '@hallohuman/hightea-services': releaseUrl(tag, '@hallohuman/hightea-services', '0.16.0-beorn.0badf00d'),
    tar: '^7.5.23',
  })
  expect(manifest.optionalDependencies).toEqual({ '@ahpd/sdk': releaseUrl(tag, '@ahpd/sdk', '0.15.0-beorn.0badf00d') })
  expect(tagFromUrl(manifest.dependencies['@hallohuman/hightea-services'])).toBe(tag)
  expect(tagFromUrl('0.16.0-beorn.0badf00d')).toBeUndefined()
  expect(stampManifestText('{\n  "version": "1.0.0"\n}\n', '1.0.0-beorn.0badf00d', versions, tag)).toBe(
    '{\n  "version": "1.0.0-beorn.0badf00d"\n}\n',
  )
})

// agent-acp and computer peer sdk at `>=0.15.0 <0.16.0-0`, which by semver excludes every prerelease, this fork's own
// 0.15.0-beorn.* included. With @ahpd/sdk@0.15.0 on the registry, npm swapped it in for the packed sdk and
// @ahpd/server's exact pin then failed (ETARGET in hightea's publish proof, hh-38983-0357db55).
test('a peer on a packed sibling is packed as its exact stamped version, and an unstamped peer is refused', () => {
  const versions = new Map([['@ahpd/sdk', '0.15.0-beorn.0badf00d']])
  const text = '{\n  "name": "@ahpd/agent-acp",\n  "version": "0.15.0",\n  "peerDependencies": {\n    "@ahpd/sdk": ">=0.15.0 <0.16.0-0",\n    "other": "^1.0.0"\n  }\n}\n'
  const manifest = JSON.parse(stampManifestText(text, '0.15.0-beorn.0badf00d', versions, tag))
  expect(manifest.version).toBe('0.15.0-beorn.0badf00d')
  expect(manifest.peerDependencies).toEqual({ '@ahpd/sdk': '0.15.0-beorn.0badf00d', other: '^1.0.0' })
  expect(stampManifestText('{\n  "version": "1.0.0"\n}\n', '1.0.0-beorn.0badf00d', versions, tag)).toBe('{\n  "version": "1.0.0-beorn.0badf00d"\n}\n')
  const peer = (range) => [{ packageName: 'agent-acp', manifest: { peerDependencies: { '@ahpd/sdk': range } } }]
  expect(siblingDisagreements(peer('0.15.0-beorn.0badf00d'), versions)).toEqual([])
  expect(siblingDisagreements(peer('>=0.15.0 <0.16.0-0'), versions)).toHaveLength(1)
})

// @dev/6 at 8fffcd29: refuse() was process.exit(1), and the two refusals raised between stamping and restoring sat
// inside the try — an exit ends the process without running pending finally blocks, so a refused pack left all six
// manifests stamped in the checkout. A pnpm that packs nothing forces exactly that refusal, mid-pack.
test('a refusal after stamping still restores every manifest', async () => {
  const manifests = PACKED.map((name) => join(root, `packages/${name}/package.json`))
  const before = await Promise.all(manifests.map((path) => readFile(path, 'utf8')))
  const fake = await mkdtemp(join(tmpdir(), 'ahpd-fake-pnpm-'))
  const bin = join(fake, 'pnpm')
  await writeFile(bin, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 0.0.0; exit 0; fi\nexit 0\n', { mode: 0o755 })
  const out = await mkdtemp(join(tmpdir(), 'ahpd-fork-release-test-'))
  let status = 0
  let stderr = ''
  try {
    execFileSync(process.execPath, ['scripts/pack-fork-release.mjs', '--only', 'services', '--suffix', 'beorn.0badf00d', '--tag', tag, '--out', out], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PATH: `${fake}:${process.env.PATH ?? ''}` },
    })
  } catch (error) {
    status = error.status
    stderr = String(error.stderr)
  }
  expect(status).toBe(1)
  expect(stderr).toContain('pack refused: packages/services packed no readable tarball')
  expect(await Promise.all(manifests.map((path) => readFile(path, 'utf8')))).toEqual(before)
})

test('the lock resolves a packed sibling to its workspace copy, not to a registry version', async () => {
  const lock = await readFile(join(root, 'pnpm-lock.yaml'), 'utf8')
  const siblings = new Map([['@hallohuman/hightea-services', 'services']])
  const entry = [{ packageName: 'deploy', dependencies: { '@hallohuman/hightea-services': 'workspace:*' } }]
  expect(lockDisagreements(lock, entry, siblings)).toEqual([])
  expect(lockDisagreements(lock, [{ packageName: 'deploy', dependencies: { '@hallohuman/hightea-services': '0.16.0' } }], siblings)).toHaveLength(1)
  const pinned = lock.replace(/(packages\/deploy:[\s\S]*?'@hallohuman\/hightea-services':\s*\n\s*specifier: workspace:\*\n\s*version: )link:\.\.\/services/u, '$10.16.0')
  expect(pinned).not.toBe(lock)
  expect(lockDisagreements(pinned, entry, siblings)).toHaveLength(1)
})
