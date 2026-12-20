import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
  mkdirSync,
  linkSync,
  symlinkSync,
  renameSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lockSync } from 'proper-lockfile'
import {
  setSecretStore,
  _resetSecretStoreForTests
} from '../../../shared/secure-storage/secret-store'
import { ensureActiveKnotportProfile } from '../profile-index-store'
import { linkKnotportProfileToCloud } from '../cloud-auth/profile-cloud-index'
import { retireLegacyLogins } from './retire-legacy-logins'

let root = '',
  profile = '',
  dir = ''
const row = (id: string) => ({
  userId: id,
  cloudProfileId: `profile-${id}`,
  email: `${id}@example.test`,
  knotportId: `handle-${id}`,
  linkedAt: 1,
  lastActiveAt: 2
})
const file = (name: string) => join(dir, name)
const index = () => file('saved-knotport-accounts.json')
const canonical = () => file('account-session.json.enc')
const slot = (id: string) => file(`account-session-${id}.json.enc`)
const retire = () => retireLegacyLogins(root, profile)
const stage = (name: string) => file(`.retired-logins-v1/${name}`)
function sealed(id: string) {
  const session = {
    identity: row(id),
    accessToken: `fixture-${id}`,
    refreshToken: `fixture-refresh-${id}`,
    expiresAt: 4_000_000_000_000,
    capabilities: { flags: {}, refreshedAt: 1 }
  }
  return JSON.stringify({
    version: 1,
    format: 'electron-safe-storage-v1',
    ciphertext: Buffer.from(JSON.stringify(session)).toString('base64')
  })
}
function prepare(ids: string[], active = true) {
  if (active) {
    linkKnotportProfileToCloud(profile, row('A'), root)
    writeFileSync(canonical(), sealed('A'))
  }
  writeFileSync(index(), JSON.stringify({ version: 1, accounts: ids.map(row) }))
  for (const id of ids) {
    writeFileSync(slot(id), sealed(id))
  }
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'login-upgrade-'))
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(text),
    decryptString: (bytes) => bytes.toString(),
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' })
  })
  const active = ensureActiveKnotportProfile(root)
  profile = active.profile.id
  dir = active.profileDirectory
})
afterEach(() => {
  _resetSecretStoreForTests()
  rmSync(root, { recursive: true, force: true })
})
it.each([[], ['A'], ['B'], ['B', 'A']].map((ids) => ({ ids })))(
  'retires only validated slots for $ids',
  ({ ids }) => {
    expect(retire()).toBe('absent')
    prepare(ids)
    const history = file('people.sqlite')
    writeFileSync(history, 'A and B history')
    expect(retire()).toBe('staged')
    expect(readFileSync(stage('journal.json'), 'utf8')).not.toMatch(/handle|fixture|example/)
    expect(ensureActiveKnotportProfile(root).profile.cloud?.self?.knotportId).toBe(
      ids.includes('A') ? 'handle-A' : undefined
    )
    expect(retire()).toBe('retired')
    expect(retire()).toBe('absent')
    expect(readFileSync(history, 'utf8')).toBe('A and B history')
    expect(readFileSync(canonical(), 'utf8')).toBe(sealed('A'))
    expect(existsSync(index())).toBe(false)
    for (const id of ids) {
      expect(existsSync(slot(id))).toBe(false)
    }
  }
)
it('resumes an interrupted move without promoting a signed-out identity', () => {
  prepare(['A', 'B'], false)
  expect(retire()).toBe('staged')
  const journal = JSON.parse(readFileSync(stage('journal.json'), 'utf8'))
  writeFileSync(stage('journal.json'), JSON.stringify({ ...journal, phase: 'moving' }))
  renameSync(stage('index'), index())
  renameSync(stage('1'), slot('B'))
  expect(retire()).toBe('staged')
  expect(retire()).toBe('retired')
  expect(existsSync(canonical())).toBe(false)
  expect(ensureActiveKnotportProfile(root).profile.cloud).toBeUndefined()
})
it.each([
  'symlink',
  'hardlink',
  'malformed',
  'mismatch',
  'locked',
  'collision',
  'corrupt profile',
  'stale'
])('keeps originals when %s', (reason) => {
  prepare(['A', 'B'])
  if (reason === 'symlink' || reason === 'hardlink') {
    rmSync(slot('B'))
    ;(reason === 'symlink' ? symlinkSync : linkSync)(canonical(), slot('B'))
  }
  if (reason === 'malformed') {
    writeFileSync(index(), '{')
  }
  if (reason === 'corrupt profile') {
    writeFileSync(join(root, 'knotport-profile-index.json'), '{')
  }
  if (reason === 'mismatch') {
    writeFileSync(slot('B'), sealed('A'))
  }
  if (reason === 'stale') {
    writeFileSync(canonical(), sealed('B'))
  }
  if (reason === 'collision') {
    writeFileSync(index(), JSON.stringify({ version: 1, accounts: [row('A'), row('a')] }))
  }
  if (reason === 'locked') {
    mkdirSync(file('.retired-logins-v1'), { mode: 0o700 })
  }
  const unlock =
    reason === 'locked' ? lockSync(stage('journal.json'), { realpath: false }) : undefined
  try {
    expect(retire()).toBe('deferred')
    expect(existsSync(index())).toBe(true)
    expect(existsSync(slot('A'))).toBe(true)
    expect(existsSync(slot('B'))).toBe(true)
  } finally {
    unlock?.()
  }
})

it('retains uncertain records and rejects traversal without touching a login', () => {
  prepare(['A'])
  expect(retireLegacyLogins(root, '../elsewhere')).toBe('deferred')
  rmSync(canonical())
  expect(retire()).toBe('deferred')
  expect(existsSync(index())).toBe(true)
  expect(existsSync(slot('A'))).toBe(true)
})

it('allows canonical rotation between staging and the next verified startup', () => {
  prepare(['A'])
  expect(retire()).toBe('staged')
  const rotated = JSON.parse(sealed('A'))
  rotated.ciphertext = Buffer.from(
    Buffer.from(rotated.ciphertext, 'base64')
      .toString()
      .replace('fixture-refresh-A', 'fixture-rotated')
  ).toString('base64')
  writeFileSync(canonical(), JSON.stringify(rotated))
  expect(retire()).toBe('retired')
  expect(readFileSync(canonical(), 'utf8')).toBe(JSON.stringify(rotated))
})
