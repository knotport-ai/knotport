import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import {
  existsSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync
} from 'node:fs'
import { removeTreeSync } from '../../shared/file-write/windows-transient-lock-removal'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openProfileStateDatabase } from '../persistence/profile-state/database/profile-state-database'
import {
  createDefaultLocalKnotportProfile,
  DEFAULT_LOCAL_KNOTPORT_PROFILE_ID,
  KNOTPORT_PROFILE_INDEX_SCHEMA_VERSION,
  type KnotportProfileIndex
} from '../../shared/knotport-profiles/knotport-profiles'

const testState = { dir: '' }

// Profile resolution uses AppEnvironment; an Electron mock would leave the global fake directory.
installFakeAppEnvironment({ getPath: () => testState.dir })

async function loadProfileIndexStore() {
  vi.resetModules()
  return import('./profile-index-store')
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf-8'))
}

describe('profile index store', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'knotport-profile-test-'))
    // Global test setup reinstalls its own fake before each test.
    installFakeAppEnvironment({ getPath: () => testState.dir })
  })

  afterEach(() => {
    removeTreeSync(testState.dir)
  })

  it('prevents a dormant cloud profile from silently selecting another identity', async () => {
    const store = await loadProfileIndexStore()
    const first = store.ensureActiveKnotportProfile(testState.dir)
    const target = store.createLocalKnotportProfile({ name: 'Other' })
    const file = join(testState.dir, 'knotport-profile-index.json')
    const index = store.loadOrCreateProfileIndex(testState.dir)
    store.writeProfileIndex(file, {
      ...index,
      profiles: index.profiles.map((profile) => ({
        ...profile,
        kind: 'cloud-linked',
        cloud: {
          userId: profile.id,
          cloudProfileId: profile.id,
          email: 'fixture@example.test',
          linkedAt: 1
        }
      }))
    })
    expect(() => store.setActiveKnotportProfile(target.profile.id)).toThrow('Sign in')
    expect(store.loadOrCreateProfileIndex(testState.dir).activeProfileId).toBe(first.profile.id)
  })
  it('reads the local default and backup asynchronously without writing a new index', async () => {
    const { readActiveKnotportProfileSummaryAsync } = await loadProfileIndexStore()
    const { getKnotportProfileIndexPath } = await import('./profile-storage-paths')
    const file = getKnotportProfileIndexPath(testState.dir)
    const read = () => readActiveKnotportProfileSummaryAsync(testState.dir)
    expect((await read()).id).toBe(DEFAULT_LOCAL_KNOTPORT_PROFILE_ID)
    expect(existsSync(file)).toBe(false)
    writeFileSync(file, 'broken')
    await expect(read()).rejects.toThrow('unreadable')
    const profile = { ...createDefaultLocalKnotportProfile(10), id: 'backup' }
    writeFileSync(
      `${file}.bak`,
      JSON.stringify({ activeProfileId: profile.id, profiles: [profile] })
    )
    expect((await read()).id).toBe(profile.id)
    expect(readFileSync(file, 'utf8')).toBe('broken')
  })

  it('uses an existing active profile data file without overwriting it from legacy state', async () => {
    const profileId = 'work-profile'
    const profileDirectory = join(testState.dir, 'profiles', profileId)
    const profileData = { schemaVersion: 1, repos: [{ id: 'profile-repo' }] }
    mkdirSync(profileDirectory, { recursive: true })
    writeFileSync(
      join(profileDirectory, 'knotport-data.json'),
      JSON.stringify(profileData),
      'utf-8'
    )
    writeFileSync(
      join(testState.dir, 'knotport-data.json'),
      JSON.stringify({ schemaVersion: 1, repos: [{ id: 'legacy-repo' }] }),
      'utf-8'
    )
    const index: KnotportProfileIndex = {
      schemaVersion: KNOTPORT_PROFILE_INDEX_SCHEMA_VERSION,
      activeProfileId: profileId,
      profiles: [
        {
          id: profileId,
          name: 'Work',
          avatar: { kind: 'initials', initials: 'W', color: 'neutral' },
          kind: 'local',
          createdAt: 1,
          updatedAt: 1,
          lastOpenedAt: 1
        }
      ]
    }
    writeFileSync(
      join(testState.dir, 'knotport-profile-index.json'),
      JSON.stringify(index),
      'utf-8'
    )

    const { ensureActiveKnotportProfile } = await loadProfileIndexStore()
    const activeProfile = ensureActiveKnotportProfile()

    expect(activeProfile.profile.id).toBe(profileId)
    expect(activeProfile.dataFile).toBe(join(profileDirectory, 'knotport-data.json'))
    expect(activeProfile.stateDatabaseFile).toBe(join(profileDirectory, 'profile-state.db'))
    expect(readJson(activeProfile.dataFile)).toEqual(profileData)
  })

  it('does not copy legacy JSON into a database-only default profile', async () => {
    writeFileSync(
      join(testState.dir, 'knotport-data.json'),
      JSON.stringify({ settings: { theme: 'legacy' } }),
      'utf-8'
    )
    const profileDirectory = join(testState.dir, 'profiles', DEFAULT_LOCAL_KNOTPORT_PROFILE_ID)
    mkdirSync(profileDirectory, { recursive: true })
    const database = openProfileStateDatabase(
      join(profileDirectory, 'profile-state.db'),
      DEFAULT_LOCAL_KNOTPORT_PROFILE_ID
    )
    database.db.close()

    const { ensureActiveKnotportProfile } = await loadProfileIndexStore()
    const activeProfile = ensureActiveKnotportProfile()

    expect(activeProfile.stateDatabaseFile).toBe(join(profileDirectory, 'profile-state.db'))
    expect(existsSync(activeProfile.dataFile)).toBe(false)
    expect(readFileSync(join(testState.dir, 'knotport-data.json'), 'utf-8')).toContain('legacy')
  })

  it.each([
    'knotport-data.json.sqlite-export.1.json',
    'profile-state.db.backup.1789999999999-00000000-0000-4000-8000-000000000000.db',
    'profile-state.db-wal',
    'profile-state.db-shm',
    'profile-state.db-journal',
    'profile-state.db.authority'
  ])('does not seed a stale mirror when %s exists without the database', async (artifact) => {
    writeFileSync(
      join(testState.dir, 'knotport-data.json'),
      JSON.stringify({ settings: { theme: 'legacy' } }),
      'utf-8'
    )
    const profileDirectory = join(testState.dir, 'profiles', DEFAULT_LOCAL_KNOTPORT_PROFILE_ID)
    mkdirSync(profileDirectory, { recursive: true })
    writeFileSync(
      join(profileDirectory, artifact),
      JSON.stringify({ settings: { theme: 'migrated' } }),
      'utf-8'
    )

    const { ensureActiveKnotportProfile } = await loadProfileIndexStore()
    const activeProfile = ensureActiveKnotportProfile()

    expect(existsSync(activeProfile.dataFile)).toBe(false)
    expect(readFileSync(join(testState.dir, 'knotport-data.json'), 'utf-8')).toContain('legacy')
  })

  it('supersedes a sign-in still in flight before the switch is published', async () => {
    const { createLocalKnotportProfile, setActiveKnotportProfile } = await loadProfileIndexStore()
    const attempts = await import('./cloud-auth/profile-cloud-connect-attempts')
    const created = createLocalKnotportProfile({ name: 'Work' })
    const attempt = attempts.beginCloudConnectAttempt()

    setActiveKnotportProfile(created.profile.id)

    expect(attempts.isCloudConnectAttemptSuperseded(attempt)).toBe(true)
  })

  const posixIt = process.platform === 'win32' ? it.skip : it
  posixIt('writes a fresh profile index when umask removes owner-write permission', async () => {
    const store = await loadProfileIndexStore()
    const indexPath = (await import('./profile-storage-paths')).getKnotportProfileIndexPath()
    const profile = createDefaultLocalKnotportProfile(1)
    const index: KnotportProfileIndex = {
      schemaVersion: KNOTPORT_PROFILE_INDEX_SCHEMA_VERSION,
      activeProfileId: profile.id,
      profiles: [profile]
    }
    const originalUmask = process.umask(0o200)

    try {
      expect(() => store.writeProfileIndex(indexPath, index)).not.toThrow()
    } finally {
      process.umask(originalUmask)
    }

    expect(readJson(indexPath)).toEqual(index)
  })

  it('retains the selected profile when only its backup index remains', async () => {
    const store = await loadProfileIndexStore()
    store.ensureActiveKnotportProfile()
    const created = store.createLocalKnotportProfile({ name: 'Work' })
    store.setActiveKnotportProfile(created.profile.id)
    const indexPath = (await import('./profile-storage-paths')).getKnotportProfileIndexPath()
    renameSync(indexPath, `${indexPath}.bak`)

    expect(store.loadOrCreateProfileIndex(testState.dir).activeProfileId).toBe(created.profile.id)
    expect(store.ensureActiveKnotportProfile().profile.id).toBe(created.profile.id)
    expect(readJson(indexPath)).toMatchObject({ activeProfileId: created.profile.id })
  })

  it('rejects profile ids that are not safe path segments', async () => {
    const store = await loadProfileIndexStore()
    const indexPath = (await import('./profile-storage-paths')).getKnotportProfileIndexPath()
    const index: KnotportProfileIndex = {
      schemaVersion: KNOTPORT_PROFILE_INDEX_SCHEMA_VERSION,
      activeProfileId: '../../escape',
      profiles: [
        {
          id: '../../escape',
          name: 'Evil',
          avatar: { kind: 'initials', initials: 'E', color: 'neutral' },
          kind: 'local',
          createdAt: 1,
          updatedAt: 1,
          lastOpenedAt: 1
        }
      ]
    }
    mkdirSync(testState.dir, { recursive: true })
    writeFileSync(indexPath, JSON.stringify(index), 'utf-8')

    expect(() => store.ensureActiveKnotportProfile()).toThrow('Could not read active profile index')
    expect(readJson(indexPath)).toEqual(index)
  })

  it('replaces a hard-linked backup without mutating the unrelated inode', async () => {
    const store = await loadProfileIndexStore()
    const indexPath = (await import('./profile-storage-paths')).getKnotportProfileIndexPath()
    const first = createDefaultLocalKnotportProfile(1)
    const firstIndex: KnotportProfileIndex = {
      schemaVersion: KNOTPORT_PROFILE_INDEX_SCHEMA_VERSION,
      activeProfileId: first.id,
      profiles: [first]
    }
    store.writeProfileIndex(indexPath, firstIndex)

    const unrelated = join(testState.dir, 'unrelated.json')
    writeFileSync(unrelated, '{"preserve":true}', 'utf-8')
    linkSync(unrelated, `${indexPath}.bak`)

    const second = { ...first, name: 'Updated' }
    const secondIndex: KnotportProfileIndex = { ...firstIndex, profiles: [second] }
    store.writeProfileIndex(indexPath, secondIndex)

    expect(readFileSync(unrelated, 'utf-8')).toBe('{"preserve":true}')
    expect(readJson(`${indexPath}.bak`)).toEqual(firstIndex)
    expect(readJson(indexPath)).toEqual(secondIndex)
  })
})
