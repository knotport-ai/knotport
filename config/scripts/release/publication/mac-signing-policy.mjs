import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

export const publicBundleId = 'ai.knotport.app'
const fingerprint = /^[a-f0-9]{40}$/i

export function selectIdentity(request, listing, expectedTeam) {
  const value = request?.trim()
  if (!value || value === '-') {
    throw new Error('A Developer ID Application identity is required')
  }
  const candidates = [
    ...listing.matchAll(
      /^\s*\d+\) ([a-f\d]{40}) "(Developer ID Application: .+ \(([A-Z0-9]{10})\))"\s*$/gim
    )
  ].map(([, hash, name, team]) => ({ hash: hash.toUpperCase(), name, team }))
  const matches = candidates.filter(({ hash, name }) =>
    fingerprint.test(value)
      ? hash === value.toUpperCase()
      : name === value || name.slice('Developer ID Application: '.length) === value
  )
  if (!matches.length || (!fingerprint.test(value) && matches.length > 1)) {
    const hashes = (matches.length ? matches : candidates).map(({ hash }) => hash)
    throw new Error(
      `Found ${matches.length} valid matching Developer ID identities. Candidates: ${hashes.join(', ') || 'none'}. Pin a specific 40-hex SHA-1 fingerprint with CSC_NAME.`
    )
  }
  assert.equal(matches[0].team, expectedTeam, 'Developer ID does not match APPLE_TEAM_ID')
  return matches[0]
}

export function resolveIdentity(request, keychain) {
  const listing = execFileSync(
    '/usr/bin/security',
    ['find-identity', '-v', '-p', 'codesigning', ...(keychain ? [keychain] : [])],
    { encoding: 'utf8' }
  )
  return selectIdentity(request, listing, process.env.APPLE_TEAM_ID)
}

export function requirements(bundle, team) {
  assert.match(bundle, /^[A-Za-z0-9.-]+$/)
  assert.match(team, /^[A-Z0-9]{10}$/)
  const developer = `certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = "${team}"`
  return {
    current: `identifier "${bundle}" and anchor apple generic and ${developer}`,
    legacy: `anchor apple generic and identifier "${bundle}" and (certificate leaf[field.1.2.840.113635.100.6.1.9] /* exists */ or ${developer})`
  }
}

export function plistValue(app, key) {
  return execFileSync(
    '/usr/bin/plutil',
    ['-extract', key, 'raw', '-o', '-', join(app, 'Contents/Info.plist')],
    { encoding: 'utf8' }
  ).trim()
}

export function checkHelpers(app, bundle) {
  const executables = new Map()
  for (const kind of ['', 'GPU', 'Plugin', 'Renderer']) {
    const suffix = kind ? ` (${kind})` : ''
    const helper = join(app, 'Contents/Frameworks', `Knotport Helper${suffix}.app`)
    const identifier = `${bundle}.helper${kind ? `.${kind}` : ''}`
    assert.equal(plistValue(helper, 'CFBundleIdentifier'), identifier, helper)
    executables.set(
      join(helper, 'Contents/MacOS', plistValue(helper, 'CFBundleExecutable')),
      identifier
    )
  }
  return executables
}

export function designatedRequirement(output) {
  const expression = /^designated => (.+)$/m.exec(output)?.[1]
  assert.ok(expression, 'Missing designated requirement')
  return expression
}

// The system compiler can omit quotes around a Team ID when displaying the signed DR.
export function compiledRequirement(expression) {
  return designatedRequirement(
    execFileSync('/usr/bin/csreq', [`-r=designated => ${expression}`, '-t'], { encoding: 'utf8' })
  )
}
