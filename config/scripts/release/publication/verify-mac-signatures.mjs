import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  rmSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative } from 'node:path'
import {
  checkHelpers,
  compiledRequirement,
  designatedRequirement,
  plistValue,
  publicBundleId,
  requirements
} from './mac-signing-policy.mjs'
import { verifyPublicMacDmg } from './public-mac-dmg.mjs'
import privacyUsage from '../../desktop-distribution/macos/macos-privacy-usage-descriptions.cjs'

function display(file, ...args) {
  const result = spawnSync('/usr/bin/codesign', ['-dvvv', '-r-', ...args, file], {
    encoding: 'utf8'
  })
  assert.equal(result.status, 0, `Cannot inspect ${file}: ${result.stderr}`)
  return `${result.stdout}\n${result.stderr}`
}

export function validateSignature(output, team, expectedDR) {
  assert.equal(/^TeamIdentifier=(.+)$/m.exec(output)?.[1], team, 'Unexpected signing team')
  assert.match(output, /^Timestamp=(?!none|not set|\(null\)).+/im)
  assert.doesNotMatch(output, /Signature=adhoc|flags=.*adhoc/i)
  const cdHash = /^CDHash=([a-f0-9]{40})$/im.exec(output)?.[1]
  assert.ok(cdHash, 'Missing CDHash')
  const dr = designatedRequirement(output)
  const identifier = /^Identifier=(.+)$/m.exec(output)?.[1]
  if (expectedDR) {
    assert.equal(identifier, publicBundleId)
    assert.equal(dr, expectedDR, 'Designated requirement changed')
  }
  return { cdHash, dr, identifier }
}

function signature(file, policy, arch, expectedDR) {
  const prefix = join(policy.temp, 'certificate')
  const leaf = `${prefix}0`
  rmSync(leaf, { force: true })
  const output = display(
    file,
    `--extract-certificates=${prefix}`,
    ...(arch ? ['--architecture', arch] : [])
  )
  const details = validateSignature(output, policy.team, expectedDR)
  const der = readFileSync(leaf)
  assert.equal(createHash('sha1').update(der).digest('hex').toUpperCase(), policy.hash, file)
  const sha256 = createHash('sha256').update(der).digest('hex')
  policy.leaf ??= sha256
  assert.equal(sha256, policy.leaf, `Different leaf certificate on ${file}`)
  return { ...details, sha256 }
}

function assess(file, diskImage = false) {
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', file])
  execFileSync('/usr/sbin/spctl', [
    '--assess',
    '--verbose',
    ...(diskImage
      ? ['--type', 'open', '--context', 'context:primary-signature']
      : ['--type', 'execute']),
    file
  ])
  execFileSync('/usr/bin/xcrun', ['stapler', 'validate', file])
}

function isMachO(file) {
  const header = Buffer.alloc(8)
  const fd = openSync(file, 'r')
  try {
    if (readSync(fd, header) < 8) {
      return false
    }
  } finally {
    closeSync(fd)
  }
  const magic = header.readUInt32BE()
  // Java class files share the universal binary magic but carry a class version here.
  if (magic === 0xcafebabe && header.readUInt32BE(4) >= 45) {
    return false
  }
  return [
    0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca
  ].includes(magic)
}

function* binaries(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name)
    if (entry.isDirectory()) {
      yield* binaries(file)
    }
    if (entry.isFile() && (file.endsWith('.node') || isMachO(file))) {
      yield file
    }
  }
}

function inspectApp(app, policy) {
  assess(app)
  const bundle = plistValue(app, 'CFBundleIdentifier')
  assert.equal(bundle, publicBundleId)
  assert.equal(plistValue(app, 'CFBundleShortVersionString'), policy.version)
  privacyUsage.verifyMacPrivacyUsageDescriptions(app)
  const helpers = checkHelpers(app, bundle)
  const { current, legacy } = requirements(bundle, policy.team)
  for (const expression of [legacy, current, policy.previous].filter(Boolean)) {
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', `-R=${expression}`, app])
  }
  const inventory = new Map([['.', signature(app, policy, null, compiledRequirement(current))]])
  const required = new Set([
    'Squirrel',
    'ShipIt',
    'knotportd-rs',
    'knotport-guard',
    'knotport-speech-recognition',
    'Knotport'
  ])
  for (const file of binaries(app)) {
    required.delete(basename(file))
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', file])
    const architectures = execFileSync('/usr/bin/lipo', ['-archs', file], { encoding: 'utf8' })
      .trim()
      .split(/\s+/)
    const slices = architectures.map((arch) => signature(file, policy, arch))
    if (helpers.has(file)) {
      for (const slice of slices) {
        assert.equal(slice.identifier, helpers.get(file), file)
      }
      helpers.delete(file)
    }
    const digest = createHash('sha256').update(readFileSync(file)).digest('hex')
    inventory.set(relative(app, file), { slices, digest })
  }
  assert.equal(helpers.size, 0, 'Missing signed helper executable')
  assert.equal(required.size, 0, `Missing binaries: ${[...required].join(', ')}`)
  return inventory
}

export function assertEquivalent(disk, archive) {
  assert.deepEqual(disk, archive, 'DMG and ZIP application signatures or binaries differ')
}

export async function verifyMacSignatures(dmg, zip, identity, version, previousApp) {
  const temp = mkdtempSync(join(tmpdir(), 'knotport-signatures-'))
  try {
    const previous = previousApp ? designatedRequirement(display(previousApp)) : undefined
    const policy = { ...identity, version, previous, temp }
    assess(dmg, true)
    signature(dmg, policy)
    const extracted = join(temp, 'archive')
    execFileSync('/usr/bin/ditto', ['-x', '-k', zip, extracted])
    const archive = inspectApp(join(extracted, 'Knotport.app'), policy)
    await verifyPublicMacDmg(dmg, (app) => assertEquivalent(inspectApp(app, policy), archive))
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
