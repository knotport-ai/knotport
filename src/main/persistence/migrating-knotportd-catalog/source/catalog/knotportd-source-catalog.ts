import type { KnotportdMigrationCatalogPayload } from '../../../../../shared/knotportd-migration/knotportd-migration-manifest'
import { withoutKnotportdRetainedMarker } from '../../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-retained-marker'
import type { ProjectGroup } from '../../../../../shared/project/groups/project-group-types'
import type { SshTarget } from '../../../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../../loading-store/store'
import {
  knotportdSourceFolderWorkspaceIds,
  repoBelongsToKnotportdSource
} from './knotportd-source-ownership'

type KnotportdSourceCatalogStore = Pick<
  Store,
  'getFolderWorkspaces' | 'getProjectGroups' | 'getRepos'
>

export function collectKnotportdMigrationSourceCatalog(
  store: KnotportdSourceCatalogStore,
  target: Pick<SshTarget, 'id'>
): KnotportdMigrationCatalogPayload {
  const allRepos = store.getRepos()
  const allGroups = store.getProjectGroups()
  const allFolders = store.getFolderWorkspaces()
  const repositories = allRepos
    .filter((repo) => repoBelongsToKnotportdSource(repo, target.id))
    .map(withoutKnotportdRetainedMarker)
  const ownedFolderIds = knotportdSourceFolderWorkspaceIds(
    { repos: allRepos, projectGroups: allGroups, folderWorkspaces: allFolders },
    target.id
  )
  const folderWorkspaces = allFolders
    .filter((workspace) => ownedFolderIds.has(workspace.id))
    .map(withoutKnotportdRetainedMarker)
  const projectGroups = collectProjectGroups(
    allGroups,
    new Set([
      ...repositories.flatMap((repo) => (repo.projectGroupId ? [repo.projectGroupId] : [])),
      ...folderWorkspaces.map((workspace) => workspace.projectGroupId),
      ...allGroups.filter((group) => group.connectionId === target.id).map((group) => group.id)
    ])
  )
  return { repositories, projectGroups, folderWorkspaces }
}

export function collectProjectGroups(
  groups: ProjectGroup[],
  initialIds: ReadonlySet<string>
): ProjectGroup[] {
  const byId = new Map(groups.map((group) => [group.id, group]))
  const includedIds = new Set(initialIds)
  const pending = [...initialIds]
  while (pending.length > 0) {
    const nextId = pending.pop()
    if (!nextId) {
      continue
    }
    const group = byId.get(nextId)
    if (!group?.parentGroupId || includedIds.has(group.parentGroupId)) {
      continue
    }
    includedIds.add(group.parentGroupId)
    pending.push(group.parentGroupId)
  }
  return groups.filter((group) => includedIds.has(group.id)).map((group) => structuredClone(group))
}
