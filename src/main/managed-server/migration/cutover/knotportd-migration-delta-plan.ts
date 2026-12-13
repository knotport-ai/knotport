/** Subtract earlier migrations' currently retained rows/state; export only additions. Never merge overlapping old source copies over server-owned state. */
import type {
  KnotportdDeltaMovePreview,
  KnotportdDeltaMoveRow
} from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import type {
  KnotportdMigrationCatalogPayload,
  KnotportdMigrationManifest
} from '../../../../shared/knotportd-migration/knotportd-migration-manifest'
import {
  isRetainedKnotportdMigrationSourceCutover,
  type KnotportdMigrationSourceCutover
} from '../../../../shared/knotportd-migration/knotportd-migration-source-cutover'

import type { SshTarget } from '../../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../../persistence/loading-store/store'
import { collectKnotportdMigrationSourceCatalog } from '../../../persistence/migrating-knotportd-catalog/source/catalog/knotportd-source-catalog'
import { listKnotportdMigrationCutoverChainForTarget } from '../../../persistence/migrating-knotportd-catalog/cutover-journals/knotportd-migration-cutover-journal'
import {
  createKnotportdMigrationManifest,
  knotportdMigrationCatalogIds,
  type KnotportdMigrationCatalogIds
} from '../../../persistence/migrating-knotportd-catalog/source/catalog/knotportd-migration-manifest-export'
import type { KnotportdMigrationSnapshotSource } from '../transfers/knotportd-migration-snapshot-coordinator'
import { collectUntransferredDependentBlockers } from '../../../ssh/targets/ssh-target-knotportd-dependents'
import type { KnotportdMigrationPreflightStore } from '../../../ssh/targets/ssh-target-knotportd-preflight'

export type KnotportdDeltaSourceStore = KnotportdMigrationPreflightStore &
  KnotportdMigrationSnapshotSource

export function unfinishedKnotportdDelta(
  chain: readonly KnotportdMigrationSourceCutover[]
): KnotportdMigrationSourceCutover | null {
  const head = chain.at(-1)
  return head?.supersedesMigrationId &&
    head.phase !== 'source-retired' &&
    !isRetainedKnotportdMigrationSourceCutover(head)
    ? head
    : null
}

export function committedKnotportdMigrationChain(
  chain: readonly KnotportdMigrationSourceCutover[]
): KnotportdMigrationSourceCutover[] {
  return (unfinishedKnotportdDelta(chain) ? chain.slice(0, -1) : chain).filter(
    (cutover) => cutover.phase === 'destination-committed' || cutover.phase === 'source-retired'
  )
}

export function knotportdDeltaSourceStore(
  store: Store,
  target: SshTarget,
  moved: readonly KnotportdMigrationSourceCutover[],
  /** Older interrupted deltas may still include server-owned groups. */
  journaled?: KnotportdMigrationManifest
): KnotportdDeltaSourceStore {
  const ids = knotportdMigrationCatalogIds(moved.map((cutover) => cutover.manifest.payload))
  // Never move projects/groups already owned through earlier links.
  const linked = moved.flatMap((cutover) => cutover.linkedRepositoryIds ?? [])
  const linkedGroups = moved.flatMap((cutover) => cutover.linkedProjectGroupIds ?? [])
  const linkedFolders = moved.flatMap((cutover) => cutover.linkedFolderWorkspaceIds ?? [])
  // New rows reference server-owned groups; exporting retained copies could overwrite newer server edits.
  const serverGroups = new Set([...ids.projectGroupIds, ...linkedGroups])
  const exported = new Set(journaled?.payload.projectGroups.map((group) => group.id))
  return knotportdSourceStoreWithout(
    store,
    target,
    {
      ...ids,
      repositoryIds: new Set([...ids.repositoryIds, ...linked]),
      folderWorkspaceIds: new Set([...ids.folderWorkspaceIds, ...linkedFolders]),
      projectGroupIds: serverGroups
    },
    moved.at(-1)?.destinationEnvironmentId,
    new Set([...serverGroups].filter((id) => !exported.has(id)))
  )
}

export function knotportdSourceStoreWithout(
  store: Store,
  target: SshTarget,
  owned: KnotportdMigrationCatalogIds,
  destinationEnvironmentId: string | undefined,
  /** Groups the server's record wins for: never exported, even while a moving row sits in one. */
  serverGroupIds: ReadonlySet<string> = new Set()
): KnotportdDeltaSourceStore {
  const ownedNow = createKnotportdMigrationManifest(store, target, {
    destinationEnvironmentId,
    onlyCatalog: owned
  })
  const view = store.createKnotportdMigrationDeltaView(ownedNow)
  return {
    ...view,
    serverOwnedProjectGroupIds: serverGroupIds,
    getSshTarget: (id) => store.getSshTarget(id),
    getSshRemotePtyLeases: (id) => store.getSshRemotePtyLeases(id),
    readKnotportdMigrationSourceSnapshotChunk: (...args) =>
      store.readKnotportdMigrationSourceSnapshotChunk(...args)
  }
}

