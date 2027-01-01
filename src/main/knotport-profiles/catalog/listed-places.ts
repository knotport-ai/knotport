// Where the workspaces a profile lists are: its folder workspaces, projects, project groups and worktrees, in
// its open store or in what it saved. Nothing is guessed: one entry that makes no sense leaves them unknown.
import {
  getRepoExecutionHostId,
  isLocalExecutionHost,
  normalizeExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { splitWorktreeIdForFilesystem } from '../../../shared/worktree/id'
import { isLocalOnlyWorktreeMetaId } from '../../../shared/worktree/metadata/local-only-worktree-meta-ids'

export type ListedPlace = {
  path: string
  /** On this computer, as far as its entry says; else `path` is another one's. */
  isLocal: boolean
}

type SavedEntry = Record<string, unknown>
/** What a profile has of each kind, by the names it saves them under. */
export type SavedLists = ReadonlyMap<string, unknown>

/** The kinds that are lists, and where an entry of each says its folder is: null for one that has none. */
const FOLDER_OF: Readonly<Record<string, (entry: SavedEntry) => unknown>> = {
  folderWorkspaces: ({ folderPath }) => folderPath ?? undefined,
  repos: ({ path }) => path ?? undefined,
  // Only a group made by hand may be without a folder.
  projectGroups: ({ parentPath, createdFrom }) =>
    parentPath ?? (parentPath === null && createdFrom === 'manual' ? null : undefined)
}
export const LISTED_KINDS: readonly string[] = [...Object.keys(FOLDER_OF), 'worktreeMeta']

/** Every place in these lists; null when one of them, or an entry in it, says none it should have. */
export function listedPlaces(saved: SavedLists): ListedPlace[] | null {
  const places: { path: unknown; isLocal: boolean }[] = []
  for (const [kind, folderOf] of Object.entries(FOLDER_OF)) {
    const entries = saved.get(kind) ?? []
    if (!Array.isArray(entries)) {
      return null
    }
    places.push(
      ...entries.map((entry) => ({
        path: isEntry(entry) ? folderOf(entry) : undefined,
        isLocal: isEntry(entry) && isLocalExecutionHost(hostOf(entry))
      }))
    )
  }
  const worktrees = saved.get('worktreeMeta') ?? {}
  if (!isEntry(worktrees)) {
    return null
  }
  places.push(...worktreePlaces(worktrees, saved.get('repos') ?? []))
  const inFolders = places.filter(({ path }) => path !== null)
  return inFolders.every(isPlace) ? inFolders : null
}

function worktreePlaces(
  worktrees: SavedEntry,
  repos: unknown
): { path: unknown; isLocal: boolean }[] {
  const hosts = new Map(
    (Array.isArray(repos) ? repos.filter(isEntry) : []).map((repo) => [repo.id, hostOf(repo)])
  )
  return Object.entries(worktrees).map(([id, meta]) => {
    const worktree = splitWorktreeIdForFilesystem(id)
    if (!worktree) {
      // A folder workspace's own row, listed above, and a terminal of no workspace name no folder.
      const isPathless = parseWorkspaceKey(id)?.type === 'folder' || isLocalOnlyWorktreeMetaId(id)
      return { path: isPathless ? null : undefined, isLocal: true }
    }
    const stamped = isEntry(meta) ? normalizeExecutionHostId(text(meta.hostId)) : null
    const host = stamped ?? hosts.get(worktree.repoId)
    return { path: worktree.worktreePath, isLocal: !host || isLocalExecutionHost(host) }
  })
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)

const hostOf = ({ connectionId, executionHostId }: SavedEntry): string =>
  getRepoExecutionHostId({
    connectionId: text(connectionId),
    executionHostId: text(executionHostId)
  })

const isPlace = (place: { path: unknown; isLocal: boolean }): place is ListedPlace =>
  typeof place.path === 'string' && place.path !== ''

function isEntry(value: unknown): value is SavedEntry {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
