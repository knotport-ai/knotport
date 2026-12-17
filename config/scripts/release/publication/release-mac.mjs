import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, statfsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  buildPublicMac,
  finalizePublicRelease,
  publicRecipe,
  verifyPublicRelease
} from './build-public-mac.mjs'
import { resolveIdentity } from './mac-signing-policy.mjs'
import {
  assetNames,
  checkPreviousRelease,
  inventory,
  publishRelease
} from './public-mac-publication.mjs'
import { verifyMacSignatures } from './verify-mac-signatures.mjs'
import { createUpdateManifestReleaseInfo } from './update-manifest-release-info.cjs'

const root = resolve(import.meta.dirname, '../../../..')
const directory = join(root, 'dist/public-mac-release')
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    version: { type: 'string' },
    inventory: { type: 'string' },
    'previous-app': { type: 'string' },
    'dry-run': { type: 'boolean' }
  }
})
const [stage] = positionals
assert.ok(
  positionals.length === 1 && ['preflight', 'build', 'verify', 'publish'].includes(stage),
  'Choose preflight, build, verify or publish'
)
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
assert.equal(values.version, version, 'Supply --version matching package.json')
const [dmg, zip] = assetNames(version)

function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
}

function notary(...args) {
  const {
    APPLE_ID,
    APPLE_APP_SPECIFIC_PASSWORD,
    APPLE_TEAM_ID,
    APPLE_KEYCHAIN_PROFILE,
    APPLE_KEYCHAIN
  } = process.env
  const auth = APPLE_ID
    ? [
        '--apple-id',
        APPLE_ID,
        '--team-id',
        APPLE_TEAM_ID,
        '--password',
        APPLE_APP_SPECIFIC_PASSWORD
      ]
    : [
        '--keychain-profile',
        APPLE_KEYCHAIN_PROFILE,
        ...(APPLE_KEYCHAIN ? ['--keychain', APPLE_KEYCHAIN] : [])
      ]
  // Do not include the credential-bearing command in failures.
  const result = spawnSync(
    '/usr/bin/xcrun',
    ['notarytool', ...args, ...auth, '--output-format', 'json'],
    { encoding: 'utf8' }
  )
  assert.equal(result.status, 0, 'Notary service request failed')
  return JSON.parse(result.stdout)
}

async function run() {
  if (values['dry-run']) {
    const actions = {
      preflight:
        'Check checkout, signing identity, protocol, notarization credentials and disk space',
      build:
        'Run preflight, package and notarize the app and installer, finalize the feed and verify',
      verify: 'Check manifest, signatures, compatibility, layout and binary parity',
      publish:
        'Verify, upload to draft, compare digests, publish as Latest and check public downloads'
    }
    console.log(`Dry run for ${stage} v${version}. ${actions[stage]}.
${assetNames(version).join(', ')}`)
    return
  }
  publicRecipe(process.platform, process.arch)
  assert.equal(git('status', '--porcelain'), '', 'Use a clean checkout')
  const commit = git('rev-parse', 'HEAD')
  const identity = resolveIdentity(process.env.CSC_NAME)
  const { vendor } = createUpdateManifestReleaseInfo()
  const previousVersion = await checkPreviousRelease(
    version,
    vendor.daemonProtocolVersion,
    stage === 'publish'
  )
  if (stage === 'build' || stage === 'preflight') {
    await import('../../desktop-distribution/macos/verify-macos-release-env.mjs')
    const { bavail, bsize } = statfsSync(root)
    assert.ok(bavail * bsize >= 20 * 1024 ** 3, 'At least 20 GiB free space is required')
    notary('history')
  }
  if (stage === 'preflight') {
    return
  }
  const verify = (installer) =>
    verifyMacSignatures(installer, join(directory, zip), identity, version, values['previous-app'])
  if (stage === 'build') {
    await buildPublicMac(values.inventory, identity)
    const image = join(directory, dmg)
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', image])
    assert.equal(notary('submit', image, '--wait').status, 'Accepted', 'DMG notarization failed')
    execFileSync('/usr/bin/xcrun', ['stapler', 'staple', image])
    await finalizePublicRelease(directory, version, verify)
    return
  }
  // Bind the draft to the exact bytes that enter verification.
  const assets = stage === 'publish' ? await inventory(directory, version) : null
  await verifyPublicRelease(directory, version, verify)
  if (assets) {
    await publishRelease(version, commit, assets, previousVersion)
  }
}

await run()
if (!values['dry-run']) {
  console.log(`Completed ${stage} for v${version}`)
}
