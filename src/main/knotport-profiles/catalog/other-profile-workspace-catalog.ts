import { lstatSync, readFileSync } from 'node:fs'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import {
  getKnotportProfileDataFile,
  getKnotportProfileStateDatabaseFile,
  getProfileUserDataPath,
  getKnotportProfileIndexPath
} from '../profile-storage-paths'
import { readProfileIndex } from '../profile-index-store'
import { readProfileStateDomains } from '../../persistence/profile-state/documents/profile-state-domain-reader'
import { assertNoRetainedProfileStateExports } from '../../persistence/profile-state/recovery/profile-state-recovery-required'

/** Histories lack profile segments, so include inactive profiles before GC.
 * Read persisted IDs without Store migrations; unreadable profiles must prevent pruning. */
export function getOtherProfileWorktreeIdsForHistoryGc(
  userDataPath = getProfileUserDataPath()
): ProfileWorkspaceIds & { unreadableProfiles: number } {
  return readOtherProfileWorkspaceCatalog(userDataPath)
}

type ProfileWorkspaceIds = {
  ids: Set<string>
  repoIds: Set<string>
}

/** Report unreadable inactive profiles explicitly: their IDs remain unknown. */
export function readOtherProfileWorkspaceCatalog(
  userDataPath = getProfileUserDataPath()
): ProfileWorkspaceIds & { unreadableProfiles: number } {
  const ids = new Set<string>()
  const repoIds = new Set<string>()
  const index = readProfileIndex(getKnotportProfileIndexPath(userDataPath))
  if (!index) {
    return { ids, repoIds, unreadableProfiles: 0 }
  }
  let unreadableProfiles = 0
  for (const profile of index.profiles) {
    if (profile.id === index.activeProfileId) {
      continue
    }
    const collected = readProfileWorktreeIds(profile.id, userDataPath)
    if (!collected) {
      unreadableProfiles += 1
      continue
    }
    collected.ids.forEach((id) => ids.add(id))
    collected.repoIds.forEach((id) => repoIds.add(id))
  }
  return { ids, repoIds, unreadableProfiles }
}

function readProfileWorktreeIds(
  profileId: string,
  userDataPath: string
): ProfileWorkspaceIds | null {
  const saved = readSavedProfileDomains(profileId, userDataPath, [
    'worktreeMeta',
    'folderWorkspaces',
    'repos'
  ])
  // Null is valid legacy state with none of a kind, and so is a missing one.
  const worktreeMeta = saved?.get('worktreeMeta') ?? {}
  const folderWorkspaces = saved?.get('folderWorkspaces') ?? []
  const repos = saved?.get('repos') ?? []
  if (
    !saved ||
    !isRecord(worktreeMeta) ||
    !Array.isArray(folderWorkspaces) ||
    !Array.isArray(repos)
  ) {
    return null
  }
  const ids = new Set<string>()
  addWorktreeMetaIds(worktreeMeta, ids)
  idsOf(folderWorkspaces).forEach((id) => ids.add(folderWorkspaceKey(id)))
  return { ids, repoIds: new Set(idsOf(repos)) }
}

/** What one profile has saved of these kinds, without opening its Store; null when it can't be read. */
export function readSavedProfileDomains(
  profileId: string,
  userDataPath: string,
  domains: readonly string[]
): ReadonlyMap<string, unknown> | null {
  const databaseFile = getKnotportProfileStateDatabaseFile(profileId, userDataPath)
  // A present database is authoritative; stale JSON fallback could falsely orphan live history.
  const databasePresence = profileStateDatabasePresence(databaseFile)
  if (databasePresence === 'present') {
    const saved = readProfileStateDomains(databaseFile, profileId, domains)
    return saved.kind === 'unreadable' ? null : saved.values
  }
  if (databasePresence === 'unreadable') {
    return null
  }
  const dataFile = getKnotportProfileDataFile(profileId, userDataPath)
  try {
    assertNoRetainedProfileStateExports({ dataFile, databaseFile, profileId })
    const saved: unknown = JSON.parse(readFileSync(dataFile, 'utf8'))
    return isRecord(saved) ? new Map(domains.map((domain) => [domain, saved[domain]])) : null
  } catch {
    // Missing and corrupt both leave what this profile has unknown.
    return null
  }
}

function profileStateDatabasePresence(path: string): 'absent' | 'present' | 'unreadable' {
  let mainDatabasePresent = false
  try {
    lstatSync(path)
    mainDatabasePresent = true
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      mainDatabasePresent = false
    } else {
      return 'unreadable'
    }
  }
  if (mainDatabasePresent) {
    return 'present'
  }
  for (const sidecar of [`${path}-wal`, `${path}-shm`, `${path}-journal`]) {
    try {
      lstatSync(sidecar)
      return 'unreadable'
    } catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') {
        return 'unreadable'
      }
    }
  }
  return 'absent'
}

function idsOf(entries: readonly unknown[]): string[] {
  return entries.flatMap((entry) => {
    const id = isRecord(entry) ? entry.id : undefined
    return typeof id === 'string' && id ? [id] : []
  })
}

/** Prior ids count: a renamed worktree's panes keep session ids embedding its old path. */
function addWorktreeMetaIds(worktreeMeta: Record<string, unknown>, ids: Set<string>): void {
  for (const [id, meta] of Object.entries(worktreeMeta)) {
    ids.add(id)
    const prior = isRecord(meta) ? meta.priorWorktreeIds : undefined
    if (Array.isArray(prior)) {
      prior.forEach((priorId) => typeof priorId === 'string' && ids.add(priorId))
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
