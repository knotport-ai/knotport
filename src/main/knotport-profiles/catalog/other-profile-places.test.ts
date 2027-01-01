// The folders other profiles use, read before one is deleted: every kind of saved entry counts, and one
// that can't be read is never taken for none.
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../shared/workspace/identity/floating-workspace-id'
import { createLocalKnotportProfile, ensureActiveKnotportProfile } from '../profile-index-store'
import {
  getKnotportProfileDataFile,
  getKnotportProfileIndexPath,
  getKnotportProfileStateDatabaseFile
} from '../profile-storage-paths'
import { getOtherProfileWorktreeIdsForHistoryGc } from './other-profile-workspace-catalog'
import { readOtherProfilePlaces } from './other-profile-places'

const OWN = 'local-default'
let userData: string
let other: string

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'knotport-other-profile-places-'))
  ensureActiveKnotportProfile(userData)
  other = createLocalKnotportProfile({ name: 'Second' }, userData).profile.id
  save({})
})

afterEach(() => rmSync(userData, { recursive: true, force: true }))

/** What the other profile saved before profiles had a database. */
function save(state: unknown): void {
  writeFileSync(getKnotportProfileDataFile(other, userData), JSON.stringify(state))
}

const read = () => readOtherProfilePlaces(OWN, userData)
const readPaths = async () => (await read())?.map(({ path }) => path).toSorted()

describe("other profiles' folders", () => {
  it('are those of folder workspaces, projects, worktrees and project groups', async () => {
    save({
      folderWorkspaces: [{ id: 'notes', folderPath: '/work/notes' }],
      repos: [{ id: 'app', path: '/work/app' }],
      projectGroups: [
        { id: 'work', parentPath: '/work' },
        { id: 'made-by-hand', parentPath: null, createdFrom: 'manual' }
      ],
      worktreeMeta: {
        'app::/work/app-fix': {},
        'plain::/work/plain::workspace:01234567-89ab-4def-8123-456789abcdef': {},
        // Rows that name no folder: a folder workspace's own, and a terminal of no workspace.
        'folder:notes': {},
        [FLOATING_TERMINAL_WORKTREE_ID]: {}
      }
    })
    expect(await readPaths()).toEqual([
      '/work',
      '/work/app',
      '/work/app-fix',
      '/work/notes',
      '/work/plain'
    ])
    // Seen from that profile, the first one is the other and has saved nothing yet.
    writeFileSync(getKnotportProfileDataFile(OWN, userData), '{}')
    expect(await readOtherProfilePlaces(other, userData)).toEqual([])
  })

  it.each([
    { folderWorkspaces: {} },
    { folderWorkspaces: 'none' },
    { folderWorkspaces: [null] },
    { folderWorkspaces: [{ id: 'notes' }] },
    { folderWorkspaces: [{ id: 'notes', folderPath: '' }] },
    { folderWorkspaces: [{ id: 'notes', folderPath: null }] },
    { repos: { app: '/work/app' } },
    { repos: [{ id: 'app', path: 7 }] },
    { repos: [{ id: 'app' }] },
    { repos: [{ id: 'app', path: null }] },
    {
      repos: [
        { id: 'app', path: '/work/app' },
        { id: 'site', path: null }
      ]
    },
    { projectGroups: 'none' },
    { projectGroups: [{ id: 'work', parentPath: 7, createdFrom: 'manual' }] },
    { projectGroups: [{ id: 'work', createdFrom: 'manual' }] },
    { projectGroups: [{ id: 'work', parentPath: null }] },
    { projectGroups: [{ id: 'work', parentPath: null, createdFrom: 'folder-scan' }] },
    { worktreeMeta: [] },
    { worktreeMeta: { app: {} } },
    { worktreeMeta: { 'app::': {} } },
    []
  ])('are unknown when what was saved makes no sense: %j', async (state) => {
    save(state)
    expect(await read()).toBeNull()
  })

  it('are on this computer unless their entry says which other one has them', async () => {
    save({
      folderWorkspaces: [
        { id: 'notes', folderPath: '/here/notes' },
        { id: 'far', folderPath: '/there/notes', connectionId: 'box' }
      ],
      repos: [
        { id: 'app', path: '/here/app', connectionId: null },
        { id: 'site', path: '/there/site', connectionId: 'box' },
        { id: 'api', path: '/there/api', executionHostId: 'ssh:box' }
      ],
      projectGroups: [
        { id: 'work', parentPath: '/here' },
        { id: 'far', parentPath: '/there', connectionId: 'box' }
      ],
      worktreeMeta: {
        'app::/here/app-fix': {},
        'gone::/here/gone-fix': {},
        'site::/there/site-fix': {},
        'app::/there/app-fix': { hostId: 'ssh:box' },
        'site::/here/site-fix': { hostId: 'local' }
      }
    })
    const places = (await read()) ?? []
    expect(places).toHaveLength(12)
    for (const { path, isLocal } of places) {
      expect([path, isLocal]).toEqual([path, path.startsWith('/here')])
    }
  })

  it.each(['folderWorkspaces', 'worktreeMeta', 'repos'])(
    'keep terminal history as well when %s makes no sense',
    (kind) => {
      expect(getOtherProfileWorktreeIdsForHistoryGc(userData).unreadableProfiles).toBe(0)
      save({ [kind]: 'none' })
      expect(getOtherProfileWorktreeIdsForHistoryGc(userData).unreadableProfiles).toBe(1)
    }
  )

  it.each([
    ['saved nothing that is there', () => rmSync(getKnotportProfileDataFile(other, userData))],
    [
      'has a database that is none',
      () => writeFileSync(getKnotportProfileStateDatabaseFile(other, userData), 'not a database')
    ]
  ])('are unknown when a profile %s', async (_, damage) => {
    damage()
    expect(await read()).toBeNull()
  })
})