export type KnotportdDeltaMovePlan = KnotportdDeltaMovePreview & {
  manifest: KnotportdMigrationManifest
  moved: KnotportdMigrationSourceCutover[]
  head: KnotportdMigrationSourceCutover
  resumes: KnotportdMigrationSourceCutover | null
  source: KnotportdDeltaSourceStore
}

export function planKnotportdDeltaMove(
  userDataPath: string,
  store: Store,
  target: SshTarget,
  options: { migrationId?: string; now?: () => Date } = {}
): KnotportdDeltaMovePlan {
  const environmentId = target.knotportdFence?.environmentId
  if (!environmentId || !target.knotportdFence?.sourceChangedAt) {
    throw new Error('knotportd_delta_not_changed')
  }
  const chain = listKnotportdMigrationCutoverChainForTarget(userDataPath, target.id)
  const resumes = unfinishedKnotportdDelta(chain)
  const moved = committedKnotportdMigrationChain(chain)
  const head = chain.at(resumes ? -2 : -1)
  if (
    !head ||
    !isRetainedKnotportdMigrationSourceCutover(head) ||
    moved.at(-1)?.migrationId !== head.migrationId
  ) {
    throw new Error('knotportd_delta_no_retained_migration')
  }
  const source = knotportdDeltaSourceStore(store, target, moved, resumes?.manifest)
  const manifest =
    resumes?.manifest ??
    createKnotportdMigrationManifest(source, target, {
      migrationId: options.migrationId,
      now: options.now,
      destinationEnvironmentId: environmentId
    })
  const current = collectKnotportdMigrationSourceCatalog(store, target)
  return {
    sshTargetId: target.id,
    environmentId,
    added: catalogRows(manifest.payload),
    notReflected: notReflected(
      current,
      moved.map((cutover) => cutover.manifest.payload)
    ),
    blockers: collectUntransferredDependentBlockers(source, manifest),
    manifest,
    moved,
    head,
    resumes,
    source
  }
}

function catalogRows(catalog: KnotportdMigrationCatalogPayload): KnotportdDeltaMoveRow[] {
  return [
    ...catalog.repositories.map((row) => ({
      kind: 'repository' as const,
      id: row.id,
      label: row.displayName
    })),
    ...catalog.folderWorkspaces.map((row) => ({
      kind: 'folder-workspace' as const,
      id: row.id,
      label: row.name
    })),
    ...catalog.projectGroups.map((row) => ({
      kind: 'project-group' as const,
      id: row.id,
      label: row.name
    }))
  ]
}

/** Rows earlier migrations moved that an older build has since changed or removed. */
function notReflected(
  current: KnotportdMigrationCatalogPayload,
  movedPayloads: readonly KnotportdMigrationCatalogPayload[]
): KnotportdDeltaMovePreview['notReflected'] {
  const latestMoved = new Map<string, { row: KnotportdDeltaMoveRow; identity: string }>()
  for (const payload of movedPayloads) {
    for (const row of catalogRows(payload)) {
      latestMoved.set(`${row.kind}:${row.id}`, { row, identity: identityOf(payload, row) })
    }
  }
  const currentByKey = new Map(
    catalogRows(current).map((row) => [`${row.kind}:${row.id}`, identityOf(current, row)])
  )
  const edited: KnotportdDeltaMoveRow[] = []
  const removed: KnotportdDeltaMoveRow[] = []
  for (const [key, moved] of latestMoved) {
    const identity = currentByKey.get(key)
    if (identity === undefined) {
      removed.push(moved.row)
    } else if (identity !== moved.identity) {
      edited.push(moved.row)
    }
  }
  return { edited, removed }
}

function identityOf(catalog: KnotportdMigrationCatalogPayload, row: KnotportdDeltaMoveRow): string {
  switch (row.kind) {
    case 'repository': {
      const repo = catalog.repositories.find((entry) => entry.id === row.id)
      return `${repo?.path}\0${repo?.displayName}`
    }
    case 'folder-workspace': {
      const folder = catalog.folderWorkspaces.find((entry) => entry.id === row.id)
      return `${folder?.folderPath}\0${folder?.name}`
    }
    case 'project-group':
      return catalog.projectGroups.find((entry) => entry.id === row.id)?.name ?? ''
  }
}