describe('the list of profiles', () => {
  const index = () => getKnotportProfileIndexPath(userData)

  it.each([
    ['damaged', () => writeFileSync(index(), '{')],
    ['of no known shape', () => writeFileSync(index(), '{"profiles":{}}')],
    ['gone', () => rmSync(index())]
  ])('is not taken from its backup while it is %s', async (_, damage) => {
    // From before the second profile was made.
    writeFileSync(
      `${index()}.bak`,
      JSON.stringify({
        schemaVersion: 1,
        activeProfileId: OWN,
        profiles: [ensureActiveKnotportProfile(userData).profile]
      })
    )
    damage()
    expect(await read()).toBeNull()
  })

  it('is not made up from the folders there while it is damaged and has no backup', async () => {
    save({ repos: [{ id: 'app', path: '/work/app' }] })
    rmSync(`${index()}.bak`, { force: true })
    writeFileSync(index(), '{')
    expect(await read()).toBeNull()
  })

  it('counts an entry that is damaged as a profile nobody can read', async () => {
    const { index: listed } = ensureActiveKnotportProfile(userData)
    const profiles = listed.profiles.map((profile) =>
      profile.id === other ? { ...profile, name: '' } : profile
    )
    writeFileSync(index(), JSON.stringify({ ...listed, profiles }))
    expect(await read()).toBeNull()
  })

  it('is whoever has a folder when none was ever made', async () => {
    rmSync(index())
    rmSync(`${index()}.bak`, { force: true })
    save({ repos: [{ id: 'app', path: '/work/app' }] })
    expect(await readPaths()).toEqual(['/work/app'])
    renameSync(join(userData, 'profiles'), join(userData, 'moved-away'))
    expect(await read()).toEqual([])
    mkdirSync(join(userData, 'profiles'))
    writeFileSync(join(userData, 'profiles', 'unknown'), '')
    expect(await read()).toBeNull()
  })
})
